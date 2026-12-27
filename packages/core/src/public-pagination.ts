import { WeavaError, type Block, type Entry, type PublishedEntry, type Release } from '@weava/contracts';
import { layoutFor } from './layouts.ts';
import { collectionPage } from './collections.ts';
import { paginate, queryEntries, selectEntries } from './query.ts';
import { notesPath, notesTimeline } from './notes.ts';
import { newsletterCatalog } from './newsletter.ts';
import { listPage, listOptions } from './list-options.ts';
import { publishedHasBlocks } from './release-reader.ts';
import { paginatedCollection, newsletterArchiveList } from './collection-pages.ts';

/** The same visible lists define both HTTP bounds and canonical query parameters. */
export function publicPagination(entry: Entry | undefined, release: Release) {
  const lists: { key: string; block?: Block; mode?: 'notes' | 'newsletter' }[] = [];
  if (!entry) return lists;
  const template = layoutFor(entry, release),
    visited = new Set<string>();
  const notes = entry.kind === 'page' && entry.path === notesPath(release);
  const archive =
    release.settings.theme === 'newsletter' ? newsletterArchiveList(entry, release) : undefined;
  const newsletter = !!archive;
  if (notes || newsletter)
    lists.push({
      key: 'page',
      mode: notes ? 'notes' : 'newsletter',
      ...(newsletter ? { block: archive } : {}),
    });
  const visit = (blocks: Block[]) => {
    for (const block of blocks) {
      const collection = paginatedCollection(block);
      if (['cards', 'content-list'].includes(block.type) || collection)
        lists.push({
          key: block.type === 'collection' ? 'page' : String(block.props.pageKey || 'page'),
          block,
        });
      if (block.type === 'shared' && !visited.has(String(block.props.layoutId))) {
        visited.add(String(block.props.layoutId));
        visit(release.layouts?.find((item) => item.id === block.props.layoutId)?.blocks ?? []);
      }
      visit(block.children ?? []);
    }
  };
  if (!notes && !newsletter) {
    if (publishedHasBlocks(entry)) visit(entry.blocks);
    visit(template.blocks);
  }
  for (const id of Object.values(release.settings.regions ?? {}))
    visit(release.layouts?.find((item) => item.id === id)?.blocks ?? []);
  return lists;
}

export function validatePagePagination(entry: Entry | undefined, release: Release, url: URL) {
  if (!entry) return;
  const inRange = new Map<string, boolean>();
  for (const list of publicPagination(entry, release)) {
    const collection = list.block?.type === 'collection' && !list.mode;
    const page = listPage(
      url,
      collection || list.mode === 'notes' ? undefined : entry,
      list.key,
      collection || list.mode === 'newsletter',
    );
    if (!Number.isSafeInteger(page) || page < 1) throw new WeavaError('分页地址无效。', 404);
    if (page === 1) continue;
    let pages: number;
    if (list.mode === 'notes') pages = Math.ceil(notesTimeline(release).length / 20);
    else if (list.mode === 'newsletter') pages = newsletterPage(release, entry, list.block!, url).pages;
    else if (collection) pages = collectionPage(release, list.block!, url).pages;
    else {
      const { query } = listOptions(list.block!.props, entry, url);
      pages = queryEntries(
        release.entries.filter((item) => item.visibility !== 'private'),
        query,
        release.types,
        release.terms,
      ).pages;
    }
    inRange.set(list.key, Boolean(inRange.get(list.key)) || page <= pages);
  }
  if ([...inRange.values()].includes(false)) throw new WeavaError('分页不存在。', 404);
}

export function newsletterPage(
  release: Release,
  entry: Entry,
  block: Block,
  url: URL,
  ordered: PublishedEntry[] = newsletterCatalog(release).posts,
) {
  const { query } = listOptions(block.props, entry, url, true);
  return paginate(
    selectEntries(ordered, query, release.types, release.terms),
    query.page,
    query.pageSize,
  );
}
