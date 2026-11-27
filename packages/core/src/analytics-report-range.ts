import type Database from 'better-sqlite3';
import { BoundedCache } from './cache.ts';
import { dayStart, shiftDay } from './analytics-dates.ts';
import {
  referral,
  analyticsKnownSourceName,
  analyticsSourceChannel,
  analyticsSourceEngine,
  analyticsSourceName,
} from './analytics-dimensions.ts';
import {
  captureGroupedMetrics,
  refreshGroupedMetrics,
  rangeMetricRows,
} from './analytics-aggregates.ts';
import {
  dimensions,
  eventChannel,
  filters,
  type ReportContext,
} from './analytics-report-context.ts';
const initialized = new WeakSet<Database.Database>();
const referrals = new BoundedCache<string, ReturnType<typeof referral>>(512);
function referralFallback(value: any) {
  const key = String(value || '');
  let found = referrals.get(key);
  if (!found) {
    found = referral(key);
    referrals.set(key, found);
  }
  return found;
}
interface PreparedRange {
  key: string;
  sessions: boolean;
  visitors: boolean;
  metrics?: boolean;
}
const ranges = new WeakMap<Database.Database, { key: string; cursor: number; origins: boolean }>();
const filtered = new WeakMap<Database.Database, PreparedRange>();

/** Configuring temp storage must happen before opening the report read transaction. */
export function reportRangePlan(db: Database.Database, context: ReportContext) {
  const { previousStart, end, timezone } = context;
  const rangeKey = JSON.stringify([previousStart, end, timezone]),
    oldRange = ranges.get(db);
  const feed = db.prepare('SELECT MIN(seq) first,MAX(seq) last FROM analytics_changes').get() as {
    first: number | null;
    last: number | null;
  };
  const rebuild =
    !oldRange ||
    oldRange.key !== rangeKey ||
    oldRange.cursor < (feed.first ?? 1) - 1 ||
    oldRange.cursor > (feed.last ?? 0) ||
    !db.prepare("SELECT 1 FROM temp.sqlite_master WHERE name='weava_report_range'").get();
  if (rebuild) {
    // SQLite keeps a bounded page cache and spills larger ranges automatically.
    // Do not scan every event a second time merely to estimate the scan's memory.
    db.pragma('temp_store=FILE');
    db.pragma('temp.cache_size=-32768');
  }
  if (!initialized.has(db)) {
    db.function(
      'weava_channel',
      { deterministic: true },
      (value: any) => referralFallback(value).channel,
    );
    db.function(
      'weava_engine',
      { deterministic: true },
      (value: any) => referralFallback(value).engine,
    );
    db.function('weava_engine_name', { deterministic: true }, (engine: any, source: any) =>
      analyticsSourceEngine(String(engine || ''), String(source || '')),
    );
    db.function(
      'weava_source_name',
      { deterministic: true },
      (source: any, engine: any, referrer: any) =>
        analyticsSourceName(String(source || ''), String(engine || ''), String(referrer || '')),
    );
    db.function(
      'weava_known_source',
      { deterministic: true },
      (source: any, engine: any, referrer: any) =>
        analyticsKnownSourceName(
          String(source || ''),
          String(engine || ''),
          String(referrer || ''),
        ),
    );
    db.function(
      'weava_source_channel',
      { deterministic: true },
      (channel: any, name: any, referrer: any) =>
        analyticsSourceChannel(String(channel || ''), String(name || ''), String(referrer || '')),
    );
    initialized.add(db);
  }
  return { rangeKey, oldRange, rebuild };
}

