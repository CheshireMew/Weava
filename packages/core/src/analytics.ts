import type Database from 'better-sqlite3';
import { join } from 'node:path';
import { AnalyticsGeo } from './analytics-geo.ts';
import { AnalyticsCollector } from './analytics-collector.ts';
import { openAnalyticsDatabase, type AnalyticsDatabaseOptions } from './analytics-schema.ts';
import { analyticsCsv } from './analytics-export.ts';
import { importViewTotals, viewTotals, lifetimeViews, type HistoricalViewImport } from './analytics-views.ts';
import type { AnalyticsContext } from './analytics-dimensions.ts';
import { analyticsReport, realtimeReport, visitorReport } from './analytics-reports.ts';
import { mergeWordpressAnalytics } from './analytics-wordpress.ts';
import { discoveryReport } from './analytics-discovery.ts';
import { acquireInstanceWriter, type InstanceWriter } from './instance-access.ts';
import { previewAnalyticsArchive, archiveAnalytics, listAnalyticsArchives, archivedAnalyticsDays, restoreAnalyticsArchive } from './analytics-archive.ts';
import { readEntryPaths, type EntryPathSource } from './entry-paths.ts';
export { csv } from './analytics-export.ts';
export type { HistoricalViewImport } from './analytics-views.ts';
export interface AnalyticsOptions extends AnalyticsDatabaseOptions { entryPaths?: EntryPathSource }
/** Public analytics API; database lifecycle and each operation have separate owners. */
export class Analytics {
  raw!: Database.Database;
  geo!: AnalyticsGeo;
  private writer: InstanceWriter;
  private collector: AnalyticsCollector;
  private entryPaths: EntryPathSource;
  constructor(private root: string, options: AnalyticsOptions = {}) {
    this.entryPaths = options.entryPaths ?? (() => readEntryPaths(root));
    this.writer = acquireInstanceWriter(root);
    try {
      this.geo = new AnalyticsGeo(root);
      this.raw = openAnalyticsDatabase(root, options);
      this.collector = new AnalyticsCollector(this.raw, root, this.geo);
    }
    catch (error) {
      if (this.raw?.open)
        this.raw.close();
      this.geo?.close();
      this.writer.release();
      throw error;
    }
  }
  collect(value: any, agent: string, allowed: Set<string>, context: AnalyticsContext = {}) { return this.collector.collect(value, agent, allowed, context); }
  collectionStatus() { const archives = listAnalyticsArchives(this.raw).filter(row => !row.restoredAt); return { ...this.collector.status(), archives: archives.length, archivedBefore: archives.map(row => row.before).sort().at(-1) ?? null }; }
  previewArchive(before: string) { return this.raw.transaction(() => previewAnalyticsArchive(this.raw, before)).deferred(); }
  archive(before: string, review: string, budgetBytes?: number,jobId?:string) { return archiveAnalytics(this.raw, this.root, before, review, budgetBytes,jobId); }
  archives() { return listAnalyticsArchives(this.raw).map(row => ({ ...row, path: join(this.root, 'archives', 'analytics', row.id + '.sqlite') })); }
  archiveDays(start: string, end: string, page = 1) { return archivedAnalyticsDays(this.raw, start, end, page); }
  restoreArchive(id: string,jobId?:string) { return restoreAnalyticsArchive(this.raw, this.root, id,jobId); }
  discovery(params: URLSearchParams, timezone = 'Asia/Shanghai') { return discoveryReport(this.raw, params, timezone); }
  recordMissing(...args: Parameters<AnalyticsCollector['recordMissing']>) { return this.collector.recordMissing(...args); }
  recordCrawler(...args: Parameters<AnalyticsCollector['recordCrawler']>) { return this.collector.recordCrawler(...args); }
  importViewTotals(input: HistoricalViewImport) { return importViewTotals(this.raw, input); }
  viewTotals(entries: {
    id: string;
    path: string;
  }[]) { return viewTotals(this.raw, entries, this.entryPaths); }
  lifetime(pathFilter?: string) { return lifetimeViews(this.raw, pathFilter); }
  report(params: URLSearchParams, timezone = 'Asia/Shanghai') {
    return mergeWordpressAnalytics(this.raw, {
      ...analyticsReport(this.raw, params, timezone),
      ...this.lifetime(params.get('path') || undefined),
      geo: this.geo.status(),
    }, params, this.entryPaths);
  }
  realtime(params = new URLSearchParams()) {
    return realtimeReport(this.raw, params);
  }
  visitor(id: string, params = new URLSearchParams(), timezone = 'Asia/Shanghai') {
    return visitorReport(this.raw, id, params, timezone, this.entryPaths);
  }
  export(params: URLSearchParams, timezone = 'Asia/Shanghai') { return analyticsCsv(this.report(params, timezone), params.get('dataset') || 'pages'); }
  close() { this.geo.close(); if (this.raw.open)
    this.raw.close(); this.writer.release(); }
}
