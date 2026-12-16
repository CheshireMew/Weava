import { escapeHtml as e } from '../../runtime-common/src/html.ts';
import { collectionEntries, collectionPage } from './collections.ts';
import { collectionPageUrl, paginatedCollection } from './collection-pages.ts';
import { pageLinks, queryEntries } from './query.ts';
import { cards } from './render-cards.ts';
import type { BlockRenderContext, BlockRenderer } from './render-context.ts';
import { wordpressArchivePage } from './wordpress-archives.ts';
function renderCollection(context: BlockRenderContext): string {
  const { b, p, release, entry, options, t } = context;
  const paginated = paginatedCollection(b), url = options.url ?? new URL(entry?.path ?? '/', release.settings.domain);
  const page = paginated ? collectionPage(release,b,url) : null;
  const items = page ? page.items : collectionEntries(release,p).slice(0,Number(p.limit)||36);
  const defs = [...new Map(release.types.filter(type=>!p.contentType||type.id===p.contentType).flatMap(type=>type.fields.filter(field=>field.filterable)).map(field=>[field.key,field])).values()].filter(field=>p.fields?.[field.key]===undefined);
  const controls = paginated && p.filters !== 'hide' ? `<form class="collection-filters" method="get" action="${e(collectionPageUrl(entry,p,url,1).split('?')[0])}"><input type="search" name="q" aria-label="${e(t('筛选当前资料'))}" value="${e(url.searchParams.get('q')||'')}" placeholder="${e(t('搜索'))}">${defs.map(field=>{
    const value=url.searchParams.get('field.'+field.key)||'',choices=field.type==='boolean'?['true','false']:field.type==='select'?field.options:undefined;
    return `<label>${e(field.label)}${choices?`<select name="field.${e(field.key)}"><option value="">${e(t('全部'))}</option>${choices.map(choice=>`<option value="${e(choice)}"${choice===value?' selected':''}>${e(field.type==='boolean'?t(choice==='true'?'是':'否'):field.optionLabels?.[choice]??choice)}</option>`).join('')}</select>`:`<input name="field.${e(field.key)}" type="${field.type==='number'?'number':field.type==='date'?'date':'text'}" value="${e(value)}">`}</label>`;
  }).join('')}${p.ids?'':`<label>${e(t('排序'))}<select name="sort">${[['date','最新'],['title','标题'],['oldest','最早']].map(([value,label])=>`<option value="${value}"${(url.searchParams.get('sort')||p.sort||'date')===value?' selected':''}>${e(t(label))}</option>`).join('')}</select></label>`}<button type="submit">${e(t('筛选'))}</button></form>` : '';
  const pagination = page && page.pages>1 ? `<nav class="pagination" aria-label="${e(t('资料分页'))}">${page.page>1?`<a rel="prev" href="${e(collectionPageUrl(entry,p,url,page.page-1))}">${e(t('上一页'))}</a>`:''}<span>${page.page} / ${page.pages}</span>${page.page<page.pages?`<a rel="next" href="${e(collectionPageUrl(entry,p,url,page.page+1))}">${e(t('下一页'))}</a>`:''}</nav>` : '';
  return `<section class="block content-collection">${p.title?`<h2>${e(p.title)}</h2>`:''}${controls}${cards(items,release.types)}${!items.length?`<p role="status">${e(t('没有找到相关资料，请调整筛选条件。'))}</p>`:''}${pagination}</section>`;
}
function renderContentList(context: BlockRenderContext): string {
  const { p, release, entry, options, t } = context;

  const key = String(p.pageKey || 'page');
  const page =
    key === 'page' && options.url
      ? (wordpressArchivePage(entry, options.url) ??
        Number(options.url.searchParams.get(key) ?? 1))
      : Number(options.url?.searchParams.get(key) ?? 1);
  const fields = { ...p.fields };
  const definitions =
    release.types
      .find((type) => type.id === p.contentType)
      ?.fields.filter((field) => field.filterable) ?? [];
  if (p.filters === 'show')
    for (const field of definitions) {
      const value = options.url?.searchParams.get('field.' + field.key);
      if (value) fields[field.key] = value;
    }
  const result = queryEntries(
    release.entries,
    {
      kind: 'content',
      type: p.contentType,
      author: p.author,
      category: p.category,
      tag: p.tag,
      query: p.query,
      sort: p.sort,
      fields,
      page,
      pageSize: Math.max(1, Math.min(100, Number(p.limit) || 24)),
    },
    release.types,
    release.terms,
  );
  const controls =
    p.filters === 'show' && definitions.length
      ? `<form class="content-filters" method="get">${[
        ...(options.url?.searchParams ?? []),
      ]
        .filter(([name]) => name !== key && !name.startsWith('field.'))
        .map(
          ([name, value]) =>
            `<input type="hidden" name="${e(name)}" value="${e(value)}">`,
        )
        .join('')}${definitions
          .map((field) => {
            const value = options.url?.searchParams.get('field.' + field.key) ?? '',
              choices =
                field.type === 'boolean'
                  ? ['true', 'false']
                  : field.type === 'select'
                    ? field.options
                    : undefined;
            return `<label>${e(field.label)}${choices ? `<select aria-label="${e(field.label)}" name="field.${e(field.key)}"><option value="">${e(t("全部"))}</option>${choices.map((choice) => `<option value="${e(choice)}"${choice === value ? ' selected' : ''}>${field.type === 'boolean' ? (t(choice === 'true' ? '是' : '否')) : e(choice)}</option>`).join('')}</select>` : `<input aria-label="${e(field.label)}" name="field.${e(field.key)}" type="${field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}" value="${e(value)}">`}</label>`;
          })
          .join('')}<button type="submit">${e(t("筛选"))}</button></form>`
      : '';
  const links = options.url ? pageLinks(result, options.url, key, entry) : null;
  const pagination =
    links && result.pages > 1
      ? `<nav class="pagination" aria-label="${e(t("列表分页"))}">${links.previous ? `<a rel="prev" href="${e(links.previous)}">${e(t("上一页"))}</a>` : ''}<span>${page} / ${result.pages}</span>${links.next ? `<a rel="next" href="${e(links.next)}">${e(t("下一页"))}</a>` : ''}</nav>`
      : '';
  return `<section class="block">${p.title ? `<h2>${e(p.title)}</h2>` : ''}${controls}${cards(result.items, release.types)}${pagination}</section>`;

}
function renderTaxonomy(context: BlockRenderContext): string {
  const { p, release } = context;

  const terms = (release.terms ?? []).filter((term) => term.kind === 'category');
  const visible = new Set([
    ...release.settings.taxonomies.map((term) => term.id),
    ...release.entries
      .filter((entry) => entry.visibility !== 'private')
      .flatMap((entry) => entry.termIds?.categories ?? []),
  ]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const term of terms)
      if (visible.has(term.id) && term.parentId && !visible.has(term.parentId)) {
        visible.add(term.parentId);
        changed = true;
      }
  }
  const catalog = terms.filter((term) => visible.has(term.id));
  if (!catalog.length)
    return `<nav class="tags block">${release.settings.taxonomies.map((term) => `<a href="${e(p.basePath ?? '/search/')}?category=${encodeURIComponent(term.id)}">${e(term.label)}</a>`).join('')}</nav>`;
  const tree = (parent?: string): string =>
    `<ul>${catalog
      .filter(
        (term) =>
          term.parentId === parent ||
          (!parent &&
            term.parentId &&
            !catalog.some((item) => item.id === term.parentId)),
      )
      .map(
        (term) =>
          `<li><a href="${e(p.basePath ?? '/search/')}?category=${encodeURIComponent(term.id)}">${e(term.label)}</a>${catalog.some((item) => item.parentId === term.id) ? tree(term.id) : ''}</li>`,
      )
      .join('')}</ul>`;
  return `<nav class="taxonomy-tree block">${tree()}</nav>`;

}
export const listsBlockRenderers: Record<string, BlockRenderer> = {
  'collection': renderCollection,
  'content-list': renderContentList,
  'cards': renderContentList,
  'taxonomy': renderTaxonomy,
};
