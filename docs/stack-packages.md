# Building stack packages

Services in a team often share the same plumbing - a web server, a database client, logging, tracing - and differ only in their business logic.
Instead of copying that plumbing into every service, it can be packaged once as a "stack package": a plugin - a package of modules that a service loads as a layer below its own.
A service built on it then contains little more than its business logic, and improvements to the stack are made in one place.

The background to this approach is in [Building low-boilerplate backend services in Node.js](https://gir.me.uk/posts/low-boilerplate-nodejs-services.html), and [core-packages](https://github.com/borisovg/core-packages) is a working example, with an [example service](https://github.com/borisovg/core-packages/tree/main/examples/bookmarks).

## How it works

A stack package has its own `modules` directory and exports a plugin made with `definePlugin()`:

```ts
// my-stack/src/index.ts
import { definePlugin, setLogger } from '@borisovg/service-core';
import { pino } from 'pino';
import type { DbService } from './modules/db.ts';

declare module '@borisovg/service-core' {
  interface Config {
    db: { url: string };
  }

  interface ServiceRegistry {
    db: DbService;
  }
}

setLogger(pino({ messageKey: 'message' }));

export const plugin = definePlugin({
  prefix: 'my-stack',
  dir: `${import.meta.dirname}/modules`,
});
```

The stack adds its services to `ServiceRegistry`, and its settings to `Config`, in its index file, so they are typed in any service that imports the stack.
The settings themselves are added by a config module in the stack's `modules` directory, under the stack's own key, so its modules read them from `sr.config.db`:

```ts
// my-stack/src/modules/config.ts
import { ServiceModule } from '@borisovg/service-core';

export default new ServiceModule({
  onBind(sr) {
    sr.config.db = {
      url: process.env.DB_URL ?? 'mongodb://localhost/test',
    };
  },
});
```

The index file also sets the team's logger, so services do not have to - see [Things to look after](#things-to-look-after).

A service lists the plugin when it loads its own modules:

```ts
// service/src/start.ts
import { load, type LoadOptions } from '@borisovg/service-core';
import { plugin as myStack } from 'my-stack';

export function start(options: Partial<LoadOptions> = {}) {
  return load({
    dir: `${import.meta.dirname}/modules`,
    plugins: [myStack],
    ...options,
  });
}
```

The stack is a layer below the service: in each start-up phase, the stack's hooks complete before the service's - see [Hooks](modules.md#hooks). In practice:

- the service's `onBind` hooks can replace the stack's services
- the service's `onLoad` hooks can use what the stack prepared in `onLoad`, such as a database connection
- the stack's `onRun` hooks can use what the service did in `onLoad` - e.g. a web stack starts its server once the service's modules have added their routes

The stack's module names start with its prefix and `::`, e.g. `my-stack::db`, so they never clash with the service's own.

## Building on other plugins

A plugin lists the plugins it builds on in `plugins`:

```ts
// my-web-stack/src/index.ts
import { definePlugin } from '@borisovg/service-core';
import { plugin as myStack } from 'my-stack';

export const plugin = definePlugin({
  prefix: 'my-web-stack',
  dir: `${import.meta.dirname}/modules`,
  plugins: [myStack],
});
```

Those plugins are loaded along with it, as layers below it - in each start-up phase, their hooks complete before its own - so a service only lists the plugins it uses directly. The core modules are always loaded, so they are never listed.

## Combining plugins

A service can list several plugins:

```ts
import { load } from '@borisovg/service-core';
import { plugin as mongo } from 'my-mongo-stack';
import { plugin as web } from 'my-web-stack';

await load({
  dir: `${import.meta.dirname}/modules`,
  plugins: [mongo, web],
});
```

Each plugin is loaded once, even when several plugins list it - if both stacks build on `my-stack`, its modules are loaded once, as a layer below both.
Two plugins, neither of which builds on the other, cannot rely on each other's hooks within a phase, or at shutdown. If one must come first, make the other list it.

Two different plugins cannot use the same prefix - `load()` rejects. The usual cause is two installed copies of the same package.

## Testing a stack

A stack package is tested the same way as a service.
A plugin's options are `load()`'s own, so the stack's `start.ts` loads its modules as the top layer, with the plugins it builds on below:

```ts
// my-web-stack/src/start.ts
import { load, type LoadOptions } from '@borisovg/service-core';
import { plugin } from './index.ts';

export function start(options: Partial<LoadOptions> = {}) {
  return load({ ...plugin, ...options });
}
```

The plugin's `prefix` comes along, so the stack's modules are named as they are in a service, e.g. `my-web-stack::http` - an ID a module makes from its name, such as a loop ID, is the same in the stack's tests.
Everything in [Testing](testing.md) then applies: `start({ afterBind })` to stub services before they start, `start({ only: ['http.ts'] })` to load one of the stack's modules, and `plugins: []` to leave out the plugins below.

## Things to look after

- **Set up the logger in the stack.** Call `setLogger()` at the top of the stack's index file, with the team's logger configuration, so services do not have to. A service built on the stack should not call `setLogger()` in its entry file unless it means to replace the team's logger.
- **Add settings in a config module**, under the stack's own key. A service changes one of the stack's settings from its own config module's `onBind`. Declare the `Config` type in the index file, next to the stack's `ServiceRegistry` additions, so services that import the stack see it.
- **Make `@borisovg/service-core` a peer dependency.** A module whose `ServiceModule` comes from a different copy of `@borisovg/service-core` than the loader's makes `load()` reject. As a peer dependency, the stack uses the service's copy. Do the same for any stack your stack builds on.
- **Publish compiled JavaScript.** Node.js does not strip types from files inside `node_modules`, so a stack published as `.ts` fails once installed. Compile the stack, modules included, and publish the output.
