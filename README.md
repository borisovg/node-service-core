# node-service-core

This is a micro-framework for building Node.js services.
It is deliberately non-opinionated: it encourages a few patterns that keep a service modular and testable, and leaves everything else - plain JavaScript or TypeScript, libraries, tooling - to you.

## Usage example

```bash
npm install @borisovg/service-core pino
```

```ts
import { load, setLogger } from '@borisovg/service-core';
import { pino } from 'pino';

setLogger(pino({ messageKey: 'message' }));
await load({ dir: `${import.meta.dirname}/modules` });
```

The framework's own log records carry their text in a `message` field, hence pino's `messageKey` option.
Keep this entry file outside the `modules` directory - every file in that directory is loaded as a module.

## Auto-loading pattern

The basic idea behind the framework is the ability to (recursively) auto-load program files from a given directory without having to explicitly load individual files.
This allows for rapid development of autonomous or loosely-coupled components.
An example of where this might be immediately useful is a collection of HTTP API handlers, that can be split into individual files, each housed in a domain-specific sub-directory - something that normally would require tedious boilerplate to load at startup.

In addition to auto-loading, each file can optionally default-export a `ServiceModule` with hooks that run in three phases at start-up (`onBind`, then `onLoad`, then `onRun`) Whatever a hook starts or opens, it can register a shutdown action to undo.

As a contrived example, we can add the following under `modules/loop.ts`:

```ts
import { ServiceModule } from '@borisovg/service-core';

export default new ServiceModule({
  onRun(sr, name) {
    const timer = setInterval(() => {
      sr.core.log.info({ message: 'TICK' });
    }, 1000);

    sr.core.shutdown.add(name, () => clearInterval(timer));
  },
});
```

This module will start logging messages on startup and will stop the timer before exiting.
Adding shutdown actions is particularly useful for stopping various event loops during testing, as these may otherwise prevent the test runner from exiting.

Note that for loops specifically, the built-in loops module is a better fit:

```ts
import { ServiceModule } from '@borisovg/service-core';

export default new ServiceModule({
  onRun(sr, name) {
    sr.core.loops.add(name, 1000, () => {
      sr.core.log.info({ message: 'TICK' });
    });
  },
});
```

`name` is the module's name - here `loop`, from the file name. It is passed to every hook as a ready-made unique ID, used here as the loop's ID - see [Names](docs/modules.md#names).
Loops are stopped automatically at shutdown, so no shutdown action is needed and it takes care of some interesting edge cases.

## Service Registry

The module hook methods will be called with a service registry object.
Modules can add new methods and call methods defined by other modules.
During testing this also makes it easy to mock these methods as required - the registry takes the place of explicit dependency injection (see [Testing](docs/testing.md)).

As a contrived example, `modules/hello.ts` adds a service to the registry in `onBind` and calls it from a loop:

```ts
import { ServiceModule, type ServiceRegistry } from '@borisovg/service-core';

export class HelloService {
  #sr: ServiceRegistry;

  constructor(sr: ServiceRegistry) {
    this.#sr = sr;
  }

  greet(name: string) {
    this.#sr.core.log.info({ message: `Hello ${name}!` });
  }
}

export default new ServiceModule({
  onBind(sr) {
    sr.hello = new HelloService(sr);
  },

  onRun(sr, name) {
    sr.core.loops.add(name, sr.config.hello.interval, () => {
      sr.hello.greet('World');
    });
  },
});
```

The loop's interval is a setting, so a config module, `modules/config.ts`, adds it to `sr.config` in `onBind`:

```ts
import { ServiceModule } from '@borisovg/service-core';

export default new ServiceModule({
  onBind(sr) {
    sr.config.hello = { interval: 1000 };
  },
});
```

Settings are added in `onBind`, so other modules should read them from `onLoad` onwards - `hello.ts` reads the interval in `onRun`.

To make TypeScript happy `types.ts`, next to the `modules` directory, adds the application's services to the registry type, and its settings to the config type, so `sr` is typed in every module:

```ts
import type { HelloService } from './modules/hello.ts';

declare module '@borisovg/service-core' {
  interface Config {
    hello: { interval: number };
  }

  interface ServiceRegistry {
    hello: HelloService;
  }
}
```

In plain JS the same modules work without `types.ts` and the type annotations.

## Principles

- **Just enough to split a service into modules.** Every `.js`, `.mjs`, `.ts` and `.mts` file in the loaded directory is imported and its hooks are run (except test and declaration files - see [Loading](docs/modules.md#loading)), so adding a feature means adding a file instead of wiring it into a central entry point. Beyond that the framework stays out of the way: hooks are optional, the registry is a plain object, and how services are written - classes, functions, which libraries - is up to you.
- **Modules talk through the registry.** Services are added to the registry and used from it, which also makes it the place to stub them in tests.
- **Start-up runs in ordered phases.** All `onBind` hooks finish before any `onLoad` hook starts, and all `onLoad` hooks before any `onRun` hook - across everything being loaded (the core modules run all their phases first). Within a phase, plugins are layers that complete before whatever builds on them. A hook can rely on the hooks of earlier phases, and on the hooks of the plugins it builds on, up to and including those of the current phase.
- **Errors are not caught.** An error thrown by your code that nothing else catches - in a hook or a loop, for example - crashes the service: it is logged, shutdown runs and the process exits with code 1. A service either works or stops; it never carries on half-broken. The one exception is shutdown, where a failing shutdown action is logged as an error so the others still run.
- **The stack can be a library.** Modules can be shipped in a package, so a service built on it contains little more than its business logic - see [Building stack packages](docs/stack-packages.md).

## Documentation

- [Modules](docs/modules.md) - loading, hooks, module names, the service registry and shutdown
- [Testing](docs/testing.md) - writing simple tests for a service
- [Building stack packages](docs/stack-packages.md) - packaging shared modules for many services
- [Logging](docs/logging.md) - the log records the framework writes
- [API](docs/api.md) - every export

## Migrating from 2.x

See [Migrating from 2.x to 3.x](docs/migrating-2-to-3.md).
