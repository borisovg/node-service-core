import type { CoreConfig } from './modules/config.ts';
import type { LoopsModule } from './modules/loops/index.ts';
import type * as shutdown from './modules/shutdown.ts';
import type * as timing from './modules/timing.ts';

export interface Config {
  core: CoreConfig;
}

export interface ServiceRegistry {
  config: Config;
  core: {
    log: Logger;
    loops: LoopsModule;
    timing: {
      makeTimer: typeof timing.makeTimer;
      makeTimerNs: typeof timing.makeTimerNs;
    };
    shutdown: {
      add: typeof shutdown.add;
      exit: typeof shutdown.exit;
      run: typeof shutdown.run;
    };
  };
}

export type Logger = {
  debug(params: LogParams): void;
  error(params: LogParams): void;
  info(params: LogParams): void;
  warn(params: LogParams): void;
  trace(params: LogParams): void;
};

export type HookFn = (
  sr: ServiceRegistry,
  name: string,
) => Promise<void> | void;

export type Hooks = {
  onBind?: HookFn;
  onLoad?: HookFn;
  onRun?: HookFn;
};

type LogParams = Record<string, unknown>;

export type Plugin = {
  readonly prefix: string;
  readonly dir: string;
  readonly plugins: readonly Plugin[];
};

export type PluginOptions = {
  prefix: string;
  dir: string;
  plugins?: readonly Plugin[];
};

export type AfterBind = (sr: ServiceRegistry) => Promise<void> | void;

export type LoadOptions = {
  dir: string | string[];
  plugins?: readonly Plugin[];
  prefix?: string;
  only?: readonly string[];
  afterBind?: AfterBind;
};

export type Load = (options: LoadOptions) => Promise<ServiceRegistry>;
