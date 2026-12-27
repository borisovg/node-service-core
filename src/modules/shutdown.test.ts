import { deepStrictEqual, strictEqual, throws } from 'node:assert';
import { load, type ServiceRegistry, setLogger, shutdown } from '../index.ts';
import { loadModules } from '../modules.ts';
import { setStep } from '../step.ts';
import { getConfig } from './config.ts';

describe('modules/shutdown', () => {
  const sr = { core: {} } as ServiceRegistry;

  beforeAll(async () => {
    await loadModules(sr, import.meta.dirname, ['shutdown.ts']);
  });

  afterEach(async () => {
    await sr.core.shutdown.run();
    vi.restoreAllMocks();
  });

  it('throws an error on duplicate ID', () => {
    const fn = () => Promise.resolve();

    sr.core.shutdown.add('TEST', fn);

    throws(() => sr.core.shutdown.add('TEST', fn), {
      message: 'Duplicate shutdown action ID: TEST (running)',
    });
  });

  it('timeout for tasks', async () => {
    vi.spyOn(
      getConfig().core.shutdown,
      'shutdownActionTimeout',
      'get',
    ).mockReturnValue(10);

    const errors: Record<string, unknown>[] = [];
    setLogger({ error: (params) => errors.push(params) });

    sr.core.shutdown.add(
      'TEST',
      () => new Promise((resolve) => setTimeout(resolve, 20)),
    );

    await sr.core.shutdown.run();
    setLogger();

    deepStrictEqual(errors, [
      {
        id: 'TEST',
        phase: 'running',
        message: 'timeout running shutdown action',
      },
    ]);
  });

  it('does not run an action again after it timed out', async () => {
    vi.spyOn(
      getConfig().core.shutdown,
      'shutdownActionTimeout',
      'get',
    ).mockReturnValue(10);
    setLogger({});
    let calls = 0;
    let finish = () => {};

    sr.core.shutdown.add('TEST', () => {
      calls++;
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });

    await sr.core.shutdown.run();
    await sr.core.shutdown.run();
    setLogger();

    strictEqual(calls, 1);
    sr.core.shutdown.add('TEST', () => {});
    finish();
  });

  it('logs a message if action fails and continues', async () => {
    const results: number[] = [];
    const errors: Record<string, unknown>[] = [];
    const error = new Error('Test Error');
    setLogger({ error: (params) => errors.push(params) });

    sr.core.shutdown.add('TEST-1', async () => {
      results.push(1);
      throw error;
    });

    sr.core.shutdown.add('TEST-2', async () => {
      results.push(2);
    });

    await sr.core.shutdown.run();
    setLogger();

    deepStrictEqual(results, [1, 2]);
    deepStrictEqual(errors, [
      {
        error: { code: undefined, message: 'Test Error', stack: error.stack },
        id: 'TEST-1',
        phase: 'running',
        message: 'error running shutdown action',
      },
    ]);
  });

  it('logs a message if action throws synchronously and continues', async () => {
    const results: number[] = [];
    const errors: Record<string, unknown>[] = [];
    const error = new Error('Test Error');
    setLogger({ error: (params) => errors.push(params) });

    sr.core.shutdown.add('TEST-1', () => {
      results.push(1);
      throw error;
    });

    sr.core.shutdown.add('TEST-2', () => {
      results.push(2);
    });

    await sr.core.shutdown.run();
    setLogger();

    deepStrictEqual(results, [1, 2]);
    deepStrictEqual(errors, [
      {
        error: { code: undefined, message: 'Test Error', stack: error.stack },
        id: 'TEST-1',
        phase: 'running',
        message: 'error running shutdown action',
      },
    ]);

    sr.core.shutdown.add('TEST-1', () => {});
  });

  it('stops loops first and removes crash handlers last', async () => {
    const core = await load({
      dir: `${import.meta.dirname}/../test-fixtures/empty`,
    });
    let ticks = 0;
    let seen: { loop: unknown; handlers: number } | undefined;

    core.core.loops.add('TEST-LOOP', 1, () => {
      ticks++;
    });

    sr.core.shutdown.add('TEST', () => {
      seen = {
        loop: core.core.loops.get('TEST-LOOP'),
        handlers: process.listenerCount('SIGTERM'),
      };
    });

    const handlers = process.listenerCount('SIGTERM');
    await sr.core.shutdown.run();

    deepStrictEqual(seen, { loop: undefined, handlers });
    strictEqual(process.listenerCount('SIGTERM'), handlers - 1);
    strictEqual(ticks > 0, true);
  });

  it('shares one run between overlapping calls', async () => {
    let calls = 0;

    sr.core.shutdown.add('TEST', async () => {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 5));
    });

    const first = sr.core.shutdown.run();
    const second = sr.core.shutdown.run();

    strictEqual(first, second);
    await Promise.all([first, second]);
    strictEqual(calls, 1);
  });

  it('exit runs shutdown, waits for shutdownDelay and exits with the given code', async () => {
    vi.spyOn(getConfig().core.shutdown, 'shutdownDelay', 'get').mockReturnValue(
      20,
    );
    const spy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);
    const action = vi.fn();

    sr.core.shutdown.add('TEST', action);
    strictEqual(sr.core.shutdown.exit(3), undefined);
    await sr.core.shutdown.run();

    strictEqual(action.mock.calls.length, 1);
    deepStrictEqual(spy.mock.calls, []);
    await vi.waitFor(() => deepStrictEqual(spy.mock.calls, [[3]]));
  });

  it('exit uses code 0 by default', async () => {
    vi.spyOn(getConfig().core.shutdown, 'shutdownDelay', 'get').mockReturnValue(
      1,
    );
    const spy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);

    sr.core.shutdown.exit();

    await vi.waitFor(() => deepStrictEqual(spy.mock.calls, [[0]]));
  });

  it('exits with code 1 when a shutdown action throws', async () => {
    vi.spyOn(getConfig().core.shutdown, 'shutdownDelay', 'get').mockReturnValue(
      1,
    );
    const spy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);
    setLogger({});

    sr.core.shutdown.add('TEST', () => {
      throw new Error('close failed');
    });
    sr.core.shutdown.exit();

    await vi.waitFor(() => deepStrictEqual(spy.mock.calls, [[1]]));
    setLogger();
  });

  it('exits with code 1 when a shutdown action times out', async () => {
    vi.spyOn(getConfig().core.shutdown, 'shutdownDelay', 'get').mockReturnValue(
      1,
    );
    const spy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);
    setLogger({});

    vi.spyOn(
      getConfig().core.shutdown,
      'shutdownActionTimeout',
      'get',
    ).mockReturnValue(5);
    sr.core.shutdown.add(
      'TEST',
      () => new Promise((resolve) => setTimeout(resolve, 20)),
    );
    sr.core.shutdown.exit();

    await vi.waitFor(() => deepStrictEqual(spy.mock.calls, [[1]]));
    setLogger();
  });

  it('exits with code 1 when the whole shutdown times out', async () => {
    vi.spyOn(getConfig().core.shutdown, 'shutdownDelay', 'get').mockReturnValue(
      1,
    );
    const spy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);
    setLogger({});

    vi.spyOn(
      getConfig().core.shutdown,
      'shutdownTimeout',
      'get',
    ).mockReturnValue(5);
    sr.core.shutdown.add(
      'TEST',
      () => new Promise((resolve) => setTimeout(resolve, 20)),
    );
    sr.core.shutdown.exit();

    await vi.waitFor(() => deepStrictEqual(spy.mock.calls, [[1]]));
    setLogger();
  });

  it('exits with code 0 again after an earlier shutdown was incomplete', async () => {
    vi.spyOn(getConfig().core.shutdown, 'shutdownDelay', 'get').mockReturnValue(
      1,
    );
    const spy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);
    setLogger({});

    sr.core.shutdown.add('TEST', () => {
      throw new Error('close failed');
    });
    await sr.core.shutdown.run();
    setLogger();
    sr.core.shutdown.exit();

    await vi.waitFor(() => deepStrictEqual(spy.mock.calls, [[0]]));
  });

  it('shutdown(true) runs shutdown and exits with code 0', async () => {
    vi.spyOn(getConfig().core.shutdown, 'shutdownDelay', 'get').mockReturnValue(
      1,
    );
    const spy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);
    const action = vi.fn();

    sr.core.shutdown.add('TEST', action);
    await shutdown(true);

    strictEqual(action.mock.calls.length, 1);
    await vi.waitFor(() => deepStrictEqual(spy.mock.calls, [[0]]));
  });

  it('shutdown() does not exit unless given true', async () => {
    const spy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);
    const action = vi.fn();
    const loose = shutdown as (exitProcess?: unknown) => Promise<void>;

    sr.core.shutdown.add('TEST', action);
    await shutdown();
    await loose({});
    await new Promise((resolve) =>
      setTimeout(resolve, getConfig().core.shutdown.shutdownDelay + 10),
    );

    strictEqual(action.mock.calls.length, 1);
    deepStrictEqual(spy.mock.calls, []);
  });

  it('runs an action added during shutdown in the same shutdown', async () => {
    const late = vi.fn();

    sr.core.shutdown.add('TEST', () => {
      sr.core.shutdown.add('LATE', late);
    });
    await sr.core.shutdown.run();

    strictEqual(late.mock.calls.length, 1);

    await sr.core.shutdown.run();

    strictEqual(late.mock.calls.length, 1);
  });

  it('lets the same ID be used once in each phase', () => {
    const fn = () => {};

    setStep('onLoad');
    sr.core.shutdown.add('TEST', fn);
    setStep('onRun');
    sr.core.shutdown.add('TEST', fn);

    throws(() => sr.core.shutdown.add('TEST', fn), {
      message: 'Duplicate shutdown action ID: TEST (onRun)',
    });
  });

  it('stops waiting when the whole shutdown takes longer than shutdownTimeout', async () => {
    vi.spyOn(
      getConfig().core.shutdown,
      'shutdownTimeout',
      'get',
    ).mockReturnValue(10);
    const errors: Record<string, unknown>[] = [];
    const early = vi.fn();
    setLogger({ error: (params) => errors.push(params) });

    setStep('onLoad');
    sr.core.shutdown.add('EARLY', early);
    setStep('onRun');
    sr.core.shutdown.add(
      'HANGS',
      () => new Promise((resolve) => setTimeout(resolve, 40)),
    );

    await sr.core.shutdown.run();
    setLogger();

    deepStrictEqual(errors, [
      {
        ids: ['HANGS (onRun)', 'EARLY (onLoad)'],
        message: 'shutdown timed out',
      },
    ]);

    await new Promise((resolve) => setTimeout(resolve, 50));
    await sr.core.shutdown.run();

    strictEqual(early.mock.calls.length, 0);
  });

  it('leaves later actions alone once a timed-out shutdown has returned', async () => {
    vi.spyOn(
      getConfig().core.shutdown,
      'shutdownTimeout',
      'get',
    ).mockReturnValue(10);
    const next = vi.fn();
    setLogger({});

    sr.core.shutdown.add(
      'SLOW',
      () => new Promise((resolve) => setTimeout(resolve, 40)),
    );

    await sr.core.shutdown.run();
    setLogger();
    sr.core.shutdown.add('NEXT', next);
    await new Promise((resolve) => setTimeout(resolve, 60));

    strictEqual(next.mock.calls.length, 0);
  });

  it('leaves loops added after a timed-out shutdown has returned', async () => {
    const other = { core: {} } as ServiceRegistry;
    await loadModules(other, `${import.meta.dirname}/loops`, ['index.ts']);
    vi.spyOn(
      getConfig().core.shutdown,
      'shutdownTimeout',
      'get',
    ).mockReturnValue(10);
    let finish = () => {};
    setLogger({});

    sr.core.shutdown.add(
      'SLOW',
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );

    await sr.core.shutdown.run();
    setLogger();
    const loop = other.core.loops.add('after', 1000, () => {});
    finish();
    await new Promise((resolve) => setImmediate(resolve));

    strictEqual(other.core.loops.get('after'), loop);
    await other.core.loops.remove('after');
  });

  it('does not exit the process', async () => {
    const spy = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);

    await sr.core.shutdown.run();
    await new Promise((resolve) =>
      setTimeout(resolve, getConfig().core.shutdown.shutdownDelay + 10),
    );

    deepStrictEqual(spy.mock.calls, []);
  });
});
