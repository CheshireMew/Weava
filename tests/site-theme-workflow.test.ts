import {describe,it,expect} from 'vitest';
import {existsSync,mkdirSync,writeFileSync,readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {load} from 'cheerio';
import {entrySchema} from '@weava/contracts';
import {Site} from '../packages/core/src/site.ts';
import {seedStarter,starters,starterFeatures} from '../packages/core/src/starters.ts';
import {seedDemo} from '../packages/core/src/demo.ts';
import {renderEntryTemplate} from '../packages/core/src/render.ts';
import {collectionArchiveEntry} from '../packages/core/src/collections.ts';
import {validatePagePagination} from '../packages/core/src/public-pagination.ts';
import {pageMetadata} from '../packages/core/src/seo.ts';
import {prepareLibraryPage} from '../apps/web/src/themes/library-page.ts';
import {createSite} from '../packages/manager/src/operations.ts';
import {fixtureProgram} from './fixtures/managed-program.ts';
import {loadInstallation, updateInstallation} from '../packages/manager/src/state.ts';

const themes=['weava','newsletter','library'] as const;
const output=process.env.WEAVA_TEST_OUTPUT??'E:/Code/Weava/.runs/site-theme-20261216/unit';
const media={media:{version:()=>'',get:()=>null}};
function fresh(template:typeof starters[number],theme:string){
 const root=join(output,template+'-'+theme+'-'+randomUUID());mkdirSync(root,{recursive:true});
 writeFileSync(join(root,'site.json'),JSON.stringify({version:2,id:'fresh-site',template,port:4450,features:starterFeatures(template)}));
 return new Site(root);
}
const pageUrl=(path:string)=>new URL(path,'https://example.test');

describe('fresh sites and shared theme workflows',()=>{
 it('lets a failed creation retry at the same path without replacing existing files',async()=>{
   const home=join(output,'retry-'+randomUUID()),root=join(home,'sites','blog');
   fixtureProgram(home);
   const config={port:4450,template:'blog',domain:'https://example.test'};
   await expect(createSite(home,'blog',{...config,domain:'wrong domain'})).rejects.toThrow(/域名/);
   expect(existsSync(root)).toBe(false);
   mkdirSync(root,{recursive:true});
   writeFileSync(join(root,'notes.txt'),'keep');
   updateInstallation(home,i=>{i.node=join(home,'missing-node');});
   await expect(createSite(home,'blog',config)).rejects.toThrow();
   expect(readdirSync(root)).toEqual(['notes.txt']);
   expect(readdirSync(join(home,'sites'))).toEqual(['blog']);
   expect(loadInstallation(home).sites).toEqual({});
   updateInstallation(home,i=>{i.node=process.execPath;});
   const results=await Promise.allSettled([createSite(home,'blog',config),createSite(home,'blog',config)]);
   expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
   expect(loadInstallation(home).sites.blog.root).toBe(root);
   expect(readFileSync(join(root,'notes.txt'),'utf8')).toBe('keep');
   const site=new Site(root);
   try{expect(site.settings().value.domain).toBe(config.domain);}
   finally{site.close();}
 },30000);
 for(const starter of starters)for(const theme of themes)it(`creates ${starter} with ${theme} and retains authored data when switching themes`,()=>{
  const site=fresh(starter,theme);
  try{
   seedStarter(site,starter,theme);
   expect(site.settings().value.theme).toBe(theme);
   expect(site.extensionThemes).toEqual([]);
   expect(existsSync(join(site.root,'node_modules'))).toBe(false);
   expect(readdirSync(join(site.root,'extensions'))).toEqual([]);
   if(starter==='blank'){
    for(const next of themes){const row=site.settings();site.saveSettings({...row.value,theme:next},row.revision);expect(site.settings().value.theme).toBe(next);}
    expect(site.entries()).toHaveLength(0);expect(site.release()).toBeNull();return;
   }
   expect(site.visibleRelease()!.settings.theme).toBe(theme);
   const before=site.store.list('entry'),types=site.store.list('type');
   for(const next of themes){
    const row=site.settings();
    site.saveSettings({...row.value,theme:next,themeConfig:{...row.value.themeConfig,accent:next==='library'?'#456123':'#234567'}},row.revision);
    site.publish({scope:'settings'});
    const release=site.visibleRelease()!;
    expect(release.settings.theme).toBe(next);
    for(const entry of release.entries){
     const html=next==='library'?prepareLibraryPage(media,release,entry,pageUrl(entry.path),{}).metadataHtml:renderEntryTemplate(entry,release,{}, {url:pageUrl(entry.path)});
     if(entry.kind==='content'){
      expect(load(html)('h1').text()).toBe(entry.title);
      const type=release.types.find(type=>type.id===entry.type)!;
      for(const field of type.fields)if(entry.fields[field.key]!==undefined)expect(html).toContain(String(entry.fields[field.key]));
     }
    }
   }
   expect(site.store.list('entry')).toEqual(before);expect(site.store.list('type')).toEqual(types);
   expect(site.settings().value.themeSettings.library?.accent).toBe('#456123');
  }finally{site.close();}
 });

 for(const [index,starter] of starters.entries())it(`initializes ${starter} through the shared site manager`,async()=>{
  const home=join(output,'manager-'+randomUUID()),theme=themes[index%themes.length];
  fixtureProgram(home);
  const created=await createSite(home,'new-site',{port:4450,template:starter,theme});
  const descriptor=JSON.parse(readFileSync(join(created.root,'site.json'),'utf8'));
  expect(descriptor.features).toEqual(starterFeatures(starter));
  expect(readFileSync(join(created.root,'start.bat'),'utf8')).toContain('site start');
  const site=new Site(created.root);
  try{expect(site.settings().value.theme).toBe(theme);expect(site.settings().value.domain).toBe('http://127.0.0.1:4450');}
  finally{site.close();}
  if(starter==='blank')expect(readFileSync(join(created.root,'custom/src/pages/index.astro'),'utf8')).toContain('getWebsite');
 },20000);

 for(const theme of themes)it(`keeps catalogue routes, filters and legacy archives working in ${theme}`,()=>{
  const site=fresh('resource',theme);
  try{
   seedStarter(site,'resource',theme);
   for(let i=0;i<26;i++)site.saveEntry(entrySchema.parse({id:'item-'+i,kind:'content',type:'resource',title:'资料 '+i,path:'/resources/item-'+i+'/',status:'published',fields:{platform:i%2?'Windows':'Web'},document:{version:1,format:'markdown',source:'正文'}}),null);
   site.saveEntry(entrySchema.parse({id:'private',kind:'content',type:'resource',title:'私密内容',path:'/resources/private/',status:'published',visibility:'private'}),null);
   site.saveEntry(entrySchema.parse({id:'archive',kind:'page',title:'旧归档',path:'/archive/',template:'newsletter-archive',status:'published'}),null);
   site.publish();const release=site.visibleRelease()!;
   const index=release.entries.find(entry=>entry.id==='index')!;
   const next=collectionArchiveEntry(release,pageUrl('/resources/page/2/'))!;
   expect(next?.id).toBe('index');expect(next.path).toBe('/resources/page/2/');
   expect(()=>validatePagePagination(next,release,pageUrl(next.path))).not.toThrow();
   expect(collectionArchiveEntry(release,pageUrl('/resources/page/4/'))).toBeUndefined();
   expect(()=>validatePagePagination(index,release,pageUrl('/resources/?page=4'))).toThrow();
   const html=renderEntryTemplate(index,release,{}, {url:pageUrl('/resources/?field.platform=Windows&q=资料')});
   const document=load(html);
   expect(document('[name="field.platform"] option[selected]').text()).toBe('Windows');
   expect(document('a[rel=next]').attr('href')).toContain('/resources/page/2/?field.platform=Windows');
   expect(html).not.toContain('私密内容');
   const archive=release.entries.find(entry=>entry.id==='archive')!;
   const archiveSecond=collectionArchiveEntry(release,pageUrl('/archive/page/2/'))!;
   expect(archiveSecond?.id).toBe('archive');
   expect(pageMetadata(archiveSecond,release,pageUrl('/archive/page/2/'))).toMatchObject({pagination:{page:2},canonical:release.settings.domain.replace(/\/$/,'')+'/archive/page/2/'});
   const archiveHtml=theme==='library'?prepareLibraryPage(media,release,archive,pageUrl(archive.path),{}).metadataHtml:renderEntryTemplate(archive,release,{}, {url:pageUrl(archive.path)});
   expect(archiveHtml).toContain('资料 0');expect(archiveHtml).not.toContain('私密内容');
   const indexRow=site.entryStore.get('index')!;
   site.saveEntry({...indexRow.value,blocks:[{id:'columns',type:'columns',props:{columns:1},children:indexRow.value.blocks}]},indexRow.revision);
   site.publish();
   expect(collectionArchiveEntry(site.visibleRelease()!,pageUrl('/resources/page/2/'))?.id).toBe('index');
  }finally{site.close();}
 });

 it('honors document templates and avoids duplicating their table of contents in Library',()=>{
  const site=fresh('documentation','library');
  try{
   seedStarter(site,'documentation','library');const release=site.visibleRelease()!,entry=release.entries.find(entry=>entry.id==='welcome')!;
   const page=prepareLibraryPage(media,release,entry,pageUrl(entry.path),{});
   expect(page.body).toContain('template-documentation');expect(page.embeddedToc).toBe(true);
   expect(load(page.heading+page.body)('h1')).toHaveLength(1);
  }finally{site.close();}
 });

 it('keeps authored page templates and archive documents when switching to Library',()=>{
  const site=fresh('resource','library');
  try{
   seedStarter(site,'resource','library');const release={...site.visibleRelease()!};
   const entry={...release.entries.find(entry=>entry.id==='index')!,template:'custom-page'};
   release.layouts=[{id:'custom-page',label:'页面',kind:'template',appliesTo:'page',blocks:[{id:'title',type:'hero',props:{title:'自定义页面布局'}},{id:'body',type:'entry-body',props:{}}]}];
   const page=prepareLibraryPage(media,release,entry,pageUrl(entry.path),{});
   expect(page.body).toContain('自定义页面布局');expect(page.body).toContain('catalog-layout');
   const archive={...entrySchema.parse({id:'authored-archive',kind:'page',title:'归档说明',path:'/archive/',template:'newsletter-archive',document:{version:1,format:'markdown',source:'保留手写的说明。'}}),html:'<p>保留手写的说明。</p>',revisionId:1,modifiedAt:release.createdAt};
   expect(renderEntryTemplate(archive,release)).toContain('保留手写的说明。');
  }finally{site.close();}
 });

 it('rejects invalid creation options before creating a site directory',async()=>{
  const target=join(output,'invalid-'+randomUUID());
  await expect(createSite('missing-installation','invalid',{path:target,port:4450,template:'resource',theme:'missing-theme'})).rejects.toThrow();
  expect(existsSync(target)).toBe(false);
  await expect(createSite('missing-installation','invalid',{path:target,port:4450,template:'missing-template'})).rejects.toThrow();
  expect(existsSync(target)).toBe(false);
 });

 it('preserves an already selected theme when initializing demo content directly',()=>{
  const site=fresh('demo','library');
  try{
   const row=site.settings();site.saveSettings({...row.value,theme:'library'},row.revision);
   writeFileSync(join(site.root,'media/demo-landscape.svg'),'<svg xmlns="http://www.w3.org/2000/svg"/>');
   seedDemo(site);expect(site.visibleRelease()!.settings.theme).toBe('library');
  }finally{site.close();}
 });
});
