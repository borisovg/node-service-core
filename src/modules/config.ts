import { ServiceModule } from '../service-module.ts';
import type { Config } from '../types.ts';

function makeCoreConfig() {
  return {
    modules: {
      startTimeout: 30000,
      hookWarningTimeout: 10000,
    },
    shutdown: {
      shutdownActionTimeout: 10000,
      shutdownDelay: 100,
      shutdownTimeout: 25000,
    },
  };
}

export type CoreConfig = ReturnType<typeof makeCoreConfig>;

let config: Config = { core: makeCoreConfig() };

export function getConfig() {
  return config;
}

export default new ServiceModule({
  onBind(sr) {
    config = { core: makeCoreConfig() };
    sr.config = config;
  },
});
