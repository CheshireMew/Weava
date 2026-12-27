import type { Entry, Release } from '@weava/contracts';
import { publicPagination } from './public-pagination.ts';
import { listPage } from './list-options.ts';
import { wordpressArchivePage, wordpressPagePath } from './wordpress-archives.ts';
import { webUrl } from './seo-values.ts';

export function canonicalLocation(
  entry: Entry | undefined,
  release: Release,
  url: URL,
  override?: string,
) {
  const base = release.settings.domain.replace(/\/$/, '');
  const lists = publicPagination(entry, release),
    pageKeys = new Set(lists.map((list) => list.key));
  const canonicalUrl = new URL(webUrl(override || entry?.path || url.pathname, base));
  const pagination: Record<string, number> = {};
  let filtered = url.pathname === '/search/';
  for (const key of new Set(url.searchParams.keys())) {
    if (pageKeys.has(key)) {
      const page = url.searchParams.getAll(key).length === 1 ? listPage(url, entry, key) : NaN;
      if (Number.isSafeInteger(page) && page > 1) {
        canonicalUrl.searchParams.set(key, String(page));
        pagination[key] = page;
      } else if (page !== 1) filtered = true;
    } else if (!/^(utm_|gclid$|fbclid$|msclkid$)/i.test(key)) filtered = true;
  }
  const wordpressPage = wordpressArchivePage(entry, url);
  if (wordpressPage !== null) {
    canonicalUrl.pathname = wordpressPagePath(entry!.path, wordpressPage);
    canonicalUrl.searchParams.delete('page');
    if (wordpressPage > 1) pagination.page = wordpressPage;
  }
  if (!override && lists.some((list) => list.block?.type === 'collection')) {
    const pathPage = /^(.*\/)page\/([1-9]\d*)\/$/.exec(entry!.path);
    const requested = listPage(url, entry, 'page', true);
    const page = Number.isSafeInteger(requested) ? requested : 1;
    canonicalUrl.pathname = wordpressPagePath(pathPage?.[1] ?? entry!.path, page);
    canonicalUrl.searchParams.delete('page');
    if (page > 1) pagination.page = page;
    else delete pagination.page;
  }
  canonicalUrl.hash = '';
  canonicalUrl.searchParams.sort();
  const canonical = canonicalUrl.href;
  return { canonical, pagination, filtered, wordpressPage };
}
