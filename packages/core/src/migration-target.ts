import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { WeavaError } from '@weava/contracts';

type TargetRecord = { revision: number; value: any };
export type MigrationReader = (scope: string, id: string) => TargetRecord | null;

/** Dry runs never initialize an absent destination, acquire a writer or run migrations. */
export function inspectMigrationTarget<T>(root: string, read: (get: MigrationReader) => T): T {
  const path = join(root, 'weava.sqlite');
  if (!existsSync(path)) return read(() => null);
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const lookup = db.prepare('SELECT revision,data FROM records WHERE scope=? AND id=?');
    return db.transaction(() =>
      read((scope, id) => {
        const row = lookup.get(scope, id) as { revision: number; data: string } | undefined;
        return row ? { revision: row.revision, value: JSON.parse(row.data) } : null;
      }),
    )();
  } finally {
    db.close();
  }
}

export function checkImportedRecords(
  get: MigrationReader,
  ids: Iterable<string>,
  settingsId: string,
) {
  const conflicts: { id: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new WeavaError('来源包含重复的内容编号：' + id, 409);
    seen.add(id);
    const current = get('entry', id),
      marker = get('import', id);
    if (!current && (marker || get('entry-trash', id)))
      conflicts.push({ id, reason: '目标内容已被删除' });
    else if (current && current.revision !== marker?.value.targetRevision)
      conflicts.push({ id, reason: '目标内容已被编辑' });
  }
  const settingsMark = get('import', settingsId);
  if (settingsMark && get('settings', 'site')?.revision !== settingsMark.value.targetRevision)
    conflicts.push({ id: 'settings', reason: '目标设置已被编辑' });
  if (conflicts.length) throw new WeavaError('目标存在修改，未覆盖内容。', 409, conflicts);
  return settingsMark;
}
