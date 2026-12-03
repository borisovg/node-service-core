import type { Hooks } from './types.ts';

const brand: unique symbol = Symbol.for('@borisovg/service-core:ServiceModule');

export class ServiceModule {
  readonly [brand] = true;
  readonly onBind?: NonNullable<Hooks['onBind']>;
  readonly onLoad?: NonNullable<Hooks['onLoad']>;
  readonly onRun?: NonNullable<Hooks['onRun']>;

  constructor(hooks: Hooks) {
    if (hooks.onBind) {
      this.onBind = hooks.onBind;
    }

    if (hooks.onLoad) {
      this.onLoad = hooks.onLoad;
    }

    if (hooks.onRun) {
      this.onRun = hooks.onRun;
    }
  }
}

export function isServiceModule(value: unknown) {
  return typeof value === 'object' && value !== null && brand in value;
}
