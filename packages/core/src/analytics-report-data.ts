import type Database from 'better-sqlite3';
import { realtimeReport } from './analytics-realtime.ts';
import { normalizePath } from './paths.ts';
import { filters, byViews, type ReportContext } from './analytics-report-context.ts';
const readRows =
  (db: Database.Database) =>
  (sql: string, ...args: any[]) =>
    db.prepare(sql).all(...args) as any[];

function pageData(db: Database.Database, context: ReportContext, metricsTable: string) {
  const { params, wants, current, upper } = context,
    all = readRows(db);
  const pages = wants('overview')
    ? all(
        `SELECT bucket path,views,visitors,clicks,0 entries,0 exits,active_ms activeMs FROM ${metricsTable} WHERE scope='page' AND period=1`,
      )
    : [];
  const pageMap = new Map(pages.map((row) => [row.path, row]));
  if (wants('overview'))
    for (const [column, prefix, ts] of [
      ['entries', 'first_', 'first_ts'],
      ['exits', 'last_', 'last_ts'],
    ] as const) {
      const selected = filters(params, 'o', prefix, 'o.channel');
      for (const row of all(
        `SELECT o.${prefix}path path,COUNT(*) count FROM weava_report_sessions s JOIN weava_report_origins o USING(visitor_key,session_key) WHERE s.period=1 AND o.${ts}>=? AND o.${ts}<?${selected.sql} GROUP BY o.${prefix}path`,
        current,
        upper,
        ...selected.args,
      ))
        if (pageMap.has(row.path)) pageMap.get(row.path)![column] = row.count;
    }
  for (const page of pages)
    page.averageActiveMs = page.views ? Math.round(page.activeMs / page.views) : 0;
  return pages;
}

function sourceData(db: Database.Database, context: ReportContext) {
  const { wants } = context,
    all = readRows(db);
  const engines = new Map<string, any>();
  if (wants('overview', 'sources'))
    for (const row of all(
      `SELECT o.engine name,o.channel,s.period,s.first_day date,COUNT(*) sessions,SUM(s.views) views,MIN(s.first_order) first_order FROM weava_report_sessions s JOIN weava_report_origins o USING(visitor_key,session_key) WHERE o.engine<>'' GROUP BY o.engine,s.period,s.first_day ORDER BY s.period DESC,first_order`,
    )) {
      const engine = engines.get(row.name) ?? {
        name: row.name,
        channel: row.channel,
        sessions: 0,
        views: 0,
        daily: [],
        previousViews: 0,
        previousSessions: 0,
        previousDaily: [],
      };
      if (row.period) {
        engine.sessions += row.sessions;
        engine.views += row.views;
        engine.daily.push({
          date: row.date,
          sessions: row.sessions,
          views: row.views,
        });
      } else {
        engine.previousSessions += row.sessions;
        engine.previousViews += row.views;
        engine.previousDaily.push({
          date: row.date,
          sessions: row.sessions,
          views: row.views,
        });
      }
      engines.set(row.name, engine);
    }
  return {
    engines: [...engines.values()],
    sources: wants('sources')
      ? all(`SELECT o.channel,CASE WHEN COUNT(DISTINCT o.referrer)=1 THEN NULLIF(MIN(o.referrer),'') ELSE NULL END host,weava_known_source(o.source,o.engine,o.referrer) name,SUM(s.views) views,COUNT(*) sessions,COUNT(DISTINCT s.visitor_key) visitors
        FROM weava_report_sessions s JOIN weava_report_origins o USING(visitor_key,session_key) WHERE s.period=1 GROUP BY o.channel,name HAVING name<>'' ORDER BY MIN(s.first_order)`).sort(
          byViews,
        )
      : [],
    campaigns: wants('sources')
      ? all(
          `SELECT o.source,o.medium,o.campaign,COUNT(*) sessions,SUM(s.views) views FROM weava_report_sessions s JOIN weava_report_origins o USING(visitor_key,session_key) WHERE s.period=1 AND (o.source<>'' OR o.campaign<>'') GROUP BY o.source,o.medium,o.campaign ORDER BY views DESC,MIN(s.first_order)`,
        )
      : [],
  };
}

