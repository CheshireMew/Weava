import type Database from 'better-sqlite3';
import { BoundedCache } from './cache.ts';
import { normalizePath } from './paths.ts';
import { dayStart, shiftDay } from './analytics-dates.ts';
import { archivedLifetime } from './analytics-archive.ts';
import { captureGroupedMetrics, refreshGroupedMetrics } from './analytics-aggregates.ts';
const overviews = new WeakMap<Database.Database, BoundedCache<string, any>>();
const overviewRanges = new WeakMap<Database.Database, { key: string; cursor: number }>();
export function baseMetrics(
  db: Database.Database,
  params: URLSearchParams,
  timezone: string,
  today: string,
) {
  const path = params.get('path') ? normalizePath(params.get('path')!) : '';
  const generation = (
    db.prepare('SELECT events FROM analytics_generations WHERE id=1').get() as {
      events: number;
    }
  ).events;
  let cache = overviews.get(db);
  if (!cache) {
    cache = new BoundedCache(32);
    overviews.set(db, cache);
  }
  const key = JSON.stringify([generation, path, timezone, today]);
  const cached = cache.get(key);
  if (cached) return cached;
  const definitions = [
    { name: '今天', start: today, end: today },
    { name: '昨天', start: shiftDay(today, -1), end: shiftDay(today, -1) },
    { name: '近 7 天', start: shiftDay(today, -6), end: today },
    { name: '近 30 天', start: shiftDay(today, -29), end: today },
  ];
  const rangeKey = JSON.stringify([path, timezone, today]),
    old = overviewRanges.get(db);
  const feed = db.prepare('SELECT MIN(seq) first,MAX(seq) last FROM analytics_changes').get() as {
    first: number | null;
    last: number | null;
  };
  const rebuild =
    !old ||
    old.key !== rangeKey ||
    old.cursor < (feed.first ?? 1) - 1 ||
    old.cursor > (feed.last ?? 0) ||
    !db.prepare("SELECT 1 FROM temp.sqlite_master WHERE name='weava_overview_events'").get();
  if (rebuild) {
    db.exec(
      'DROP TABLE IF EXISTS temp.weava_overview_periods;CREATE TEMP TABLE weava_overview_periods(bucket TEXT PRIMARY KEY,lower TEXT,upper TEXT,path TEXT)',
    );
    const insert = db.prepare('INSERT OR IGNORE INTO weava_overview_periods VALUES(?,?,?,?)');
    for (const period of definitions) {
      const days = Math.round((Date.parse(period.end) - Date.parse(period.start)) / 86400000) + 1;
      for (const [a, b] of [
        [period.start, period.end],
        [shiftDay(period.start, -days), shiftDay(period.start, -1)],
      ])
        insert.run(a + ':' + b, dayStart(a, timezone), dayStart(shiftDay(b, 1), timezone), path);
    }
  }
  const changed =
    !rebuild && old!.cursor < (feed.last ?? 0)
      ? `SELECT id FROM analytics_changes WHERE seq>${old!.cursor}`
      : undefined;
  const rawEvents = `SELECT e.id,e.kind,e.ts,COALESCE(NULLIF(e.visitor,''),e.id) visitor_key,json_array(COALESCE(NULLIF(e.visitor,''),e.id),COALESCE(NULLIF(e.session,''),e.id)) session_token
    FROM events e WHERE e.ts>=(SELECT MIN(lower) FROM weava_overview_periods) AND e.ts<(SELECT MAX(upper) FROM weava_overview_periods)${path ? ' AND e.path=(SELECT path FROM weava_overview_periods LIMIT 1)' : ''}`;
  const periodsToRead = db
    .prepare('SELECT bucket,lower,upper FROM weava_overview_periods')
    .all() as { bucket: string; lower: string; upper: string }[];
  const source = (delta = false) =>
    periodsToRead.map((period) => ({
      sql: `SELECT e.id event_id,e.kind,e.visitor_key visitor,e.session_token session,0 active_ms,
    ${delta ? 'e.id IN (' + changed + ')' : '1'} changed FROM weava_overview_events e WHERE e.ts>='${period.lower}' AND e.ts<'${period.upper}'${delta ? ' AND e.visitor_key IN weava_overview_dirty_visitors' : ''}`,
      group: '',
      keys: { scope: 'overview', bucket: period.bucket, period: 0 },
    }));
  if (rebuild) {
    db.exec(`DROP TABLE IF EXISTS temp.weava_overview_events;CREATE TEMP TABLE weava_overview_events AS ${rawEvents};
      CREATE INDEX temp.weava_overview_event_date ON weava_overview_events(ts);`);
  } else if (changed) {
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS temp.weava_overview_event_id ON weava_overview_events(id);
      CREATE INDEX IF NOT EXISTS temp.weava_overview_event_visitor ON weava_overview_events(visitor_key,ts);
      CREATE TEMP TABLE IF NOT EXISTS weava_overview_dirty_visitors(id TEXT PRIMARY KEY);DELETE FROM weava_overview_dirty_visitors;
      INSERT OR IGNORE INTO weava_overview_dirty_visitors SELECT visitor_key FROM weava_overview_events WHERE id IN (${changed});
      INSERT OR IGNORE INTO weava_overview_dirty_visitors SELECT COALESCE(NULLIF(visitor,''),id) FROM events WHERE id IN (${changed});`);
    captureGroupedMetrics(db, 'weava_overview_metrics', source(true));
    db.exec(
      `DELETE FROM weava_overview_events WHERE id IN (${changed});INSERT INTO weava_overview_events ${rawEvents} AND e.id IN (${changed})`,
    );
  }
  const table = refreshGroupedMetrics(
    db,
    'weava_overview_metrics',
    source(!!changed),
    rebuild,
    changed,
  );
  overviewRanges.set(db, { key: rangeKey, cursor: feed.last ?? 0 });
  const periods = new Map(
    (db.prepare(`SELECT bucket,views,visitors,sessions,clicks FROM ${table}`).all() as any[]).map(
      ({ bucket, ...value }) => [bucket, value],
    ),
  );
  const metrics = (a: string, b: string) =>
    periods.get(a + ':' + b) ?? {
      views: 0,
      visitors: 0,
      sessions: 0,
      clicks: 0,
    };
  const overview = definitions.map((period) => {
    const days = Math.round((Date.parse(period.end) - Date.parse(period.start)) / 86400000) + 1;
    return {
      ...period,
      ...metrics(period.start, period.end),
      previous: metrics(shiftDay(period.start, -days), shiftDay(period.start, -1)),
    };
  });
  const sum = (table: string, column: string) =>
    Number(
      (
        db
          .prepare(
            `SELECT COALESCE(SUM(${column}),0) n FROM ${table}${path ? ' WHERE path=?' : ''}`,
          )
          .get(...(path ? [path] : [])) as any
      ).n,
    );
  const lifetime = {
    views: sum('view_counts', 'views'),
    clicks: sum('analytics_click_counts', 'clicks'),
    visitors: (
      db.prepare('SELECT COUNT(*) n FROM analytics_visitors WHERE path=?').get(path) as any
    ).n,
    sessions: (
      db.prepare('SELECT COUNT(*) n FROM analytics_session_paths WHERE path=?').get(path) as any
    ).n,
  };
  const archived = archivedLifetime(db, path);
  if (archived) {
    lifetime.views += archived.views;
    lifetime.clicks += archived.clicks;
    lifetime.visitors = archived.visitors;
    lifetime.sessions = archived.sessions;
  }
  return cache.set(key, { overview, lifetime });
}
