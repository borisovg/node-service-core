import { readdir, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, normalize, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describeError, getLogger } from './logger.ts';
import { getConfig } from './modules/config.ts';
import { interrupt, isExiting, track } from './modules/shutdown.ts';
import { isServiceModule, ServiceModule } from './service-module.ts';
import { endStep, inStep, type Step, setStep, startStep } from './step.ts';
import type { AfterBind, ServiceRegistry } from './types.ts';

export type ModuleEntry = {
  name: string;
  path: string;
  module?: ServiceModule;
};

const log = getLogger();
const phases = ['onBind', 'onLoad', 'onRun'] as const;

export type PathEntry = {
  path: string;
  prefix?: string | undefined;
  isTop?: boolean;
};

type FoundEntry = ModuleEntry & { file: string };

export async function loadModules(
  sr: object,
  path: string,
  only?: readonly string[],
) {
  await runModules(sr, await prepareModules([{ path, isTop: true }], only));
  return sr as ServiceRegistry;
}

export async function prepareModules(
  paths: PathEntry[],
  only?: readonly string[],
) {
  const found: { path: string; entries: ModuleEntry[]; isTop: boolean }[] = [];
  const wanted = only?.map(normalizeOnly);
  const matched = new Set<string>();

  for (const { path, prefix, isTop = false } of paths) {
    if (!isAbsolute(path)) {
      throw new Error(`Module directory must be absolute: "${path}"`);
    }

    if (!(await stat(path)).isDirectory()) {
      throw new Error(`Not a directory: "${path}"`);
    }

    const files = (await findModules(path)).filter(({ file }) => {
      if (!isTop || !wanted) {
        return true;
      }

      const hits = wanted.filter(
        (w) => file === w || file.startsWith(`${w}${sep}`),
      );

      for (const hit of hits) {
        matched.add(hit);
      }

      return hits.length > 0;
    });
    const entries = files.map(({ name, path }) => ({
      name: prefix ? `${prefix}::${name}` : name,
      path,
    }));
    found.push({ path, entries, isTop });
  }

  const missing = wanted?.find((w) => !matched.has(w));

  if (missing !== undefined) {
    throw new Error(`No module file matches "${missing}" in "only"`);
  }

  checkNames(found.flatMap(({ entries }) => entries));

  const groups: ModuleEntry[][] = [];
  const top: ModuleEntry[] = [];

  for (const { path, entries, isTop } of found) {
    const imported = await Promise.all(entries.map(importModule));
    log.debug({ file: { path }, message: 'imported modules' });

    if (isTop) {
      top.push(...imported);
    } else {
      groups.push(imported);
    }
  }

  return [...groups, top];
}

function checkNames(entries: ModuleEntry[]) {
  const seen = new Map<string, string>();

  for (const { name, path } of entries) {
    const existing = seen.get(name);

    if (existing !== undefined) {
      throw new Error(`Duplicate module name "${name}": ${existing}, ${path}`);
    }

    seen.set(name, path);
  }
}

