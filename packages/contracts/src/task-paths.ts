/** Shared without loading all validators into the login screen. */
export const taskPaths = {
  archiveAnalytics: 'analytics/archive',
  restoreAnalyticsArchive: 'analytics/archive/restore',
  markdownExport: 'export/markdown',
  markdownPreview: 'import/markdown/preview',
  markdownImport: 'import/markdown',
  deleteEntry: 'entries/delete',
  publish: 'publish',
  withdraw: 'withdraw',
  schedule: 'schedule',
  savePlan: 'plans',
  runPlan: 'plans/run',
  optimizeMedia: 'media/optimize',
  uploadMedia: 'media',
  cropMedia: 'media/crop',
  imageVariant: 'media/variant',
  scanStorage: 'maintenance/scan',
  archiveHistory: 'maintenance/archive',
  restoreArchive: 'maintenance/restore',
  backup: 'backup',
  verify: 'verify',
  import: 'import',
  runImportSource: 'import/source',
  importWxr: 'import/wxr',
  seoAudit: 'seo/audit',
} as const;
const paths = new Set<string>(Object.values(taskPaths));
export const submitsTask = (path: string) => paths.has(path.split('?')[0]);
