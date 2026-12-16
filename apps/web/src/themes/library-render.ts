import {textFor,safeContentUrl} from '@weava/contracts';
import type { Block, Entry, PublishedEntry, Release } from '@weava/contracts';
import { escape as e, renderBlocks, renderEntryTemplate, entryCover, type RenderOptions } from '@weava/core/render';
import { collectionEntries, collectionPage } from '@weava/core/content';
import { contentIcon } from '@weava/core/render';
import { load } from 'cheerio';
import { publishedDisplay, publishedCollections } from '@weava/core/publication';

export const arrow = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>';
// Parser-time initialization runs before deferred enhancements and the first paint.
export const responsiveDetails = (minWidth: number) => `<script>document.currentScript.previousElementSibling.open=matchMedia('(min-width:${minWidth}px)').matches;</script>`;
const linkIcon = (icon: string) => /^(?:https?:|\/)/.test(icon) && safeContentUrl(icon,true)
  ? `<img src="${e(icon)}" width="28" height="28" alt="" decoding="async">`
  : icon.length===1 ? e(icon) : contentIcon(icon);
export function libraryCard(item: PublishedEntry, release: Release, featured = false, heading: 'h2' | 'h3' = 'h3') {
  const t=textFor(release.settings.language);
  const type = release.types.find(t => t.id === item.type), cover = entryCover(item, type);
  const categories = item.categories.map(value => release.settings.taxonomies.find(term=>term.id===value)?.label || release.terms?.find(term=>term.id===value)?.label || value);
  const kind=String(item.fields.kind||'article'),platform=type?.fields.find(f=>f.key==='platform')?.optionLabels?.[String(item.fields.platform)]||'';
  const readMinutes=Number(item.fields.readMinutes)||publishedDisplay(item)?.readMinutes||Math.max(1,Math.ceil((item.html?.length||500)/500));
  const category=[platform,item.fields.service==='web3'?'Web3':'',categories.join(' · ')||type?.label||''].filter(Boolean).join(' · ');
  return `<article class="content-card${featured?' featured':''}" data-kind="${e(kind)}"><a class="card-visual" href="${e(item.path)}" tabindex="-1" aria-hidden="true">${cover ? `<img src="${e(cover)}" alt="" loading="lazy" decoding="async" width="640" height="360">` : '<div class="card-placeholder">'+contentIcon('book')+'</div>'}${kind==='video'?'<span class="play-badge">'+contentIcon('play')+'</span>':'<span class="kind-badge">'+e(t(kind==='graphic'?'知识图解':'学习指南'))+'</span>'}</a><div class="card-info"><span class="card-category">${e(category)}</span><${heading}><a href="${e(item.path)}">${e(item.title)}</a></${heading}><div class="card-bottom">${kind==='video'?'':`<span>${e(t('{count} 分钟阅读',{count:readMinutes}))}</span>`}<a href="${e(item.path)}" aria-label="${e(t('阅读：{name}',{name:item.title}))}">${arrow}</a></div></div></article>`;
}
export function libraryCourse(entry: PublishedEntry, release: Release) {
  for (const page of release.entries.filter(item => item.kind === 'page' && !/\/page\/\d+\/$/.test(item.path))) {
    const block = publishedCollections(page).find(block => block.props.presentation === 'catalog' && block.props.ids?.includes(entry.id));
    if (!block) continue;
    const items = collectionEntries(release, block.props), index = items.findIndex(item => item.id === entry.id);
    if (index >= 0) return { page, previous: items[index - 1], next: items[index + 1], position: index + 1, total: items.length };
  }
}
export function libraryBlocks(blocks: Block[], release: Release, entry: Entry, url: URL, custom: Record<string,any>, template = false) {
  const t=textFor(release.settings.language);
  const render=(options:RenderOptions)=>template?renderEntryTemplate(entry,release,custom,options):renderBlocks(blocks,release,entry,custom,options);
  const body=render({ url, blockRenderer(block) {
    const p = block.props;
    const heading = p.title ? `<div class="section-heading"><div><h2>${e(p.title)}</h2></div>${p.actionUrl?`<a class="text-link" href="${e(p.actionUrl)}">${e(p.actionLabel||p.title)} ${arrow}</a>`:''}</div>` : '';
    if (block.type === 'hero') return `<section class="hero wrap"><div class="hero-copy"><h1>${e(p.title || entry.title).replaceAll('\n','<br>').replace(e(p.highlight || '\u0000'),'<span>'+e(p.highlight || '')+'</span>')}</h1><p>${e(p.description || '')}</p><div class="hero-actions">${p.buttonLabel ? `<a class="button lime" href="${e(p.buttonUrl || '/')}">${e(p.buttonLabel)} ${arrow}</a>` : ''}${p.secondaryLabel ? `<a class="hero-secondary" href="${e(p.secondaryUrl)}">${e(p.secondaryLabel)}</a>` : ''}</div></div>${p.image ? `<div class="hero-visual"><img class="hero-art" src="${e(p.image)}" alt=""></div>` : ''}</section>`;
    if (block.type === 'link-list') {
      const presentation = p.presentation || 'links';
      const items = (p.items || []).map((link: any, i: number) => {
        const target = release.entries.find(item => item.path === link.url);
        const collection = target && publishedCollections(target)[0];
        const count = collection && ['tiles','topics'].includes(presentation) ? collectionEntries(release,collection.props).length : null;
        const summary=e(count === null ? link.description || '' : t('{count} 篇资料',{count}));
        if(presentation==='topics')return `<a href="${e(link.url)}" class="topic-card"><span class="topic-icon">${contentIcon(link.icon||'book')}</span><h3>${e(link.label)}</h3>${count===null&&link.description?`<p>${e(link.description)}</p>`:''}<div><span>${count===null?'':summary}</span>${contentIcon('up')}</div></a>`;
        if(presentation==='steps')return `<a href="${e(link.url)}"><span class="step-number">${String(i+1).padStart(2,'0')}</span><div><h3>${e(link.label)}</h3>${summary?`<p>${summary}</p>`:''}</div>${arrow}</a>`;
        if(presentation==='tiles')return `<a href="${e(link.url)}" class="platform-tile${link.tone==='accent'?' wallet-tile':''}">${link.icon?`<span class="platform-symbol${link.tone==='gold'?' binance-symbol':link.tone==='dark'?' okx-symbol':''}">${linkIcon(link.icon)}</span>`:''}<div><h2>${e(link.label)}</h2>${summary?`<p>${summary}</p>`:''}</div>${arrow}</a>`;
        return `<a href="${e(link.url)}"><div><h3>${e(link.label)}</h3>${summary?`<p>${summary}</p>`:''}</div>${arrow}</a>`;
      }).join('');
      if(presentation==='steps')return `<section class="start-strip wrap">${p.title?`<div class="start-intro"><h2>${e(p.title)}</h2></div>`:''}${items}</section>`;
      if(presentation==='tiles')return `<section class="platform-overview wrap">${items}</section>`;
      return `<section class="section wrap">${heading}<div class="${presentation==='topics'?'topic-grid':'library-links'}">${items}</div></section>`;
    }
    if (block.type !== 'collection') return undefined;
    if (p.presentation !== 'catalog' || p.pagination === false) {
      const items = collectionEntries(release,p).slice(0,Number(p.limit)||6);
      if (!items.length) return '';
      if(p.presentation==='list'&&p.layout==='feature')return `<section class="section wrap"><div class="basics-feature"><div>${p.title?`<h2>${e(p.title)}</h2>`:''}${p.buttonUrl?`<a class="button dark" href="${e(p.buttonUrl)}">${e(p.buttonLabel||p.title)} ${arrow}</a>`:''}</div><div class="chapter-list">${items.map((item,i)=>`<a href="${e(item.path)}"><span>${String(i+1).padStart(2,'0')}</span><strong>${e(item.title)}</strong>${arrow}</a>`).join('')}${p.moreUrl?`<a class="chapters-all" href="${e(p.moreUrl)}">${e(p.moreLabel||p.title)} ${arrow}</a>`:''}</div></div></section>`;
      if(p.presentation==='list')return `<section class="learning-stage wrap"><div class="stage-header">${p.stageNumber?`<span>${e(p.stageNumber)}</span>`:''}<div><h2>${e(p.title||'')}</h2></div></div><div class="lesson-list">${items.map(item=>`<a href="${e(item.path)}"><div><h3>${e(item.title)}</h3></div>${arrow}</a>`).join('')}</div></section>`;
      const cards=`${heading}<div class="card-grid${p.columns===4?' four':''}">${items.map(item=>libraryCard(item,release,!!p.featured)).join('')}</div>`;
      return p.featured?`<section class="section featured-section"><div class="wrap">${cards}</div></section>`:`<section class="section wrap">${cards}</section>`;
    }
    const page = collectionPage(release,block,url);
    const base = p.basePath || entry.path.replace(/page\/\d+\/$/,'');
    const candidates = collectionEntries(release,p);
    const fieldDefs = [...new Map(release.types.filter(t=>!p.contentType||t.id===p.contentType).flatMap(t=>t.fields.filter(f=>f.filterable&&f.type==='select')).map(f=>[f.key,f])).values()]
      .filter(field=>!p.fields?.[field.key]).map(field=>({...field,options:field.options?.filter(value=>candidates.some(item=>String(item.fields[field.key])===value))})).filter(field=>(field.options?.length??0)>1);
    const active = [...url.searchParams].some(([key,value])=>value&&(key==='q'||key==='sort'||key.startsWith('field.')));
    const filter = `<form class="library-filter" method="get" action="${e(base)}"><input type="search" name="q" aria-label="${e(t("筛选当前资料"))}" placeholder="${e(t("搜索资料"))}" value="${e(url.searchParams.get('q')||'')}">${fieldDefs.map(f=>`<label>${e(f.label)}<select name="field.${e(f.key)}"><option value="">${e(t("全部"))}</option>${(f.options||[]).map(v=>`<option value="${e(v)}"${url.searchParams.get('field.'+f.key)===v?' selected':''}>${e(f.optionLabels?.[v] || v)}</option>`).join('')}</select></label>`).join('')}${p.ids?'':`<label>${e(t("排序"))}<select name="sort"><option value="date">${e(t("最新"))}</option><option value="title"${url.searchParams.get('sort')==='title'?' selected':''}>${e(t("标题"))}</option><option value="oldest"${url.searchParams.get('sort')==='oldest'?' selected':''}>${e(t("最早"))}</option></select></label>`}<button class="button dark">${e(t("筛选"))}</button>${active?`<a class="filter-reset" href="${e(base)}">${e(t('清除筛选'))}</a>`:''}</form>`;
    const catalogueLinks = release.entries.filter(item=>item.kind==='page'&&!/\/page\/\d+\/$/.test(item.path)&&publishedCollections(item).some(b=>b.props.presentation==='catalog'));
    const configured=release.settings.extensions.library?.catalogGroups as {label:string;items:{url:string;label?:string}[]}[]|undefined;
    const groups:{label:string;items:{url:string;label?:string}[]}[]=configured?.length?configured:[{label:t('全部主题'),items:catalogueLinks.map(item=>({url:item.path}))}];
    const sidebar = `<aside class="catalog-sidebar"><details class="catalog-navigation" data-library-catalog open><summary>${e(t('探索主题'))}</summary><nav aria-label="${e(t('探索主题'))}">${groups.map(group=>{
      const items=group.items.flatMap(link=>{const item=catalogueLinks.find(item=>item.path===link.url);return item?[{item,label:link.label||item.title}]:[];});
      return items.length?`<details class="catalog-group"${items.some(({item})=>item.path===base)?' open':''}><summary>${e(group.label)}</summary>${items.map(({item,label})=>{
        const block=publishedCollections(item)[0];
        return `<a class="sidebar-link" href="${e(item.path)}"${item.path===base?' aria-current="page"':''}>${e(label)} <small>${collectionEntries(release,block.props).length}</small></a>`;
      }).join('')}</details>`:'';
    }).join('')}</nav></details>${responsiveDetails(761)}</aside>`;
    const links = Array.from({length:page.pages},(_,i)=>{const next=new URL(url);next.pathname=i?base+'page/'+(i+1)+'/':base;next.searchParams.delete('page');return `<a href="${e(next.pathname+next.search)}"${page.page===i+1?' aria-current="page"':''}>${i+1}</a>`;}).join('');
    return `<div class="catalog-layout wrap">${sidebar}<section class="catalog-main">${p.filters==='hide'?'':filter}<p class="results-meta">${e(t('{count} 篇资料',{count:page.total}))}</p><div class="card-grid">${page.items.map(item=>libraryCard(item,release,false,'h2')).join('')}</div>${!page.total?`<p role="status">${e(t('没有找到相关资料，请调整筛选条件。'))}</p>`:''}${page.pages>1?`<nav class="pagination" aria-label="${e(t("资料分页"))}">${links}</nav>`:''}</section></div>`;
  }});
  const document=load(body,null,false);
  document('.prose.block').each((_i,node)=>{const wrapper=document(node);if(wrapper.find('.wrap,.learning-aside').length)wrapper.replaceWith(wrapper.contents());});
  if(entry.fields.libraryLayout!=='learning')return document.html();
  const stages=document('.learning-stage'),aside=document('.learning-aside');
  if(!stages.length||!aside.length)return document.html();
  const group=document('<div class="learning-layout wrap"><div class="learning-main"></div></div>');
  stages.first().before(group);group.children('.learning-main').append(stages.removeClass('wrap'));group.append(aside);
  return document.html();
}
