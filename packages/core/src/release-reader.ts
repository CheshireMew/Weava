import type Database from 'better-sqlite3';
import type { Release, PublishedEntry } from '@weava/contracts';
import {expandCatalog} from '../../runtime-common/src/catalog-pages.ts';
import { BoundedCache } from './cache.ts';
import type {PublishedDisplay} from './publication-catalog.ts';
import { readonlySource, readonlyView } from './readonly-view.ts';
export interface EntryDependencies {targets:string[];catalog:boolean}
export interface ValidationSnapshot {key:string;refs:{media:string[];links:string[]}}
export interface MediaProjection {layouts:string;paths:string[]}
interface CatalogEntry {key:string;summary:any;hasBlocks:boolean;responsePath?:string|null;display?:PublishedDisplay;collections?:PublishedDisplay['collections'];dependencies?:EntryDependencies;validation?:ValidationSnapshot;media?:MediaProjection}
export interface CatalogLocation {page:string;slot:number;size:number}
const locations=new WeakMap<object,CatalogLocation>();
export const publishedLocation=(entry:object)=>locations.get(readonlySource(entry));
interface CatalogBinding {db:Database.Database;key:string;persisted:boolean;publicOnly:boolean}
const catalogs=new WeakMap<Release,CatalogBinding>();
export const releaseCatalog=(release:Release)=>catalogs.get(readonlySource(release));
export function shareReleaseCatalog(source:Release,target:Release,publicOnly=false){const binding=releaseCatalog(source);if(binding)catalogs.set(readonlySource(target),{...binding,publicOnly:binding.publicOnly||publicOnly});}
const details = new WeakMap<object,CatalogEntry & {readResponsePaths:()=>void}>();
const caches = new WeakMap<Database.Database,BoundedCache<string,any>>();
export function publishedObjectKey(entry:object){return details.get(readonlySource(entry))?.key;}
export const publishedDependencies=(entry:object)=>readonlyView(details.get(readonlySource(entry))?.dependencies) as EntryDependencies|undefined;
export const publishedValidation=(entry:object)=>readonlyView(details.get(readonlySource(entry))?.validation) as ValidationSnapshot|undefined;
export const publishedMedia=(entry:object)=>readonlyView(details.get(readonlySource(entry))?.media) as MediaProjection|undefined;
export const publishedDisplay=(entry:object)=>readonlyView(details.get(readonlySource(entry))?.display) as PublishedDisplay|undefined;
export function publishedCollections(entry:PublishedEntry){return readonlyView(details.get(readonlySource(entry))?.collections??publishedDisplay(entry)?.collections??entry.blocks.filter(block=>block.type==='collection').map(({id,props})=>({id,props}))) as PublishedDisplay['collections'];}
export function publishedSource(entry:Pick<PublishedEntry,'source'>|undefined){if(!entry)return;const display=publishedDisplay(entry);return display?display.source:entry.source;}
export const publishedHasVideo=(entry:PublishedEntry)=>publishedDisplay(entry)?.hasVideo??/<video\b/i.test(entry.html??'');
export function publishedMetadata(entry:PublishedEntry):Omit<PublishedEntry,'document'|'blocks'|'html'|'compatibility'|'source'>{
  const known=details.get(readonlySource(entry));if(known)return readonlyView(known.summary);
  return Object.fromEntries(Object.keys(entry).filter(key=>!['document','blocks','html','compatibility','source'].includes(key)).map(key=>[key,(entry as any)[key]])) as any;
}
export function publishedHasBlocks(entry:Pick<PublishedEntry,'blocks'>){return details.get(readonlySource(entry))?.hasBlocks??!!entry.blocks?.length;}
/** Legacy response aliases are routing metadata, not a reason to materialize every article. */
export function publishedResponsePath(entry:PublishedEntry):string|undefined{
  const item=details.get(readonlySource(entry));
  if(!item)return entry.source?.wordpressResponsePath;
  if(!Object.hasOwn(item,'responsePath'))item.readResponsePaths();
  return item.responsePath??undefined;
}
export class MissingPublicationObject extends Error {}
export function loadRelease(db: Database.Database, raw: string): Release {
  const data = JSON.parse(raw);
  if (data.storageVersion !== 2) return readonlyView(data) as Release;
  const read = db.prepare('SELECT data FROM publication_objects WHERE key=?');
  let cache=caches.get(db);if(!cache){cache=new BoundedCache(4096,32*1024*1024);caches.set(db,cache);}
  const get = (key: string) => {
    const cached=cache.get(key);if(cached)return cached;
    const row = read.get(key) as { data: string } | undefined ?? archivedPublicationObject(db,key);
    if (!row) throw new MissingPublicationObject('公开版本引用的数据不存在：' + key);
    return cache.set(key,JSON.parse(row.data),row.data.length*2+256);
  };
  let catalog:CatalogEntry[];
  if(data.catalogKey)catalog=expandCatalog<CatalogEntry>(get(data.catalogKey),page=>{
    const items:CatalogEntry[]=get(page);
    items.forEach((item,slot)=>locations.set(item,{page,slot,size:items.length}));
    return items;
  });
  else{
    const summaries=new Map<string,{key:string;summary:any;hasBlocks:boolean}>();
    for(let offset=0;offset<data.entryKeys.length;offset+=200){
      const keys=data.entryKeys.slice(offset,offset+200);
      for(const row of db.prepare(`SELECT key,json_remove(data,'$.document','$.blocks','$.html','$.compatibility','$.source') summary,COALESCE(json_array_length(data,'$.blocks'),0) blocks FROM publication_objects WHERE key IN (${keys.map(()=>'?').join(',')})`).all(...keys) as {key:string;summary:string;blocks:number}[])summaries.set(row.key,{key:row.key,summary:JSON.parse(row.summary),hasBlocks:row.blocks>0});
    }
    catalog=data.entryKeys.map((key:string)=>{const row=summaries.get(key);if(row)return row;const entry=get(key);return {key,summary:publishedMetadata(entry),hasBlocks:!!entry.blocks?.length};});
  }
  const readResponsePaths=()=>{
    const missing=catalog.filter(item=>!Object.hasOwn(item,'responsePath'));
    for(let offset=0;offset<missing.length;offset+=200){
      const items=missing.slice(offset,offset+200),keys=items.map(item=>item.key);
      const paths=new Map((db.prepare(`SELECT key,json_extract(data,'$.source.wordpressResponsePath') path FROM publication_objects WHERE key IN (${keys.map(()=>'?').join(',')})`).all(...keys) as {key:string;path:string|null}[]).map(row=>[row.key,row.path]));
      for(const item of items)item.responsePath=paths.has(item.key)?paths.get(item.key):get(item.key).source?.wordpressResponsePath??null;
    }
  };
  // Old immutable catalog objects are hydrated from the migrated projection table,
  // never rewritten and never loaded through their article bodies on a visit.
  const hasProjections=!!db.prepare("SELECT 1 FROM sqlite_master WHERE name='publication_entry_projections'").get();
  if(hasProjections)for(let offset=0;offset<catalog.length;offset+=200){
    const missing=catalog.slice(offset,offset+200).filter(item=>!item.display),keys=missing.map(item=>item.key);
    if(!keys.length)continue;
    const values=new Map((db.prepare(`SELECT key,display FROM publication_entry_projections WHERE key IN (${keys.map(()=>'?').join(',')})`).all(...keys) as {key:string;display:string}[]).map(row=>[row.key,JSON.parse(row.display)]));
    for(const item of missing)item.display=values.get(item.key);
  }
  const entries=catalog.map(item=>{
    const entry={...item.summary};
    for(const key of ['document','blocks','html','compatibility','source'])Object.defineProperty(entry,key,{enumerable:true,get:()=>get(item.key)[key]});
    const detail={...item,readResponsePaths:()=>{readResponsePaths();detail.responsePath=item.responsePath;}};
    const location=locations.get(item);
    if(location)locations.set(entry,location);
    details.set(entry,detail);return entry as PublishedEntry;
  });
  const release:Release = {
    id: data.id,
    createdAt: data.createdAt,
    label: data.label,
    entries,
    settings: get(data.settingsKey),
    types: get(data.typesKey),
    redirects: get(data.redirectsKey),
    terms: data.termsKey ? get(data.termsKey) : [],
    ...(data.layoutsKey ? { layouts: get(data.layoutsKey) } : {}),
  };
  if(data.catalogKey)catalogs.set(release,{db,key:data.catalogKey,publicOnly:false,persisted:hasProjections&&!!db.prepare('SELECT 1 FROM publication_objects WHERE key=?').get(data.catalogKey)});
  return readonlyView(release) as Release;
}
import {archivedPublicationObject} from './archived-publication-objects.ts';
