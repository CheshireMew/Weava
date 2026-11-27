import type { AnalyticsReport } from '../../contracts/src/analytics.ts';
import { shiftDay } from './analytics-dates.ts';
import {
  byViews,
  type AnalyticsQueryReport,
  type ReportContext,
} from './analytics-report-context.ts';
import type { readReportData, freshReportData } from './analytics-report-data.ts';
import type { baseMetrics } from './analytics-report-overview.ts';

export function assembleAnalyticsReport(
  context: ReportContext,
  data: ReturnType<typeof readReportData>,
  overview: ReturnType<typeof baseMetrics>,
  fresh: ReturnType<typeof freshReportData>,
): AnalyticsQueryReport {
  const { section, start, end, previousStart, previousEnd, days, timezone } = context;
  const { totals, previous, activeMs, daily, pages, ...sections } = data;
  const dates = new Map(daily.map((row) => [row.date, row]));
  return {
    ...totals,
    ...(section === 'all' ? {} : { section: section as NonNullable<AnalyticsReport['section']> }),
    range: { start, end, previousStart, previousEnd, days, timezone },
    previous,
    ...overview,
    averageActiveMs: totals.views ? Math.round(activeMs / totals.views) : 0,
    pages: pages.sort(byViews),
    daily: Array.from({ length: days }, (_, offset) => {
      const date = shiftDay(start, offset);
      return (
        dates.get(date) ?? {
          date,
          views: 0,
          visitors: 0,
          sessions: 0,
          clicks: 0,
          previousViews: 0,
          previousVisitors: 0,
        }
      );
    }),
    ...sections,
    ...fresh,
  };
}
