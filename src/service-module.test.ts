import { strictEqual } from 'node:assert';
import { isServiceModule, ServiceModule } from './service-module.ts';
import type { ServiceRegistry } from './types.ts';

describe('service-module', () => {
  const sr = {} as ServiceRegistry;

  it('calls the hook with registry and name', () => {
    let args: unknown[] = [];
    const mod = new ServiceModule({
      onRun(...a) {
        args = a;
      },
    });

    mod.onRun?.(sr, 'foo');

    strictEqual(args[0], sr);
    strictEqual(args[1], 'foo');
  });

  it('recognises only a ServiceModule', () => {
    for (const value of [null, undefined, 'module', {}]) {
      strictEqual(isServiceModule(value), false);
    }

    strictEqual(isServiceModule(new ServiceModule({})), true);
  });

  it('leaves a hook the module does not define undefined', () => {
    const mod = new ServiceModule({ onBind() {} });

    strictEqual(typeof mod.onBind, 'function');
    strictEqual(mod.onLoad, undefined);
    strictEqual(mod.onRun, undefined);
  });
});
