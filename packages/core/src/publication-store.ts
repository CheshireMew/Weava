import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import type { Block, Release, PublishedEntry, Entry } from '@weava/contracts';
import { plain, tokens } from './documents.ts';
import { rememberPrivateMedia } from './media-policy.ts';
import { indexPublishedRevisions } from './list-index.ts';
import { loadRelease,publishedLocation,publishedValidation,publishedObjectKey, publishedMetadata, publishedHasBlocks, publishedResponsePath, publishedMedia, publishedCollections } from './release-reader.ts';
import {entryProjection,writeEntryProjection,prepareCatalog,writeCatalog} from './publication-catalog.ts';
import { publicationDependencies,entryDependencies,validationSnapshot } from './publication-validation.ts';
import { entryMediaReferences, mediaReferencesIn } from './media-references.ts';
import { referencedLayouts } from './layouts.ts';
import {BoundedCache} from './cache.ts';
import {attachPages,indexPages,hasPageSchema,pageSize} from './publication-pages.ts';
import {htmlSearchText} from './content-text.ts';

const keyOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
interface Derivatives {media:BoundedCache<string,string[]>;search:BoundedCache<string,{key:string;text:string}>}
const derivatives=new WeakMap<object,Derivatives>();
function derivativeCache(db:Database.Database){let cache=derivatives.get(db);if(!cache){cache={media:new BoundedCache(20000,8*1024*1024),search:new BoundedCache(20000,16*1024*1024)};derivatives.set(db,cache);}return cache;}

// Index a page's own authored text, not every article displayed in a dynamic list.
export function blockText(blocks: Block[],entry?:Entry,release?:Release,seen=new Set<string>()): string {
  return blocks.map((block) => {
    const p = {...block.props};
    for(const [key,binding] of Object.entries(block.bindings??{})){const source=binding.source==='site'?release?.settings:binding.source==='field'?entry?.fields:entry;if(source&&Object.hasOwn(source,binding.key))p[key]=(source as any)[binding.key];}
    let own = '';
    if (['text', 'richtext', 'hero', 'image-text', 'callout'].includes(block.type))
      own = [p.eyebrow, p.title, p.description, p.text, p.buttonLabel].filter((value) => typeof value === 'string').join(' ');
    if (['image', 'video'].includes(block.type)) own = [p.alt, p.caption].filter(Boolean).join(' ');
    if (block.type === 'gallery' && Array.isArray(p.images)) own = p.images.map((image) => typeof image === 'string' ? '' : [image.alt, image.caption].filter(Boolean).join(' ')).join(' ');
    if (block.type === 'faq' && Array.isArray(p.items)) own = p.items.map((item) => item.question + ' ' + item.answer).join(' ');
    if (['button', 'attachment'].includes(block.type)) own = String(p.label ?? '');
    if (block.type === 'compatibility') own = plain(String(p.html ?? ''));
    if(block.type==='shared'&&release&&!seen.has(p.layoutId)){const target=release.layouts?.find((layout)=>layout.id===p.layoutId);if(target)own=blockText(target.blocks,entry,release,new Set(seen).add(p.layoutId));}
    if (block.type === 'content-detail' && release) {
      const target = p.entryId ? release.entries.find(item => item.id === p.entryId && item.visibility !== 'private') : entry;
      if (target && !seen.has('entry:' + target.id)) own = target.blocks.length ? blockText(target.blocks,target,release,new Set(seen).add('entry:' + target.id)) : plain(target === entry ? (target as PublishedEntry).html ?? '' : (target as PublishedEntry).html);
    }
    return htmlSearchText(own) + ' ' + blockText(block.children ?? [],entry,release,seen);
  }).join(' ');
}

