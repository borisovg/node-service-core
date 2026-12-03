import { deepStrictEqual, strictEqual } from 'node:assert';
import { setLogger } from '../logger.ts';
import { loadModules } from '../modules.ts';
import type { ServiceRegistry } from '../types.ts';
import { getConfig } from './config.ts';
import * as shutdown from './shutdown.ts';

describe('modules/process-handlers', () => {
  const errors: Record<string, unknown>[] = [];
  const sr = { core: { shutdown } } as unknown as ServiceRegistry;

  beforeEach(async () => {
    setLogger({ error: (params) => errors.push(params) });
    await loadModules(sr, import.meta.dirname, ['process-handlers.ts']);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    setLogger();
    errors.splice(0);
    await shutdown.run();
  });

  function waitForExit(trigger: () => void, code: number) {
    vi.spyOn(getConfig().core.shutdown, 'shutdownDelay', 'get').mockReturnValue(
      1,
    );
    const exit = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);
    const run = vi.fn();
    shutdown.add('TEST', run);

    trigger();

    return new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        if (!exit.mock.calls.length) return;
        clearInterval(timer);
        strictEqual(run.mock.calls.length, 1);
        strictEqual(exit.mock.calls[0]?.[0], code);
        resolve();
      });
    });
  }

  function crash(reason: unknown) {
    return waitForExit(() => void Promise.reject(reason), 1);
  }

  it('logs an error, shuts down and exits with code 1', async () => {
    const err = Object.assign(new Error('Test error'), { code: 'ETEST' });

    await crash(err);

    deepStrictEqual(errors[0], {
      error: { code: 'ETEST', message: 'Test error', stack: err.stack },
      message: 'crash',
    });
  });

  it('logs values that are not errors', async () => {
    await crash(undefined);
    deepStrictEqual(errors[0], {
      error: { value: undefined },
      message: 'crash',
    });
  });

  it('shuts down and exits with code 0 on SIGINT', async () => {
    await waitForExit(() => process.emit('SIGINT'), 0);
  });

  it('shuts down and exits with code 0 on SIGTERM', async () => {
    await waitForExit(() => process.emit('SIGTERM'), 0);
  });

  it('keeps handling a repeated signal until shutdown removes the handlers', async () => {
    vi.spyOn(getConfig().core.shutdown, 'shutdownDelay', 'get').mockReturnValue(
      1,
    );
    const exit = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);
    const run = vi.fn();
    shutdown.add('TEST', run);
    const listeners = process.listenerCount('SIGINT');

    process.emit('SIGINT');
    process.emit('SIGINT');

    strictEqual(process.listenerCount('SIGINT'), listeners);
    await vi.waitFor(() => strictEqual(exit.mock.calls.length, 1));
    strictEqual(run.mock.calls.length, 1);
    deepStrictEqual(exit.mock.calls, [[0]]);
  });

  it('exits with code 1 when a crash arrives during a shutdown started by a signal', async () => {
    vi.spyOn(getConfig().core.shutdown, 'shutdownDelay', 'get').mockReturnValue(
      1,
    );
    const exit = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);
    shutdown.add(
      'TEST',
      () => new Promise((resolve) => setTimeout(resolve, 10)),
    );

    process.emit('SIGTERM');
    void Promise.reject(new Error('crash during shutdown'));

    await vi.waitFor(() => strictEqual(exit.mock.calls.length, 1));
    deepStrictEqual(exit.mock.calls, [[1]]);
    strictEqual(errors[0]?.message, 'crash');
  });

  it('keeps exit code 1 when a signal arrives during a shutdown started by a crash', async () => {
    vi.spyOn(getConfig().core.shutdown, 'shutdownDelay', 'get').mockReturnValue(
      1,
    );
    const exit = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as typeof process.exit);
    shutdown.add(
      'TEST',
      () => new Promise((resolve) => setTimeout(resolve, 10)),
    );

    process.emit('uncaughtException', new Error('crash'));
    process.emit('SIGTERM');

    await vi.waitFor(() => strictEqual(exit.mock.calls.length, 1));
    deepStrictEqual(exit.mock.calls, [[1]]);
  });
});
