import {textFor} from '@weava/contracts';
import { WeavaError, type Block, type Entry, type PublishedEntry, type Release } from '@weava/contracts';
import { escape as e, plain, renderDocument } from './documents.ts';
import { selectEntries } from './query.ts';
import { releaseIndex, entryLabels, newestFirst } from './release-index.ts';
import {htmlSearchText} from './content-text.ts';
const summaryText = (html: string) => htmlSearchText(html).replace(/\s+/g,' ').trim();

export function entrySummary(entry: Entry, html?: string, renderPrefix?: (blocks: Block[]) => string) {
  if (entry.description.trim()) return entry.description;
  if (entry.summaryMode === 'marker') {
    if (entry.blocks.length) {
      let found = false;
      const prefix = (blocks: Block[]): Block[] => {
        const result: Block[] = [];
        for (const block of blocks) {
          if (found) break;
          const copy = structuredClone(block);
          if (['richtext', 'text'].includes(copy.type) && typeof copy.props.text === 'string') {
            const index = copy.props.text.search(/<!--\s*more\s*-->/i);
            if (index >= 0) { copy.props.text = copy.props.text.slice(0, index); found = true; }
          }
          if (!found && copy.children) copy.children = prefix(copy.children);
          result.push(copy);
        }
        return result;
      };
      const blocks = prefix(entry.blocks);
      if (!found) return '';
      const plainPrefix = (items: Block[]): string => items.map((block) => renderDocument({ version: 1, format: 'markdown', source: [block.props.title, block.props.text].filter((value) => typeof value === 'string').join('\n') }) + plainPrefix(block.children ?? [])).join(' ');
      return summaryText(renderPrefix ? renderPrefix(blocks) : plainPrefix(blocks));
    }
    const source = entry.document.format === 'markdown' || entry.document.format === 'html' ? entry.document.source : '';
    const index = source.search(/<!--\s*more\s*-->/i);
    return index >= 0 ? summaryText(renderDocument({ ...entry.document, source: source.slice(0, index) } as Entry['document'])) : '';
  }
  let source = html ?? renderDocument(entry.document);
  if (entry.blocks.length && renderPrefix) {
    const generated = new Set(['collection','content-list','tag-list','shared','content-detail','entry-heading','entry-fields','entry-toc']);
    const authored = (blocks: Block[]): Block[] => blocks.flatMap(block => generated.has(block.type) ? [] : [{
      ...block, ...(block.children ? {children:authored(block.children)} : {}),
    }]);
    source = renderPrefix(authored(entry.blocks));
  }
  return [...summaryText(source)].slice(0, 180).join('');
}
export function recommendedEntries(entry: Entry, release: Release, limit = 6) {
  const take = Math.max(0, limit), index = releaseIndex(release);
  if (!take) return [];
  const eligible = (item: PublishedEntry | undefined): item is PublishedEntry => !!item && item.id !== entry.id && item.kind === 'content' && item.visibility !== 'private' && item.indexable;
  const manual = [...new Set(entry.editorial?.relatedIds ?? [])].map(id => index.byId.get(id)).filter(eligible);
  if(manual.length>=take)return manual.slice(0,take);
  const chosen = new Set(manual.map(item => item.id)), own = [...new Set(entryLabels(entry))];
  const self = index.byId.get(entry.id);
  const selfEligible=!!self && self.kind === 'content' && self.visibility !== 'private' && self.indexable;
  const count = index.recommendable.length - Number(selfEligible);
  const weights=own.map(label=>{
    const matching = index.byLabel.get(label) ?? [];
    const frequency = matching.length - Number(selfEligible&&index.labelsFor(self!).has(label));
    const weight = (label.startsWith('tag:') ? 3 : 1.5) * Math.log(1 + count / (frequency || 1));
    return {label,matching,frequency,weight};
  });
  // Readers with the same topics share a small ranked prefix. Keep enough to
  // exclude their own article and manual choices without ranking the whole site.
  const key=JSON.stringify([count,weights.map(({label,frequency})=>[label,frequency])]),poolLimit=Math.ceil(take)+1;
  let pool=index.recommendations.get(key);
  if(!pool||pool.limit<poolLimit){
    const scores = new Map<PublishedEntry, number>();
    for(const {label,matching,weight}of weights)for(const item of matching){
      const repeats=index.labelsFor(item).get(label)!;
      scores.set(item,(scores.get(item)??0)+weight*repeats);
    }
    const positions=index.recommendationPositions;
    const compare=(a:[PublishedEntry,number],b:[PublishedEntry,number])=>b[1]-a[1]||positions.get(a[0])!-positions.get(b[0])!;
    let ranked:[PublishedEntry,number][]=[];
    if(poolLimit>=scores.size/2)ranked=[...scores].sort(compare).slice(0,poolLimit);
    else for(const candidate of scores){
      if(ranked.length>=poolLimit&&compare(candidate,ranked[ranked.length-1])>=0)continue;
      let left=0,right=ranked.length;
      while(left<right){const middle=(left+right)>>>1;if(compare(candidate,ranked[middle])<0)right=middle;else left=middle+1;}
      ranked.splice(left,0,candidate);if(ranked.length>poolLimit)ranked.pop();
    }
    pool={limit:poolLimit,items:ranked.map(([item])=>item)};
    index.recommendations.set(key,pool,pool.items.length*16+key.length*2+128);
  }
  const selected = [...manual, ...pool.items.filter(item=>eligible(item)&&!chosen.has(item.id))].slice(0, take);
  for (const item of selected) chosen.add(item.id);
  for (const item of index.recommendable) {
    if (selected.length >= take) break;
    if (item.id !== entry.id && !chosen.has(item.id)) { selected.push(item); chosen.add(item.id); }
  }
  return selected;
}
export function featuredEntries(entries: PublishedEntry[], order: string[] = []) {
  const positions = new Map(order.map((id, index) => [id, index]));
  return [...entries].sort((a, b) => Number(!!b.editorial?.featured) - Number(!!a.editorial?.featured) || (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity) || (b.editorial?.weight ?? 0) - (a.editorial?.weight ?? 0) || String(b.publishedAt).localeCompare(String(a.publishedAt)) || a.id.localeCompare(b.id));
}
export function documentNavigation(entry: Entry, release: Release) {
  if (!entry.documentation) return null;
  const tree=releaseIndex(release).documentation.get(entry.documentation.group,entry.visibility==='private');
  const breadcrumbs:PublishedEntry[]=[];let parent=tree.byId.get(entry.documentation.parentId??'');
  while(parent){breadcrumbs.push(parent);parent=tree.byId.get(parent.documentation?.parentId??'');}breadcrumbs.reverse();
  const index=tree.positions.get(entry.id)??-1;
  let items:PublishedEntry[]|undefined;
  return {get items(){return items??=[...tree.items];},set items(value:PublishedEntry[]){items=value;},breadcrumbs,previous:index>0?tree.items[index-1]:null,next:index>=0?tree.items[index+1]??null:null};
}
export function validateEditorial(release: Release) {
  const index=releaseIndex(release);
  for (const entry of release.entries) {
    for (const id of entry.editorial?.relatedIds ?? []) {const target=index.byId.get(id);if(id===entry.id||!target||target.kind!=='content'||entry.visibility!=='private'&&target.visibility==='private')throw new WeavaError('推荐内容不存在、不可公开或引用自身：'+entry.title);}
    const parentId = entry.documentation?.parentId;
    const parent=parentId?index.byId.get(parentId):undefined;
    if(parentId&&(!parent||parent.documentation?.group!==entry.documentation?.group||entry.visibility!=='private'&&parent.visibility==='private'))throw new WeavaError('文档上级需要属于同一分组且可访问：'+entry.title);
    if(entry.documentation)index.documentation.get(entry.documentation.group,entry.visibility==='private');
  }
}
export function renderBreadcrumbs(entry: Entry, release: Release, ancestors = documentNavigation(entry, release)?.breadcrumbs ?? []) {
  if (!ancestors.length) return '';
  return `<nav class="doc-breadcrumbs" aria-label="${e(textFor(release.settings.language)('面包屑'))}">${ancestors.map(item => `<a href="${e(item.path)}">${e(item.title)}</a><span aria-hidden="true"> / </span>`).join('')}<span aria-current="page">${e(entry.title)}</span></nav>`;
}
export function renderDocumentNavigation(entry: Entry, release: Release) {
  const t=textFor(release.settings.language);
  const nav = documentNavigation(entry, release); if (!nav) return { before: '', after: '' };
  const link = (item: Entry, rel = '') => `<a href="${e(item.path)}"${rel ? ` rel="${rel}"` : ''}>${e(item.title)}</a>`;
  const depths=releaseIndex(release).documentation.get(entry.documentation!.group,entry.visibility==='private').depths;
  const depth = (item: Entry) => depths.get(item.id)??0;
  return { before: `${renderBreadcrumbs(entry, release, nav.breadcrumbs)}<nav class="doc-navigation" aria-label="${e(t("文档导航"))}"><strong>${e(entry.documentation!.group)}</strong>${nav.items.map((item) => `<a href="${e(item.path)}" style="--doc-depth:${depth(item)}"${item.id === entry.id ? ' aria-current="page"' : ''}>${e(item.title)}</a>`).join('')}</nav>`, after: `<nav class="doc-pagination" aria-label="${e(t("文档翻页"))}">${nav.previous ? link(nav.previous, 'prev') : '<span></span>'}${nav.next ? link(nav.next, 'next') : ''}</nav>` };
}
export function scopedFeed(release: Release, params: URLSearchParams) {
  return selectEntries(release.entries.filter((item) => item.kind === 'content' && item.visibility !== 'private' && item.indexable), { type: params.get('type') || undefined, category: params.get('category') || undefined }, release.types, release.terms)
    .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt))).slice(0, 30);
}
export function feedLinks(entry: Entry | undefined, release: Release) {
  const links = [{ title: '全部内容', url: '/rss.xml' }];
  if (entry?.kind === 'content') links.push({ title: release.types.find((type) => type.id === entry.type)?.label ?? entry.type, url: '/rss.xml?' + new URLSearchParams({ type: entry.type }) });
  for (const id of entry?.termIds?.categories ?? []) { const term = release.terms?.find((term) => term.id === id); if (term) links.push({ title: term.label, url: '/rss.xml?' + new URLSearchParams({ category: id }) }); }
  return links;
}