export async function runModules(
  sr: object,
  groups: ModuleEntry[][],
  afterBind?: AfterBind,
  isStopped: () => boolean = () => false,
) {
  const registry = sr as ServiceRegistry;
  const modGroups = groups.map((entries) =>
    entries.filter((e): e is Required<ModuleEntry> => e.module !== undefined),
  );

  const startedAt = performance.now();

  try {
    for (const phase of phases) {
      for (const mods of modGroups) {
        if (isStopped()) {
          return interrupt();
        }

        const step = startStep(phase);
        const started: Promise<void>[] = [];
        const failures: unknown[] = [];
        const pending = new Set<string>();
        const finish = trackStep(step);

        for (const { name, path, module } of mods) {
          const hook = module[phase];

          if (hook) {
            log.trace({
              file: { path },
              labels: { name, hook: phase },
              message: 'running hook',
            });

            const slow = setTimeout(() => {
              log.warn({
                file: { path },
                labels: { name, hook: phase },
                message: 'hook is still running',
              });
            }, getConfig().core.modules.hookWarningTimeout);

            const label = `${name} (${phase})`;

            pending.add(label);
            started.push(
              inStep(step, async () => hook.call(module, registry, name))
                .catch((error: unknown) => {
                  failures.push(error);
                  log.error({
                    error: describeError(error),
                    file: { path },
                    labels: { name, hook: phase },
                    message: 'hook failed',
                  });
                })
                .finally(() => {
                  pending.delete(label);
                  clearTimeout(slow);
                }),
            );
          }
        }

        const settled = settle(started, startedAt, pending);

        finish([settled]);

        if (!(await settled) || failures.length) {
          if (isStopped() && isExiting()) {
            return interrupt();
          }

          throw new Error('Module loading failed', { cause: failures[0] });
        }
      }

      if (phase === 'onBind' && afterBind) {
        if (isStopped()) {
          return interrupt();
        }

        const step = startStep('afterBind');
        const finish = trackStep(step);
        const settled = settle(
          [inStep(step, async () => afterBind(registry))],
          startedAt,
          new Set(['afterBind']),
        );

        finish([settled]);

        if (!(await settled)) {
          throw new Error('Module loading failed');
        }
      }
    }
  } catch (error) {
    if (isStopped() && isExiting()) {
      log.error({
        error: describeError(error),
        message: 'start-up failed during shutdown',
      });
      return interrupt();
    }

    setStep('running');
    throw error;
  }

  if (isStopped()) {
    return interrupt();
  }

  setStep('running');
}

async function settle(
  started: Promise<void>[],
  startedAt: number,
  pending: Set<string>,
) {
  let timer: NodeJS.Timeout | undefined;

  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(
      () => resolve(false),
      startedAt + getConfig().core.modules.startTimeout - performance.now(),
    );
  });

  try {
    const isSettled = await Promise.race([
      Promise.all(started).then(() => true),
      timeout,
    ]);

    if (!isSettled) {
      log.error({ hooks: Array.from(pending), message: 'start-up timed out' });
    }

    return isSettled;
  } finally {
    clearTimeout(timer);
  }
}

function trackStep(step: Step) {
  let finished!: () => void;

  track(
    new Promise<void>((resolve) => {
      finished = resolve;
    }),
  );

  return (started: Promise<unknown>[]) => {
    void Promise.allSettled(started).then(() => {
      endStep(step);
      finished();
    });
  };
}

function normalizeOnly(entry: string) {
  if (isAbsolute(entry)) {
    throw new Error(
      `An "only" entry must be relative to the module directory: "${entry}"`,
    );
  }

  return normalize(entry).replace(/[\\/]+$/, '');
}

async function findModules(dir: string) {
  const entries: FoundEntry[] = [];
  await walk(dir, [], entries);
  return entries;
}

async function walk(dir: string, segments: string[], entries: FoundEntry[]) {
  const files = await readdir(dir);

  await Promise.all(
    files.map(async (file) => {
      const path = join(dir, file);

      if ((await stat(path)).isDirectory()) {
        await walk(path, [...segments, file], entries);
      } else if (isModuleFile(path)) {
        const name = moduleName(file);

        if ([...segments, name].some((part) => part.includes(':'))) {
          throw new Error(`Module path must not contain a colon: "${path}"`);
        }

        const parts =
          name === 'index' && segments.length ? segments : [...segments, name];

        entries.push({
          name: parts.join(':'),
          path,
          file: [...segments, file].join(sep),
        });
      }
    }),
  );
}

export function isModuleFile(path: string) {
  const file = basename(path);

  return (
    !file.includes('.d.') &&
    !file.includes('.spec.') &&
    !file.includes('.test.') &&
    /\.m?[jt]s$/.test(file)
  );
}

function moduleName(file: string) {
  const name = file.replace(/\.m?[jt]s$/, '');

  if (!name) {
    throw new Error(`Bad path: "${file}"`);
  }

  return name;
}

async function importModule(entry: ModuleEntry): Promise<ModuleEntry> {
  const ns = (await import(pathToFileURL(entry.path).href)) as {
    default?: unknown;
  };

  if (!isServiceModule(ns.default)) {
    return entry;
  }

  if (!(ns.default instanceof ServiceModule)) {
    throw new Error(
      `${entry.path}: default export is a ServiceModule from a different copy of @borisovg/service-core - make sure only one copy is installed`,
    );
  }

  return { ...entry, module: ns.default };
}
