import {isDeepStrictEqual} from 'node:util';
import type {Entry} from '@weava/contracts';
import type {Site} from '../../core/src/site.ts';
import {pageMetadata} from '../../core/src/seo.ts';
import {ExtensionManager} from '../../core/src/extension-manager.ts';
import {convertCryptoLibrary} from './library.ts';
import {repairCryptoPresentation,cryptoBrandAssets} from './library-presentation.ts';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

/** Upgrade source-specific layout metadata from preserved history, never a local path. */
export async function repairCryptoLibrary(site:Site,dryRun=false){
 const release=site.visibleRelease();if(!release)throw Error('资料库尚无公开版本。');
 const rows=site.store.list('entry'),missingSource:string[]=[],skippedDrafts:string[]=[];
 const historical=rows.map(row=>{
  if(row.value.kind!=='page')return row.value;
  const old=site.store.raw.prepare("SELECT data FROM revisions WHERE scope='entry' AND id=? AND json_extract(data,'$.compatibility.main') IS NOT NULL ORDER BY revision DESC LIMIT 1").get(row.id) as {data:string}|undefined;
  if(!old){missingSource.push(row.value.path);return row.value;}
  return {...row.value,compatibility:JSON.parse(old.data).compatibility};
 });
 const expected=new Map(convertCryptoLibrary(historical,release.settings,release.types).entries.map(e=>[e.id,e]));
 const changes:{id:string;value:Entry;revision:number}[]=[];
 for(const row of rows){
  if(row.value.kind!=='page')continue;
  if(site.entryStore.publishedRevision(row.id)!==row.revision){skippedDrafts.push(row.value.path);continue;}
  const next=repairCryptoPresentation(row.value),reference=expected.get(row.id)!;
  if(next.fields.libraryLayout===undefined&&reference.fields.libraryLayout!==undefined)next.fields.libraryLayout=reference.fields.libraryLayout;
  for(const block of next.blocks){
   if(!['collection','link-list'].includes(block.type))continue;
   const matches=reference.blocks.filter(b=>b.type===block.type&&b.props.presentation===block.props.presentation&&b.props.title===block.props.title);
   if(matches.length!==1)continue;const props=matches[0].props;
   for(const key of ['actionUrl','actionLabel','columns','featured','layout','buttonUrl','buttonLabel','moreUrl','moreLabel','stageNumber'])if(block.props[key]===undefined&&props[key]!==undefined)block.props[key]=props[key];
   if(block.type==='collection'&&props.featured&&block.props.ids===undefined&&props.ids!==undefined)block.props.ids=props.ids;
   if(block.type==='link-list')for(const item of block.props.items??[]){const original=props.items?.find((i:any)=>i.url===item.url);for(const key of ['icon','tone'])if(!item[key]&&original?.[key])item[key]=original[key];}
  }
  if(!isDeepStrictEqual(next,row.value))changes.push({id:row.id,value:next,revision:row.revision});
 }
 const assets=Object.entries(cryptoBrandAssets).filter(([name])=>!existsSync(join(site.root,'public',name)));
 const result={migration:'crypto-library-layout',version:3,dryRun,changed:changes.map(c=>c.value.path),assets:assets.map(([name])=>name),skippedDrafts,missingSource,unchanged:changes.length===0&&assets.length===0};
 if(dryRun)return result;
 if(assets.length){mkdirSync(join(site.root,'public'),{recursive:true});for(const [name,content] of assets)writeFileSync(join(site.root,'public',name),content);}
 if(!changes.length)return result;
 await ExtensionManager.open(site,{},'worker',true,true);
 const before=new Map(release.entries.map(e=>[e.path,pageMetadata(e,release,new URL(e.path,release.settings.domain))]));
 site.store.raw.transaction(()=>{
  const revisions:Record<string,number>={};for(const change of changes)revisions[change.id]=site.saveEntry(change.value,change.revision).revision;
  const after=site.publish({scope:'entries',ids:changes.map(c=>c.id),revisions,baseReleaseId:release.id,label:'资料库展示修复 v3'});
  for(const e of after.entries)if(!isDeepStrictEqual(before.get(e.path),pageMetadata(e,after,new URL(e.path,after.settings.domain))))throw Error('布局修复改变了页面网址或 SEO：'+e.path);
 }).immediate();
 return {...result,release:site.visibleRelease()!.id};
}
