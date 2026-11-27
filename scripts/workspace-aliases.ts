import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Build resolvers use the same public entry points as Node and TypeScript. */
export function workspaceAliases(root: string): Record<string, string> {
  const aliases: Record<string, string> = {};
  for (const name of ['core', 'contracts']) {
    const folder = join(root, 'packages', name);
    const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
    const entries: Record<string, string> =
      typeof manifest.exports === 'string' ? { '.': manifest.exports } : manifest.exports;
    for (const [key, target] of Object.entries(entries).sort(([a], [b]) => b.length - a.length))
      aliases['@weava/' + name + (key === '.' ? '' : key.slice(1))] = resolve(folder, target);
  }
  return aliases;
}
