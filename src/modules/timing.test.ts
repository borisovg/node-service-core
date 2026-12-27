import { strictEqual } from 'node:assert';
import type { ServiceRegistry } from '../index.ts';
import { loadModules } from '../modules.ts';

describe('modules/timing', () => {
  const sr = { core: {} } as ServiceRegistry;

  beforeAll(async () => {
    await loadModules(sr, import.meta.dirname, ['timing.ts']);
  });

  it('makeTimer returns function that returns diff in milliseconds', () => {
    const t1 = Date.now();
    const t2 = t1 + 10;

    vi.spyOn(Date, 'now').mockReturnValueOnce(t1).mockReturnValueOnce(t2);

    strictEqual(sr.core.timing.makeTimer()(), 10);
  });

  it('makeTimerNs returns function that returns diff in nanoseconds', () => {
    const t1 = process.hrtime.bigint();
    const t2 = t1 + 100n;

    vi.spyOn(process.hrtime, 'bigint')
      .mockReturnValueOnce(t1)
      .mockReturnValueOnce(t2);

    strictEqual(sr.core.timing.makeTimerNs()(), 100);
  });
});
