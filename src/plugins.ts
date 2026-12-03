import { isAbsolute } from 'node:path';
import type { Plugin, PluginOptions } from './types.ts';

export function definePlugin(options: PluginOptions): Plugin {
  const { prefix, dir, plugins = [] } = options;

  checkPrefix(prefix);

  if (!isAbsolute(dir)) {
    throw new Error(`Module directory must be absolute: "${dir}"`);
  }

  return { prefix, dir, plugins };
}

export function checkPrefix(prefix: string) {
  if (!prefix) {
    throw new Error('A plugin needs a prefix');
  }

  if (prefix === 'core') {
    throw new Error('The "core" prefix is reserved for the core modules');
  }

  if (prefix.includes(':')) {
    throw new Error(`A plugin prefix cannot contain ":": "${prefix}"`);
  }
}

export function orderPlugins(plugins: readonly Plugin[], prefix?: string) {
  const ordered: Plugin[] = [];
  const prefixes = new Map<string, string>();

  if (prefix !== undefined) {
    prefixes.set(prefix, 'the "prefix" option');
  }

  const visit = (plugin: Plugin) => {
    if (ordered.includes(plugin)) {
      return;
    }

    plugin.plugins.forEach(visit);

    const other = prefixes.get(plugin.prefix);

    if (other !== undefined) {
      throw new Error(
        `Two plugins use the prefix "${plugin.prefix}" (${other}, ${plugin.dir}) - if they are the same package, more than one copy of it is installed`,
      );
    }

    prefixes.set(plugin.prefix, plugin.dir);
    ordered.push(plugin);
  };

  plugins.forEach(visit);

  return ordered;
}
