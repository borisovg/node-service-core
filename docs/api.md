# API

Everything exported by `@borisovg/service-core`.
See [Modules](modules.md) for how modules are loaded and run.

## Functions

### `load(options)`

```ts
load(options: {
  dir: string | string[];
  plugins?: Plugin[];
  prefix?: string;
  only?: string[];
  afterBind?: AfterBind;
}): Promise<ServiceRegistry>
```

Loads the core modules, attaches them to the registry as `core` and the settings as `config`, then loads the plugins and the modules in `dir`.

- `dir` - an absolute path to a modules directory, or an array of them. Required. Each phase completes for every directory before the next phase starts - see [Hooks](modules.md#hooks). No `dir`, an empty list, an empty string (alone or in a list), a relative path, a path that does not exist, a path that is not a directory, or a module file or directory with a colon in its name makes it reject.
- `plugins` - the [plugins](stack-packages.md) to load as layers below `dir`. Each one is loaded once, along with the plugins it lists itself, even when several list it. In each start-up phase, a plugin's hooks complete before those of everything that builds on it - see [Hooks](modules.md#hooks). Two different plugins - listed, or reached through another plugin - that use the same prefix make it reject - usually a sign of two installed copies of one package.
- `prefix` - added in front of the names of the modules in `dir`, followed by `::`, as a plugin's prefix is. A stack package uses it to load itself, so its modules are named as they are in a service - see [Testing a stack](stack-packages.md#testing-a-stack). It follows the rules of a plugin's prefix, and cannot be the prefix of one of the `plugins`.
- `only` - the files or directories of `dir` to load, in place of all of it, e.g. `['users.ts', 'http/v1']` - for a test that focuses on a few modules, see [Loading a single module](testing.md#loading-a-single-module). Entries are relative to `dir` and name files with their extension. With several directories, each entry is looked up under every one and has to match under at least one. The modules keep the names they have when everything is loaded. A directory loads every module under it, and an empty list loads nothing from `dir`. Plugins are not affected. An absolute entry, or one that matches no module file, makes it reject.
- `afterBind` - a function called with the registry once every `onBind` hook has completed and before any `onLoad` hook runs, e.g. for tests to stub or replace services before they connect - see [Stubbing services before they start](testing.md#stubbing-services-before-they-start). `load()` waits for it, and rejects if it throws or rejects.

Returns the registry, once every `onRun` hook has completed.
Rejects when it is called while a shutdown is still in progress.
When a hook throws or rejects, the failure is logged as an error and `load()` rejects with `Module loading failed`, once the other hooks of that step have finished - see [Errors](modules.md#errors).
When start-up takes longer than `startTimeout` milliseconds, the hooks still running are logged as an error and `load()` rejects with `Module loading failed` - see [`sr.config`](#srconfig).
If shutdown starts while the service is still starting, `load()` never returns the registry. Hooks already in progress are left to finish and the rest of start-up is skipped. Shutdown waits for those hooks before it runs any action, so they can still use what they depend on and the actions they add are run. It waits `shutdownActionTimeout` milliseconds at most, then logs an error and carries on without them. When the shutdown ends in an exit - a signal, a crash or `sr.core.shutdown.exit()` - `load()` stays pending until the process exits, and a hook that fails in the meantime is logged as an error. After a plain `shutdown()`, it rejects.

Loading also installs `SIGINT`, `SIGTERM`, uncaught exception and unhandled rejection handlers that run shutdown and exit the process - see [Shutdown](modules.md#shutdown). They run alongside any other handlers the app installs, and are removed by `shutdown()`. A signal or crash that arrives while shutdown is in progress joins it instead of interrupting it.

### `definePlugin(options)`

```ts
definePlugin(options: {
  prefix: string;
  dir: string;
  plugins?: Plugin[];
}): Plugin
```

Defines a plugin - a package of modules that a service loads as a layer below its own, with `load()`'s `plugins` option. See [Building stack packages](stack-packages.md).

- `prefix` - added in front of the names of the plugin's modules, followed by `::`, e.g. `mongo` gives `mongo::client`. Required. It cannot contain `:`, and `core` is reserved.
- `dir` - an absolute path to the plugin's modules directory.
- `plugins` - the plugins this one builds on. They are loaded along with it, and in each start-up phase their hooks complete before its own. The core modules are always loaded, so they are not listed.

The options are `load()`'s own, so a stack package can load itself with `load({ ...plugin })` - see [Testing a stack](stack-packages.md#testing-a-stack).

Throws if the prefix is missing, is `core` or contains `:`, or if `dir` is relative. A `dir` that does not exist, or is not a directory, is only found when the plugin is loaded, and makes `load()` reject.

### `shutdown(exit?)`

```ts
shutdown(exit?: boolean): Promise<void>
```

Stops and removes the loops, runs the shutdown actions, removes the signal and crash handlers, then resolves. Overlapping calls share one run.
It does not exit the process unless `exit` is `true`: the process then exits with code 0, or 1 when shutdown did not complete, `shutdownDelay` milliseconds after the promise resolves.
Same as `sr.core.shutdown.run()`, or with `true` as `sr.core.shutdown.exit()` with its default exit code - for another code, call that - see [`sr.core.shutdown`](#srcoreshutdown).

### `setLogger(logger?)`

```ts
setLogger(logger?: Partial<Logger>): void
```

Sets the logger that `sr.core.log` forwards to, e.g. a [pino](https://getpino.io) instance.
Methods the logger does not have are ignored. Call it without an argument to go back to the default (errors only, to stderr).

## Classes

### `ServiceModule`

```ts
new ServiceModule(hooks: {
  onBind?: (sr: ServiceRegistry, name: string) => Promise<void> | void;
  onLoad?: (sr: ServiceRegistry, name: string) => Promise<void> | void;
  onRun?: (sr: ServiceRegistry, name: string) => Promise<void> | void;
})
```

Wraps a module's hooks. Each hook is called with the registry and the module's name - see [Names](modules.md#names). Default-export an instance from a module file to have the loader run them:

```ts
export default new ServiceModule({
  onBind(sr, name) { ... },
});
```

The instance has the hooks it was given as `onBind`, `onLoad` and `onRun`. A hook the module does not define is `undefined`.

There is no shutdown hook - a module adds shutdown actions with [`sr.core.shutdown.add()`](#srcoreshutdown).

## Types

### `Config`

The type of [`sr.config`](#srconfig).
Add your application's or stack package's settings to it, in a types file such as the README's `types.ts`, or a stack's index file:

```ts
declare module '@borisovg/service-core' {
  interface Config {
    http: { port: number };
  }
}
```

The settings themselves are added by a config module - a module file, e.g. `modules/config.ts`, whose `onBind` hook assigns them to `sr.config` under their own key, as in the [README](../README.md#service-registry).
By convention, settings are added and changed in `onBind`, and read from `onLoad` onwards. Tests change them in `afterBind` - see [Stubbing services before they start](testing.md#stubbing-services-before-they-start).

### `ServiceRegistry`

The registry interface, with the settings under `config` and the core features under `core`. Those two keys, and `core` under `sr.config`, belong to the framework.
Add the services your application or stack package adds to it, and `sr` is typed in every hook:

```ts
declare module '@borisovg/service-core' {
  interface ServiceRegistry {
    hello: HelloService;
  }
}
```

#### `sr.config`

The settings, created when the service starts.
The framework's own settings are under `core.modules` and `core.shutdown`.

`core.modules`:

- `startTimeout` - milliseconds the whole of start-up may take, all hooks and `afterBind` together. When it is reached, the hooks still running are logged as an error and `load()` rejects with `Module loading failed`. Default `30000`.
- `hookWarningTimeout` - milliseconds a start-up hook may run before a warning is logged with the module's name and the hook. Start-up keeps waiting for the hook, until `startTimeout`. Default `10000`.

`core.shutdown`:

- `shutdownActionTimeout` - milliseconds to wait for each shutdown action, and for stopping the loops, before moving on. Default `10000`.
- `shutdownDelay` - milliseconds to wait after shutdown before exiting the process, so the logger can flush. Default `100`.
- `shutdownTimeout` - milliseconds to wait for the whole shutdown before giving up on what is left. Default `25000`. Set it below your platform's grace period, and keep `shutdownActionTimeout` well below it.

Applications and stack packages add their own settings under their own key, and change the framework's, in a config module - see [`Config`](#config).

#### `sr.core.log`

The shared logger, a [`Logger`](#logger). It forwards every call to the logger set with [`setLogger()`](#setloggerlogger) at the time of the call, so a logger can be set or replaced at any time. When no logger is set, errors are written to stderr with `console.error` and everything else is dropped.

#### `sr.core.loops`

Runs functions repeatedly. Every loop is stopped and removed at shutdown, before anything else runs.
Loop IDs only have to be unique among loops, so a module can use its name as a loop ID.

- `add(id: string, interval: number, fn: (remove: () => void) => Promise<void> | void)` - starts a loop and returns it, without waiting for the first run. `fn` first runs as soon as `add()` has returned, so it can use the returned loop, then `interval` milliseconds after each run completes. Throws if a loop with that `id` exists, or if it is called before `onRun` - in `onBind`, `afterBind` or `onLoad` - since the first run would start before the service is ready. A loop added while shutdown is running is stopped by that shutdown.
- `get(id: string)` - returns the loop, or `undefined`.
- `remove(id: string)` - stops and removes the loop, returning a promise that resolves once a run in progress has completed. If there is no such loop, it logs a warning and the promise resolves straight away.
- `stopAll()` - stops every loop, returning a promise that resolves once runs in progress have completed. The loops stay registered, so `get()` still returns them.
- `removeAll()` - stops and removes every loop, returning a promise that resolves once runs in progress have completed.

A loop has:

- `id` - the loop's ID.
- `start()` - starts a stopped loop, running `fn` immediately. If a run from before the stop is still in progress, the loop carries on from that run instead: the next one starts one interval after it completes. Logs a warning if it is already running.
- `stop()` - stops the loop's schedule, returning a promise that resolves once a run in progress has completed. It does not cancel a run in progress.
- `end()` - stops the loop for good, returning a promise that resolves once a run in progress has completed. Afterwards `start()` throws and `tick()` rejects. The loop stays in `sr.core.loops`, so its ID cannot be reused and `get()` still returns it - `remove(id)` ends it and removes it, which is usually what you want.
- `tick()` - runs `fn` once, outside the schedule, and returns its promise. It works on a stopped loop too. It does not change the schedule and does not wait for a scheduled run in progress. Stopping or removing the loop waits for it like any other run.

`stop()`, `end()`, `remove(id)`, `stopAll()` and `removeAll()` can be awaited inside the loop's own `fn`: they wait for the loop's other runs, not for the run that called them.

`fn` is called with a `remove` function, so the loop can end itself, e.g. a one-off job once it is done. Calling it removes the loop from `sr.core.loops` straight away: the current run completes and the next one never happens. `tick()` passes it too.
A removed loop has ended - whether it removed itself or was removed with `remove(id)`, `removeAll()` or at shutdown, `start()` on it throws and `tick()` rejects.

This example assumes a `migration` service:

```ts
sr.core.loops.add(name, 1000, async (remove) => {
  const done = await sr.migration.runBatch();

  if (done) {
    remove();
  }
});
```

#### `sr.core.shutdown`

- `add(id: string, fn: () => Promise<void> | void): void` - adds an action to run at shutdown. Add it where the thing it undoes is opened or started: it is registered straight away, so it runs even when start-up fails later. The `id` labels the action in log records and has to be unique within the phase it is added in, so a module can pass its name once in each hook. Throws if that phase already has an action with that `id`.
- `exit(code?: number): void` - starts shutdown, then exits the process with `code`, 0 by default, `shutdownDelay` milliseconds after shutdown has completed. It returns straight away, so there is nothing to await. When it is called more than once, e.g. a crash during a shutdown that a signal started, the process exits once and a non-zero code wins. When the code is 0 but shutdown did not complete - an action threw or timed out, or the whole shutdown hit `shutdownTimeout` - the process exits with code 1 instead. It is how a service stops itself on purpose, and what the signal and crash handlers call - see [Shutdown](modules.md#shutdown).
- `run(): Promise<void>` - runs shutdown:
  1. start-up hooks still in progress are left to finish, if shutdown started during start-up
  2. loops are stopped and removed
  3. actions run in the reverse of the start-up step they were added in - see below
  4. the signal and crash handlers are removed

  A step is one phase of one layer. Actions added after start-up run first, then those added in `onRun`, in `onLoad`, in `afterBind` and in `onBind`. Within a phase, the app's actions run before those of the plugins it builds on. The actions of one step run concurrently. An action added while shutdown is running is run in that shutdown.

  Each action is given `sr.config.core.shutdown.shutdownActionTimeout` milliseconds. One that throws or takes longer is logged as an error, with its `id` and the `phase` it was added in, and does not stop the others - after a timeout, shutdown moves on while it may still be running.
  The whole shutdown is given `sr.config.core.shutdown.shutdownTimeout` milliseconds. After that the actions still running or not yet started are logged as an error and dropped, and shutdown completes without them.
  Each action is removed as it is run, so calling `run()` again runs nothing a second time. A call made while a shutdown is in progress returns the same promise.
  Do not await `run()` inside a shutdown action, a hook or a loop's function: shutdown waits for that action, hook or run, which would be waiting for shutdown.

#### `sr.core.timing`

- `makeTimer()` - returns a function that returns the whole milliseconds elapsed since `makeTimer()` was called, as a `number`.
- `makeTimerNs()` - same, in nanoseconds, also as a `number`.

### `Load`

The type of `load`:

```ts
type Load = (options: LoadOptions) => Promise<ServiceRegistry>;
```

### `LoadOptions`

The type of `load()`'s options.
A start function that fills in a service's own options can take `Partial<LoadOptions>`, so tests can replace any of them - see [Testing](testing.md#make-the-service-startable-from-tests).

### `AfterBind`

The type of `load()`'s `afterBind` option:

```ts
type AfterBind = (sr: ServiceRegistry) => Promise<void> | void;
```

### `Plugin`

A plugin made with [`definePlugin()`](#definepluginoptions): `{ prefix, dir, plugins }`.

### `Logger`

```ts
type Logger = {
  debug(params: Record<string, unknown>): void;
  error(params: Record<string, unknown>): void;
  info(params: Record<string, unknown>): void;
  trace(params: Record<string, unknown>): void;
  warn(params: Record<string, unknown>): void;
};
```

Each method takes a single object, e.g. `log.info({ message: 'hello' })`.
The framework's own log records always have a `message`. When they report an error - a crash, or a failing shutdown action - it is under `error` as a plain object, `{ code, message, stack }`, or `{ value }` when what was thrown is not an `Error`, so any logger records it as it is.