interface Manifest {
  storageVersion: 2;
  id: string;
  createdAt: string;
  label: string;
  entryKeys: string[];
  settingsKey: string;
  typesKey: string;
  redirectsKey: string;
  termsKey?: string;
  layoutsKey?: string;
  catalogKey?: string;
}
/** Serialize, hash and derive indexes before taking the publication write lock. */
export function prepareReleaseStorage(db: Database.Database, release: Release,includeCatalog=true) {
  const cache=derivativeCache(db);
  const objects = new Map<string, {kind:string;data:string}>();
  const object = (_db: Database.Database, kind: string, value: unknown) => {
    const data=JSON.stringify(value),key=createHash('sha256').update('{"kind":'+JSON.stringify(kind)+',"value":'+data+'}').digest('hex');
    objects.set(key,{kind,data});return key;
  };
  const manifest: Manifest = { storageVersion: 2, id: release.id, createdAt: release.createdAt, label: release.label,
    entryKeys: [], settingsKey: object(db, 'settings', release.settings), typesKey: object(db, 'types', release.types),
    redirectsKey: object(db, 'redirects', release.redirects ?? {}), termsKey: object(db, 'terms', release.terms ?? []),
    layoutsKey: object(db, 'layouts', release.layouts ?? []) };
  const members:{entryId:string;position:number;searchKey:string;searchText:string;indexable:boolean}[]=[];
  const sources:{entryKey:string;dependencyKey:string;searchKey:string}[]=[];
  const media:{entryId:string;paths:Set<string>;private:boolean}[]=[];
  const catalog:any[]=[];
  const projections=new Map<string,ReturnType<typeof entryProjection>>();
  const storedProjection=db.prepare("SELECT 1 FROM sqlite_master WHERE name='publication_entry_projections'").get()?db.prepare('SELECT 1 FROM publication_entry_projections WHERE key=?'):undefined;
  const layoutKeys=new WeakMap<object,string>();
  const hasSourceCache=!!db.prepare("SELECT 1 FROM sqlite_master WHERE name='publication_search_sources'").get();
  const sourceLookup=hasSourceCache?db.prepare('SELECT s.search_key FROM publication_search_sources s JOIN publication_search_keys k ON k.key=s.search_key WHERE s.entry_key=? AND s.dependency_key=?'):undefined;
  const activeRelease=(db.prepare("SELECT value FROM state WHERE key='release'").get() as {value:string}|undefined)?.value??'';
  const paged=hasPageSchema(db),units:string[]=[];
  const locations=release.entries.map(publishedLocation);
  const activeSearch=new Set((db.prepare(paged
    ? 'SELECT m.object_key FROM publication_sources s JOIN publication_members m ON m.release_id=s.source WHERE s.release_id=?'
    : 'SELECT object_key FROM publication_members WHERE release_id=?'
  ).all(activeRelease) as {object_key:string}[]).map(row=>row.object_key));
  for (const [position, entry] of release.entries.entries()) {
    const retainedKey=publishedObjectKey(entry),key=retainedKey??object(db,'entry',entry);
    manifest.entryKeys.push(key);
    const hasBlocks=publishedHasBlocks(entry);
    const layouts=referencedLayouts(entry,release),layoutKey=keyOf([release.settings.domain,layouts.map(layout=>{let value=layoutKeys.get(layout);if(!value){value=keyOf(layout);layoutKeys.set(layout,value);}return value;})]);
    const mediaKey=key+':'+layoutKey,priorMedia=publishedMedia(entry);
    let paths=priorMedia?.layouts===layoutKey?priorMedia.paths:cache.media.get(mediaKey);
    if(!paths){paths=[...entryMediaReferences(entry,release)];cache.media.set(mediaKey,paths,mediaKey.length*2+JSON.stringify(paths).length*2);}
    // Newly prepared entries may reuse an old object's hash. Its old release
    // can be archived before commit, so retain their projection/search payloads.
    if(!retainedKey||!storedProjection?.get(key))projections.set(key,entryProjection(entry));
    catalog.push({key,summary:publishedMetadata(entry),hasBlocks,collections:publishedCollections(entry),responsePath:publishedResponsePath(entry)??null,dependencies:entryDependencies(entry),validation:validationSnapshot(entry),media:{layouts:layoutKey,paths}});
    const dependencyKey=keyOf(['visible-search-text-v2',...(hasBlocks?[release.settings,release.layouts,publicationDependencies(entry,release)]:[])]);
    let searchKey=(sourceLookup?.get(key,dependencyKey) as {search_key:string}|undefined)?.search_key;
    const previousSearchKey=searchKey;
    let searchText='';
    if(!searchKey||!retainedKey||!activeSearch.has(searchKey)){
      const cacheKey=key+':'+dependencyKey,known=cache.search.get(cacheKey);
      if(known){searchKey=known.key;searchText=known.text;}
      else{
        searchText=tokens([entry.title,entry.description,hasBlocks?'':htmlSearchText(entry.html??''),hasBlocks?blockText(entry.blocks,entry,release):'',entry.categories.join(' '),entry.tags.join(' ')].join(' '));
        searchKey=keyOf({kind:'search',entryKey:key,text:searchText});
        cache.search.set(cacheKey,{key:searchKey,text:searchText},cacheKey.length*2+searchText.length*2+128);
      }
      if(hasSourceCache&&searchKey!==previousSearchKey)sources.push({entryKey:key,dependencyKey,searchKey});
    }
    const indexable=entry.indexable&&entry.visibility!=='private';
    members.push({entryId:entry.id,position,searchKey,searchText,indexable});
    if(paged)units.push('@'+keyOf([key,searchKey,entry.visibility==='private',paths,entry.revisionId??0,indexable]));
    media.push({entryId:entry.id,paths:new Set(paths),private:entry.visibility==='private'});
  }
  const index=paged?indexPages(units,locations):undefined;
  if(index&&catalog.length>pageSize){
    const pages:string[]=[];
    for(const {start,units} of index){
      const first=locations[start];
      const reusable=first?.slot===0 && first.size===units.length && units.every((_,slot)=>{
        const i=start+slot,entry=release.entries[i],position=locations[i];
        return position?.page===first.page && position.slot===slot &&
          publishedMedia(entry)?.layouts===catalog[i].media.layouts &&
          publishedValidation(entry)?.key===catalog[i].validation?.key;
      });
      pages.push(reusable?first.page:object(db,'catalog-page',catalog.slice(start,start+units.length)));
    }
    manifest.catalogKey=object(db,'catalog',{pages});
    manifest.entryKeys=[];
  }else manifest.catalogKey=object(db,'catalog',catalog);
  return {pages:index,release,objects,members,sources,media,projections,catalog,catalogKey:manifest.catalogKey,catalogWrite:includeCatalog?prepareCatalog(db,manifest.catalogKey,catalog):undefined,manifest:JSON.stringify(manifest),globalMedia:mediaReferencesIn([release.settings,referencedLayouts(undefined,release)],release.settings.domain)};
}
export function writeReleaseStorage(db: Database.Database, prepared:ReturnType<typeof prepareReleaseStorage>, updateExisting=false,activateCatalog=true){
  const {release,objects,members,sources,media,projections,catalogWrite,manifest,globalMedia}=prepared;
  const insert=db.prepare('INSERT OR IGNORE INTO publication_objects(key,kind,data) VALUES(?,?,?)');
  for(const [key,{kind,data}] of objects)insert.run(key,kind,data);
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='publication_catalogs'").get()){
    for(const [key,value]of projections)writeEntryProjection(db,key,value);
    if(activateCatalog)writeCatalog(db,catalogWrite);
  }
  if(sources.length){const source=db.prepare('INSERT OR REPLACE INTO publication_search_sources VALUES(?,?,?)');for(const row of sources)source.run(row.entryKey,row.dependencyKey,row.searchKey);}
  const member=db.prepare('INSERT INTO publication_members(release_id,object_key,entry_id,position) VALUES(?,?,?,?)'),indexed=db.prepare('INSERT OR IGNORE INTO publication_search_keys(key) VALUES(?)'),fts=db.prepare('INSERT INTO publication_fts(object_key,tokens) VALUES(?,?)');
  if(updateExisting)db.prepare('UPDATE releases SET data=? WHERE id=?').run(manifest,release.id);
  else db.prepare('INSERT INTO releases VALUES(?,?,?)').run(release.id,manifest,release.createdAt);
  const pub=db.prepare('INSERT OR IGNORE INTO public_media_paths VALUES(?,?)');
  const refs=db.prepare("SELECT 1 FROM sqlite_master WHERE name='publication_entry_media'").get()?db.prepare('INSERT OR IGNORE INTO publication_entry_media VALUES(?,?,?)'):undefined;
  const revision=prepared.pages?db.prepare('INSERT INTO published_entry_revisions VALUES(?,?,?)'):undefined;
  function writeUnit(i:number,source:string){
    const row=members[i],item=media[i];
    member.run(source,row.searchKey,row.entryId,prepared.pages?0:row.position);
    if(row.indexable&&indexed.run(row.searchKey).changes)fts.run(row.searchKey,row.searchText);
    revision?.run(source,row.entryId,release.entries[i].revisionId??0);
    if(item.private)rememberPrivateMedia(db,item.paths);
    else for(const path of item.paths)pub.run(source,path);
    for(const path of item.paths)refs?.run(source,item.entryId,path);
  }
  if(prepared.pages)attachPages(db,release.id,prepared.pages,writeUnit);
  else {
    for(const i of members.keys())writeUnit(i,release.id);
    indexPublishedRevisions(db,release);
  }
  for(const path of globalMedia)pub.run(release.id,path);
}
export function storeRelease(db: Database.Database, release: Release, updateExisting = false) {
  writeReleaseStorage(db,prepareReleaseStorage(db,release),updateExisting);
}
/** Restore source manifests byte-for-byte; indexes are independent derivatives. */
export function restoreReleaseStorage(db:Database.Database,raw:string){
  const original=JSON.parse(raw),prepared=prepareReleaseStorage(db,loadRelease(db,raw),false);
  for(const [key,value] of prepared.objects)if(value.kind==='catalog'||value.kind==='catalog-page')prepared.objects.delete(key);
  if(original.catalogKey&&original.catalogKey!==prepared.catalogKey){
    prepared.objects.delete(prepared.catalogKey);
    prepared.catalogKey=original.catalogKey;
  }
  prepared.manifest=raw;
  writeReleaseStorage(db,prepared,false,false);
}
export { loadRelease } from './release-reader.ts';

