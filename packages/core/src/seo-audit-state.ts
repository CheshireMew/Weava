import { entrySchema, type Entry, type PublishedEntry, type Release } from '@weava/contracts';
import { digest } from '../../runtime-common/src/identity.ts';
import type { SeoAudit, SeoAuditOptions, SeoDuplicateGroup, SeoFinding } from './seo-audit-models.ts';
export function createAuditContext(release: Release, options: SeoAuditOptions) {
  const entries = release.entries.filter((entry) => entry.visibility !== 'private'),
    publicRelease = { ...release, entries };
  const originalCount = entries.length;
  const additional = new Set([...(options.previous?.pages.filter(page => page.id.startsWith('url:')).map(page => page.id) ?? []),
  ...Object.keys(options.responses ?? {}).filter(key => key.startsWith('url:') && !/\/(?:robots\.txt|[^/?]*sitemap[^/?]*)(?:\?|$)/i.test(new URL(key.slice(4)).pathname))]);
  for (const key of additional) {
    const url = new URL(key.slice(4));
    const response = options.responses?.[key];
    if (response?.headers?.['content-type'] && !/html/i.test(response.headers['content-type'])) continue;
    entries.push({ ...entrySchema.parse({ id: key, kind: 'page', path: url.pathname + url.search, title: url.pathname }), revisionId: 0 } as any);
  }
  const findings: SeoFinding[] = [],
    duplicateGroups: SeoDuplicateGroup[] = [],
    pages: SeoAudit['pages'] = [],
    hashes: string[] = [];
  const titles = new Map<string, Entry[]>(),
    descriptions = new Map<string, Entry[]>(),
    contents = new Map<string, Entry[]>();
  const incoming = new Set<string>(),
    paths = new Set([...entries.map((entry) => new URL(entry.path, release.settings.domain).pathname), ...(options.customPaths ?? [])]);
  const add = (
    entry: Entry,
    rule: string,
    message: string,
    action: string,
    evidence = '',
    severity: SeoFinding['severity'] = 'warning',
    groupId?: string,
  ) =>
    findings.push({
      id: digest([entry.id, rule, evidence, groupId]).slice(0, 24),
      rule,
      severity,
      entryId: entry.id,
      path: entry.path,
      message,
      action,
      evidence,
      ...(groupId ? { groupId } : {}),
    });
  const group = (map: Map<string, Entry[]>, value: string, entry: Entry) => {
    if (!value) return;
    const items = map.get(value);
    if (items) items.push(entry);
    else map.set(value, [entry]);
  };
  const base = release.settings.domain;
  const navigation = (items: typeof release.settings.navigation) =>
    items.forEach((item) => {
      try {
        const path = item.url.startsWith('entry:')
          ? entries.find((entry) => entry.id === item.url.slice(6))?.path
          : item.url;
        if (path) {
          const url = new URL(path, base);
          if (url.origin === new URL(base).origin) incoming.add(url.pathname);
        }
      } catch { }
      navigation(item.children ?? []);
    });
  navigation(release.settings.navigation);
  return { release, options, entries, publicRelease, originalCount, additional, findings, duplicateGroups, pages, hashes, titles, descriptions, contents, incoming, paths, add, group, base };
}
export type AuditContext = ReturnType<typeof createAuditContext>;
export function reuseAuditPage(context: AuditContext, entry: PublishedEntry) {
  const { options, pages, findings, incoming, group, titles, descriptions, contents, base } = context;
  const prior = options.previous?.pages.find(page => page.id === entry.id);
  if (prior && !options.responses?.[entry.id]) {
    pages.push(prior);
    findings.push(...(options.previous?.findings.filter(finding => finding.entryId === entry.id && !['duplicate-title', 'duplicate-description', 'duplicate-content', 'orphan', 'internal-link', 'sitemap-missing', 'robots-blocked', 'canonical-target', 'sitemap-policy', 'sitemap-unavailable', 'robots-unavailable'].includes(finding.rule)) ?? []));
    if (prior.facts) {
      for (const path of prior.facts.links) incoming.add(path);
      if (prior.indexable && prior.canonical === new URL(entry.path, base).href) {
        group(titles, prior.facts.title, entry); group(descriptions, prior.facts.description, entry); group(contents, prior.facts.contentHash, entry);
      }
    }
    return true;
  }
  return false;
}
