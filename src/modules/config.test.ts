import { deepStrictEqual, notStrictEqual, strictEqual } from 'node:assert';
import { load, setLogger, shutdown } from '../index.ts';
import { loadModules } from '../modules.ts';
import { getConfig } from './config.ts';

declare module '../types.ts' {
  interface Config {
    test?: { port: number };
  }
}

const empty = `${import.meta.dirname}/../test-fixtures/empty`;
const defaults = {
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

describe('modules/config', () => {
  afterEach(async () => {
    setLogger();
    await shutdown();
  });

  it('adds config to the service registry', async () => {
    const sr = await loadModules({}, import.meta.dirname, ['config.ts']);

    strictEqual(sr.config, getConfig());
    deepStrictEqual(sr.config, { core: defaults });
  });

  it('adds the same config to every registry of one start', async () => {
    const sr1 = await load({ dir: empty });
    const sr2 = await load({ dir: empty });

    strictEqual(sr1.config, sr2.config);
  });

  it('includes settings added to Config', async () => {
    const sr = await load({
      dir: empty,
      afterBind(sr) {
        sr.config.test = { port: 8000 };
      },
    });

    strictEqual(sr.config.test?.port, 8000);
    expectTypeOf(sr.config).toHaveProperty('test');
    expectTypeOf(sr.config.core.shutdown.shutdownDelay).toBeNumber();
  });

  it('creates config anew on a start after shutdown', async () => {
    const sr1 = await load({
      dir: empty,
      afterBind(sr) {
        sr.config.test = { port: 8000 };
        sr.config.core.shutdown.shutdownTimeout = 1;
      },
    });
    await shutdown();
    const sr2 = await load({ dir: empty });

    notStrictEqual(sr1.config, sr2.config);
    deepStrictEqual(sr2.config, { core: defaults });
    strictEqual(sr1.config.test?.port, 8000);
  });

  it('uses the settings of the current start at shutdown', async () => {
    const errors: Record<string, unknown>[] = [];

    setLogger({ error: (params) => errors.push(params) });
    const sr = await load({
      dir: empty,
      afterBind(sr) {
        sr.config.core.shutdown.shutdownActionTimeout = 10;
      },
    });
    sr.core.shutdown.add(
      'TEST',
      () => new Promise((resolve) => setTimeout(resolve, 30)),
    );
    await shutdown();

    deepStrictEqual(errors, [
      {
        id: 'TEST',
        phase: 'running',
        message: 'timeout running shutdown action',
      },
    ]);
  });
});
