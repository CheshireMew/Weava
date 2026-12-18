import { expect, it } from 'vitest';
import { defaultSettings, entrySchema, type Release, type PublishedEntry } from '@weava/contracts';
import { collectionArchiveEntry, collectionEntries, collectionPage } from '../packages/core/src/collections.ts';
import { libraryBlocks, libraryCourse } from '../apps/web/src/themes/library-render.ts';
import { convertCryptoLibrary } from '../scripts/adapters/crypto/library.ts';
import { mediaReferencesIn } from '../packages/core/src/media-references.ts';
import { Site } from '@weava/core';
import { seedStarter } from '../packages/core/src/starters.ts';
import cryptoExtension from '../packages/crypto-extension/src/index.ts';
import { pageMetadata } from '../packages/core/src/seo.ts';
import { cryptoBlocks } from '../packages/crypto-extension/src/blocks.ts';
import { analyzePage } from '../packages/manager/src/seo-check.ts';
import { load } from 'cheerio';
import {remoteMediaResponse} from '../packages/core/src/remote-media-response.ts';
import {prepareLibraryPage} from '../apps/web/src/themes/library-page.ts';
import {renderEntryTemplate} from '../packages/core/src/render.ts';
import {renderFields} from '../packages/core/src/render-fields.ts';
import {entrySummary} from '../packages/core/src/editorial.ts';
import {renderBlocks} from '../packages/core/src/render.ts';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {publicPagination,validatePagePagination} from '../packages/core/src/public-pagination.ts';
import {newsletterArchiveList} from '../packages/core/src/collection-pages.ts';

const content=(id:string,options:Record<string,any>={}):PublishedEntry=>({...entrySchema.parse({id,kind:'content',type:'resource',title:id,path:'/resources/'+id+'/',status:'published',publishedAt:'2026-01-01T00:00:00Z',fields:{platform:'Web'},...options}),html:'<p>正文</p>',revisionId:1,modifiedAt:'2026-01-01T00:00:00Z'});
const release=():Release=>({id:'r',createdAt:'2026-01-01T00:00:00Z',label:'test',settings:{...defaultSettings,theme:'library'},types:[{id:'resource',label:'资料',pathPrefix:'/resources/',template:'article',fields:[{key:'platform',label:'平台',type:'select',options:['Web','Windows'],filterable:true}]}],entries:[content('first'),content('private',{visibility:'private'}),content('second',{publishedAt:'2026-02-01T00:00:00Z'})]});

it('retains a distinct cover when an image endpoint selects different files through query parameters',()=>{
 const r=release(),entry={...content('cover',{cover:'https://images.test/image?id=cover'}),html:'<img src="https://images.test/image?id=body">'};
 expect(load(renderEntryTemplate(entry,r))('.article-heading img.cover').attr('src')).toBe(entry.cover);
});

it('uses authored nested archive collections and documents instead of replacing them with the newsletter feed',()=>{
 const r=release();r.settings={...r.settings,theme:'newsletter'};r.entries=Array.from({length:30},(_,i)=>content('item-'+i));
 const collection={id:'curated',type:'collection',props:{presentation:'catalog',pagination:true,limit:1,ids:['item-0']}};
 const page=entrySchema.parse({id:'archive',kind:'page',title:'精选',path:'/archive/',template:'newsletter-archive',blocks:[{id:'columns',type:'columns',props:{columns:1},children:[collection]}]});
 const lists=publicPagination(page,r);expect(lists).toHaveLength(1);expect(lists[0].block?.id).toBe('curated');expect(lists[0].mode).toBeUndefined();
 expect(()=>validatePagePagination(page,r,new URL('https://example.test/archive/?page=2'))).toThrow('分页不存在');
 const document={...page,blocks:[],document:{version:1 as const,format:'markdown' as const,source:'手写的归档说明。'}};
 expect(publicPagination(document,r)).toEqual([]);expect(renderEntryTemplate(document,r)).toContain('手写的归档说明。');
});

