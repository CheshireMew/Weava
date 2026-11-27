import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

export const mutableFiles = [
  'weava.sqlite',
  'analytics.sqlite',
  'business.sqlite',
  'site.json',
  'program.json',
  'cli-token',
  'account.key',
  'start.bat',
];

export function workspaceFiles(root: string, base = root): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root).flatMap((name) => {
    const file = join(root, name),
      info = lstatSync(file);
    if (info.isSymbolicLink()) return [];
    return info.isDirectory() ? workspaceFiles(file, base) : [relative(base, file)];
  });
}

/** SQLite is copied through its backup API; checkpoint copies are already frozen. */
export async function snapshotMutableFiles(root: string, destination: string) {
  const copied: string[] = [];
  for (const name of mutableFiles) {
    const source = join(root, name);
    if (!existsSync(source)) continue;
    if (name.endsWith('.sqlite')) {
      const db = new DatabaseSync(source, { readOnly: true });
      try {
        await backup(db, join(destination, name));
      } finally {
        db.close();
      }
    } else copyFileSync(source, join(destination, name));
    copied.push(name);
  }
  return copied;
}

/** Both online and checkpoint-based rehearsals use the same resource policy. */
export function copyPreflightResources(root: string, destination: string) {
  for (const directory of ['extensions', 'themes', 'imports', 'public']) {
    const base = join(root, directory);
    for (const file of workspaceFiles(base)) {
      if (directory === 'imports' && !/\.(json|css|js|mjs)$/i.test(file)) continue;
      const source = join(base, file);
      if (statSync(source).size > 16 * 1024 * 1024)
        throw new Error('预检所需资料过大，请先缩小或适配读取入口：' + file);
      const target = join(destination, directory, file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(source, target);
    }
  }
}
