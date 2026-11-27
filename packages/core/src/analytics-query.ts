import type Database from 'better-sqlite3';
import { BoundedCache } from './cache.ts';
import { reportContext, type AnalyticsQueryReport } from './analytics-report-context.ts';
import {
  reportRangePlan,
  prepareReportRange,
  rememberReportRange,
  type ReportRange,
} from './analytics-report-range.ts';
import { readReportData, freshReportData } from './analytics-report-data.ts';
import { baseMetrics } from './analytics-report-overview.ts';
import { assembleAnalyticsReport } from './analytics-report-output.ts';
const reports = new WeakMap<Database.Database, BoundedCache<string, AnalyticsQueryReport>>();

/** A report reads and aggregates one range snapshot; only a successful transaction advances its cache. */
export function queryAnalyticsReport(
  db: Database.Database,
  params: URLSearchParams,
  timezone: string,
  clock = Date.now(),
): AnalyticsQueryReport {
  const context = reportContext(params, timezone, clock);
  const { start, end, today, selection, section } = context;
  const generation = db
    .prepare('SELECT events,activity FROM analytics_generations WHERE id=1')
    .get();
  const key = JSON.stringify([start, end, timezone, today, selection, section, generation]);
  let cache = reports.get(db);
  if (!cache) {
    cache = new BoundedCache(12, 8 * 1024 * 1024);
    reports.set(db, cache);
  }
  const cached = cache.get(key);
  if (cached) return { ...structuredClone(cached), ...freshReportData(db, context) };
  const plan = reportRangePlan(db, context);
  let range!: ReportRange;
  const result = db.transaction(() => {
    range = prepareReportRange(db, context, plan);
    return assembleAnalyticsReport(
      context,
      readReportData(db, context, range.metricsTable),
      baseMetrics(db, params, timezone, today),
      freshReportData(db, context),
    );
  })();
  rememberReportRange(db, range);
  cache.set(key, structuredClone(result), JSON.stringify(result).length * 2);
  return result;
}