type RangePlan = ReturnType<typeof reportRangePlan>;
function refreshRange(db: Database.Database, context: ReportContext, plan: RangePlan) {
  const { previousStart, days, timezone, needSessions, needVisitors, needDimensions, params } =
    context;
  const { oldRange, rebuild } = plan;
  const changes = db
    .prepare('SELECT MIN(seq) first,MAX(seq) last FROM analytics_changes')
    .get() as { first: number | null; last: number | null };
  const cursor = changes.last ?? 0;
  const refresh =
    rebuild || oldRange!.cursor < (changes.first ?? 1) - 1 || oldRange!.cursor > cursor;
  const delta = !refresh && cursor > oldRange!.cursor;
  if (delta) {
    db.exec(`CREATE TEMP TABLE IF NOT EXISTS weava_report_changed(id TEXT PRIMARY KEY);DELETE FROM weava_report_changed;
        CREATE TEMP TABLE IF NOT EXISTS weava_report_dirty_sessions(visitor_key TEXT,session_key TEXT,PRIMARY KEY(visitor_key,session_key));DELETE FROM weava_report_dirty_sessions;
        CREATE TEMP TABLE IF NOT EXISTS weava_report_dirty_visitors(id TEXT PRIMARY KEY);DELETE FROM weava_report_dirty_visitors;`);
    db.prepare(
      'INSERT OR IGNORE INTO weava_report_changed SELECT id FROM analytics_changes WHERE seq>?',
    ).run(oldRange!.cursor);
    db.prepare(
      'INSERT OR IGNORE INTO weava_report_dirty_sessions SELECT visitor_key,session_key FROM analytics_changes WHERE seq>?',
    ).run(oldRange!.cursor);
    db.exec(`INSERT OR IGNORE INTO weava_report_dirty_sessions SELECT visitor_key,session_key FROM weava_report_range WHERE id IN (SELECT id FROM weava_report_changed);
        INSERT OR IGNORE INTO weava_report_changed SELECT id FROM weava_report_range WHERE (visitor_key,session_key) IN weava_report_dirty_sessions;
        INSERT OR IGNORE INTO weava_report_dirty_visitors SELECT visitor_key FROM weava_report_dirty_sessions;`);
    if (filtered.get(db)?.metrics)
      captureGroupedMetrics(
        db,
        'weava_report_metrics',
        rangeMetricRows(
          'SELECT * FROM weava_report_events WHERE visitor_key IN weava_report_dirty_visitors',
          'SELECT id FROM weava_report_changed',
        ),
      );
  }
  let origins = !refresh && !!oldRange?.origins;
  const rangeSelect = (
    changed = false,
  ) => `SELECT e.id,e.kind,e.ts,e.path,e.visitor_key,e.session_key,e.session_token,e.active_ms,
      d.aligned,d.period,e.ts||e.id event_order
      FROM weava_report_days d JOIN analytics_facts e ${changed ? '' : 'INDEXED BY analytics_fact_date'} ON e.ts>=d.lower AND e.ts<d.upper${changed ? ' WHERE e.id IN (SELECT id FROM analytics_changes WHERE seq>?)' : ''}`;
  const originsSelect = (
    changed = false,
  ) => `WITH keys AS MATERIALIZED (SELECT DISTINCT visitor_key,session_key FROM weava_report_range WHERE kind='view'${changed ? ' AND (visitor_key,session_key) IN weava_report_dirty_sessions' : ''})
      SELECT b.visitor_key,b.session_key,f.ts first_ts,l.ts last_ts,f.path first_path,l.path last_path,
        f.country first_country,f.browser first_browser,f.os first_os,f.device first_device,f.model first_model,
        l.country last_country,l.browser last_browser,l.os last_os,l.device last_device,l.model last_model,
        ${eventChannel} channel,weava_engine_name(COALESCE(NULLIF(f.engine,''),weava_engine(f.referrer)),f.source) engine,
        f.referrer,f.source,f.medium,f.campaign
      FROM keys k JOIN analytics_session_bounds b ON b.visitor_key=k.visitor_key AND b.session_key=k.session_key
      JOIN analytics_facts f ON f.id=b.first_id JOIN analytics_facts l ON l.id=b.last_id`;
  if (refresh) {
    db.exec(
      'DROP TABLE IF EXISTS temp.weava_report_days;DROP TABLE IF EXISTS temp.weava_report_range;DROP TABLE IF EXISTS temp.weava_report_origins;CREATE TEMP TABLE weava_report_days(day TEXT,aligned TEXT,period INTEGER,lower TEXT,upper TEXT);',
    );
    const insertDay = db.prepare('INSERT INTO weava_report_days VALUES(?,?,?,?,?)');
    let lower = dayStart(previousStart, timezone);
    for (let offset = 0; offset < days * 2; offset++) {
      const day = shiftDay(previousStart, offset),
        upper = dayStart(shiftDay(day, 1), timezone),
        period = Number(offset >= days);
      insertDay.run(day, period ? day : shiftDay(day, days), period, lower, upper);
      lower = upper;
    }
    db.exec(`CREATE TEMP TABLE weava_report_range AS ${rangeSelect()};CREATE UNIQUE INDEX temp.weava_report_range_id ON weava_report_range(id);
        CREATE INDEX temp.weava_report_range_session ON weava_report_range(visitor_key,session_key,kind);
        CREATE INDEX temp.weava_report_range_visitor ON weava_report_range(visitor_key,event_order);`);
  } else if (cursor > oldRange!.cursor) {
    const last = oldRange!.cursor;
    db.prepare(
      'DELETE FROM weava_report_range WHERE id IN (SELECT id FROM analytics_changes WHERE seq>?)',
    ).run(last);
    db.prepare('INSERT INTO weava_report_range ' + rangeSelect(true)).run(last);
    if (origins) {
      db.exec(
        'DELETE FROM weava_report_origins WHERE (visitor_key,session_key) IN weava_report_dirty_sessions;INSERT INTO weava_report_origins ' +
          originsSelect(true),
      );
    }
    db.exec(
      'INSERT OR IGNORE INTO weava_report_changed SELECT id FROM weava_report_range WHERE (visitor_key,session_key) IN weava_report_dirty_sessions',
    );
  }
  if (!origins && (needSessions || needVisitors || needDimensions || params.get('channel'))) {
    db.exec(`CREATE INDEX IF NOT EXISTS temp.weava_report_range_session ON weava_report_range(visitor_key,session_key,kind);
        CREATE TEMP TABLE weava_report_origins AS ${originsSelect()};CREATE UNIQUE INDEX temp.weava_report_origin_key ON weava_report_origins(visitor_key,session_key);`);
    origins = true;
  }
  return { cursor, origins, refresh, delta };
}

