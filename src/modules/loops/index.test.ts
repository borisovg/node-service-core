import { notStrictEqual, rejects, strictEqual, throws } from 'node:assert';
import { type ServiceRegistry, setLogger, shutdown } from '../../index.ts';
import { loadModules } from '../../modules.ts';
import { setStep } from '../../step.ts';
import { getConfig } from '../config.ts';
import { add as addAction } from '../shutdown.ts';

describe('modules/loops', () => {
  const sr = { core: {} } as ServiceRegistry;

  beforeEach(async () => {
    await loadModules(sr, import.meta.dirname, ['index.ts']);
  });

  afterEach(async () => shutdown());

  it('adds a loop and returns loop object', () =>
    new Promise<void>((done) => {
      let i = 0;

      const loop = sr.core.loops.add('test', 5, () => {
        if (i++ === 3) {
          done();
        }
      });

      strictEqual(loop.id, 'test');
    }));

  it('runs multiple loops concurrently', () =>
    new Promise<void>((done) => {
      let i = 0;
      let j = 0;
      let k = 0;

      sr.core.loops.add('test-1', 3, () => {
        i++;
      });
      sr.core.loops.add('test-2', 4, () => {
        j++;
      });
      sr.core.loops.add('test-3', 5, () => {
        k++;
      });

      (function loop() {
        if (i < 3 || j < 3 || k < 3) {
          setTimeout(loop, 2);
          return;
        }

        done();
      })();
    }));

  it('throws when a loop is added before onRun', () => {
    for (const phase of ['onBind', 'afterBind', 'onLoad']) {
      setStep(phase);

      throws(() => sr.core.loops.add('test', 5, () => {}), {
        message: `Loop "test" cannot be added in ${phase} - add loops from onRun onwards`,
      });
    }

    setStep('onRun');
    strictEqual(sr.core.loops.add('test', 1000, () => {}).id, 'test');
  });

  it('lets an error thrown by a scheduled run crash the process', async () => {
    const error = new Error('loop failed');
    const crash = new Promise((resolve) => {
      process.once('unhandledRejection', resolve);
    });

    let runs = 0;
    const loop = sr.core.loops.add('test', 1000, () => {
      if (++runs === 1) {
        throw error;
      }
    });

    strictEqual(await crash, error);

    await loop.stop();
    loop.start();
    await new Promise((resolve) => setImmediate(resolve));

    strictEqual(runs, 2);
  });

  it('waits for a run in progress when stopping, removing and shutting down', async () => {
    const waits = [
      () => sr.core.loops.get('test')?.stop(),
      () => sr.core.loops.remove('test'),
      () => shutdown(),
    ];

    for (const wait of waits) {
      let isFinished = false;

      sr.core.loops.add('test', 1000, async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        isFinished = true;
      });
      await wait();

      strictEqual(isFinished, true);
      await sr.core.loops.remove('test');
    }
  });

  it('throws error when adding a loop with an ID of an existing loop', () => {
    sr.core.loops.add('test', 5, () => {});
    throws(
      () => sr.core.loops.add('test', 3, () => {}),
      /Duplicate loop ID: test/,
    );
  });

  it('does not throw when removing non-existent loop', () => {
    sr.core.loops.remove('foo');
  });

  it('does not throw when starting an already started loop', () => {
    const loop = sr.core.loops.add('test', 5, () => {});
    loop.start();
  });

  it('keeps one schedule when started again while waiting for the next run', async () => {
    vi.useFakeTimers();

    try {
      let runs = 0;
      const loop = sr.core.loops.add('test', 1000, () => {
        runs++;
      });

      await vi.advanceTimersByTimeAsync(0);
      loop.start();
      await vi.advanceTimersByTimeAsync(2000);

      strictEqual(runs, 3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('exposes a method to stop and manually tick the loop', () =>
    new Promise<void>((done) => {
      let i = 0;
      const loop = sr.core.loops.add('test', 1, () => {
        i++;
      });

      loop.stop();

      setTimeout(() => {
        strictEqual(i, 1);
        loop.tick();
        loop.tick();
        strictEqual(i, 3);

        setTimeout(() => {
          strictEqual(i, 3);
          done();
        }, 5);
      }, 5);
    }));

  it('stops every loop, keeping them registered', async () => {
    let i = 0;
    let j = 0;

    sr.core.loops.add('test-1', 1, () => {
      i++;
    });
    sr.core.loops.add('test-2', 1, () => {
      j++;
    });

    await sr.core.loops.stopAll();
    i = 0;
    j = 0;

    await new Promise((resolve) => setTimeout(resolve, 5));

    strictEqual(i, 0);
    strictEqual(j, 0);
    strictEqual(sr.core.loops.get('test-1')?.id, 'test-1');
    strictEqual(sr.core.loops.get('test-2')?.id, 'test-2');
  });

  it('returns a promise when removing an unknown loop', async () => {
    setLogger({});
    const result = sr.core.loops.remove('unknown');
    setLogger();

    strictEqual(result instanceof Promise, true);
    strictEqual(await result, undefined);
  });

  it('keeps one schedule and no overlapping runs when restarted during a run', async () => {
    let runs = 0;
    let active = 0;
    let overlap = false;

    const loop = sr.core.loops.add('test', 5, async () => {
      runs++;
      active++;
      overlap ||= active > 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      active--;
    });

    void loop.stop();
    loop.start();
    void loop.stop();
    loop.start();

    while (runs < 2) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    await loop.stop();
    await new Promise((resolve) => setTimeout(resolve, 40));

    strictEqual(overlap, false);
    strictEqual(runs, 2);
  });

  it('keeps one schedule when started straight after an awaited stop', async () => {
    let runs = 0;

    const loop = sr.core.loops.add('test', 30, async () => {
      runs++;
      await new Promise((resolve) => setTimeout(resolve, 5));
    });

    await loop.stop();
    loop.start();
    await new Promise((resolve) => setTimeout(resolve, 10));
    await loop.stop();
    await new Promise((resolve) => setTimeout(resolve, 60));

    strictEqual(runs, 2);
  });

  it('starts the first run once add has returned, so the function can use the loop', async () => {
    let runs = 0;

    const loop = sr.core.loops.add('test', 1, () => {
      runs++;
      void loop.stop();
    });

    strictEqual(runs, 0);

    await new Promise((resolve) => setTimeout(resolve, 10));

    strictEqual(runs, 1);
  });

  it('counts a run as in progress before its function first waits', async () => {
    let runs = 0;
    let finished = 0;

    const loop = sr.core.loops.add('test', 5, async () => {
      runs++;

      if (runs === 1) {
        void sr.core.loops.get('test')?.stop();
        sr.core.loops.get('test')?.start();
      }

      await new Promise((resolve) => setTimeout(resolve, 10));
      finished++;
    });

    await new Promise((resolve) => setImmediate(resolve));
    await loop.stop();

    strictEqual(finished, 1);

    await new Promise((resolve) => setTimeout(resolve, 30));

    strictEqual(runs, 1);
  });

  it('waits for a run started with tick when stopping', async () => {
    let finished = 0;

    const loop = sr.core.loops.add('test', 1000, async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      finished++;
    });

    await loop.stop();
    void loop.tick();
    await loop.stop();

    strictEqual(finished, 2);
  });

  it('lets the function wait for its own loop to stop', async () => {
    let runs = 0;
    let finished = 0;

    sr.core.loops.add('test', 1, async () => {
      runs++;
      await sr.core.loops.get('test')?.stop();
      finished++;
    });

    await new Promise((resolve) => setTimeout(resolve, 20));

    strictEqual(runs, 1);
    strictEqual(finished, 1);
  });

  it('lets the function wait for its own loop to be removed', async () => {
    let finished = 0;

    const loop = sr.core.loops.add('test', 1000, async () => {
      await sr.core.loops.remove('test');
      finished++;
    });

    await loop.stop();

    strictEqual(finished, 1);
    strictEqual(sr.core.loops.get('test'), undefined);
  });

  it('waits for the other runs when the function stops its own loop', async () => {
    let other = false;
    let seen: boolean | undefined;

    const loop = sr.core.loops.add('test', 1000, async () => {
      if (seen === undefined) {
        seen = false;
        await new Promise((resolve) => setTimeout(resolve, 10));
        other = true;
      } else {
        await sr.core.loops.get('test')?.stop();
        seen = other;
      }
    });

    await loop.tick();
    await loop.stop();

    strictEqual(seen, true);
  });

  it('waits at shutdown for the run that started it', async () => {
    let finished = false;

    sr.core.loops.add('test', 1000, async () => {
      void shutdown();
      await new Promise((resolve) => setTimeout(resolve, 10));
      finished = true;
    });

    await shutdown();

    strictEqual(finished, true);
  });

  it('runs an action added while shutdown stops the loops for the last time', async () => {
    const late = vi.fn();

    addAction('TEST', () => {
      sr.core.loops.add('late', 1000, async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        addAction('LATE', late);
      });
    });

    await shutdown();

    strictEqual(late.mock.calls.length, 1);
  });

  it('rejects a tick with the error of the function, and leaves the loop usable', async () => {
    let isFailing = false;
    let runs = 0;

    const loop = sr.core.loops.add('test', 1000, () => {
      runs++;

      if (isFailing) {
        throw new Error('boom');
      }
    });

    await loop.stop();
    isFailing = true;
    await rejects(loop.tick(), { message: 'boom' });
    isFailing = false;
    await loop.tick();

    strictEqual(runs, 3);
  });

  it('ends a loop for good and keeps it registered', async () => {
    const loop = sr.core.loops.add('test', 1000, () => {});

    await loop.end();

    strictEqual(sr.core.loops.get('test'), loop);
    throws(() => loop.start(), { message: 'Loop "test" has ended' });
    throws(() => sr.core.loops.add('test', 1000, () => {}), {
      message: 'Duplicate loop ID: test',
    });
  });

  it('moves on at shutdown when a run outlasts shutdownActionTimeout', async () => {
    vi.spyOn(
      getConfig().core.shutdown,
      'shutdownActionTimeout',
      'get',
    ).mockReturnValue(10);
    const errors: Record<string, unknown>[] = [];
    let finished = false;

    sr.core.loops.add('test', 1000, async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      finished = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    setLogger({ error: (params) => errors.push(params) });
    await shutdown();
    setLogger();

    strictEqual(finished, false);
    strictEqual(
      errors.some(
        (e) =>
          e.id === 'core::loops' &&
          e.message === 'timeout running shutdown action',
      ),
      true,
    );

    await vi.waitFor(() => strictEqual(finished, true));
    vi.restoreAllMocks();
  });

  it('waits for the run of a restarted loop when stopping', async () => {
    let started = 0;
    let finished = 0;

    const loop = sr.core.loops.add('test', 1, async () => {
      started++;
      await new Promise((resolve) => setTimeout(resolve, 15));
      finished++;
    });

    void loop.stop();
    loop.start();

    while (started < 2) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    await loop.stop();

    strictEqual(finished, 2);
  });

  it('does not run again when stopped while a restart is waiting for a run', async () => {
    let runs = 0;

    const loop = sr.core.loops.add('test', 1000, async () => {
      runs++;
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    void loop.stop();
    loop.start();
    await loop.stop();
    await new Promise((resolve) => setTimeout(resolve, 20));

    strictEqual(runs, 1);
  });

  it('lets the function remove its loop after the current run', async () => {
    let runs = 0;
    let finished = false;

    sr.core.loops.add('test', 1, async (remove) => {
      if (++runs === 3) {
        remove();
        await new Promise((resolve) => setTimeout(resolve, 2));
        finished = true;
      }
    });

    await vi.waitFor(() => strictEqual(finished, true));
    await new Promise((resolve) => setTimeout(resolve, 5));

    strictEqual(runs, 3);
    strictEqual(sr.core.loops.get('test'), undefined);
  });

  it('lets the function remove its loop on its first run', async () => {
    let runs = 0;

    sr.core.loops.add('test', 1, (remove) => {
      runs++;
      remove();
    });

    await new Promise((resolve) => setTimeout(resolve, 10));

    strictEqual(runs, 1);
    strictEqual(sr.core.loops.get('test'), undefined);
  });

  it('does not remove a newer loop added under the same ID', async () => {
    let removeOld = () => {};

    const old = sr.core.loops.add('test', 1000, (remove) => {
      removeOld = remove;
    });
    await sr.core.loops.remove('test');
    const newer = sr.core.loops.add('test', 1000, () => {});

    removeOld();

    strictEqual(sr.core.loops.get('test'), newer);
    notStrictEqual(old, newer);
  });

  it('throws on tick and start once the loop has removed itself', async () => {
    const loop = sr.core.loops.add('test', 1000, (remove) => {
      remove();
    });
    const message = 'Loop "test" has ended';

    await new Promise((resolve) => setImmediate(resolve));

    await rejects(loop.tick(), { message });
    throws(() => loop.start(), { message });
  });

  it('throws on tick and start once the loop has been removed by ID', async () => {
    const loop = sr.core.loops.add('test', 1000, () => {});
    await sr.core.loops.remove('test');
    const message = 'Loop "test" has ended';

    await rejects(loop.tick(), { message });
    throws(() => loop.start(), { message });
  });

  it('throws on tick once shutdown has removed the loop', async () => {
    const loop = sr.core.loops.add('test', 1000, () => {});
    await shutdown();

    await rejects(loop.tick(), { message: 'Loop "test" has ended' });
  });

  it('returns a loop if it exists', () => {
    sr.core.loops.add('test', 5, () => {});
    strictEqual(sr.core.loops.get('test')?.id, 'test');
    strictEqual(sr.core.loops.get('foo'), undefined);
  });
});