export function searchRelease(db: Database.Database, release: Release, query: string) {
  const terms = tokens(query).split(' ').filter(Boolean);
  if (!terms.length) return [];
  const match = terms.map((term) => '"' + term.replaceAll('"', '') + '"').join(' AND ');
  const found = db.transaction(()=>{
    if(!db.prepare('SELECT 1 FROM releases WHERE id=?').get(release.id)){
      // An in-flight reader may still hold a release whose database indexes were archived.
      const index=new Database(':memory:');
      try{
        index.exec("CREATE VIRTUAL TABLE search USING fts5(id UNINDEXED,position UNINDEXED,tokens,tokenize='unicode61')");
        const insert=index.prepare('INSERT INTO search VALUES(?,?,?)');
        for(const [position,entry] of release.entries.entries())if(entry.indexable&&entry.visibility!=='private')insert.run(entry.id,position,tokens([entry.title,entry.description,publishedHasBlocks(entry)?blockText(entry.blocks,entry,release):htmlSearchText(entry.html??''),entry.categories.join(' '),entry.tags.join(' ')].join(' ')));
        return index.prepare('SELECT id FROM search WHERE search MATCH ? ORDER BY rank,position').all(match) as {id:string}[];
      }finally{index.close();}
    }
    return db.prepare(`SELECT m.entry_id id FROM publication_fts f JOIN publication_members m ON m.object_key=f.object_key
    JOIN publication_sources s ON s.source=m.release_id WHERE publication_fts MATCH ? AND s.release_id=? ORDER BY rank,s.page_no,s.slot,m.position`).all(match, release.id) as { id: string }[];
  })();
  const entries = new Map(release.entries.filter((entry) => entry.visibility !== 'private' && entry.indexable && !(entry.kind === 'page' && /\/page\/\d+\/$/.test(entry.path))).map((entry) => [entry.id, entry]));
  return found.sort((a,b)=>Number(entries.get(b.id)?.kind==='content')-Number(entries.get(a.id)?.kind==='content')).flatMap(({ id }) => {
    const entry = entries.get(id);
    return entry ? [{ id, path: entry.path, title: entry.title, description: entry.description }] : [];
  });
}