function filterRange(
  db: Database.Database,
  context: ReportContext,
  plan: RangePlan,
  range: ReturnType<typeof refreshRange>,
) {
  const { selection, params, needSessions, needVisitors, needDimensions } = context;
  const { rangeKey } = plan;
  const { refresh, delta } = range;
  const filteredKey = JSON.stringify([rangeKey, selection]),
    old = filtered.get(db);
  const reuse =
    !refresh &&
    old?.key === filteredKey &&
    !!db.prepare("SELECT 1 FROM temp.sqlite_master WHERE name='weava_report_events'").get();
  const prepared = reuse ? { ...old! } : { key: filteredKey, sessions: false, visitors: false };
  const needsFacts = !!params.get('channel') || dimensions.some((key) => !!params.get(key));
  const filter = filters(
    params,
    needsFacts ? 'f' : 'r',
    '',
    'COALESCE(o.channel,' + eventChannel + ')',
  );
  if (!reuse) {
    const previous = db
      .prepare("SELECT type FROM temp.sqlite_master WHERE name='weava_report_events'")
      .get() as { type: string } | undefined;
    if (previous)
      db.exec(`DROP ${previous.type === 'view' ? 'VIEW' : 'TABLE'} temp.weava_report_events`);
    db.exec(
      'DROP TABLE IF EXISTS temp.weava_report_sessions;DROP TABLE IF EXISTS temp.weava_report_visitors;',
    );
    if (!selection.some(Boolean)) {
      // An unfiltered report can share the range instead of copying every event a second time.
      db.exec(`CREATE TEMP VIEW weava_report_events AS SELECT * FROM weava_report_range;
        CREATE INDEX IF NOT EXISTS temp.weava_report_range_kind ON weava_report_range(period,kind);
        CREATE INDEX IF NOT EXISTS temp.weava_report_range_visitor ON weava_report_range(visitor_key,event_order);`);
    } else {
      db.prepare(
        `CREATE TEMP TABLE weava_report_events AS SELECT r.*
      FROM weava_report_range r ${needsFacts ? 'JOIN analytics_facts f ON f.id=r.id' : ''} ${params.get('channel') ? 'LEFT JOIN weava_report_origins o ON o.visitor_key=r.visitor_key AND o.session_key=r.session_key' : ''} WHERE 1=1${filter.sql}`,
      ).run(...filter.args);
      db.exec(`CREATE INDEX temp.weava_report_events_kind ON weava_report_events(period,kind);
      CREATE INDEX temp.weava_report_events_visitor ON weava_report_events(visitor_key,event_order);`);
    }
  } else if (delta && selection.some(Boolean)) {
    db.exec('DELETE FROM weava_report_events WHERE id IN weava_report_changed');
    db.prepare(
      `INSERT INTO weava_report_events SELECT r.* FROM weava_report_range r ${needsFacts ? 'JOIN analytics_facts f ON f.id=r.id' : ''} ${params.get('channel') ? 'LEFT JOIN weava_report_origins o ON o.visitor_key=r.visitor_key AND o.session_key=r.session_key' : ''} WHERE r.id IN weava_report_changed${filter.sql}`,
    ).run(...filter.args);
  }
  const updateSessions = prepared.sessions && delta;
  if (updateSessions)
    db.exec(
      'DELETE FROM weava_report_sessions WHERE (visitor_key,session_key) IN weava_report_dirty_sessions',
    );
  if (updateSessions || (needSessions && !prepared.sessions)) {
    db.exec(
      `${updateSessions ? 'INSERT INTO weava_report_sessions' : 'CREATE TEMP TABLE weava_report_sessions AS'} SELECT visitor_key,session_key,period,COUNT(*) views,MIN(aligned) first_day,MIN(event_order) first_order FROM weava_report_events WHERE kind='view'${updateSessions ? ' AND (visitor_key,session_key) IN weava_report_dirty_sessions' : ''} GROUP BY visitor_key,session_key,period;`,
    );
    if (!prepared.sessions)
      db.exec(
        'CREATE INDEX temp.weava_report_sessions_key ON weava_report_sessions(visitor_key,session_key)',
      );
    prepared.sessions = true;
  }
  const updateVisitors = prepared.visitors && delta;
  if (updateVisitors)
    db.exec('DELETE FROM weava_report_visitors WHERE id IN weava_report_dirty_visitors');
  if (updateVisitors || ((needVisitors || needDimensions) && !prepared.visitors)) {
    db.exec(`${updateVisitors ? 'INSERT INTO weava_report_visitors' : 'CREATE TEMP TABLE weava_report_visitors AS'} WITH aggregates AS(
        SELECT visitor_key id,COUNT(*) views,COUNT(DISTINCT session_token) sessions,MIN(ts) firstSeen,MAX(ts) lastSeen,SUM(active_ms) activeMs,MIN(event_order) first_order,MAX(event_order) last_order
        FROM weava_report_events WHERE period=1 AND kind='view'${updateVisitors ? ' AND visitor_key IN weava_report_dirty_visitors' : ''} GROUP BY visitor_key)
      SELECT v.*,COALESCE(o.first_path,e.path) entryPath,COALESCE(o.last_path,e.path) exitPath,f.country,f.browser,f.os,f.device,f.model,COALESCE(o.channel,${eventChannel}) channel,
        weava_source_name(COALESCE(o.source,f.source),COALESCE(o.engine,f.engine),COALESCE(o.referrer,f.referrer)) source
      FROM aggregates v JOIN weava_report_events e ON e.visitor_key=v.id AND e.event_order=v.last_order
      JOIN analytics_facts f ON f.id=e.id
      LEFT JOIN weava_report_origins o ON o.visitor_key=e.visitor_key AND o.session_key=e.session_key;`);
    if (!prepared.visitors)
      db.exec('CREATE INDEX temp.weava_report_visitors_id ON weava_report_visitors(id)');
    prepared.visitors = true;
  }
  return prepared;
}

export function prepareReportRange(db: Database.Database, context: ReportContext, plan: RangePlan) {
  const range = refreshRange(db, context, plan);
  const prepared = filterRange(db, context, plan, range);
  const { delta } = range;
  const changed = prepared.metrics && delta ? 'SELECT id FROM weava_report_changed' : undefined;
  const metricsTable = refreshGroupedMetrics(
    db,
    'weava_report_metrics',
    rangeMetricRows(
      'SELECT * FROM weava_report_events' +
        (changed ? ' WHERE visitor_key IN weava_report_dirty_visitors' : ''),
      changed,
    ),
    !prepared.metrics,
    changed,
  );
  prepared.metrics = true;
  return { ...range, rangeKey: plan.rangeKey, prepared, metricsTable };
}

export type ReportRange = ReturnType<typeof prepareReportRange>;
export function rememberReportRange(db: Database.Database, range: ReportRange) {
  ranges.set(db, {
    key: range.rangeKey,
    cursor: range.cursor,
    origins: range.origins,
  });
  filtered.set(db, range.prepared);
}
