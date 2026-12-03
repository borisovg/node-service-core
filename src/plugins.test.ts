import { deepStrictEqual, rejects, strictEqual, throws } from 'node:assert';
import { definePlugin, load, shutdown } from './index.ts';
import { calls } from './test-fixtures/recorder.ts';

declare module './types.ts' {
  interface ServiceRegistry {
    layer?: string;
    shared?: number;
  }
}

const fixtures = `${import.meta.dirname}/test-fixtures`;
const empty = `${fixtures}/empty`;

const base = definePlugin({
  prefix: 'base',
  dir: `${fixtures}/layers/base`,
});
const a = definePlugin({
  prefix: 'a',
  dir: `${fixtures}/layers/a`,
  plugins: [base],
});
const b = definePlugin({
  prefix: 'b',
  dir: `${fixtures}/layers/b`,
  plugins: [base],
});
const one = definePlugin({
  prefix: 'one',
  dir: `${fixtures}/phases/one`,
});
const two = definePlugin({
  prefix: 'two',
  dir: `${fixtures}/phases/two`,
  plugins: [one],
});
const app = `${fixtures}/phases/app`;

describe('plugins', () => {
  afterEach(async () => {
    await shutdown();
    calls.splice(0);
  });

  it('loads plugins with their prefix, before the directory given to load', async () => {
    await load({ dir: `${fixtures}/tree`, only: ['top.ts'], plugins: [a] });

    deepStrictEqual(
      calls.filter((c) => c.startsWith('bind:')),
      ['bind:base::shared', 'bind:a::config:a', 'bind:top'],
    );
  });

  it('loads a plugin listed by several others once, before them', async () => {
    const sr = await load({ dir: empty, plugins: [a, b] });

    deepStrictEqual(calls, [
      'bind:base::shared',
      'bind:a::config:a',
      'bind:b::config:b',
    ]);
    strictEqual(sr.shared, 1);
    strictEqual(sr.layer, 'b');
  });

  it('runs each phase for a plugin before what builds on it', async () => {
    await load({ dir: app, plugins: [two] });

    deepStrictEqual(
      calls.filter((c) => /^(bind|load|run):/.test(c)),
      [
        'bind:one::mod',
        'bind:two::mod',
        'bind:mod',
        'load:one::mod',
        'load:two::mod',
        'load:mod',
        'run:one::mod',
        'run:two::mod',
        'run:mod',
      ],
    );
  });

  it('runs actions in the reverse of the start-up step they were added in', async () => {
    const sr = await load({ dir: app, plugins: [two] });
    sr.core.shutdown.add('extra', () => {
      calls.push('action:extra');
    });
    await shutdown();

    deepStrictEqual(
      calls.filter((c) => /^(stop|close|action):/.test(c)),
      [
        'action:extra',
        'stop:mod',
        'stop:two::mod',
        'stop:one::mod',
        'close:mod',
        'close:two::mod',
        'close:one::mod',
      ],
    );
  });

  it('runs actions added in afterBind after those added in later phases', async () => {
    await load({
      dir: app,
      afterBind(sr) {
        sr.core.shutdown.add('stub', () => {
          calls.push('action:stub');
        });
      },
    });
    await shutdown();

    deepStrictEqual(
      calls.filter((c) => /^(stop|close|action):/.test(c)),
      ['stop:mod', 'close:mod', 'action:stub'],
    );
  });

  it('loads plugins in the order given', async () => {
    await load({ dir: empty, plugins: [b, a] });

    deepStrictEqual(calls, [
      'bind:base::shared',
      'bind:b::config:b',
      'bind:a::config:a',
    ]);
  });

  it('lets modules with the same name add actions under different prefixes', async () => {
    await load({ dir: app, plugins: [two] });
    await shutdown();

    deepStrictEqual(calls.filter((c) => c.startsWith('close:')).sort(), [
      'close:mod',
      'close:one::mod',
      'close:two::mod',
    ]);
  });

  it('loads only core and the given directory without plugins', async () => {
    await load({ dir: app });

    deepStrictEqual(
      calls.filter((c) => c.startsWith('bind:')),
      ['bind:mod'],
    );
  });

  it('does not clash with a service directory named after a prefix', async () => {
    await load({ dir: `${fixtures}/layers`, plugins: [base] });

    deepStrictEqual(calls.sort(), [
      'bind:a:config:a',
      'bind:b:config:b',
      'bind:base::shared',
      'bind:base:shared',
    ]);
  });

  it('does not apply only to plugins', async () => {
    await load({ dir: `${fixtures}/tree`, only: [], plugins: [a] });

    deepStrictEqual(calls, ['bind:base::shared', 'bind:a::config:a']);
  });

  it('loads a plugin as the top layer from its own options', async () => {
    await load({ ...two });

    deepStrictEqual(
      calls.filter((c) => c.startsWith('bind:')),
      ['bind:one::mod', 'bind:two::mod'],
    );
  });

  it('applies the prefix option to modules picked with only', async () => {
    await load({
      dir: `${fixtures}/tree`,
      prefix: 'web',
      only: ['http/v1/users.ts'],
      plugins: [one],
    });

    deepStrictEqual(
      calls.filter((c) => c.startsWith('bind:')),
      ['bind:one::mod', 'bind:web::http:v1:users'],
    );
  });

  it('rejects a bad prefix option', async () => {
    await rejects(load({ dir: empty, prefix: '' }), {
      message: 'A plugin needs a prefix',
    });
    await rejects(load({ dir: empty, prefix: 'core' }), {
      message: 'The "core" prefix is reserved for the core modules',
    });
    await rejects(load({ dir: empty, prefix: 'my:stack' }), {
      message: 'A plugin prefix cannot contain ":": "my:stack"',
    });
  });

  it('rejects when two plugins share a prefix', async () => {
    const copy = definePlugin({ prefix: 'a', dir: `${fixtures}/layers/b` });

    await rejects(
      load({ dir: empty, plugins: [a, copy] }),
      /Two plugins use the prefix "a"/,
    );
  });

  it('rejects when the prefix option is the prefix of a listed plugin', async () => {
    await rejects(
      load({ dir: empty, prefix: 'a', plugins: [a] }),
      /Two plugins use the prefix "a" \(the "prefix" option, /,
    );
  });

  it('rejects a plugin whose directory is a file', async () => {
    const path = `${fixtures}/phases/one/mod.ts`;
    const file = definePlugin({ prefix: 'file', dir: path });

    await rejects(load({ dir: empty, plugins: [file] }), {
      message: `Not a directory: "${path}"`,
    });
  });

  it('throws without a prefix, with the core prefix, or with a relative directory', () => {
    throws(() => definePlugin({ prefix: '', dir: fixtures }), {
      message: 'A plugin needs a prefix',
    });
    throws(() => definePlugin({ prefix: 'core', dir: fixtures }), {
      message: 'The "core" prefix is reserved for the core modules',
    });
    throws(() => definePlugin({ prefix: 'x', dir: 'layers' }), {
      message: 'Module directory must be absolute: "layers"',
    });
  });

  it('throws when the prefix contains a colon', () => {
    throws(() => definePlugin({ prefix: 'my:stack', dir: fixtures }), {
      message: 'A plugin prefix cannot contain ":": "my:stack"',
    });
  });

  it('types the registry with the services added to ServiceRegistry', async () => {
    const sr = await load({ dir: empty, plugins: [a, b] });

    expectTypeOf(sr).toHaveProperty('shared');
    expectTypeOf(sr).toHaveProperty('layer');
    expectTypeOf(sr).toHaveProperty('core');
  });
});
