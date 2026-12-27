import {
  deepStrictEqual,
  notStrictEqual,
  rejects,
  strictEqual,
} from 'node:assert';
import * as core from './index.ts';
import { calls } from './test-fixtures/recorder.ts';

declare module './types.ts' {
  interface ServiceRegistry {
    value?: string;
  }
}

const empty = `${import.meta.dirname}/test-fixtures/empty`;
const override = `${import.meta.dirname}/test-fixtures/override`;

describe('index', () => {
  afterEach(async () => {
    await core.shutdown();
    calls.splice(0);
  });

  it('does not export config object', () => {
    strictEqual('config' in core, false);
  });

  it('exports setLogger but not getLogger', () => {
    strictEqual('getLogger' in core, false);
    strictEqual(typeof core.setLogger, 'function');
  });

  it('exports ServiceModule class', () => {
    strictEqual(typeof core.ServiceModule, 'function');
  });

  it('exports module loader function', () => {
    strictEqual(typeof core.load, 'function');
  });

  it('exports shutdown function', () => {
    strictEqual(typeof core.shutdown, 'function');
  });

  it('loads modules', async () => {
    const sr = await core.load({ dir: empty });

    strictEqual(typeof sr.config.core.shutdown.shutdownDelay, 'number');
    strictEqual(typeof sr.config.core.shutdown.shutdownTimeout, 'number');
    strictEqual(typeof sr.core.log.info, 'function');
    strictEqual(typeof sr.core.loops.add, 'function');
    strictEqual(typeof sr.core.loops.get, 'function');
    strictEqual(typeof sr.core.loops.remove, 'function');
    strictEqual(typeof sr.core.loops.removeAll, 'function');
    strictEqual(typeof sr.core.shutdown.add, 'function');
    strictEqual(typeof sr.core.shutdown.exit, 'function');
    strictEqual(typeof sr.core.shutdown.run, 'function');
    strictEqual(typeof sr.core.timing.makeTimer, 'function');
    strictEqual(typeof sr.core.timing.makeTimerNs, 'function');
  });

  it('loads core and extra modules from a list of directories', async () => {
    const sr = await core.load({ dir: [empty, override] });

    strictEqual(sr.value, 'bound');
    strictEqual(typeof sr.config.core.shutdown.shutdownDelay, 'number');
  });

  it('loads core modules once and attaches them to every registry', async () => {
    const sr1 = await core.load({ dir: empty });
    const sr2 = await core.load({ dir: empty });

    notStrictEqual(sr1, sr2);
    strictEqual(sr1.core, sr2.core);
  });

  it('calls afterBind with the registry after onBind and before onLoad', async () => {
    let bound: string | undefined;
    const sr = await core.load({
      dir: override,
      async afterBind(sr) {
        await Promise.resolve();
        bound = sr.value;
        sr.value = 'replaced';
      },
    });

    strictEqual(bound, 'bound');
    strictEqual(sr.value, 'replaced');
    deepStrictEqual(calls, ['load:replaced']);
  });

  it('rejects when afterBind throws, without running onLoad', async () => {
    await rejects(
      core.load({
        dir: override,
        afterBind() {
          throw new Error('afterBind failed');
        },
      }),
      /afterBind failed/,
    );

    deepStrictEqual(calls, []);
  });

  it('loads core modules again after shutdown', async () => {
    const sr1 = await core.load({ dir: empty });
    await core.shutdown();
    const sr2 = await core.load({ dir: empty });

    notStrictEqual(sr1.core, sr2.core);
  });

  it('shares one core between load calls that overlap, and leaves no handler behind', async () => {
    const count = () =>
      ['SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection'].map(
        (event) => process.listenerCount(event),
      );
    const listeners = count();

    const [sr1, sr2] = await Promise.all([
      core.load({ dir: empty }),
      core.load({ dir: empty }),
    ]);

    strictEqual(sr1.core, sr2.core);
    deepStrictEqual(
      count(),
      listeners.map((n) => n + 1),
    );

    await core.shutdown();

    deepStrictEqual(count(), listeners);
  });

  it('rejects when a module adds an action under an ID the core uses in that phase', async () => {
    const errors: Record<string, unknown>[] = [];

    core.setLogger({ error: (params) => errors.push(params) });
    await rejects(
      core.load({ dir: `${import.meta.dirname}/test-fixtures/core-id` }),
      { message: 'Module loading failed' },
    );
    core.setLogger();

    deepStrictEqual(
      errors.map((e) => (e.error as Error).message),
      ['Duplicate shutdown action ID: core::process-handlers (onLoad)'],
    );
  });

  it('stops a loop that was added during shutdown', async () => {
    const sr = await core.load({ dir: empty });

    sr.core.shutdown.add('late', () => {
      sr.core.loops.add('late', 1000, () => {});
    });
    await core.shutdown();

    strictEqual(sr.core.loops.get('late'), undefined);
  });

  it('rejects while a shutdown is in progress', async () => {
    await core.load({ dir: empty });

    const stopping = core.shutdown();

    await rejects(core.load({ dir: empty }), {
      message: 'load() was called while shutdown is in progress',
    });
    await stopping;

    strictEqual(typeof (await core.load({ dir: empty })).core, 'object');
  });

  it('rejects without an options object', async () => {
    const load = core.load as unknown as (options?: unknown) => Promise<void>;

    await rejects(load(), { message: 'load() takes an options object' });
    await rejects(load(null), { message: 'load() takes an options object' });
    await rejects(load(empty), { message: 'load() takes an options object' });
  });

  it('rejects without a directory', async () => {
    const load = core.load as unknown as (options: object) => Promise<void>;

    await rejects(load({}), { message: 'A module directory is required' });
    await rejects(core.load({ dir: '' }), {
      message: 'A module directory is required',
    });
    await rejects(core.load({ dir: [] }), {
      message: 'A module directory is required',
    });
  });

  it('rejects an empty string in a directory list', async () => {
    await rejects(core.load({ dir: [''] }), {
      message: 'Module directory must be absolute: ""',
    });
  });

  it('throws on a relative directory', async () => {
    await rejects(core.load({ dir: './modules' }), {
      message: 'Module directory must be absolute: "./modules"',
    });
  });

  it('throws on a directory that is a file', async () => {
    const path = `${override}/mod.ts`;

    await rejects(core.load({ dir: path }), {
      message: `Not a directory: "${path}"`,
    });
    deepStrictEqual(calls, []);
  });
});
