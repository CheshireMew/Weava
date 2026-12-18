import { isNoteType, type Block, type Entry, type Release } from '@weava/contracts';

export const paginatedCollection = (block: Block) => block.type === 'collection' && block.props.presentation === 'catalog' && block.props.pagination !== false;

/** Older newsletter archives carried their list in the theme rather than authored blocks. */
function defaultArchiveLayout(entry: Entry, release: Release) {
  const layout=release.layouts?.find(layout=>layout.id===entry.template);
  return !layout||(layout.blocks.length===1&&layout.blocks[0].type==='entry-body');
}
export function implicitArchive(entry: Entry, release: Release) {
  return defaultArchiveLayout(entry,release) && entry.template === 'newsletter-archive' && !entry.blocks.length && entry.document.format === 'markdown' && !entry.document.source.trim();
}
export function archiveCollection(release: Release): Block {
  const noteTypes = new Set(release.types.filter(isNoteType).map(type => type.id));
  return {id:'archive-posts',type:'collection',props:{presentation:'catalog',pagination:true,limit:24,filters:'hide',ids:release.entries.filter(entry=>entry.kind==='content'&&!noteTypes.has(entry.type)).map(entry=>entry.id)}};
}
/** Only the legacy feed uses theme-owned markup; authored content keeps its layout. */
export function newsletterArchiveList(entry: Entry, release: Release): Block | undefined {
  if (entry.template !== 'newsletter-archive' || !defaultArchiveLayout(entry,release)) return;
  if (implicitArchive(entry,release)) return archiveCollection(release);
  const list = entry.blocks.length === 1 ? entry.blocks[0]
    : entry.blocks.length === 2 && entry.blocks[0].type === 'entry-heading' ? entry.blocks[1] : undefined;
  if (list && ['cards','content-list'].includes(list.type)) return list;
}
export function pageCollections(entry: Entry, release: Release) {
  const found: Block[] = [], visited = new Set<string>();
  const layout = (id: string | undefined) => {
    if (!id || visited.has(id)) return;
    visited.add(id);visit(release.layouts?.find(layout=>layout.id===id)?.blocks??[]);
  };
  const visit = (blocks: Block[]) => {
    for (const block of blocks) {
      if (paginatedCollection(block)) found.push(block);
      if (block.type==='shared') layout(String(block.props.layoutId));
      visit(block.children??[]);
    }
  };
  visit(entry.blocks);layout(entry.template??'page');
  for (const id of Object.values(release.settings.regions??{})) layout(id);
  if (implicitArchive(entry,release)) found.push(archiveCollection(release));
  return found;
}
export function collectionPageUrl(entry: Pick<Entry,'path'> | undefined, props: Record<string, any>, url: URL, page: number) {
  const next = new URL(url), base = props.basePath || entry?.path.replace(/page\/[1-9]\d*\/$/,'') || url.pathname.replace(/page\/[1-9]\d*\/$/,'');
  next.pathname = base.replace(/\/?$/, '/') + (page > 1 ? 'page/' + page + '/' : '');
  next.searchParams.delete('page');
  return next.pathname + next.search;
}
