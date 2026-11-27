import { WeavaError } from '@weava/contracts';
import type Database from 'better-sqlite3';
import { wordpressLifetime } from './analytics-wordpress.ts';
import { normalizePath } from './paths.ts';
import type { EntryPathSource } from './entry-paths.ts';
export interface HistoricalViewImport {
  sourceId: string;
  capturedAt: string;
  entries: { entryId: string; path: string; views: number }[];
}

export function importViewTotals(db: Database.Database, input: HistoricalViewImport) {
  if (
    !input.sourceId?.trim() ||
    !Number.isFinite(Date.parse(input.capturedAt)) ||
    !Array.isArray(input.entries)
  )
    throw new WeavaError('历史浏览量来源或时间无效。');
  const seen = new Set<string>();
  const entries = input.entries.map((item) => {
    if (
      !item.entryId?.trim() ||
      seen.has(item.entryId) ||
      !Number.isSafeInteger(item.views) ||
      item.views < 0
    )
      throw new WeavaError('历史浏览量编号重复或计数无效。');
    seen.add(item.entryId);
    return { ...item, path: normalizePath(item.path) };
  });
  const capturedAt = new Date(input.capturedAt).toISOString();
  return db
    .transaction(() => {
      const find = db.prepare(
        'SELECT source_id,captured_at FROM historical_views WHERE entry_id=?',
      );
      const upsert = db
        .prepare(`INSERT INTO historical_views VALUES(?,?,?,?,?) ON CONFLICT(entry_id) DO UPDATE SET path=excluded.path,views=excluded.views,captured_at=excluded.captured_at
        WHERE historical_views.path<>excluded.path OR historical_views.views<>excluded.views OR historical_views.captured_at<>excluded.captured_at`);
      let changed = 0;
      for (const item of entries) {
        const previous = find.get(item.entryId) as
          | { source_id: string; captured_at: string }
          | undefined;
        if (previous && previous.source_id !== input.sourceId)
          throw new WeavaError(
            '这篇文章已有其他来源的历史浏览量，不能重复叠加：' + item.entryId,
            409,
          );
        if (previous && previous.captured_at > capturedAt)
          throw new WeavaError('历史浏览量快照比已导入的数据旧。', 409);
        changed += upsert.run(
          item.entryId,
          input.sourceId,
          item.path,
          item.views,
          capturedAt,
        ).changes;
      }
      return {
        sourceId: input.sourceId,
        capturedAt,
        entries: entries.length,
        views: entries.reduce((sum, item) => sum + item.views, 0),
        changed,
      };
    })
    .immediate();
}
export function viewTotals(db: Database.Database, entries: { id: string; path: string }[], contentPaths: EntryPathSource = () => entries) {
  const historical = new Map<string, number>(), recorded = new Map<string, number>();
  const wordpress = wordpressLifetime(db, undefined, contentPaths);
  for (let offset = 0;offset < entries.length;offset += 200) {
    const batch = entries.slice(offset, offset + 200), marks = batch.map(() => '?').join(',');
    for (const row of db.prepare(`SELECT entry_id,views FROM historical_views WHERE entry_id IN (${marks})`).all(...batch.map(entry => entry.id)) as { entry_id: string; views: number }[]) historical.set(row.entry_id, row.views);
    for (const row of db.prepare(`SELECT path,views FROM view_counts WHERE path IN (${marks})`).all(...batch.map(entry => normalizePath(entry.path))) as { path: string; views: number }[]) recorded.set(row.path, row.views);
    for (const row of db.prepare(`SELECT d.path,SUM(d.views) views FROM analytics_archive_days d JOIN analytics_archives a ON a.id=d.archive_id WHERE a.restored_at IS NULL AND d.path IN (${marks}) GROUP BY d.path`).all(...batch.map(entry => normalizePath(entry.path))) as { path: string; views: number }[]) recorded.set(row.path, (recorded.get(row.path) ?? 0) + row.views);
  }
  return new Map(
    entries.map((entry) => [
      entry.id,
      (wordpress ? wordpress.entries.get(entry.id) ?? wordpress.pages.get(normalizePath(entry.path)) ?? 0 : historical.get(entry.id) ?? 0) + (recorded.get(normalizePath(entry.path)) ?? 0),
    ]),
  );
}
export function lifetimeViews(db: Database.Database, pathFilter?: string) {
  const path = pathFilter ? normalizePath(pathFilter) : '';
  const pages = new Map<
    string,
    { path: string; views: number; historicalViews: number; recordedViews: number }
  >();
  const page = (path: string) => {
    let row = pages.get(path);
    if (!row) {
      row = { path, views: 0, historicalViews: 0, recordedViews: 0 };
      pages.set(path, row);
    }
    return row;
  };
  for (const row of db
    .prepare(
      'SELECT path,SUM(views) views FROM historical_views' +
      (path ? ' WHERE path=?' : '') +
      ' GROUP BY path',
    )
    .all(...(path ? [path] : [])) as any[])
    page(row.path).historicalViews = row.views;
  for (const row of db
    .prepare(
      'SELECT path,views FROM view_counts WHERE views>0' + (path ? ' AND path=?' : ''),
    )
    .all(...(path ? [path] : [])) as any[])
    page(row.path).recordedViews = row.views;
  for (const row of pages.values()) row.views = row.historicalViews + row.recordedViews;
  for (const row of db.prepare('SELECT d.path,SUM(d.views) views FROM analytics_archive_days d JOIN analytics_archives a ON a.id=d.archive_id WHERE a.restored_at IS NULL' + (path ? ' AND d.path=?' : '') + ' GROUP BY d.path').all(...(path ? [path] : [])) as { path: string; views: number }[]) { const item = page(row.path); item.recordedViews += row.views; item.views = item.historicalViews + item.recordedViews; }
  const rows = [...pages.values()].sort(
    (a, b) => b.views - a.views || a.path.localeCompare(b.path),
  );
  return {
    lifetimeViews: rows.reduce((sum, row) => sum + row.views, 0),
    historicalViews: rows.reduce((sum, row) => sum + row.historicalViews, 0),
    lifetimePages: rows,
  };
}
