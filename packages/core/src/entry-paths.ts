import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface EntryPath {
  id: string;
  path: string;
}
export type EntryPathSource = () => readonly EntryPath[];

/** Content owns its projection schema, including standalone read-only consumers. */
export function queryEntryPaths(db: Database.Database): EntryPath[] {
  return db
    .prepare("SELECT id,json_extract(summary,'$.path') path FROM entry_list ORDER BY id")
    .all() as EntryPath[];
}
export function readEntryPaths(root: string): EntryPath[] {
  const file = join(root, 'weava.sqlite');
  if (!existsSync(file)) return [];
  const db = new Database(file, { readonly: true });
  try {
    return queryEntryPaths(db);
  } finally {
    db.close();
  }
}
