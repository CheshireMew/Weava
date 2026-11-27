import type { AnalyticsReport } from '../../contracts/src/analytics.ts';
import { WeavaError } from '../../contracts/src/errors.ts';
import { dayInZone, dayStart, shiftDay, validDay } from './analytics-dates.ts';
import { normalizePath } from './paths.ts';
export type AnalyticsQueryReport = Omit<
  AnalyticsReport,
  'geo' | 'lifetimeViews' | 'historicalViews' | 'lifetimePages'
>;
export const dimensions = ['country', 'browser', 'os', 'device', 'model'] as const;
export const byViews = (a: any, b: any) =>
  b.views - a.views ||
  String(a.path || a.name || a.host || '').localeCompare(String(b.path || b.name || b.host || ''));
export const eventChannel =
  "weava_source_channel(COALESCE(NULLIF(f.channel,''),weava_channel(f.referrer)),weava_known_source(f.source,f.engine,f.referrer),f.referrer)";
export function filters(
  params: URLSearchParams,
  alias: string,
  prefix = '',
  channel = alias + '.channel',
) {
  const sql: string[] = [],
    args: any[] = [];
  if (params.get('path')) {
    sql.push(`${alias}.${prefix}path=?`);
    args.push(normalizePath(params.get('path')!));
  }
  for (const key of dimensions)
    if (params.get(key)) {
      sql.push(`COALESCE(NULLIF(${alias}.${prefix}${key},''),'未知')=?`);
      args.push(params.get(key));
    }
  if (params.get('channel')) {
    sql.push(channel + '=?');
    args.push(params.get('channel'));
  }
  return { sql: sql.length ? ' AND ' + sql.join(' AND ') : '', args };
}
export function reportContext(params: URLSearchParams, timezone: string, clock: number) {
  const today = dayInZone(new Date(clock), timezone),
    start = params.get('start') || shiftDay(today, -29),
    end = params.get('end') || today;
  if (
    !validDay(start) ||
    !validDay(end) ||
    start > end ||
    (Date.parse(end) - Date.parse(start)) / 86400000 > 3660
  )
    throw new WeavaError('日期范围无效，请选择不超过十年的有效日期。');
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1,
    previousStart = shiftDay(start, -days),
    previousEnd = shiftDay(start, -1);
  const current = dayStart(start, timezone),
    upper = dayStart(shiftDay(end, 1), timezone);
  const section = params.get('section') || 'all';
  if (
    !['all', 'overview', 'sources', 'visitors', 'devices', 'actions', 'filters'].includes(section)
  )
    throw new WeavaError('统计分区无效。');
  const wants = (...sections: string[]) => section === 'all' || sections.includes(section);
  const needSessions = wants('overview', 'sources'),
    needVisitors = wants('visitors'),
    needDimensions = wants('sources', 'devices', 'filters');
  const selection = [
    params.get('path') || '',
    params.get('channel') || '',
    ...dimensions.map((key) => params.get(key) || ''),
  ];
  return {
    params,
    timezone,
    clock,
    today,
    start,
    end,
    days,
    previousStart,
    previousEnd,
    current,
    upper,
    section,
    wants,
    needSessions,
    needVisitors,
    needDimensions,
    selection,
  };
}
export type ReportContext = ReturnType<typeof reportContext>;
