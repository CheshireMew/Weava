import type { Release } from '@weava/contracts';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { digest } from '../../runtime-common/src/identity.ts';
import type { SeoAudit, SeoAuditOptions, SeoDuplicateGroup } from './seo-audit-models.ts';
import { auditEntryPage } from './seo-audit-pages.ts';
import { applyAuditRules } from './seo-audit-rules.ts';
import { createAuditContext } from './seo-audit-state.ts';
import { siteRoutes } from './site-routes.ts';
import type { Site } from './site.ts';
export type { SeoAudit, SeoAuditOptions, SeoDuplicateGroup, SeoFinding } from './seo-audit-models.ts';
export { fetchAuditResponses } from './seo-crawl.ts';
type AuditSite = Pick<Site, 'root' | 'store'>;
export function auditBasis(site: AuditSite, target: SeoAudit['target']) {
  const folder = join(site.root, 'extensions'),
    code: [string, string][] = [];
  const visit = (path: string, prefix = '') => {
    for (const item of readdirSync(path, { withFileTypes: true })) {
      if (item.isDirectory()) visit(join(path, item.name), prefix + item.name + '/');
      else if (item.isFile() && (item.name.endsWith('.mjs') || item.name === 'manifest.json'))
        code.push([
          prefix + item.name,
          digest(readFileSync(join(path, item.name)).toString('base64')),
        ]);
    }
  };
  if (existsSync(folder)) visit(folder);
  const content =
    target === 'published'
      ? (site.store.state('release') ?? '')
      : ['entry', 'settings', 'type', 'layout', 'term', 'extension-config'].flatMap((scope) =>
        (site.store.raw.prepare('SELECT id,revision FROM records WHERE scope=? ORDER BY id').all(scope) as { id: string; revision: number }[]).map((row) => [scope, row.id, row.revision]),
      );
  return digest([
    content,
    code.sort(([a], [b]) => a.localeCompare(b)),
    siteRoutes(site.root).build?.manifest ?? null,
    site.store.raw.prepare("SELECT id,revision FROM records WHERE scope='extension-config' ORDER BY id").all(),
  ]);
}
export async function auditRelease(release: Release, options: SeoAuditOptions = {}): Promise<SeoAudit> {
  const context = createAuditContext(release, options);
  for (const entry of context.entries) await auditEntryPage(context, entry);
  const { complete, extra } = applyAuditRules(context);
  const { entries, originalCount, findings, duplicateGroups, pages, hashes, base } = context;
  const basis = options.basis ?? digest(release),
    id = digest([
      basis,
      options.target,
      !!options.responses,
      pages,
      findings,
      duplicateGroups,
      hashes,
      options.crawl,
      new Date().toISOString().slice(0, 10),
      3,
    ]);
  return {
    id,
    rulesVersion: 3,
    createdAt: new Date().toISOString(),
    releaseId: release.id,
    basis,
    target: options.target ?? 'published',
    coverage: {
      eligible: entries.length,
      checked: pages.filter((page) => page.status === 'checked').length,
      unavailable: pages.filter((page) => page.status === 'unavailable').length,
      excludedPrivate: release.entries.length - originalCount,
      source: options.responses ? 'http-response' : 'publication-render',
      paginationChecked: options.crawl ? pages.filter(page => page.id.startsWith('url:') && page.status === 'checked' && (/\/page\/[1-9]\d*\/$/.test(new URL(page.path, base).pathname) || new URL(page.path, base).searchParams.has('page'))).length : extra.filter(
        ([, response]) =>
          !response.error && !!response.html && response.status >= 200 && response.status < 300,
      ).length,
      linkDiscoveryComplete: complete,
    },
    pages,
    findings: [...new Map(findings.map((item) => [item.id, item])).values()],
    duplicateGroups,
    ...(options.crawl ? { crawl: options.crawl } : {}),
  };
}
export function storeAudit(site: Pick<Site, 'store'>, report: SeoAudit) {
  const existing = site.store.get('seo-audit', report.id);
  return existing ?? site.store.put('seo-audit', report.id, report, null, '网站检查');
}
/** Read old reports without repeating the same full path list in every finding. */
export function compactAudit(report: SeoAudit): SeoAudit {
  if (report.rulesVersion !== 1 || report.duplicateGroups) return report;
  const groups = new Map<string, SeoDuplicateGroup>();
  const findings = report.findings.map(finding => {
    if (!['duplicate-title', 'duplicate-description', 'duplicate-content'].includes(finding.rule)) return finding;
    const key = finding.rule + '\0' + finding.evidence;
    let group = groups.get(key);
    if (!group) { group = { id: digest(key).slice(0, 24), rule: finding.rule, paths: [] }; groups.set(key, group); }
    group.paths.push(finding.path);
    return { ...finding, evidence: '', groupId: group.id };
  });
  return { ...report, findings, duplicateGroups: [...groups.values()] };
}
export function auditStatus(site: AuditSite, report: SeoAudit, basis = auditBasis(site, report.target)) {
  return {
    ...compactAudit(report),
    stale:
      report.rulesVersion !== 3 ||
      report.basis !== basis ||
      report.createdAt.slice(0, 10) !== new Date().toISOString().slice(0, 10),
  };
}

export function seoAudits(site: AuditSite) {
  const bases = new Map<SeoAudit['target'], string>();
  return site.store
    .list('seo-audit')
    .map((row) => {
      const report = row.value as SeoAudit;
      if (!bases.has(report.target)) bases.set(report.target, auditBasis(site, report.target));
      return auditStatus(site, report, bases.get(report.target)!);
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
