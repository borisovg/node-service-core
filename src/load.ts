import configModule from './modules/config.ts';
import logModule from './modules/log.ts';
import loopsModule from './modules/loops/index.ts';
import processHandlersModule from './modules/process-handlers.ts';
import shutdownModule, {
  add,
  getRunCount,
  isRunning,
} from './modules/shutdown.ts';
import timingModule from './modules/timing.ts';
import { type PathEntry, prepareModules, runModules } from './modules.ts';
import { checkPrefix, orderPlugins } from './plugins.ts';
import type { Load, ServiceRegistry } from './types.ts';

const corePath = '@borisovg/service-core';
const coreModules = [
  { name: 'core::config', path: corePath, module: configModule },
  { name: 'core::log', path: corePath, module: logModule },
  { name: 'core::loops', path: corePath, module: loopsModule },
  {
    name: 'core::process-handlers',
    path: corePath,
    module: processHandlersModule,
  },
  { name: 'core::shutdown', path: corePath, module: shutdownModule },
  { name: 'core::timing', path: corePath, module: timingModule },
];

let core: Promise<Pick<ServiceRegistry, 'config' | 'core'>> | undefined;

export const load: Load = async (options) => {
  if (typeof options !== 'object' || options === null) {
    throw new Error('load() takes an options object');
  }

  if (isRunning()) {
    throw new Error('load() was called while shutdown is in progress');
  }

  const { dir, plugins = [], prefix, only, afterBind } = options;

  if (!dir?.length) {
    throw new Error('A module directory is required');
  }

  if (prefix !== undefined) {
    checkPrefix(prefix);
  }

  const dirs = typeof dir === 'string' ? [dir] : dir;
  const entries: PathEntry[] = [
    ...orderPlugins(plugins, prefix).map((p) => ({
      path: p.dir,
      prefix: p.prefix,
    })),
    ...dirs.map((d) => ({ path: d, prefix, isTop: true })),
  ];
  const sr = {} as ServiceRegistry;
  const runs = getRunCount();

  core ??= loadCore();

  const loaded = await core;

  sr.config = loaded.config;
  sr.core = loaded.core;

  await runModules(
    sr,
    await prepareModules(entries, only),
    afterBind,
    () => getRunCount() !== runs,
  );

  return sr;
};

async function loadCore() {
  const sr = { core: {} } as ServiceRegistry;

  await runModules(sr, [coreModules]);

  add('core::load', () => {
    core = undefined;
  });

  return { config: sr.config, core: sr.core };
}