it('preserves the imported newsletter archive heading and feed shape used by existing sites',()=>{
 const r=release();r.settings={...r.settings,theme:'newsletter'};
 const page=entrySchema.parse({id:'archive',kind:'page',title:'归档',path:'/archive/',template:'newsletter-archive',blocks:[{id:'heading',type:'entry-heading',props:{}},{id:'feed',type:'content-list',props:{contentType:'resource',limit:10}}]});
 expect(newsletterArchiveList(page,r)?.id).toBe('feed');
 expect(publicPagination(page,r)).toMatchObject([{mode:'newsletter',block:{id:'feed'}}]);
 const custom={...r,layouts:[{id:'newsletter-archive',label:'自定义归档',kind:'template' as const,appliesTo:'page' as const,blocks:[{id:'intro',type:'richtext',props:{text:'模板说明'}},{id:'body',type:'entry-body',props:{}}]}]};
 expect(newsletterArchiveList(page,custom)).toBeUndefined();
 expect(renderEntryTemplate(page,custom)).toContain('模板说明');
});
it('summarizes authored text without catalogue controls or other entries',()=>{
 const r=release(),page=entrySchema.parse({id:'resources',kind:'page',title:'资源',path:'/resources/',blocks:[{id:'list',type:'collection',props:{presentation:'catalog'}}]});
 const summarize=(entry:typeof page)=>entrySummary(entry,renderBlocks(entry.blocks,r,entry),blocks=>renderBlocks(blocks,r,entry));
 expect(summarize(page)).toBe('');
 expect(summarize({...page,blocks:[{id:'intro',type:'richtext',props:{text:'<p>作者写的介绍。</p>'}},...page.blocks]})).toBe('作者写的介绍。');
 expect(summarize({...page,description:'手写摘要'})).toBe('手写摘要');
});
it('uses field labels for public select values, including multi-selects and unknown legacy values',()=>{
 const r=release(),defs=[{key:'kind',label:'形式',type:'select' as const,options:['article'],optionLabels:{article:'文章'},multiple:true}];
 expect(load(renderFields(defs,{kind:['article','legacy']},r))('dd').text()).toBe('文章、legacy');
});
it('does not duplicate a body image as an automatic cover, while preserving an explicit cover choice',()=>{
 const r=release(),entry={...content('graphic',{cover:'/media/original.png'}),html:'<p>先读正文</p><button data-zoom="/media/original.png"><img src="/media/small.webp"></button>'};
 expect(load(renderEntryTemplate(entry,r))('.article-heading img')).toHaveLength(0);
 r.layouts=[{id:'forced',kind:'template',label:'封面',appliesTo:'content',blocks:[{id:'heading',type:'entry-heading',props:{cover:'show'}},{id:'body',type:'entry-body',props:{}}]}];
 expect(load(renderEntryTemplate({...entry,template:'forced'},r))('.article-heading img')).toHaveLength(1);
 expect(load(renderEntryTemplate(entry,r))('button[data-zoom]')).toHaveLength(1);
});
it('omits an empty optional section without changing explicit empty collection semantics',()=>{
 const r=release(),page=entrySchema.parse({id:'home',kind:'page',title:'首页',path:'/'});
 const block={id:'empty',type:'collection',props:{title:'空栏目',ids:[],featured:true,pagination:false}};
 expect(collectionEntries(r,block.props)).toHaveLength(0);
 expect(libraryBlocks([block],r,page,new URL('https://example.com/'),{})).not.toContain('空栏目');
});
it('renders stock summary and directory from the same snapshot before client JavaScript',()=>{
 const root=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','stock-first-paint-'+randomUUID());mkdirSync(join(root,'extensions/templates'),{recursive:true});
 writeFileSync(join(root,'extensions/templates/stocks.html'),'<section id="equities-page"><strong data-eq-stat="all">7662</strong><strong data-eq-stat="spot">7583</strong><strong data-eq-stat="perpetual">377</strong><strong data-eq-stat="shared">2801</strong><p id="eq-count"></p><div id="eq-list"></div></section>');
 const items=[{ticker:'A',name:'Alpha',trading_types:['spot','perpetual'],platforms:['one','two'],offerings:[]},{ticker:'B',name:'Beta',trading_types:['spot'],platforms:['one'],offerings:[]}];
 const provider=cryptoBlocks({root,stocks:{items},read:()=>({})} as any),$=load(provider.blocks['crypto-blacknico:stocks']({} as any,release()));
 expect($('[data-eq-stat]').map((_i,el)=>$(el).text()).get()).toEqual(['2','2','1','1']);
 expect($('#eq-count').text()).toBe('共 2 个标的');expect($('.eq-stock')).toHaveLength(2);
});
it('uses the shared article heading with the author and published date instead of dropping the byline',()=>{
 const r=release(),entry=content('article',{author:'作者',title:'文章标题'});
 const prepared=prepareLibraryPage({media:{version:()=>'',get:()=>null}},r,entry,new URL('https://example.com/resources/article/'),{});
 const heading=load(prepared.heading);
 expect(heading('h1').text()).toBe('文章标题');expect(heading('.meta').text()).toContain('作者');expect(heading('.meta').text()).toContain('2026');
 expect(load(prepared.body)('h1')).toHaveLength(0);expect(load(prepared.metadataHtml)('h1')).toHaveLength(1);
});
it('keeps article bodies and catalogue headings semantic without a site extension',()=>{
 const r=release(),entry={...content('article'),html:'<article class="prose"><p>正文</p></article>'};
 const prepared=prepareLibraryPage({media:{version:()=>'',get:()=>null}},r,entry,new URL('https://example.com/resources/article/'),{});
 expect(load(prepared.body)('article.prose')).toHaveLength(0);expect(prepared.body).toContain('正文');
 const page=entrySchema.parse({id:'catalog',kind:'page',title:'目录',path:'/resources/'});
 const html=libraryBlocks([{id:'list',type:'collection',props:{presentation:'catalog'}}],r,page,new URL('https://example.com/resources/'),{});
 expect(load(html)('.catalog-main .card-info h2')).toHaveLength(2);
});
it('preserves Crypto text-only card choices and referral semantics after a packaged extension refresh',()=>{
 const r=release(),provider=cryptoBlocks({root:'',stocks:{items:[]},read:()=>({})} as any);
 const html=provider.transformHtml('<html><body class="library-theme"><article class="content-card"><a class="card-visual" href="/resources/first/"><img src="/default-covers/one.svg"></a><div class="card-info">first</div></article><a href="https://www.okx.com/join/example" target="_blank">邀请</a></body></html>',r,new URL('https://example.com/'));
 const $=load(html);expect($('.card-visual')).toHaveLength(0);expect($('[data-crypto-text-card]')).toHaveLength(1);
 expect($('a[target="_blank"]').attr('rel')).toBe('sponsored noopener');
});
it('prepares custom Library output once and uses the actual page body for FAQ and video metadata',()=>{
 const r=release(),entry={...content('article'),blocks:[{id:'dynamic',type:'sample:body',props:{}}]},url=new URL('https://example.com/resources/article/');r.entries.push(entry);
 let rendered=0;const blocks={'sample:body':()=>{rendered++;return '<section><h2>真实正文</h2><div data-weava-faq><details><summary>问题</summary><div>回答</div></details></div><video src="https://example.com/video.mp4" poster="https://example.com/poster.jpg"></video></section>';}};
 const prepared=prepareLibraryPage({media:{version:()=>'',get:()=>null}},r,entry,url,blocks);
 const metadata=pageMetadata(entry,r,url,{html:prepared.metadataHtml,media:true});
 expect(prepared.outline.html).toContain('真实正文');expect(prepared.body).toContain('问题');expect(rendered).toBe(1);
 expect(metadata.schema['@graph'].some((node:any)=>node['@type']==='FAQPage')).toBe(true);
 expect(metadata.schema['@graph'].some((node:any)=>node['@type']==='VideoObject'&&node.contentUrl==='https://example.com/video.mp4')).toBe(true);
});
it('updates collections from the selected release and keeps private content out',()=>{
  const r=release();expect(collectionEntries(r).map(e=>e.id)).toEqual(['second','first']);
  r.entries.push(content('new',{publishedAt:'2026-03-01T00:00:00Z'}));expect(collectionEntries(r)[0].id).toBe('new');
  r.entries=r.entries.filter(e=>e.id!=='second');expect(collectionEntries(r).map(e=>e.id)).toEqual(['new','first']);
});
it('resolves ordered courses by current IDs, titles and paths',()=>{
  const r=release();r.entries[0]={...r.entries[0],title:'新标题',path:'/changed/'};
  const b={id:'course',type:'collection',props:{ids:['first','private','missing','second'],presentation:'list'}};
  const page=entrySchema.parse({id:'p',kind:'page',title:'路线',path:'/route/'});
  const html=libraryBlocks([b],r,page,new URL('https://example.com/route/'),{});
  expect(load(html)('a[href="/changed/"]').text()).toBe('新标题');expect(html).not.toContain('private');expect(html.indexOf('新标题')).toBeLessThan(html.indexOf('second'));
});
it('connects lessons to the same published ordered catalogue and omits misleading sort controls',()=>{
  const r=release(),block={id:'course',type:'collection',props:{ids:['first','second'],presentation:'catalog'}};
  const page={...content('course-index'),kind:'page' as const,path:'/course/',title:'课程',blocks:[block]};r.entries.push(page);
  expect(libraryCourse(r.entries[0],r)?.next.id).toBe('second');expect(libraryCourse(r.entries[2],r)?.previous.id).toBe('first');
  const $=load(libraryBlocks([block],r,page,new URL('https://example.com/course/?q=missing'),{}));
  expect($('select[name=sort]').length).toBe(0);expect($('.filter-reset').attr('href')).toBe('/course/');
  expect($('.results-meta').text()).toBe('0 篇资料');
});
it('filters across declared content types and derives new pagination URLs',()=>{
  const r=release(),b={id:'catalog',type:'collection',props:{presentation:'catalog',limit:1,fields:{platform:'Web'}}};
  const page={...content('index'),kind:'page' as const,path:'/resources/',blocks:[b]};r.entries.push(page);
  expect(collectionPage(r,b,new URL('https://example.com/resources/page/2/')).items[0].id).toBe('first');
  expect(collectionArchiveEntry(r,new URL('https://example.com/resources/page/2/'))?.path).toBe('/resources/page/2/');
  expect(collectionArchiveEntry(r,new URL('https://example.com/resources/page/3/'))).toBeUndefined();
  expect(collectionPage(r,b,new URL('https://example.com/resources/?field.platform=Windows')).total).toBe(2);
});
it('keeps the step links and topic card footer in the structure expected by the library stylesheet',()=>{
  const r=release(),page=entrySchema.parse({id:'home',kind:'page',title:'首页',path:'/'});
  const html=libraryBlocks([{id:'steps',type:'link-list',props:{title:'新手入门',presentation:'steps',items:[{url:'/start/',label:'理解基础概念'}]}},{id:'topics',type:'link-list',props:{title:'学习主题',presentation:'topics',items:[{url:'/resources/',label:'基础资料',icon:'book'}]}}],r,page,new URL('https://example.com/'),{}),$=load(html);
  expect($('.start-strip>.start-intro>h2').text()).toBe('新手入门');expect($('.start-strip>a').length).toBe(1);expect($('.start-strip .section-heading').length).toBe(0);
  expect($('.topic-card>h3').text()).toBe('基础资料');expect($('.topic-card>.topic-icon svg').length).toBe(1);expect($('.topic-card>div h3').length).toBe(0);
});
it('keeps an already bounded editorial section out of the generic prose wrapper',()=>{
  const r=release(),page=entrySchema.parse({id:'home',kind:'page',title:'首页',path:'/'});
  const $=load(libraryBlocks([{id:'faq',type:'richtext',props:{text:'<section class="reading-start wrap"><h2>常见问题</h2><p>开始学习</p></section>'}}],r,page,new URL('https://example.com/'),{}));
  expect($('.reading-start').length).toBe(1);expect($('.reading-start').parents('.prose.block').length).toBe(0);
});
it('keeps existing paginated titles and adds the page label only when it is missing',()=>{
  const r=release(),blocks=[{id:'catalog',type:'collection',props:{presentation:'catalog',limit:1}}];
  const page=entrySchema.parse({id:'p',kind:'page',title:'资料 · 第 2 页',path:'/resources/page/2/',blocks});
  expect(pageMetadata(page,r,new URL('https://example.com/resources/page/2/')).title).toBe('资料 · 第 2 页 · '+r.settings.name);
  expect(pageMetadata({...page,title:'资料'},r,new URL('https://example.com/resources/page/2/')).title).toBe('资料 · '+r.settings.name+' · 第 2 页');
});
it('renders a clean catalogue without any Crypto extension or old homepage shell',()=>{
  const r=release(),page=entrySchema.parse({id:'p',kind:'page',title:'资料',path:'/resources/'});
  const html=libraryBlocks([{id:'list',type:'collection',props:{presentation:'catalog'}}],r,page,new URL('https://example.com/resources/'),{});
  expect(html).toContain('2 篇资料');expect(html).not.toContain('name="field.platform"');expect(html).not.toContain('blacknico');
});
it('converts old categories to live queries and preserves article documents and URLs',()=>{
  const r=release(),article=r.entries[0];
  const page=entrySchema.parse({id:'p',kind:'page',title:'主题',path:'/topics/test/',compatibility:{main:'<div class="catalog-layout"><div id="catalog-grid" data-scope=\'{"category":"test","base":"/topics/test/"}\'></div></div>'}});
  const result=convertCryptoLibrary([article,page],r.settings,r.types);
  expect(result.entries[0].document).toEqual(article.document);expect(result.entries[0].path).toBe(article.path);
  expect(result.entries[1].blocks[0].props.category).toBe('test');expect(result.entries[1].compatibility).toBeUndefined();
});
it('recognizes actual media URLs without srcset descriptors or truncated filenames',()=>{
  const refs=mediaReferencesIn('<img src="/media/name_(web).png" srcset="/media/small.webp 599w, /media/large.webp 1200w">');
  expect([...refs].sort()).toEqual(['/media/large.webp','/media/name_(web).png','/media/small.webp'].sort());
  expect([...mediaReferencesIn('![Image](/media/name_(web).png?x=1&y=2) & <img src="/media/other.png">')].sort()).toEqual(['/media/name_(web).png','/media/other.png']);
});
it('preserves referral disclosures, code labels and section spacing while using current business settings',async()=>{
  const r=release();r.settings.extensions.crypto={config:{referrals:{binance:{url:'https://binance.com/join',code:'new-code',futuresCode:'new-futures'}}}};
  const page=entrySchema.parse({id:'referrals',kind:'page',title:'平台',path:'/platforms/',compatibility:{main:'<section class="section wrap"><h2>平台入口</h2><div class="referral-grid"><section data-provider="binance"><h3>币安</h3><a class="button">注册币安</a><div class="invite-row"><span>邀请码</span><button data-copy="new-code">new-code</button></div><div class="invite-row"><span>合约邀请码</span><button data-copy="new-futures">new-futures</button></div><small class="referral-note">原有邀请说明</small></section></div></section>'}});
  const converted=convertCryptoLibrary([page],r.settings,r.types).entries[0];
  expect(converted.blocks[0].props.text).toContain('<section class="section wrap">');
  const provider=await cryptoExtension({site:{root:process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tasks/library-20261108/unit'},remoteMediaResponse});
  const block=converted.blocks.find(b=>b.type==='crypto-blacknico:referrals')!;
  const html=provider.blocks['crypto-blacknico:referrals'](block,r);
  expect(html).toContain('原有邀请说明');expect(html).toContain('复制合约邀请码 new-futures');expect(html).toContain('data-crypto-copy="new-code"');
});
it('keeps source refreshes out of upgrade comparisons while preserving announcement section titles',()=>{
  const state={feeds:{feeds:[{id:'news',name:'官方动态',platform:'binance',url:'https://example.com/news',updatedAt:'2026-11-18T01:00:00Z',items:[{title:'旧公告',url:'https://example.com/one',date:'2026-11-17'}]}]}};
  const provider=cryptoBlocks(state as any),r=release();
  const render=()=>provider.blocks['crypto-blacknico:announcements']({} as any,r);
  const fingerprint=()=>analyzePage(render(),200,new Headers({'content-type':'text/html'}),'https://example.test','/announcements/').page.content;
  const before=fingerprint();state.feeds.feeds[0].updatedAt='2026-11-18T02:00:00Z';state.feeds.feeds[0].items[0].title='新公告';
  expect(fingerprint()).toBe(before);
  state.feeds.feeds[0].name='改过的栏目标题';expect(fingerprint()).not.toBe(before);
});
it('creates and publishes a reusable library resource site through the normal starter',()=>{
  const site=new Site((process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tasks/library-20261108/unit')+'/starter-'+Date.now());
  try{seedStarter(site,'resource','library');const r=site.visibleRelease()!;expect(r.settings.theme).toBe('library');expect(r.entries.find(e=>e.path==='/resources/')?.blocks[0].type).toBe('collection');expect(site.extensionThemes).toEqual([]);}finally{site.close();}
});
