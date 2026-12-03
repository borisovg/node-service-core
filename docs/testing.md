# Testing

The service registry is an alternative to explicit dependency injection that achieves the same objective - code whose dependencies can be replaced in tests.
Instead of passing each dependency in through constructors or factory functions, modules look services up on the registry when they use them, so there is no wiring to maintain.
That makes the registry the seam for testing: start the service with its real modules, then replace individual services on the registry where a test needs to.
There is no need to mock imports.

## Strategy

Test the service mainly with integration tests through its API handlers - e.g. HTTP requests or queue messages - with the whole service started, as in production. This is why most of the examples below load every module rather than the one under test: each test covers the full path through the modules and the wiring between them.

Unit tests are supplementary - use them for edge cases that are awkward to reach through the API, to complete the coverage. For those, load the one module under test - see [Loading a single module](#loading-a-single-module) - or test its class directly.

Leading with integration tests also flushes out unused code: code that no handler reaches shows up as uncovered, whereas a unit test written for it would keep it looking covered.
And when code is hard to test through the API, that is usually a signal that it should be refactored.

The examples use [Vitest](https://vitest.dev) and the `hello` service from the [README](../README.md). The examples of stubbing a database use the `db` service of the stack in [Building stack packages](stack-packages.md) - for those, `start.ts` lists the stack in `plugins`, as shown there, and the `db` service is assumed to have `connect()` and `insert()` methods.

## Make the service startable from tests

Export a function that loads the modules, and call it from a separate entry file:

```ts
// src/start.ts
import { load, type LoadOptions } from '@borisovg/service-core';

export function start(options: Partial<LoadOptions> = {}) {
  return load({ dir: `${import.meta.dirname}/modules`, ...options });
}
```

```ts
// src/index.ts
import { setLogger } from '@borisovg/service-core';
import { pino } from 'pino';
import { start } from './start.ts';

setLogger(pino({ messageKey: 'message' }));
await start();
```

Settings such as `sr.config.hello` are added by the service's config module, so tests get them too. With a stack that sets the logger, leave `setLogger()` out of `index.ts` - see [Building stack packages](stack-packages.md#things-to-look-after).
Keep both files outside the `modules` directory - every `.js`, `.mjs`, `.ts` and `.mts` file in it is imported by the loader, except test and declaration files - see [Loading](modules.md#loading).
The `options` parameter is for tests: what a test passes replaces the service's own options - see [Stubbing services before they start](#stubbing-services-before-they-start) and [Loading a single module](#loading-a-single-module).

## Start the service once per test file

```ts
// src/modules/hello.test.ts
import { type ServiceRegistry, shutdown } from '@borisovg/service-core';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { start } from '../start.ts';

let sr: ServiceRegistry;

beforeAll(async () => {
  sr = await start();
});

afterEach(() => vi.restoreAllMocks());

afterAll(() => shutdown());

it('greets with a log message', () => {
  const info = vi.spyOn(sr.core.log, 'info');

  sr.hello.greet('Ann');

  expect(info).toHaveBeenCalledWith({ message: 'Hello Ann!' });
});

it('greets the world from a loop', async () => {
  const greet = vi.spyOn(sr.hello, 'greet');

  await sr.core.loops.get('hello')?.tick();

  expect(greet).toHaveBeenCalledWith('World');
});
```

- **Start once, in `beforeAll`.** The tests then run against the same wiring as production.
- **Stub services on the registry** in each test - for example a database collection or a client for another API - with an implementation, e.g. `vi.spyOn(sr.db, 'insert').mockResolvedValue(result)`, so tests do not need real external systems. A spy without an implementation still calls the original.
- **Restore stubs after each test.** Every test in the file uses the same running service, so a stub left in place leaks into the next test.
- **Always shut down in `afterAll`**, also when the start rejected. Loading starts loops and installs signal and crash handlers on the test process; shutdown stops and removes them, so the test runner can exit. While the service is started, an uncaught error anywhere in the test file is a crash that exits the test process.
- **Shut down before starting again** in the same test file. Without it the second start shares the first one's core features and settings, and rejects when modules add their shutdown actions again under the same IDs. Await the shutdown first: starting while it is still in progress rejects.
- **Reach the running service through the registry**, not through imports of its module files - a test runner may load those separately from the copies the service uses.

Start-up that reaches real systems, settings and loops are covered in the sections below.
Test files inside the `modules` directory are not loaded as modules - files whose names contain `.test.`, `.spec.` or `.d.` are skipped.

## What to reset

Nothing is reset automatically between tests, and `shutdown()` resets only what the framework started:

| State | Reset by |
| --- | --- |
| Stubs and spies, including those made in `afterBind` | `vi.restoreAllMocks()` after each test |
| Loops, shutdown actions, signal and crash handlers | `shutdown()` |
| Services on the registry | starting again after `shutdown()` - `onBind` creates them anew on a new registry |
| Settings on `sr.config` | starting again after `shutdown()` - every start creates them anew, the framework's own included, so change them in `afterBind` on every start |
| The logger set with `setLogger()` | nothing - it outlives shutdown, so call `setLogger()` to go back to the default |
| Variables at the top level of module files | nothing - module files are imported once, so keep state in the services `onBind` creates |

## Stubbing services before they start

To keep a test away from a real database or other external system, pass an `afterBind` function in `start()`'s options.
It is called with the registry once every `onBind` hook has completed and before any `onLoad` hook runs, so the services exist but nothing has connected yet:

```ts
beforeAll(async () => {
  sr = await start({
    afterBind(sr) {
      vi.spyOn(sr.db, 'connect').mockResolvedValue(undefined);
    },
  });
});
```

So when a stack's module connects in `onLoad` with `sr.db.connect()`, it calls the stub, and nothing real connects.
`afterBind` can stub methods on the real services, as above, or replace a service entirely (`sr.db = new FakeDb()`). Replace the service when later code keeps using the stand-in - a loop's later runs, or a shutdown action - because restoring stubs after each test also removes stubs made in `afterBind`.
Change settings such as URLs and ports in the same function, e.g. `sr.config.db.url = 'mongodb://localhost/my-service-test'`: the config modules have added them by then, and no `onLoad` hook has read them yet.

This relies on services not connecting in their constructors, and on modules looking services up on the registry when they use them.

## Loops

A loop's first run starts as soon as the loop is added - during `onRun`, so before `start()` resolves - and the loop then keeps running on its interval while the tests run.
For full control, stop every loop after starting and run them by hand with `tick()`:

```ts
beforeAll(async () => {
  sr = await start();
  await sr.core.loops.stopAll();
});

it('starts the hello loop', () => {
  expect(sr.core.loops.get('hello')).toBeDefined();
});

it('greets the world from a loop', async () => {
  const greet = vi.spyOn(sr.hello, 'greet');

  await sr.core.loops.get('hello')?.tick();

  expect(greet).toHaveBeenCalledWith('World');
});
```

- **Automatic runs make tests unpredictable.** They add calls to spies, and an error in one is a crash that exits the test process. An error thrown during `tick()` rejects in the test instead, so it can be asserted.
- **`stopAll()` stops every loop, a stack's included**, and waits for runs in progress. Stopped loops stay registered, so `get()` still finds them. A stack module that uses its name as its loop ID has an ID like `my-stack::consumer`.
- **The first run has already started** by the time `start()` resolves. If it must not touch real systems, replace the services it uses in `afterBind`.

## A service that stops itself

A module that calls `sr.core.shutdown.exit()` would exit the test process. The README's service never does that, so this example assumes a module whose job calls it when done. Stub `process.exit` before starting, in `beforeEach`, so that restoring stubs after each test does not remove it for the next one:

```ts
import { type ServiceRegistry, shutdown } from '@borisovg/service-core';
import { afterEach, beforeEach, expect, it, type MockInstance, vi } from 'vitest';
import { start } from '../start.ts';

let sr: ServiceRegistry;
let exit: MockInstance<typeof process.exit>;

beforeEach(async () => {
  exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as typeof process.exit);
  sr = await start();
});

afterEach(async () => {
  await shutdown();
  vi.restoreAllMocks();
});

it('exits when the job is done', async () => {
  await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
});
```

Shutdown really runs, so by the time `process.exit` is called the service has shut down and a test can check what its modules closed. The next test needs a fresh start, which is why this example starts in `beforeEach`.
`process.exit` is called `shutdownDelay` milliseconds after shutdown completes, so a test that triggers the exit has to wait for the stub to be called, as above - if it ends sooner, the stub is restored and the real `process.exit` runs.

## Loading a single module

Not everything makes sense to test through the whole service. `load()`'s `only` option loads just the listed files of the modules directory, under the names they have in the whole service:

```ts
import { type ServiceRegistry, shutdown } from '@borisovg/service-core';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { start } from '../start.ts';

let sr: ServiceRegistry;

beforeAll(async () => {
  sr = await start({
    only: ['hello.ts'],
    afterBind(sr) {
      sr.config.hello = { interval: 1000 };
    },
  });
  await sr.core.loops.stopAll();
});

afterAll(() => shutdown());

it('greets the world from a loop', async () => {
  const greet = vi.spyOn(sr.hello, 'greet');

  await sr.core.loops.get('hello')?.tick();

  expect(greet).toHaveBeenCalledWith('World');
});
```

Entries are relative to the modules directory, and a directory loads every module under it, e.g. `only: ['http/v1']`.
None of the service's other modules is loaded, so supply what the module needs from them in `afterBind`, before its `onLoad` hook runs: the settings a config module would add, as above, and the services other modules would bind (`sr.db = new FakeDb()`). Or list those modules too, e.g. `only: ['config.ts', 'hello.ts']`.
The core modules and the service's plugins are still loaded in full - a module that does not use the plugins can leave them out with `plugins: []`.
Shut down afterwards, as with the whole service.

## Testing a class on its own

Wrapping a module's functionality in a class makes unit testing easier.
A class that receives the registry in its constructor, like the README's `HelloService`, can be tested with a hand-made registry holding only what it uses - no loading and no shared state:

```ts
import type { ServiceRegistry } from '@borisovg/service-core';
import { expect, it, vi } from 'vitest';
import { HelloService } from './hello.ts';

it('greets with a log message', () => {
  const log = { info: vi.fn() };
  const hello = new HelloService({
    core: { log },
  } as unknown as ServiceRegistry);

  hello.greet('Ann');

  expect(log.info).toHaveBeenCalledWith({ message: 'Hello Ann!' });
});
```

## Logging

When no logger is set, only errors are written (to stderr), so tests stay quiet unless something goes wrong.
To check what was logged, spy on `sr.core.log`.

A stack package usually sets a logger when it is imported. To keep tests quiet anyway, call `setLogger()` without an argument before starting - it goes back to the default:

```ts
import { setLogger } from '@borisovg/service-core';

beforeAll(async () => {
  setLogger();
  sr = await start();
});
```

## Running only the affected tests

The loader imports module files by path when the service starts, so no `import` statement links a test that starts the service to the modules it loads.
A test runner that selects tests by following the imports of changed files therefore leaves those tests out.

With Vitest 5.1, `--changed` and `--sinceLastRun` do not select a test that starts the service when a module file changes, unless Vitest records the files each test file loads and loads them with Node's own `import`:

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    experimental: {
      recordDependencies: true,
      viteModuleRunner: false,
    },
  },
});
```

- **`recordDependencies`** records the files each test file loads, and selects tests from those records. `--sinceLastRun` turns it on itself; `--changed` needs it set.
- **`viteModuleRunner: false`** loads test and source files with Node's own `import` instead of through Vite, so the records include the modules the loader imports. Vite's plugins, aliases and `import.meta.env` are then not available - see [Vitest's experimental options](https://vitest.dev/config/experimental). A service that needs them can keep the module runner and set `server.deps.inline: ['@borisovg/service-core']` instead.
- **The records come from earlier runs.** A test file with no record always runs.
- **A new module file is in no record**, so adding one selects no tests. Run all the tests after adding a module.
- **Both options are experimental** in Vitest and may change.
