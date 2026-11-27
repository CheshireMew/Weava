import { WeavaError, type AnalyticsReport } from '@weava/contracts';
export function analyticsCsv(report: AnalyticsReport, dataset = 'pages') {
  const datasets: Record<string, any[]> = {
    pages: report.pages,
    daily: report.daily,
    sources: report.sources,
    countries: report.countries,
    browsers: report.browsers,
    os: report.operatingSystems,
    devices: report.devices,
    models: report.models,
    visitors: report.recentVisitors,
    links: report.links,
    actions: report.actions,
    campaigns: report.campaigns,
    crawlers: report.crawlers,
    lifetime: report.lifetimePages,
  };
  if (!Object.hasOwn(datasets, dataset)) throw new WeavaError('统计导出类型不存在。');
  const columns: Record<string, string[]> = {
    pages: [
      'path',
      'views',
      'visitors',
      'clicks',
      'entries',
      'exits',
      'activeMs',
      'averageActiveMs',
    ],
    daily: [
      'date',
      'views',
      'visitors',
      'sessions',
      'clicks',
      'previousViews',
      'previousVisitors',
    ],
    sources: ['channel', 'host', 'name', 'views', 'sessions', 'visitors'],
    countries: ['name', 'visitors', 'share'],
    browsers: ['name', 'visitors', 'share'],
    os: ['name', 'visitors', 'share'],
    devices: ['name', 'visitors', 'share'],
    models: ['name', 'visitors', 'share'],
    visitors: [
      'id',
      'views',
      'sessions',
      'firstSeen',
      'lastSeen',
      'entryPath',
      'exitPath',
      'country',
      'browser',
      'os',
      'device',
      'model',
      'channel',
      'source',
      'activeMs',
    ],
    links: ['path', 'url', 'zone', 'label', 'clicks'],
    actions: ['name', 'count'],
    campaigns: ['source', 'medium', 'campaign', 'sessions', 'views'],
    crawlers: ['agent', 'path', 'status', 'requests', 'identity'],
    lifetime: ['path', 'views', 'historicalViews', 'recordedViews'],
  };
  return csv(datasets[dataset], columns[dataset]);
}

export function csv(rows: any[], columns?: string[]) {
  if (!rows.length && !columns) return '\ufeff';
  const keys = columns || Object.keys(rows[0]);
  const cell = (v: any) => {
    let text = String(v ?? '');
    // CSV quoting alone does not stop Excel from evaluating attacker-controlled formulas.
    // A tab inside the quoted field keeps dangerous text cells as text; numbers stay numeric.
    if (typeof v === 'string' && /^[\s\p{Cf}\x00-\x1f]*[=+\-@＝＋－＠]/u.test(text)) text = '\t' + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  return (
    '\ufeff' +
    [keys, ...rows.map((r) => keys.map((k) => r[k]))].map((r) => r.map(cell).join(',')).join('\r\n')
  );
}
