import type { Block, ContentQuery, PublishedEntry, Release } from '@weava/contracts';
import { paginate, selectEntries } from './query.ts';
import {compareContent, queryOrder} from './query-rules.ts';
import { plain, renderDocument } from './documents.ts';
import {collectionTextMatches} from './publication-catalog.ts';
import {BoundedCache} from './cache.ts';
import {releaseCatalog} from './release-reader.ts';
const results=new WeakMap<Release,BoundedCache<string,PublishedEntry[]>>();
const text=new WeakMap<PublishedEntry,string>();

/** Collections always resolve references against the selected public release. */
export function collectionEntries(release: Release, props: Record<string, any> = {}) {
  let cache=results.get(release);if(!cache){cache=new BoundedCache(128,8*1024*1024);results.set(release,cache);}
  const key=JSON.stringify([props.contentType,props.category,props.tag,props.author,props.query,props.sort,props.ids,Object.entries(props.fields??{}).sort(([a],[b])=>a.localeCompare(b))]);
  const immutable=releaseCatalog(release)?.persisted===true;
  const cached=immutable?cache.get(key):undefined;if(cached)return [...cached];
  const publicEntries = release.entries.filter(e => e.kind === 'content' && e.visibility !== 'private');
  const query: ContentQuery = { kind: 'content', type: props.contentType || undefined,
    category: props.category || undefined, tag: props.tag || undefined, query: props.query || undefined,
    author: props.author || undefined, fields: props.fields || {}, sort: props.sort || 'date' };
  let items: PublishedEntry[] = [];
  // A cross-type catalogue can filter a shared field without weakening field validation.
  for (const type of release.types.filter(t => !query.type || t.id === query.type)) {
    if (Object.keys(query.fields ?? {}).some(key => !type.fields.some(f => f.key === key && f.filterable))) continue;
    items.push(...selectEntries(publicEntries, { ...query, query: undefined, type: type.id }, release.types, release.terms));
  }
  if(query.query) {
    const words=query.query.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
    const indexed=collectionTextMatches(release,words);
    items=items.filter(item=>{
      if(indexed)return indexed.has(item.id);
      let value=immutable?text.get(item):undefined;if(value===undefined){value=(item.title+' '+item.description+' '+plain(item.html??renderDocument(item.document))).normalize('NFKC').toLowerCase();if(immutable)text.set(item,value);}
      return words.every(word=>value.includes(word));
    });
  }
  if (props.ids) {
    const positions = new Map<string, number>((props.ids as string[]).map((id, i) => [id, i]));
    items = items.filter(e => positions.has(e.id)).sort((a,b) => positions.get(a.id)! - positions.get(b.id)!);
  } else {
    const order = queryOrder(query.sort);
    items.sort((a,b) => compareContent(a,b,order));
  }
  if(immutable)cache.set(key,items,key.length*2+items.length*8);
  return [...items];
}
export function collectionPage(release: Release, block: Block, url: URL) {
  const p = block.props, fields = { ...p.fields };
  for (const [key, value] of url.searchParams) if (key.startsWith('field.') && value && p.fields?.[key.slice(6)] === undefined) fields[key.slice(6)] = value;
  const match = url.pathname.match(/\/page\/(\d+)\/$/);
  const page = Number(url.searchParams.get('page') || match?.[1] || 1);
  const items = collectionEntries(release, { ...p, fields,
    query: url.searchParams.get('q') || p.query,
    category: url.searchParams.get('category') || p.category,
    sort: url.searchParams.get('sort') || p.sort });
  return paginate(items, page, Math.min(100, Number(p.limit) || 36));
}
export function collectionArchiveEntry(release: Release, url: URL) {
  const match = url.pathname.match(/^(.*\/)page\/([1-9]\d*)\/$/);
  if (!match) return;
  const base = release.entries.find(e => e.kind === 'page' && e.path === match[1]);
  const block = release.settings.theme === 'library' ? base?.blocks.find(b => b.type === 'collection' && b.props.presentation === 'catalog' && b.props.pagination !== false) : undefined;
  if (!base || !block || Number(match[2]) > collectionPage(release, block, url).pages) return;
  return { ...base, path: url.pathname };
}
