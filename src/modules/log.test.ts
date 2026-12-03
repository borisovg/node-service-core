import { deepStrictEqual, strictEqual } from 'node:assert';
import { getLogger, setLogger } from '../logger.ts';
import { loadModules } from '../modules.ts';
import type { ServiceRegistry } from '../types.ts';

describe('modules/log', () => {
  const sr = { core: {} } as ServiceRegistry;

  beforeAll(async () => {
    await loadModules(sr, import.meta.dirname, ['log.ts']);
  });

  afterEach(() => setLogger());

  it('adds the logger to the service registry', () => {
    strictEqual(sr.core.log, getLogger());
  });

  it('uses a logger set after loading', () => {
    const logs: Record<string, unknown>[] = [];
    setLogger({ info: (params) => logs.push(params) });

    sr.core.log.info({ message: 'hello' });

    deepStrictEqual(logs, [{ message: 'hello' }]);
  });
});
