import { deepStrictEqual, match, rejects, strictEqual } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { definePlugin, load, setLogger, shutdown } from './index.ts';
import { add as addAction } from './modules/shutdown.ts';
import { isModuleFile, loadModules } from './modules.ts';
import { getStep } from './step.ts';
import { calls } from './test-fixtures/recorder.ts';

const fixtures = `${import.meta.dirname}/test-fixtures`;

async function failsWith(starting: Promise<unknown>, cause: RegExp) {
  const errors: Record<string, unknown>[] = [];

  setLogger({ error: (params) => errors.push(params) });
  await rejects(starting, (error: Error) => {
    strictEqual(error.message, 'Module loading failed');
    match((error.cause as Error).message, cause);
    return true;
  });
  setLogger();

  return errors;
}

describe('modules', () => {
  afterEach(async () => {
    await shutdown();
    calls.splice(0);
  });

  describe('loading a directory', () => {
    let treeCalls: string[] = [];

    beforeAll(async () => {
      await loadModules({}, `${fixtures}/tree`);
      treeCalls = [...calls];
    });

    it('names modules by path relative to the loaded directory', () => {
      deepStrictEqual(treeCalls.filter((c) => c.startsWith('bind:')).sort(), [
        'bind:http',
        'bind:http:v1:users',
        'bind:index',
        'bind:my.dotted',
        'bind:top',
      ]);
    });

    it('runs all binds, then all loads, then all runs', () => {
      const phases = treeCalls
        .filter((c) => /^(bind|load|run):/.test(c))
        .map((c) => c.split(':')[0]);

      deepStrictEqual(phases, [
        ...Array(5).fill('bind'),
        ...Array(5).fill('load'),
        ...Array(5).fill('run'),
      ]);
    });

    it('imports files without hooks and ignores other default exports', () => {
      deepStrictEqual(
        treeCalls.filter((c) => !/^(bind|load|run):/.test(c)).sort(),
        ['plain.mjs loaded', 'router loaded'],
      );
    });
  });

  it('keeps dots in file and directory names, removing only the extension', async () => {
    await loadModules({}, `${fixtures}/dotted`);

    deepStrictEqual(
      calls.filter((c) => c.startsWith('bind:')),
      ['bind:v1.2:users.service'],
    );
  });

  it('throws on a directory that is a file', async () => {
    const path = `${fixtures}/tree/top.ts`;

    await rejects(loadModules({}, path), {
      message: `Not a directory: "${path}"`,
    });
    deepStrictEqual(calls, []);
  });

  describe('only', () => {
    const binds = () => calls.filter((c) => c.startsWith('bind:')).sort();

    it('loads the listed files, named as in a full load', async () => {
      await load({
        dir: `${fixtures}/tree`,
        only: ['http/v1/users.ts', 'http/index.ts'],
      });

      deepStrictEqual(binds(), ['bind:http', 'bind:http:v1:users']);
      deepStrictEqual(
        calls.filter((c) => !/^(bind|load|run):/.test(c)),
        [],
      );
    });

    it('loads everything under a listed directory', async () => {
      await load({ dir: `${fixtures}/tree`, only: ['http/'] });

      deepStrictEqual(binds(), ['bind:http', 'bind:http:v1:users']);
    });

    it('ignores repeated separators at the end of a listed directory', async () => {
      for (const entry of ['http//', 'http\\\\']) {
        calls.splice(0);
        await load({ dir: `${fixtures}/tree`, only: [entry] });

        deepStrictEqual(binds(), ['bind:http', 'bind:http:v1:users']);
        await shutdown();
      }
    });

    it('looks entries up under every path', async () => {
      await load({
        dir: [`${fixtures}/tree`, `${fixtures}/dotted`],
        only: ['top.ts', 'v1.2'],
      });

      deepStrictEqual(binds(), ['bind:top', 'bind:v1.2:users.service']);
    });

    it('loads nothing from the path when the list is empty', async () => {
      await load({ dir: `${fixtures}/tree`, only: [] });

      deepStrictEqual(calls, []);
    });

    it('throws on an entry that matches no module file, before importing', async () => {
      for (const entry of [
        'nope.ts',
        'ignored.spec.ts',
        'notes.txt',
        'htt',
        'top',
        'http:v1:users',
        '../tree/top.ts',
      ]) {
        await rejects(
          load({ dir: `${fixtures}/tree`, only: ['top.ts', entry] }),
          { message: `No module file matches "${entry}" in "only"` },
        );
      }

      deepStrictEqual(calls, []);
    });

    it('throws on an absolute entry', async () => {
      const entry = `${fixtures}/tree/top.ts`;

      await rejects(load({ dir: `${fixtures}/tree`, only: [entry] }), {
        message: `An "only" entry must be relative to the module directory: "${entry}"`,
      });
    });
  });

  describe('files that must not be imported', () => {
    const unimported = `${fixtures}/unimported`;

    it('imports only the files listed in only', async () => {
      await load({ dir: `${unimported}/only`, only: ['keep.ts'] });

      deepStrictEqual(calls, ['imported:keep']);
    });

    it('imports nothing when an only entry matches no file', async () => {
      await rejects(load({ dir: `${unimported}/miss`, only: ['nope.ts'] }), {
        message: 'No module file matches "nope.ts" in "only"',
      });

      deepStrictEqual(calls, []);
    });

    it('imports nothing when two files in one directory share a name', async () => {
      await rejects(
        load({ dir: `${unimported}/dup` }),
        /Duplicate module name "a"/,
      );

      deepStrictEqual(calls, []);
    });

    it('imports nothing when files in two directories share a name', async () => {
      await rejects(
        load({ dir: [`${unimported}/x`, `${unimported}/y`] }),
        /Duplicate module name "config"/,
      );

      deepStrictEqual(calls, []);
    });
  });

  it('runs actions in the reverse of the phase they were added in', async () => {
    await loadModules({}, `${fixtures}/tree`, ['top.ts']);
    await shutdown();

    deepStrictEqual(calls, [
      'bind:top',
      'load:top',
      'run:top',
      'stop:top',
      'close:top',
    ]);
  });

  it('throws on a relative directory', async () => {
    await rejects(loadModules({}, 'test-fixtures/tree'), {
      message: 'Module directory must be absolute: "test-fixtures/tree"',
    });
  });

  it('throws on duplicate names within a load, before importing', async () => {
    await rejects(
      loadModules({}, `${fixtures}/dup`),
      /Duplicate module name "a"/,
    );
    deepStrictEqual(calls, []);
  });

  it('throws on duplicate names across paths, before importing', async () => {
    await rejects(
      load({ dir: [`${fixtures}/layers/a`, `${fixtures}/layers/b`] }),
      /Duplicate module name "config"/,
    );
    deepStrictEqual(calls, []);
  });

  it('runs the directories given to load as one layer, with no order between them', async () => {
    await load({
      dir: [`${fixtures}/one-layer/a`, `${fixtures}/one-layer/b`],
    });
    await shutdown();

    deepStrictEqual(calls, [
      'bind:slow:start',
      'bind:fast',
      'bind:slow:end',
      'close:slow:start',
      'close:fast',
      'close:slow:end',
    ]);
  });

  it('runs each phase across all directories before the next phase', async () => {
    await load({
      dir: [`${fixtures}/tree`, `${fixtures}/dotted`],
      only: ['top.ts', 'v1.2'],
    });

    deepStrictEqual(
      calls.filter((c) => /^(bind|load|run):/.test(c)),
      [
        'bind:top',
        'bind:v1.2:users.service',
        'load:top',
        'load:v1.2:users.service',
        'run:top',
        'run:v1.2:users.service',
      ],
    );
  });

  it('imports every path before running any hook', async () => {
    await rejects(
      load({ dir: [`${fixtures}/tree`, `${fixtures}/bad`] }),
      /Bad path/,
    );
    deepStrictEqual(calls, []);
  });

  it('runs the actions added before a start-up failure', async () => {
    await failsWith(
      load({
        dir: [`${fixtures}/tree`, `${fixtures}/fail-load`],
        only: ['top.ts', 'mod.ts'],
      }),
      /load failed/,
    );
    await shutdown();

    deepStrictEqual(calls.filter((c) => /^(stop|close):/.test(c)).sort(), [
      'close:mod',
      'close:top',
    ]);
  });

  it('leaves the start-up phases when a hook fails', async () => {
    await failsWith(
      load({
        dir: [`${fixtures}/tree`, `${fixtures}/fail-load`],
        only: ['top.ts', 'mod.ts'],
      }),
      /load failed/,
    );

    strictEqual(getStep().phase, 'running');
  });

  it('warns once about a hook that is still running after hookWarningTimeout, and keeps waiting', async () => {
    const warnings: Record<string, unknown>[] = [];

    setLogger({ warn: (params) => warnings.push(params) });
    await load({
      dir: [`${fixtures}/late-action`, `${fixtures}/phases/app`],
      afterBind(sr) {
        sr.config.core.modules.hookWarningTimeout = 5;
      },
    });
    setLogger();

    deepStrictEqual(
      warnings.map(({ labels, message }) => ({ labels, message })),
      [
        {
          labels: { name: 'late', hook: 'onLoad' },
          message: 'hook is still running',
        },
      ],
    );
    strictEqual(calls.includes('load:late:end'), true);
  });

  describe('startTimeout', () => {
    async function timesOut(starting: Promise<unknown>) {
      const errors: Record<string, unknown>[] = [];

      setLogger({ error: (params) => errors.push(params) });
      const error = await starting.then(
        () => undefined,
        (reason: Error) => reason,
      );
      await shutdown();
      setLogger();

      strictEqual(error?.message, 'Module loading failed');

      return {
        cause: error?.cause as Error | undefined,
        records: errors.map(({ hooks, labels, message }) => ({
          ...(hooks ? { hooks } : { labels }),
          message,
        })),
      };
    }

    it('fails start-up when a hook never finishes, and shutdown does not wait for it again', async () => {
      const { cause, records } = await timesOut(
        load({
          dir: [`${fixtures}/hangs`, `${fixtures}/phases/app`],
          afterBind(sr) {
            sr.config.core.modules.startTimeout = 20;
          },
        }),
      );

      strictEqual(cause, undefined);
      deepStrictEqual(records, [
        { hooks: ['stuck (onLoad)'], message: 'start-up timed out' },
      ]);
      strictEqual(getStep().phase, 'running');
    });

    it('fails start-up when one hook fails and another never finishes', async () => {
      const { cause, records } = await timesOut(
        load({
          dir: [`${fixtures}/hangs`, `${fixtures}/fail-load`],
          afterBind(sr) {
            sr.config.core.modules.startTimeout = 20;
          },
        }),
      );

      strictEqual(cause?.message, 'load failed');
      deepStrictEqual(records, [
        { labels: { name: 'mod', hook: 'onLoad' }, message: 'hook failed' },
        { hooks: ['stuck (onLoad)'], message: 'start-up timed out' },
      ]);
    });

    it('fails start-up when afterBind never finishes', async () => {
      const { records } = await timesOut(
        load({
          dir: `${fixtures}/phases/app`,
          afterBind(sr) {
            sr.config.core.modules.startTimeout = 20;
            return new Promise<void>(() => {});
          },
        }),
      );

      deepStrictEqual(records, [
        { hooks: ['afterBind'], message: 'start-up timed out' },
      ]);
    });

    it('limits the whole of start-up, not each step', async () => {
      const tick = () => new Promise((resolve) => setImmediate(resolve));
      const errors: Error[] = [];

      vi.useFakeTimers({
        toFake: ['setTimeout', 'clearTimeout', 'performance'],
      });
      setLogger({ error() {} });

      try {
        void load({
          dir: `${fixtures}/hangs`,
          async afterBind(sr) {
            sr.config.core.modules.startTimeout = 100;
            calls.push('afterBind:start');
            await new Promise((resolve) => setTimeout(resolve, 60));
          },
        }).catch((reason: Error) => {
          errors.push(reason);
        });

        while (!calls.includes('afterBind:start')) {
          await tick();
        }

        await vi.advanceTimersByTimeAsync(60);

        while (!calls.includes('load:stuck:start')) {
          await tick();
        }

        await vi.advanceTimersByTimeAsync(39);
        strictEqual(errors.length, 0);

        await vi.advanceTimersByTimeAsync(1);
        strictEqual(errors[0]?.message, 'Module loading failed');
      } finally {
        vi.useRealTimers();
        setLogger();
      }
    });
  });

  describe('a stack testing itself with its plugin options', () => {
    const db = definePlugin({
      prefix: 'db',
      dir: `${fixtures}/in-use/plugin`,
    });
    const stack = definePlugin({
      prefix: 'stack',
      dir: `${fixtures}/tree`,
      plugins: [db],
    });

    it('loads its own modules under its prefix, with the plugins it builds on', async () => {
      const afterBind = vi.fn();

      await load({ ...stack, only: ['top.ts'], afterBind });

      deepStrictEqual(calls, [
        'bind:stack::top',
        'open:db::db',
        'load:stack::top',
        'run:stack::top',
      ]);
      strictEqual(afterBind.mock.calls.length, 1);
    });

    it('leaves the plugins out when given an empty list', async () => {
      await load({ ...stack, plugins: [], only: ['top.ts'] });

      deepStrictEqual(calls, [
        'bind:stack::top',
        'load:stack::top',
        'run:stack::top',
      ]);
    });
  });

  it('logs every hook of a step that fails, waits for the step, then rejects once', async () => {
    const errors = await failsWith(
      load({ dir: `${fixtures}/fail-two` }),
      /cannot reach database/,
    );

    deepStrictEqual(
      errors.map(({ error, labels, message }) => ({
        error: (error as Error).message,
        labels,
        message,
      })),
      [
        {
          error: 'cannot reach database',
          labels: { name: 'db', hook: 'onLoad' },
          message: 'hook failed',
        },
        {
          error: 'cannot reach cache',
          labels: { name: 'cache', hook: 'onLoad' },
          message: 'hook failed',
        },
      ],
    );
    deepStrictEqual(calls, ['load:slow:end']);
  });

  it('runs every action added when an onRun hook fails', async () => {
    await failsWith(
      load({
        dir: [`${fixtures}/tree`, `${fixtures}/fail-run`],
        only: ['top.ts', 'mod.ts'],
      }),
      /run failed/,
    );
    await shutdown();

    deepStrictEqual(calls.filter((c) => /^(stop|close):/.test(c)).sort(), [
      'close:mod',
      'close:top',
      'stop:top',
    ]);
  });

  it('rejects a module file or folder with a colon in its name', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'colon-'));

    await mkdir(join(dir, 'http'));
    await writeFile(join(dir, 'http', 'a:b.js'), '');
    await rejects(
      load({ dir }),
      /Module path must not contain a colon: ".*a:b\.js"/,
    );

    await rm(join(dir, 'http'), { recursive: true });
    await mkdir(join(dir, 'x:y'));
    await writeFile(join(dir, 'x:y', 'mod.js'), '');
    await rejects(load({ dir }), /Module path must not contain a colon/);

    await rm(dir, { recursive: true });
  });

  describe('shutdown during start-up', () => {
    const interrupted = { message: 'Start-up was interrupted by shutdown' };

    async function started(call: string) {
      while (!calls.includes(call)) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    it('lets the hooks in progress finish, skips the rest and rejects', async () => {
      const afterBind = vi.fn();
      const starting = load({
        dir: [`${fixtures}/one-layer/a`, `${fixtures}/phases/app`],
        afterBind,
      });
      const outcome = starting.catch((error: Error) => error);

      await started('bind:slow:start');
      await shutdown();

      deepStrictEqual(calls, [
        'bind:slow:start',
        'bind:mod',
        'bind:slow:end',
        'close:slow:start',
        'close:slow:end',
      ]);
      await rejects(starting, interrupted);
      strictEqual((await outcome) instanceof Error, true);
      strictEqual(afterBind.mock.calls.length, 0);
    });

    it('runs an action that a hook in progress adds after shutdown has started', async () => {
      const starting = load({ dir: `${fixtures}/late-action` });
      const outcome = starting.catch((error: Error) => error);

      await started('load:late:start');
      await shutdown();

      deepStrictEqual(calls, [
        'load:late:start',
        'load:late:end',
        'close:late',
      ]);
      strictEqual(((await outcome) as Error).message, interrupted.message);
    });

    it('lets a hook in progress finish before closing the plugin it uses', async () => {
      const db = definePlugin({
        prefix: 'stack',
        dir: `${fixtures}/in-use/plugin`,
      });
      const starting = load({ dir: `${fixtures}/in-use/app`, plugins: [db] });
      const outcome = starting.catch((error: Error) => error);

      await started('load:users:start');
      await shutdown();
      await outcome;

      deepStrictEqual(calls, [
        'open:stack::db',
        'load:users:start',
        'load:users:end',
        'close:users',
        'close:stack::db',
      ]);
    });

    it('gives up on a hook that never finishes and still runs the actions', async () => {
      const errors: Record<string, unknown>[] = [];
      const db = definePlugin({
        prefix: 'stack',
        dir: `${fixtures}/in-use/plugin`,
      });
      setLogger({ error: (params) => errors.push(params) });

      void load({
        dir: `${fixtures}/hangs`,
        plugins: [db],
        afterBind(sr) {
          sr.config.core.shutdown.shutdownActionTimeout = 10;
        },
      });

      await started('load:stuck:start');
      await shutdown();
      setLogger();

      deepStrictEqual(calls, [
        'open:stack::db',
        'load:stuck:start',
        'close:stack::db',
      ]);
      deepStrictEqual(errors, [
        {
          id: 'core::start-up',
          phase: 'shutdown',
          message: 'timeout running shutdown action',
        },
      ]);
    });

    it('runs an action added by a hook that outlives a failing one', async () => {
      await failsWith(
        load({ dir: [`${fixtures}/late-action`, `${fixtures}/fail-load`] }),
        /load failed/,
      );
      await shutdown();

      deepStrictEqual(calls.filter((c) => c.startsWith('close:')).sort(), [
        'close:late',
        'close:mod',
      ]);
    });

    it('does not return from load when the shutdown ends in an exit', async () => {
      const exit = vi
        .spyOn(process, 'exit')
        .mockImplementation((() => {}) as typeof process.exit);
      let isSettled = false;

      void load({
        dir: `${fixtures}/late-action`,
        afterBind(sr) {
          sr.config.core.shutdown.shutdownDelay = 20;
        },
      }).then(
        () => {
          isSettled = true;
        },
        () => {
          isSettled = true;
        },
      );

      await started('load:late:start');
      process.emit('SIGTERM');
      await vi.waitFor(() => deepStrictEqual(exit.mock.calls, [[0]]));

      strictEqual(calls.includes('close:late'), true);
      strictEqual(calls.includes('run:late'), false);
      strictEqual(isSettled, false);
      vi.restoreAllMocks();
    });

    it('waits for every hook of the step when one of them starts shutdown straight away', async () => {
      await rejects(load({ dir: `${fixtures}/stops-first` }), interrupted);

      deepStrictEqual(calls.slice(0, 3).sort(), [
        'run:a:end',
        'run:a:start',
        'run:b:end',
      ]);
      deepStrictEqual(calls.slice(3).sort(), ['stop:a', 'stop:b']);
    });

    it('logs a hook that fails after an exit was requested and does not return from load', async () => {
      const exit = vi
        .spyOn(process, 'exit')
        .mockImplementation((() => {}) as typeof process.exit);
      const errors: Record<string, unknown>[] = [];
      let isSettled = false;

      setLogger({ error: (params) => errors.push(params) });
      void load({
        dir: `${fixtures}/fail-late`,
        afterBind(sr) {
          sr.config.core.shutdown.shutdownDelay = 1;
        },
      }).then(
        () => {
          isSettled = true;
        },
        () => {
          isSettled = true;
        },
      );

      await started('load:slow:start');
      process.emit('SIGTERM');
      await vi.waitFor(() => deepStrictEqual(exit.mock.calls, [[0]]));
      setLogger();

      strictEqual(isSettled, false);
      deepStrictEqual(
        errors.map((e) => e.message),
        ['hook failed'],
      );
      vi.restoreAllMocks();
    });

    it('logs an afterBind that fails after an exit was requested and does not return from load', async () => {
      const exit = vi
        .spyOn(process, 'exit')
        .mockImplementation((() => {}) as typeof process.exit);
      const errors: Record<string, unknown>[] = [];
      let isSettled = false;

      setLogger({ error: (params) => errors.push(params) });
      void load({
        dir: `${fixtures}/empty`,
        async afterBind(sr) {
          sr.config.core.shutdown.shutdownDelay = 1;
          calls.push('afterBind:start');
          await new Promise((resolve) => setTimeout(resolve, 15));
          throw new Error('late failure');
        },
      }).then(
        () => {
          isSettled = true;
        },
        () => {
          isSettled = true;
        },
      );

      await started('afterBind:start');
      process.emit('SIGTERM');
      await vi.waitFor(() => deepStrictEqual(exit.mock.calls, [[0]]));
      setLogger();

      strictEqual(isSettled, false);
      deepStrictEqual(
        errors.map((e) => e.message),
        ['start-up failed during shutdown'],
      );
      vi.restoreAllMocks();
    });

    it('does not return from load when a hook of the last phase starts the exit', async () => {
      const exit = vi
        .spyOn(process, 'exit')
        .mockImplementation((() => {}) as typeof process.exit);
      let isSettled = false;

      void load({
        dir: `${fixtures}/exit-in-run`,
        afterBind(sr) {
          sr.config.core.shutdown.shutdownDelay = 1;
        },
      }).then(
        () => {
          isSettled = true;
        },
        () => {
          isSettled = true;
        },
      );

      await vi.waitFor(() => deepStrictEqual(exit.mock.calls, [[4]]));

      strictEqual(isSettled, false);
      vi.restoreAllMocks();
    });

    it('leaves the phase reset, so the next start is not affected', async () => {
      const starting = load({ dir: `${fixtures}/late-action` });
      const outcome = starting.catch((error: Error) => error);

      await started('load:late:start');
      await shutdown();
      await outcome;

      const errors: Record<string, unknown>[] = [];
      setLogger({ error: (params) => errors.push(params) });
      addAction('TEST', () => {
        throw new Error('failed');
      });
      await shutdown();
      setLogger();

      strictEqual(errors[0]?.phase, 'running');
    });
  });

  it('removes only the final extension from a module name', async () => {
    await load({ dir: `${fixtures}/double-extension` });

    strictEqual(calls[0], 'bind:report.js');
  });

  it('rejects with the error of a hook that fails during a shutdown that does not exit', async () => {
    await failsWith(
      load({ dir: `${fixtures}/fail-in-shutdown` }),
      /^failed during shutdown$/,
    );
  });

  it('runs an action that work left running by a hook adds before the actions of its step', async () => {
    await load({ dir: `${fixtures}/left-running` });
    await new Promise((resolve) => setImmediate(resolve));
    await shutdown();

    deepStrictEqual(calls, ['close:late', 'close:mod']);
  });

  it('rejects a second start without a shutdown when action IDs clash', async () => {
    await load({ dir: `${fixtures}/phases/app` });

    await failsWith(
      load({ dir: `${fixtures}/phases/app` }),
      /^Duplicate shutdown action ID: mod \(onLoad\)$/,
    );
  });

  it('lets an action added after start-up reuse a module name, and runs it first', async () => {
    const sr = await load({ dir: `${fixtures}/one-layer/b` });
    sr.core.shutdown.add('fast', () => {
      calls.push('action:fast');
    });
    await shutdown();

    deepStrictEqual(calls, ['bind:fast', 'action:fast', 'close:fast']);
  });

  it('starts twice without a shutdown when no action IDs clash', async () => {
    await load({ dir: `${fixtures}/layers/a` });
    await load({ dir: `${fixtures}/layers/a` });
    await shutdown();
  });

  it('throws on a ServiceModule from a different copy of the package', async () => {
    await rejects(
      loadModules({}, `${fixtures}/foreign`),
      /default export is a ServiceModule from a different copy/,
    );
  });

  it('loads a directory with no module files', async () => {
    await loadModules({}, `${fixtures}/empty`);
  });

  it('loads only JS and TS files whose names do not mark them as declarations or tests', () => {
    deepStrictEqual(
      [
        '/m/a.js',
        '/m/a.mjs',
        '/m/a.ts',
        '/m/a.mts',
        '/m/a.d.ts',
        '/m/a.d.mts',
        '/m/a.spec.ts',
        '/m/a.test.js',
        '/m/a.cjs',
        '/m/a.json',
        '/m/a.js.map',
        '/app.test.example.com/m/a.ts',
        '/m.d.ts/a.ts',
      ].filter(isModuleFile),
      [
        '/m/a.js',
        '/m/a.mjs',
        '/m/a.ts',
        '/m/a.mts',
        '/app.test.example.com/m/a.ts',
        '/m.d.ts/a.ts',
      ],
    );
  });

  it('throws on a file name with nothing to name the module by', async () => {
    await rejects(loadModules({}, `${fixtures}/bad`), {
      message: 'Bad path: ".ts"',
    });
  });
});
