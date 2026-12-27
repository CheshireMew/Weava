import { WeavaError as DomainError } from '@weava/contracts';
import type { Analytics } from './analytics.ts';
import type { Engagement } from './engagement.ts';
import { imageAttributes } from './media-display.ts';
import { queryDrafts } from './query.ts';
import { siteFeatures } from './site-features.ts';
import type { Site } from './site.ts';
import { projectTerms } from './taxonomy.ts';

type EntryReader = Pick<Site, 'entryStore'>;

export function queryAdminEntries(
  site: Pick<Site, 'entryStore' | 'media' | 'root' | 'visibleRelease'>,
  analytics: Pick<Analytics, 'viewTotals'>,
  engagement: Pick<Engagement, 'countsFor'>,
  options: Parameters<typeof queryDrafts>[1],
) {
  return site.entryStore.read(() => readAdminEntries(site, analytics, engagement, options));
}
function readAdminEntries(
  site: Pick<Site, 'entryStore' | 'media' | 'root' | 'visibleRelease'>,
  analytics: Pick<Analytics, 'viewTotals'>,
  engagement: Pick<Engagement, 'countsFor'>,
  options: Parameters<typeof queryDrafts>[1],
) {
  const result = queryDrafts(site, options);
  const publishedIds = new Set(result.items.filter((row) => row.published).map((row) => row.id));
  const entries =
    site.visibleRelease()?.entries.filter((entry) => publishedIds.has(entry.id)) ?? [];
  const published = new Map(entries.map((entry) => [entry.id, entry]));
  const features = siteFeatures(site.root);
  const counts = features.includes('engagement')
    ? engagement.countsFor(entries.map((entry) => entry.id))
    : new Map();
  const views =
    features.includes('analytics') && entries.length ? analytics.viewTotals(entries) : new Map();
  return {
    ...result,
    items: result.items.map((row) => {
      const entry = published.get(row.id);
      const thumbnail = row.value.cover
        ? imageAttributes(site, row.value.cover, { width: 100, height: 68 })
        : undefined;
      return {
        ...row,
        thumbnail: thumbnail?.src ?? '',
        thumbnailSrcset: thumbnail?.srcset,
        thumbnailSizes: thumbnail?.sizes,
        ...(entry
          ? {
              publication: { path: entry.path, publishedAt: entry.publishedAt },
              metrics: {
                ...counts.get(row.id),
                ...(views.has(row.id) ? { views: views.get(row.id) } : {}),
              },
            }
          : {}),
      };
    }),
  };
}
export function adminEntry(site: Pick<Site, 'entryStore' | 'terms'>, id: string) {
  return site.entryStore.read(() => readAdminEntry(site, id));
}
function readAdminEntry(site: Pick<Site, 'entryStore' | 'terms'>, id: string) {
  const row = site.entryStore.get(id);
  if (!row) throw new DomainError('内容不存在。', 404);
  const revision = site.entryStore.publishedRevision(id);
  return {
    ...row,
    published: revision !== undefined,
    hasChanges: revision !== row.revision,
    value: projectTerms(
      row.value,
      site.terms().map((row) => row.value),
    ),
  };
}
export const contentTypes = (site: EntryReader) => site.entryStore.types();
export function entryIdAtPath(site: Pick<Site, 'entryStore' | 'settings'>, input: string) {
  const path = new URL(input, site.settings().value.domain).pathname;
  return site.entryStore.idAtPath(path);
}
export function entryLabel(site: EntryReader, id: string) {
  return site.entryStore.labels([id]).get(id) ?? { title: id, path: '' };
}
export function commentEntryLabels(site: EntryReader, ids: readonly string[]) {
  return site.entryStore.labels(ids);
}
export function commentEntryIds(site: EntryReader, query = '') {
  return site.entryStore.matchingIds(query);
}
