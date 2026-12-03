# Migrating from 2.x to 3.x

## What you must change

- The package is ESM-only and requires Node.js 22.18 or later.
- `load()` takes one options object: `load({ dir })` instead of `load(path)`.
  - `dir` is required and must be an absolute path to a directory, or a list of them - use `import.meta.dirname`. Previously a relative path was accepted, no path loaded only the core modules, and a single file was loaded on its own.
  - It no longer takes a registry to load into: it always creates and returns a new one. To stub services before they start, pass an `afterBind` function - see [Stubbing services before they start](testing.md#stubbing-services-before-they-start).
- Hooks move from named exports into a default-exported `ServiceModule`, and lose the `$` prefix: `onBind`, `onLoad` and `onRun`. Named hook exports are no longer called - a file that still has them is imported without an error, but its hooks never run:

  ```ts
  // 2.x
  export function $onBind(sr: CoreServiceRegistry) { ... }

  // 3.x
  export default new ServiceModule({
    onBind(sr) { ... },
  });
  ```

- `CoreServiceRegistry` is replaced by the `ServiceRegistry` interface. Instead of defining your own registry type as `CoreServiceRegistry & { ... }`, add your services to `ServiceRegistry` with a `declare module '@borisovg/service-core'` block - see the [README](../README.md#service-registry). Hooks and `load()` are then typed without type arguments.
- `$onShutdown` is gone. Add a shutdown action where the thing is opened or started instead, with the module's name as its ID. A leftover `$onShutdown` is never called:

  ```ts
  // 2.x
  export async function $onLoad(sr) {
    await sr.db.connect();
  }

  export function $onShutdown(sr) {
    return sr.db.close();
  }

  // 3.x
  export default new ServiceModule({
    async onLoad(sr, name) {
      await sr.db.connect();
      sr.core.shutdown.add(name, () => sr.db.close());
    },
  });
  ```

- `shutdown()` returns a promise, no longer takes a callback and no longer exits the process. Replace a 2.x `shutdown()` that exited with `await shutdown(true)`, and one whose callback kept the process alive with `await shutdown()`. Inside a module, stop the service on purpose with `sr.core.shutdown.exit()` - see [Shutdown](modules.md#shutdown).
- Three exports are gone:
  - `getName()` - use the `name` argument passed to every hook.
  - `getLogger()` - use `sr.core.log`.
  - `config` - use `sr.config` (was also `sr.core.config`). The framework's own settings moved under `core`: `sr.config.core.shutdown.shutdownDelay` (was `config.shutdown.shutdownDelay`).
- `shutdownTimeout` now limits the whole shutdown and defaults to 25 seconds. The limit for each action, which it used to be, is the new `shutdownActionTimeout`, 10 seconds by default. A service that set `shutdownTimeout` to change the per-action limit sets `shutdownActionTimeout` instead.
- Settings are added and changed in a config module's `onBind` hook, and typed by adding to the `Config` interface, instead of changing the exported object before `load()` or spreading it into a new one - see [`Config`](api.md#config).
- A stack package that wrapped `load()` by hand exports a plugin made with `definePlugin()` instead, which services list in `load()`'s `plugins` option - see [Building stack packages](stack-packages.md). Its modules are then named with the plugin's prefix, e.g. `my-stack::db` instead of `db`. It must list `@borisovg/service-core` as a peer dependency: a module whose `ServiceModule` comes from a second installed copy makes `load()` reject.

## Behaviour that changed

Module names, which matter wherever a name is used as an ID or looked up in a test:

- The loaded directory's own name is no longer part of them (previously only a directory called `modules` was left out), and `dir/index.ts` is named `dir` instead of `dir:index`.
- Dots in file and directory names are kept: `users.service.ts` is named `users.service` (previously `service`).
- `.mjs` files are named by their file name (previously every one was named `mjs`), and `.mts` files are now loaded.
- The core modules' names start with `core::`, e.g. `core::loops` (was `core:loops:loop-store`).
- Two files that get the same name (e.g. `http.ts` and `http/index.ts`, or `foo.js` beside `foo.ts`) make `load()` reject, also when they are in different directories of one `load()` call - see [Names](modules.md#names).
- The `.d.`, `.spec.` and `.test.` skip rules apply to file names only. Previously they applied to the whole path, so modules under a directory such as `app.test.example.com` were skipped.

Start-up:

- When several directories are loaded, each phase now runs across all of them before the next phase starts (previously each one ran all its phases before the next started). Code that relied on an earlier directory being fully started can use a later phase, or make that directory a plugin, whose hooks complete first within each phase - see [Hooks](modules.md#hooks).
- Settings are created anew every time the service starts, with the framework's own at their defaults.
- A hook that fails is logged as an error with its module's name, and `load()` rejects with `Module loading failed` once the other hooks of that step have finished (previously it rejected with the hook's own error straight away). The hook's error is the `cause` of that error.

Shutdown:

- It runs in order (previously all at once): loops are stopped and removed, then shutdown actions run in the reverse of the start-up step they were added in, and the signal and crash handlers are removed last - see [Shutdown](modules.md#shutdown).
- A shutdown action's ID has to be unique within the phase it is added in (previously across the whole service).
- A shutdown action that throws or times out is logged with `error()` (previously `warn()`). When no logger is set, errors are written to stderr (previously nothing was logged).
- Overlapping `shutdown()` calls share one run, and a repeated signal joins the shutdown in progress (previously a second `SIGINT` or `SIGTERM` killed the process).

Loops:

- A loop that has been removed - by `remove(id)`, `removeAll()` or shutdown - can no longer be restarted or ticked: `start()` throws and `tick()` rejects - see [`sr.core.loops`](api.md#srcoreloops).
- A loop's function is called with a `remove` function, so the loop can end itself.
- A loop can only be added from `onRun` onwards. Adding one in `onBind` or `onLoad` throws (previously it ran straight away, before the service was ready).

## Tests

What changes for a service's tests - see [Testing](testing.md) for the full picture:

- `shutdown()` returns a promise, so return or await it, e.g. `afterAll(() => shutdown())`. Call it after a `load()` that rejected too.
- A test file that starts the service more than once must shut down between starts.
- Pass an `afterBind` function in `load()`'s options to stub services before they start, instead of a registry filled in advance.
- Change settings in that function too, e.g. `sr.config.db.url`: config modules add them in `onBind`, so they do not exist before the service starts, and a change no longer carries over to the next start.
- A test that loaded one module file with `load(file)` uses the `only` option instead, e.g. `load({ dir, only: ['hello.ts'] })` - see [Loading a single module](testing.md#loading-a-single-module). The module is then named as it is in the whole service.
- A hook called directly is a property of the module instance and takes the `name` argument. It is `undefined` when the module does not define it: `await mod.onBind?.(sr, 'hello')` instead of `await $onBind(sr)`.
- A test of a failing start expects `Module loading failed`, and finds the hook's own error as its `cause` or in the logged `hook failed` record.
- Look loops up again with `sr.core.loops.get(id)` after a restart: shutdown removes them, and a removed loop can no longer be ticked. The new `stopAll()` stops them and keeps them registered.
- Assertions on a failing shutdown action look for an `error()` record instead of a `warn()` one, and the record has a `phase` field next to the `id`.
- With no logger set, errors are written to stderr - call `setLogger()` with a stub to keep expected errors out of the test output.