function audienceData(db: Database.Database, context: ReportContext, totals: { visitors: number }) {
  const { wants, needVisitors } = context,
    all = readRows(db);
  const dimension = (key: string) =>
    !(key === 'country' ? wants('sources', 'filters') : wants('devices', 'filters'))
      ? []
      : all(
          `SELECT COALESCE(NULLIF(${key},''),'未知') name,COUNT(*) visitors FROM weava_report_visitors GROUP BY name`,
        )
          .map((row) => ({
            ...row,
            share: totals.visitors ? row.visitors / totals.visitors : 0,
          }))
          .sort((a, b) => b.visitors - a.visitors || a.name.localeCompare(b.name));
  const visitorRows = (order: string) =>
    !needVisitors
      ? []
      : all('SELECT * FROM weava_report_visitors ORDER BY ' + order + ' LIMIT 100').map(
          ({ first_order, last_order, ...row }) => row,
        );
  return {
    countries: dimension('country'),
    browsers: dimension('browser'),
    operatingSystems: dimension('os'),
    devices: dimension('device'),
    models: dimension('model'),
    recentVisitors: visitorRows('lastSeen DESC,first_order'),
    activeVisitors: visitorRows('views DESC,first_order'),
  };
}

export function readReportData(
  db: Database.Database,
  context: ReportContext,
  metricsTable: string,
) {
  const { wants } = context,
    all = readRows(db);
  const metricAt = (period: number) =>
    (db
      .prepare(
        `SELECT views,visitors,sessions,clicks,active_ms activeMs FROM ${metricsTable} WHERE scope='total' AND period=?`,
      )
      .get(period) as any) ?? {
      views: 0,
      visitors: 0,
      sessions: 0,
      clicks: 0,
      activeMs: 0,
    };
  const { activeMs, ...totals } = metricAt(1),
    { activeMs: previousActive, ...previous } = metricAt(0);
  const daily = wants('overview', 'sources')
    ? all(`SELECT bucket date,SUM(CASE WHEN period=1 THEN views ELSE 0 END) views,SUM(CASE WHEN period=1 THEN visitors ELSE 0 END) visitors,
      SUM(CASE WHEN period=1 THEN sessions ELSE 0 END) sessions,SUM(CASE WHEN period=1 THEN clicks ELSE 0 END) clicks,
      SUM(CASE WHEN period=0 THEN views ELSE 0 END) previousViews,SUM(CASE WHEN period=0 THEN visitors ELSE 0 END) previousVisitors
      FROM ${metricsTable} WHERE scope='day' GROUP BY bucket`)
    : [];
  return {
    totals,
    previous,
    activeMs,
    daily,
    pages: pageData(db, context, metricsTable),
    ...sourceData(db, context),
    ...audienceData(db, context, totals),
    links: wants('actions')
      ? all(
          "SELECT e.path,f.url,f.zone,f.label,COUNT(*) clicks FROM weava_report_events e JOIN analytics_facts f ON f.id=e.id WHERE e.period=1 AND e.kind='click' GROUP BY e.path,f.url,f.zone,f.label ORDER BY clicks DESC,MIN(e.event_order)",
        )
      : [],
    actions: wants('actions')
      ? all(
          "SELECT f.label name,COUNT(*) count FROM weava_report_events e JOIN analytics_facts f ON f.id=e.id WHERE e.period=1 AND e.kind='event' GROUP BY f.label ORDER BY MIN(e.event_order)",
        )
      : [],
  };
}

export function freshReportData(db: Database.Database, context: ReportContext) {
  const { params, wants, current, upper, clock } = context;
  return {
    realtime: realtimeReport(
      db,
      new URLSearchParams(params.get('path') ? { path: normalizePath(params.get('path')!) } : {}),
      clock,
    ),
    crawlers: wants('actions')
      ? (
          db
            .prepare(
              'SELECT agent,path,status,COUNT(*) requests FROM crawler_requests WHERE ts>=? AND ts<?' +
                (params.get('path') ? ' AND path=?' : '') +
                ' GROUP BY agent,path,status ORDER BY requests DESC',
            )
            .all(
              current,
              upper,
              ...(params.get('path') ? [normalizePath(params.get('path')!)] : []),
            ) as any[]
        ).map((row) => ({ ...row, identity: 'declared-user-agent' }))
      : [],
    legacySources: db.prepare('SELECT id,path FROM legacy_sources').all() as {
      id: string;
      path: string;
    }[],
  };
}
