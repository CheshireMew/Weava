import { openAnalyticsDatabase } from '@weava/core/migration';
import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../../runtime-common/src/files.ts';
import { digest } from '../../runtime-common/src/identity.ts';
export async function importCryptoAnalytics(source: string, target: string, live: string) {
  const files = walk(join(source, '.cms/analytics')).filter((file) =>
    /\.(sqlite3|sqlite|db)$/.test(file),
  );
  if (!files.length) return;
  const existing = join(live, 'analytics.sqlite');
  if (existsSync(existing)) {
    // Under the destination maintenance lease, close a writable connection last.
    // A read-only connection can leave a new WAL and SHM behind on Windows.
    const db = new Database(existing, { fileMustExist: true });
    try {
      const [checkpoint] = db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[];
      if (checkpoint?.busy) throw new Error('统计数据库仍在使用，请关闭连接后重试。');
      await db.backup(join(target, 'analytics.sqlite'));
    } finally {
      db.close();
    }
    // Refuse a detached WAL: it must never be replayed against a replacement database.
    if (['-wal', '-shm', '-journal'].some((s) => existsSync(existing + s)))
      throw new Error('统计数据库仍有未合并的日志，请关闭所有连接后重试。');
  }
  const dbOut = openAnalyticsDatabase(target);
  try {
    for (const file of files) {
      const name = 'statistics-' + digest(file).slice(0, 12) + '.sqlite';
      const finalPath = join(live, 'imports', name);
      const dest = existsSync(finalPath) ? finalPath : join(target, 'imports', name);
      if (!existsSync(dest)) {
        const db = new Database(file, { readonly: true });
        try {
          await db.backup(dest);
        } finally {
          db.close();
        }
      }
      dbOut
        .prepare('INSERT OR REPLACE INTO legacy_sources VALUES(?,?,?)')
        .run(digest(file), finalPath, JSON.stringify({ source: file }));
      const old = new Database(dest, { readonly: true });
      try {
        const insert = dbOut.prepare('INSERT OR IGNORE INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?)'),
          sourceId = 'legacy:' + digest(file).slice(0, 12) + ':';
        dbOut.transaction(() => {
          for (const row of old.prepare('SELECT * FROM views').iterate() as Iterable<any>)
            insert.run(
              sourceId + row.id,
              'view',
              new Date(row.ts).toISOString(),
              row.path,
              row.visitor,
              row.session,
              '',
              '',
              '',
              row.referrer ?? '',
              'legacy',
            );
          for (const row of old
            .prepare('SELECT c.*,v.visitor FROM clicks c LEFT JOIN views v ON v.id=c.view_id')
            .iterate() as Iterable<any>)
            insert.run(
              sourceId + row.id,
              'click',
              new Date(row.ts).toISOString(),
              row.path,
              row.visitor ?? '',
              row.session ?? '',
              row.url,
              row.label,
              row.zone,
              '',
              'legacy',
            );
        })();
      } finally {
        old.close();
      }
    }
  } finally {
    dbOut.close();
  }
}
