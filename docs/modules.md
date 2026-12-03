# Modules

This document covers what you need to know to write modules.
See the [README](../README.md) for an introduction to the pattern, [API](api.md) for every export and [Testing](testing.md) for how to test modules.

## Loading

`load()`'s `dir` option is an absolute path to a directory, or a list of them (use `import.meta.dirname`).
Each directory is searched recursively.

Every `.js`, `.mjs`, `.ts` and `.mts` file is imported. Files with other extensions, such as `.cjs`, are ignored.
Files whose names contain `.d.`, `.spec.` or `.test.` are skipped.
Any other `.js`, `.mjs`, `.ts` or `.mts` file in the directory is loaded as a module - including test helpers and fixtures, so keep them outside the `modules` directory.

A file without a `ServiceModule` default export is still imported - it just has no hooks. Any other default export, e.g. a plain object with hook functions, is ignored in the same way.

To see exactly what is loaded and run when troubleshooting, enable trace logging in your logger: the framework logs every hook it runs with `trace()`, with the module's name and file, as it does each shutdown action.

## Hooks

A module's `ServiceModule` can define these hooks, each called with the service registry and the module's name:

- `onBind(sr, name)` - runs first. Use only to add (or replace) services on the registry, or settings on `sr.config` (see [`Config`](api.md#config)). Services of other modules in your own layer may not be bound yet, even though types say they are, so do not use them here. `sr.core` is ready, and so are the services of the plugins you build on, though their `onLoad` has not prepared them yet. By convention, settings are read from `onLoad` onwards.
- `onLoad(sr, name)` - runs after all `onBind` hooks have completed. Prepare what the module needs, using services from the registry - e.g. connect to a database or add HTTP routes.
- `onRun(sr, name)` - runs after all `onLoad` hooks have completed. Start the module's work now that everything is ready - e.g. start a server, start loops or subscribe to queues. `load()` waits for every `onRun` hook, so start long-running work without waiting for it to finish.

There is no shutdown hook. A hook that opens or starts something adds a shutdown action for it there and then - see [Shutdown](#shutdown).

The three hooks are the phases. Each phase starts only once the previous phase has completed for everything being loaded - every directory and plugin.
Each [plugin](stack-packages.md) is a layer, and the app's own directories together are the top layer. Within a phase, a plugin's hooks complete before the hooks of everything that builds on it - plugins that list it, and the app.

The core modules are started before any of this, so `sr.core` can be used in every hook.
Those are the only orderings between hooks to rely on. Hooks of the same layer and phase may run concurrently, in no particular order. A hook can use what other modules did in earlier phases, and what the plugins it builds on did in the same phase, but never what other hooks of the same phase do - modules in the same directory, the app's other directories, or plugins it does not build on.
For example, when one of the app's modules connects to a database in `onLoad`, the app's other modules can use the connection from `onRun`, not from their own `onLoad`. If a stack connects in `onLoad`, the app's modules can use the connection in `onLoad` too.

## Names

Each module gets a name, passed to its hooks as the `name` argument, made from its path inside the loaded directory:

| File                         | Name            |
| ---------------------------- | --------------- |
| `modules/users.ts`           | `users`         |
| `modules/http/v1/users.ts`   | `http:v1:users` |
| `modules/http/index.ts`      | `http`          |
| `modules/index.ts`           | `index`         |
| `modules/users.service.ts`   | `users.service` |

Only the file extension is removed - other dots in file and directory names are kept.
A colon in a module file's or directory's name makes `load()` reject, since colons separate the parts of a name.
A module loaded from a [plugin](stack-packages.md) has the plugin's prefix and `::` in front, e.g. `my-stack::http:v1:users`, and the core modules use `core::`.

The name is passed to every hook so a module has a ready-made unique ID for its own use, without hard-coding one that has to be kept in step with the file's location - as a loop ID (`sr.core.loops.add(name, ...)`), as a label in its log records, or as the basis for other IDs it needs.

Names must be unique across everything a `load()` call loads - two files that would get the same name (e.g. `http.ts` and `http/index.ts`, or `foo.js` beside `foo.ts`) make `load()` reject before any of the files are imported.

## Service registry

The registry's type is `ServiceRegistry`. Add your services to it with a `declare module '@borisovg/service-core'` block, as in the [README](../README.md#service-registry), and `sr` is typed in every hook.
Inside hooks, use the core features through `sr.core`, so tests can stub them - see [API](api.md#serviceregistry) for what it provides.
Look a service up on the registry each time it is used (`sr.db.connect()`), rather than keeping a reference to it or to one of its methods (`const db = sr.db`). It is a little more verbose, but a test can then stub a method or replace the whole service, and the module uses the stand-in - see [Stubbing services before they start](testing.md#stubbing-services-before-they-start).

## Errors

The framework does not catch errors thrown by your code - see the principles in the [README](../README.md#principles).

- **A hook is slow or never finishes** - after `hookWarningTimeout` milliseconds, 10 seconds by default, a warning names the module and the hook, and start-up keeps waiting. Once the whole of start-up has taken `startTimeout` milliseconds, 30 seconds by default, the hooks still running are logged as an error and `load()` rejects with `Module loading failed`, which crashes the service like a failing hook - see [`sr.config`](api.md#srconfig). A service that legitimately needs longer to start raises `startTimeout`.
- **A hook throws during start-up** - the failure is logged as an error, with the module's name and the hook. The other hooks of the same step are left to finish, until `startTimeout` at most, and any of them that fail are logged the same way. `load()` then rejects with the error `Module loading failed`, whose `cause` is the first failure, and later steps do not run. In the entry file, the awaited `load()` call then rejects at the top level, which the crash handler treats like any other crash: it logs the error, runs shutdown and exits with code 1. In a test, the awaited call rejects and the test fails.
- **A loop function throws** - when the loop runs on its schedule, the rejection is unhandled and the crash handler takes over. When it is run by hand with `tick()`, the returned promise rejects instead, so a test can check for it.
- **A shutdown action throws or times out** - it is logged as an error and the others still run.

## Shutdown

A running service stops in one of three ways:

- **A signal** - on `SIGINT` or `SIGTERM` the framework runs shutdown and exits with code 0, or with code 1 when shutdown did not complete - see [`sr.core.shutdown`](api.md#srcoreshutdown).
- **A crash** - on an uncaught exception or unhandled rejection the framework logs the error, runs shutdown and exits with code 1.
- **The service itself** - to stop on purpose, e.g. when a one-off job has finished, call `sr.core.shutdown.exit()`. It returns straight away, and shutdown waits for the hook or loop run that called it to finish. When something is fatally wrong, throw instead and let the crash handler deal with it.

A module cleans up with shutdown actions. Whatever a hook opens or starts, it adds an action to undo it, right there:

```ts
export default new ServiceModule({
  async onLoad(sr, name) {
    await sr.db.connect();
    sr.core.shutdown.add(name, () => sr.db.close());
  },
});
```

Shutdown then undoes start-up in reverse:

- Actions added in `onRun` run before those added in `onLoad`, which run before those added in `onBind`. So a module that sends its last messages through another module's connection adds that in `onRun`, and the other module adds closing the connection in `onLoad`.
- Within a phase, a module's actions run before those of the plugins it builds on, so they can still use the plugins' services.
- Actions added in the same phase by modules of the same layer may run concurrently.
- An action added after start-up, e.g. from a request handler, runs before all of these.
- An action runs even when start-up failed or was interrupted later on, so add it as soon as there is something to undo. Shutdown waits for hooks still in progress before running any action, so an action added after an `await` is not missed and nothing a hook is using is closed under it.
- Loops created with `sr.core.loops` are stopped and removed for you, before any action runs.

An action's ID has to be unique within the phase it is added in, so a module can pass its `name` once in each hook.
Each action is given `shutdownActionTimeout` milliseconds, and the whole shutdown `shutdownTimeout` - set that below your platform's grace period, e.g. Kubernetes' `terminationGracePeriodSeconds`.

See [`sr.core.shutdown`](api.md#srcoreshutdown) for the full sequence.
