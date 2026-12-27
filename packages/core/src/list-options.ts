import type { Block, ContentQuery, Entry } from '@weava/contracts';
import { wordpressArchivePage } from './wordpress-archives.ts';

/** URLSearchParams.get uses the first occurrence, including for an empty control. */
export function queryFields(params?: URLSearchParams) {
  const fields: Record<string, string> = Object.create(null);
  const seen = new Set<string>();
  for (const [key, value] of params ?? []) {
    if (!key.startsWith('field.') || seen.has(key)) continue;
    seen.add(key);
    if (value) fields[key.slice(6)] = value;
  }
  return fields;
}

export function listPage(url?: URL, entry?: Entry, key = 'page', numbered = false) {
  if (!url) return 1;
  if (key === 'page') {
    const legacy = wordpressArchivePage(entry, url);
    if (legacy !== null) return legacy;
  }
  const fallback =
    numbered && key === 'page' ? /\/page\/([1-9]\d*)\/$/.exec(url.pathname)?.[1] : undefined;
  const value = url.searchParams.get(key) ?? fallback ?? '1';
  return /^[1-9]\d*$/.test(value) ? Number(value) : NaN;
}

export function listOptions(p: Block['props'], entry?: Entry, url?: URL, newsletter = false) {
  const key = newsletter ? 'page' : String(p.pageKey || 'page');
  const query: ContentQuery = {
    kind: 'content',
    type: p.contentType,
    author: p.author,
    category: p.category,
    tag: p.tag,
    query: p.query,
    sort: p.sort,
    fields: p.filters === 'show' ? { ...p.fields, ...queryFields(url?.searchParams) } : p.fields,
    page: listPage(url, entry, key, newsletter),
    pageSize: Math.max(1, Math.min(100, Number(p.limit) || 24)),
  };
  return { key, query };
}
