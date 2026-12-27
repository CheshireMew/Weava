import {readCatalog} from '../packages/core/src/publication-pages.ts';
import { afterEach, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { readdirSync, writeFileSync,mkdirSync } from 'node:fs';
import { Site, JobRunner, TaskResults, schedulePublication, queueScheduledPublications } from '@weava/core';
import { entrySchema } from '@weava/contracts';
import { readPublicationCandidate, preparePublication,commitPublication } from '../packages/core/src/publication.ts';
import { assetResponse } from '../packages/core/src/asset-response.ts';
import { mediaResponse } from '../packages/core/src/media-response.ts';
import { maintenanceReferences } from '../packages/core/src/maintenance-reference-cache.ts';
import { EntryWorkspace } from '../packages/core/src/staged-entries.ts';
import { createBackup,verifyBackup } from '../packages/core/src/backup.ts';
import { wordpressArchiveEntry } from '../packages/core/src/wordpress-archives.ts';
import {prepareReleaseStorage,writeReleaseStorage,storeRelease} from '../packages/core/src/publication-store.ts';
import {collectionEntries} from '../packages/core/src/collections.ts';
import {publishedSource,releaseCatalog} from '../packages/core/src/release-reader.ts';
import {pageMetadata} from '../packages/core/src/seo.ts';
import {libraryCard} from '../apps/web/src/themes/library-render.ts';
import {queryPublished} from '../packages/core/src/query.ts';
import {legacyStorage} from './fixtures/legacy-storage.ts';
import {digest} from '../packages/runtime-common/src/identity.ts';
import {loadRelease} from '../packages/core/src/release-reader.ts';
import {archiveHistory,planHistoryArchive,restoreHistoryArchive} from '../packages/core/src/history-archive.ts';
import {publicDocumentResponse} from '../apps/web/src/public-documents.ts';
import {entryProjection} from '../packages/core/src/publication-catalog.ts';

const base='D:/Tools/cache/weava/tests/performance-'+Date.now();
const sites:Site[]=[],runners:JobRunner[]=[];let sequence=0;
function fixture(){const site=new Site(join(base,String(sequence++)));sites.push(site);site.saveType({id:'post',label:'Post',fields:[],pathPrefix:'/posts/',template:'article'},null);return site;}
const entry=(id:string,source='## Heading\n\nText')=>entrySchema.parse({id,title:id,kind:'content',type:'post',path:'/posts/'+id+'/',status:'published',document:{version:1,format:'markdown',source}});
afterEach(()=>{runners.splice(0).forEach(runner=>runner.stop());sites.splice(0).forEach(site=>site.close());});
it('serves footer links, cards, sitemap metadata and collection substring searches entirely from immutable projections',()=>{
  const site=fixture();
  for(const [id,patch]of [
    ['article',{indexable:false,document:{version:1,format:'markdown',source:'## 全角 ＡＢＣ\n\nWallet tokenization 钱包教程 Café exact-phrase "quoted".\n\n![Body](https://example.test/body.webp)'}}],
    ['other',{document:{version:1,format:'markdown',source:'Unrelated body'}}],
    ['hidden',{visibility:'private',document:{version:1,format:'markdown',source:'Wallet hidden'}}],
    ['about',{kind:'page',path:'/about/',source:{siteInfoRole:'about'}}],
  ] as [string,any][])site.saveEntry({...entry(id),...patch},null);
  const initial=site.publish(),snapshot=JSON.stringify(initial);
  const reopen=new Site(site.root);sites.push(reopen);
  const prepare=reopen.store.raw.prepare.bind(reopen.store.raw);let bodies=0;
  reopen.store.raw.prepare=((sql:string)=>{
    const statement=prepare(sql);if(sql==='SELECT data FROM publication_objects WHERE key=?'){
      const get=statement.get.bind(statement);statement.get=((key:string)=>{const row=get(key) as any;if(row&&JSON.parse(row.data).document){bodies++;throw new Error('Directory read an article body');}return row;}) as any;
    }return statement;
  }) as any;
  const release=reopen.visibleRelease()!;
  expect(release.entries.filter(e=>['about','friends'].includes(publishedSource(e)?.siteInfoRole)).map(e=>e.id)).toEqual(['about']);
  const article=release.entries.find(e=>e.id==='article')!;
  expect(libraryCard(article,release)).toContain('https://example.test/body.webp');
  for(const item of release.entries)expect(pageMetadata(item,release,new URL(item.path,release.settings.domain)).canonical).toContain(item.path);
  for(const query of ['wallet','allet','钱包','包','abc','café','"quoted"','exact-phrase','wallet 钱包'])expect(collectionEntries(release,{query}).map(e=>e.id),query).toEqual(['article']);
  expect(collectionEntries(release,{query:'hidden'})).toEqual([]);
  expect(publicDocumentResponse(release,new URL('/sitemap-videos.xml',release.settings.domain))!.status).toBe(200);
  const chosen=collectionEntries(release);chosen.length=0;expect(collectionEntries(release)).toHaveLength(2);
  expect(bodies).toBe(0);expect(JSON.stringify(initial)).toBe(snapshot);
  const binding=releaseCatalog(release)!;
  const catalogId=(prepare('SELECT id FROM publication_catalogs WHERE key=?').get(binding.key) as {id:number}).id;
  for(const order of ['title COLLATE NOCASE ASC','title COLLATE NOCASE DESC','published_at DESC','updated_at ASC']){
    const plan=prepare(`EXPLAIN QUERY PLAN SELECT id FROM publication_catalog_entries WHERE catalog_id=? AND kind='content' ORDER BY ${order},id LIMIT 24`).all(catalogId) as {detail:string}[];
    expect(plan.some(row=>row.detail.includes('TEMP B-TREE')),order).toBe(false);
  }
  expect(queryPublished(reopen,{pageSize:24}).items.map(e=>e.id).sort()).toEqual(['article','other']);
});

it('keeps collection results fixed to their selected release and reuses unchanged search objects after publication',()=>{
  const site=fixture(),row=site.saveEntry(entry('target','Original searchable body'),null);site.publish();
  const before=site.visibleRelease()!,oldCount=(site.store.raw.prepare('SELECT COUNT(*) n FROM publication_entry_projections').get() as any).n;
  expect(collectionEntries(before,{query:'Original'}).map(e=>e.id)).toEqual(['target']);
  site.saveEntry({...row.value,document:{version:1,format:'markdown',source:'New searchable body'}},row.revision);site.publish({ids:['target']});
  const after=site.visibleRelease()!;
  expect(collectionEntries(before,{query:'Original'}).map(e=>e.id)).toEqual(['target']);
  expect(collectionEntries(after,{query:'Original'})).toEqual([]);expect(collectionEntries(after,{query:'New'}).map(e=>e.id)).toEqual(['target']);
  expect((site.store.raw.prepare('SELECT COUNT(*) n FROM publication_entry_projections').get() as any).n).toBe(oldCount+1);
  site.publish({ids:['target']});expect((site.store.raw.prepare('SELECT COUNT(*) n FROM publication_entry_projections').get() as any).n).toBe(oldCount+1);
});
it('preserves in-flight collection readers during archival and rebuilds projections when history is restored',async()=>{
  const site=fixture(),row=site.saveEntry(entry('historical','Original searchable body'),null),original=site.publish();
  const reader=new Site(site.root);sites.push(reader);const pinned=reader.visibleRelease()!;
  site.saveEntry({...row.value,document:{version:1,format:'markdown',source:'Replacement searchable body'}},row.revision);site.publish({ids:[row.id]});
  const options={before:'2099-01-01',keepReleases:1,keepRevisions:1},plan=planHistoryArchive(site,options);
  const archived=await archiveHistory(site,options,plan.review);
  expect(collectionEntries(pinned,{query:'Original searchable'}).map(item=>item.id)).toEqual([row.id]);
  restoreHistoryArchive(site,archived.id!);
  const restored=new Site(site.root);sites.push(restored);const release=restored.visibleRelease(false,original.id)!;
  expect(releaseCatalog(release)?.persisted).toBe(true);
  expect(collectionEntries(release,{query:'Original searchable'}).map(item=>item.id)).toEqual([row.id]);
  expect(collectionEntries(restored.visibleRelease()!,{query:'Original'})).toEqual([]);
  const db=restored.store.raw;
  expect(db.prepare('SELECT COUNT(*) n FROM publication_entry_projections').get()).toEqual(db.prepare('SELECT COUNT(*) n FROM publication_collection_fts').get());
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
it.each(['v17','v18'])('restores %s immutable manifests repeatedly without changing their catalogs',async(format)=>{
  const site=fixture(),row=site.saveEntry(entry('history','Original archived body'),null),first=site.publish(),db=site.store.raw;
  const manifest=JSON.parse((db.prepare('SELECT data FROM releases WHERE id=?').get(first.id) as any).data);
  const catalog=readCatalog(db,(db.prepare('SELECT data FROM publication_objects WHERE key=?').get(manifest.catalogKey) as any).data);
  manifest.entryKeys=catalog.map(item=>item.key);
  for(const item of catalog){if(format==='v18')item.display=entryProjection(first.entries.find(entry=>entry.id===item.summary.id)!).display;else delete item.display;}
  const key=digest({kind:'catalog',value:catalog});db.prepare('INSERT OR IGNORE INTO publication_objects VALUES(?,?,?)').run(key,'catalog',JSON.stringify(catalog));manifest.catalogKey=key;
  const raw=JSON.stringify(manifest);db.prepare('UPDATE releases SET data=? WHERE id=?').run(raw,first.id);
  site.saveEntry({...row.value,document:{version:1,format:'markdown',source:'Current body'}},row.revision);site.publish({ids:[row.id]});
  const options={before:'2099-01-01',keepReleases:1,keepRevisions:1},plan=planHistoryArchive(site,options),archive=await archiveHistory(site,options,plan.review);
  expect(restoreHistoryArchive(site,archive.id!).restoredReleases).toBe(1);
  expect((db.prepare('SELECT data FROM releases WHERE id=?').get(first.id) as any).data).toBe(raw);
  expect((db.prepare('SELECT data FROM publication_objects WHERE key=?').get(key) as any).data).toBe(JSON.stringify(catalog));
  expect(restoreHistoryArchive(site,archive.id!)).toMatchObject({restoredReleases:0,restoredRevisions:0});
  const restored=new Site(site.root);sites.push(restored);const release=restored.visibleRelease(false,first.id)!;
  expect(releaseCatalog(release)?.persisted).toBe(true);expect(collectionEntries(release,{query:'Original archived'}).map(item=>item.id)).toEqual([row.id]);
});
it('shares immutable catalog metadata across releases and migrates the version-eighteen layout without changing history',()=>{
  const original=fixture();for(let i=0;i<24;i++)original.saveEntry(entry('shared-'+i),null);
  original.publish();const row=original.store.get('entry','shared-0')!;original.saveEntry({...row.value,title:'Updated'},row.revision);original.publish({ids:[row.id]});
  const db=original.store.raw;
  expect(db.prepare('SELECT COUNT(*) n FROM publication_catalog_items').get()).toEqual({n:25});
  expect(db.prepare('SELECT COUNT(*) n FROM publication_catalog_entries').get()).toEqual({n:24});
  legacyStorage(db,18);
  const history=db.prepare('SELECT id,data FROM releases ORDER BY id').all(),objects=db.prepare('SELECT key,data FROM publication_objects ORDER BY key').all(),root=original.root;
  original.close();sites.splice(sites.indexOf(original),1);
  const upgraded=new Site(root,{mode:'migrate'});sites.push(upgraded);
  expect(upgraded.store.raw.prepare('SELECT id,data FROM releases ORDER BY id').all()).toEqual(history);
  expect(upgraded.store.raw.prepare('SELECT key,data FROM publication_objects ORDER BY key').all()).toEqual(objects);
  expect(upgraded.store.raw.prepare('SELECT COUNT(*) n FROM publication_catalog_items').get()).toEqual({n:24});
  expect(upgraded.store.raw.prepare('SELECT COUNT(*) n FROM publication_catalogs').get()).toEqual({n:1});
  expect(queryPublished(upgraded,{sort:'title',pageSize:24}).items).toHaveLength(24);
  expect(collectionEntries(upgraded.visibleRelease()!,{query:'Text'})).toHaveLength(24);
  expect(upgraded.store.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
it('keeps one query snapshot across a concurrent publication and switches the live index on rollback',()=>{
  const site=fixture();for(const id of ['first','second'])site.saveEntry(entry(id),null);const before=site.publish();
  const reader=new Site(site.root);sites.push(reader);const prepare=reader.store.raw.prepare.bind(reader.store.raw);let published=false;
  reader.store.raw.prepare=((sql:string)=>{
    if(!published&&sql.startsWith('SELECT COUNT(*) n FROM publication_catalog_entries')){
      published=true;site.saveEntry(entry('third'),null);site.publish();
    }
    return prepare(sql);
  }) as any;
  const oldPage=queryPublished(reader,{sort:'title'});expect(published).toBe(true);expect(oldPage.total).toBe(2);expect(oldPage.items.map(item=>item.id)).toEqual(['first','second']);
  expect(queryPublished(reader).total).toBe(3);
  const key=(site.store.raw.prepare('SELECT key FROM publication_catalogs WHERE id=1').get() as {key:string}).key;
  expect(collectionEntries(reader.visibleRelease(false,before.id)!,{query:'Text'})).toHaveLength(2);
  expect(queryPublished(reader,{sort:'title'},false,before.id).total).toBe(2);
  expect((site.store.raw.prepare('SELECT key FROM publication_catalogs WHERE id=1').get() as {key:string}).key).toBe(key);
  site.rollback(before.id);expect(queryPublished(reader).total).toBe(2);
  expect((site.store.raw.prepare('SELECT key FROM publication_catalogs WHERE id=1').get() as {key:string}).key).toBe(releaseCatalog(site.release()!)!.key);
});
it('rolls historical query cache state back together with its temporary rows',()=>{
  const site=fixture();site.saveEntry(entry('one'),null);const first=site.publish();
  site.saveEntry(entry('two'),null);const second=site.publish();site.saveEntry(entry('three'),null);site.publish();
  expect(queryPublished(site,{},false,first.id).total).toBe(1);
  expect(()=>site.store.raw.transaction(()=>{expect(queryPublished(site,{},false,second.id).total).toBe(2);throw new Error('Controlled rollback');})()).toThrow('Controlled rollback');
  expect(queryPublished(site,{},false,second.id).total).toBe(2);expect(queryPublished(site,{},false,first.id).total).toBe(1);expect(queryPublished(site).total).toBe(3);
});
it('recreates reused projections and full-text payloads if old history is archived after publication preparation',async()=>{
  const site=fixture(),row=site.saveEntry({...entry('reused','OriginalUniqueToken body'),publishedAt:'2026-01-01T00:00:00.000Z'},null),first=site.publish(),db=site.store.raw;
  const manifest=JSON.parse((db.prepare('SELECT data FROM releases WHERE id=?').get(first.id) as any).data),key=manifest.entryKeys[0];
  const source=JSON.parse((db.prepare('SELECT data FROM publication_objects WHERE key=?').get(key) as any).data);
  site.saveEntry({...row.value,document:{version:1,format:'markdown',source:'Replacement body'}},row.revision);site.publish();
  const prepared=prepareReleaseStorage(db,{...site.release(first.id)!,id:'reused-after-archive',entries:[source]});
  expect(JSON.parse(prepared.manifest).entryKeys).toEqual([key]);
  const options={before:'2099-01-01',keepReleases:1,keepRevisions:1},plan=planHistoryArchive(site,options);await archiveHistory(site,options,plan.review);
  expect(db.prepare('SELECT 1 FROM publication_objects WHERE key=?').get(key)).toBeUndefined();
  db.transaction(()=>{writeReleaseStorage(db,prepared);site.store.setState('release',prepared.release.id);}).immediate();
  expect(collectionEntries(site.visibleRelease()!,{query:'OriginalUniqueToken'}).map(item=>item.id)).toEqual([row.id]);
  expect(queryPublished(site,{query:'OriginalUniqueToken'},true).items.map(item=>item.id)).toEqual([row.id]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
it('preserves a historical bound-text search payload even when the source entry is still in the active release',async()=>{
  const site=fixture();site.saveEntry({...entry('bound'),blocks:[{id:'text',type:'text',props:{text:'Fallback'},bindings:{text:{source:'site',key:'footer'}}}]},null);site.publish();
  const db=site.store.raw,base=site.release()!,clock=Date.now();
  const first={...base,id:'first-bound-context',createdAt:new Date(clock+1000).toISOString(),settings:{...base.settings,footer:'FirstBoundToken'}};
  db.transaction(()=>{storeRelease(db,first);site.store.setState('release',first.id);})();
  const second={...first,id:'second-bound-context',createdAt:new Date(clock+2000).toISOString(),settings:{...first.settings,footer:'SecondBoundToken'}};
  db.transaction(()=>{storeRelease(db,second);site.store.setState('release',second.id);})();
  expect(queryPublished(site,{query:'SecondBoundToken'},true).total).toBe(1);
  const prepared=prepareReleaseStorage(db,{...first,id:'prepared-bound-context',entries:site.release(second.id)!.entries});
  const options={before:'2099-01-01',keepReleases:1,keepRevisions:1},plan=planHistoryArchive(site,options);await archiveHistory(site,options,plan.review);
  expect(db.prepare('SELECT 1 FROM publication_search_keys WHERE key=?').get(prepared.members[0].searchKey)).toBeUndefined();
  db.transaction(()=>{writeReleaseStorage(db,prepared);site.store.setState('release',prepared.release.id);})();
  expect(queryPublished(site,{query:'FirstBoundToken'},true).items.map(item=>item.id)).toEqual(['bound']);
  expect(queryPublished(site,{query:'SecondBoundToken'},true).total).toBe(0);
});
it('uses media time indexes for the unfiltered library, each kind and each group',()=>{
  const site=fixture();
  for(const where of ['archived=0',"archived=0 AND kind='image'","archived=0 AND group_id='one'","archived=0 AND kind='image' AND group_id='one'"]){
    const plan=site.store.raw.prepare('EXPLAIN QUERY PLAN SELECT id,revision,data,updated_at FROM media_list WHERE '+where+' ORDER BY created_at DESC,id LIMIT 24').all() as {detail:string}[];
    expect(plan.some(row=>row.detail.includes('TEMP B-TREE')),where).toBe(false);
  }
});
it('migrates historical catalogs in bounded batches without rewriting immutable objects or author revisions',()=>{
  const original=fixture();for(let i=0;i<72;i++)original.saveEntry(entry('legacy-'+i,'Migration substring'),null);
  const release=original.publish(),db=original.store.raw;
  const manifest=JSON.parse((db.prepare('SELECT data FROM releases WHERE id=?').get(release.id) as any).data);
  const catalog=readCatalog(db,(db.prepare('SELECT data FROM publication_objects WHERE key=?').get(manifest.catalogKey) as any).data);
  manifest.entryKeys=catalog.map(item=>item.key);
  for(const item of catalog)delete item.display;
  const key=digest({kind:'catalog',value:catalog});db.prepare('INSERT OR IGNORE INTO publication_objects VALUES(?,?,?)').run(key,'catalog',JSON.stringify(catalog));manifest.catalogKey=key;
  db.prepare('UPDATE releases SET data=? WHERE id=?').run(JSON.stringify(manifest),release.id);
  legacyStorage(db,16);
  const objects=db.prepare('SELECT key,data FROM publication_objects ORDER BY key').all(),versions=db.prepare('SELECT revision,data FROM revisions ORDER BY revision').all(),root=original.root;
  original.close();sites.splice(sites.indexOf(original),1);
  const migrated=new Site(root,{mode:'migrate'});sites.push(migrated);
  expect(migrated.store.raw.prepare('SELECT key,data FROM publication_objects ORDER BY key').all()).toEqual(objects);
  expect(migrated.store.raw.prepare('SELECT revision,data FROM revisions ORDER BY revision').all()).toEqual(versions);
  const publicRelease=migrated.visibleRelease()!;
  expect(collectionEntries(publicRelease,{query:'substring'})).toHaveLength(72);expect(libraryCard(publicRelease.entries[0],publicRelease)).toContain('/default-covers/');
  expect(migrated.store.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
it('reuses persisted publication projections after reopening without reading unchanged article bodies',()=>{
  const initial=fixture();for(let index=0;index<16;index++)initial.saveEntry(entry('projection-'+index,'正文与链接\n\n'.repeat(100)),null);const release=initial.publish();
  const manifest=JSON.parse((initial.store.raw.prepare('SELECT data FROM releases WHERE id=?').get(release.id) as any).data);
  const unchanged=new Set(manifest.entryKeys.slice(1));
  const site=new Site(initial.root);sites.push(site);let bodyReads=0;
  const prepare=site.store.raw.prepare.bind(site.store.raw);
  site.store.raw.prepare=((sql:string)=>{const statement=prepare(sql);if(sql==='SELECT data FROM publication_objects WHERE key=?'){const get=statement.get.bind(statement);statement.get=((key:string)=>{if(unchanged.has(key)){bodyReads++;throw new Error("Unchanged article body was read");}return get(key);}) as any;}return statement;}) as any;
  const prepared=preparePublication(site,{ids:['projection-0']});prepareReleaseStorage(site.store.raw,prepared.release);
  expect(bodyReads).toBe(0);
});

it('loads a public directory without fetching any entry bodies, then loads only the requested body',()=>{
  const site=fixture();for(let index=0;index<20;index++)site.saveEntry(entry('item-'+index,'Body '.repeat(1000)),null);const published=site.publish();
  const manifest=JSON.parse((site.store.raw.prepare('SELECT data FROM releases WHERE id=?').get(published.id) as any).data);
  const bodyKeys=new Set(manifest.entryKeys),bodyReads:string[]=[];
  const prepare=site.store.raw.prepare.bind(site.store.raw);
  site.store.raw.prepare=((sql:string)=>{
    const statement=prepare(sql);
    if(sql==='SELECT data FROM publication_objects WHERE key=?'){
      const get=statement.get.bind(statement);statement.get=((...args:any[])=>{if(bodyKeys.has(args[0]))bodyReads.push(args[0]);return get(...args);}) as any;
    }
    return statement;
  }) as any;
  const release=site.visibleRelease()!;
  expect(release.entries.map(value=>value.path)).toHaveLength(20);expect(bodyReads).toEqual([]);
  expect(release.entries[7].document.source).toContain('Body');expect(bodyReads).toEqual([manifest.entryKeys[7]]);
  expect(release.entries[7].html).toContain('Body');expect(bodyReads).toHaveLength(1);
});

it('resolves legacy response aliases and missing paths without loading article bodies, including old catalogs',()=>{
  const site=fixture();
  for(let index=0;index<12;index++)site.saveEntry({...entry('route-'+index),source:index===3?{wordpressResponsePath:'/legacy.html/'}:undefined},null);
  const published=site.publish(),manifest=JSON.parse((site.store.raw.prepare('SELECT data FROM releases WHERE id=?').get(published.id) as any).data);
  const check=(target:Site)=>{
    const prepare=target.store.raw.prepare.bind(target.store.raw),reads:string[]=[];
    target.store.raw.prepare=((sql:string)=>{
      const statement=prepare(sql);
      if(sql==='SELECT data FROM publication_objects WHERE key=?'){
        const get=statement.get.bind(statement);statement.get=((key:string)=>{if(manifest.entryKeys.includes(key))reads.push(key);return get(key);}) as any;
      }
      return statement;
    }) as any;
    const release=target.visibleRelease()!;
    for(const path of ['/sitemap.xml','/search/','/missing/'])expect(wordpressArchiveEntry(release,new URL(path,'https://example.test'))).toBeUndefined();
    expect(wordpressArchiveEntry(release,new URL('https://example.test/legacy.html/'))?.id).toBe('route-3');
    expect(reads).toEqual([]);
  };
  check(site);
  const catalog=JSON.parse((site.store.raw.prepare('SELECT data FROM publication_objects WHERE key=?').get(manifest.catalogKey) as any).data);
  for(const item of catalog)delete item.responsePath;
  site.store.raw.prepare('UPDATE publication_objects SET data=? WHERE key=?').run(JSON.stringify(catalog),manifest.catalogKey);
  const legacy=new Site(site.root);sites.push(legacy);check(legacy);
});

it('reuses the reviewed candidate across connections, rejects altered options and leaves the base snapshot unchanged',()=>{
  const site=fixture(),row=site.saveEntry(entry('one'),null),first=site.publish();
  const frozen=JSON.stringify(site.release());
  site.saveEntry({...row.value,title:'Changed'},row.revision);
  const review=site.previewPublication({ids:['one']});
  expect(JSON.stringify(site.release())).toBe(frozen);
  const reopened=new Site(site.root);sites.push(reopened);
  expect(()=>readPublicationCandidate(reopened,{...review.options,ids:['different']})).toThrow(/选项|变化/);
  expect(readPublicationCandidate(reopened,review.options).release.entries[0].title).toBe('Changed');
  expect(reopened.publish(review.options).entries[0].title).toBe('Changed');
  expect(reopened.release(first.id)!.entries[0].title).toBe('one');
});

it('invalidates validation through a transitive content-detail reference',()=>{
  const site=fixture();let target=site.saveEntry(entry('target'),null);
  site.saveEntry({...entry('middle'),blocks:[{id:'target',type:'content-detail',props:{entryId:'target'}}]},null);
  site.saveEntry({...entry('outer'),blocks:[{id:'middle',type:'content-detail',props:{entryId:'middle'}}]},null);
  site.publish();preparePublication(site,{ids:['outer']});
  target=site.saveEntry({...target.value,document:{version:1,format:'markdown',source:'[missing](/does-not-exist/)'}},target.revision);
  expect(()=>preparePublication(site,{ids:[target.id]})).toThrow(/引用无效/);
});
it('serializes and derives publication indexes before acquiring the write transaction',()=>{
  const site=fixture();site.saveEntry(entry('prepared'),null);const prepared=preparePublication(site),value=prepared.release.entries[0],document=value.document;
  let reads=0;Object.defineProperty(value,'document',{enumerable:true,get(){reads++;expect(site.store.raw.inTransaction).toBe(false);return document;}});
  commitPublication(site,prepared);expect(reads).toBeGreaterThan(0);expect(site.release()!.entries[0].document).toEqual(document);
});
it('updates the maintenance reference cache for edits, removed history and appended archives',()=>{
  const site=fixture();let row=site.saveEntry(entry('refs','[a](/media/a.txt)'),null);
  expect(maintenanceReferences(site)).toEqual(new Set(['/media/a.txt']));
  row=site.saveEntry({...row.value,document:{version:1,format:'markdown',source:'[b](/media/b.txt)'}},row.revision);
  expect(maintenanceReferences(site)).toEqual(new Set(['/media/a.txt','/media/b.txt']));
  site.store.raw.prepare("DELETE FROM revisions WHERE scope='entry' AND revision<>?").run(row.revision);
  expect(maintenanceReferences(site)).toEqual(new Set(['/media/b.txt']));
  const folder=join(site.root,'archives','history','fixture');mkdirSync(folder,{recursive:true});const file=join(folder,'revisions.jsonl');
  writeFileSync(file,JSON.stringify({data:'Historical /media/c.txt'})+'\n');expect(maintenanceReferences(site)).toEqual(new Set(['/media/b.txt','/media/c.txt']));
  writeFileSync(file,JSON.stringify({data:'Historical /media/c.txt and /media/d.txt'})+'\n');expect(maintenanceReferences(site)).toEqual(new Set(['/media/b.txt','/media/c.txt','/media/d.txt']));
});
it('bounds reusable WXR workspaces and leaves derived cache files out of backups',async()=>{
  const site=fixture(),one=new EntryWorkspace(site.root),two=new EntryWorkspace(site.root);
  try{expect(()=>new EntryWorkspace(site.root)).toThrow(/两份/);one.record('test',{id:'one',body:'Data'},['body']);}finally{one.close();two.close();}
  const again=new EntryWorkspace(site.root);again.close();expect(readdirSync(join(site.root,'cache','wxr'))).toHaveLength(2);
  const backup=await createBackup(site,join(base,'backups'));expect(verifyBackup(backup.path).files.every((file:any)=>!file.path.startsWith('cache/'))).toBe(true);
});

it('reuses transient workers without writing durable jobs/logs and keeps the caller responsive',async()=>{
  const site=fixture();for(let index=0;index<40;index++)site.saveEntry(entry('item-'+index,'A paragraph\n\n'.repeat(100)),null);site.publish();
  const runner=new JobRunner(site,{startPaused:false,framework:resolve('.'),source:true});runners.push(runner);
  const reports=new TaskResults(runner,0);let ticks=0;const timer=setInterval(()=>ticks++,5);
  try{
    await runner.query('publication-review',{ids:['item-0']});
    expect(ticks).toBeGreaterThan(0);
    await reports.read('analytics-realtime',{query:''});await reports.read('analytics-realtime',{query:''});
    expect(site.store.raw.prepare('SELECT COUNT(*) n FROM jobs').get()).toEqual({n:0});
    expect(readdirSync(join(site.root,'logs'))).toEqual([]);
  }finally{clearInterval(timer);runner.stop();}
},20000);

it('queues scheduled work without rendering in the caller and publishes the pinned revision in a real worker',async()=>{
  const site=fixture(),row=site.saveEntry(entry('scheduled'),null),clock=Date.now()-5000;
  const schedule=schedulePublication(site,row.id,row.revision,new Date(clock+1000).toISOString(),clock);
  site.saveEntry({...row.value,title:'Later draft'},row.revision);
  const runner=new JobRunner(site,{startPaused:false,framework:resolve('.'),source:true});runners.push(runner);
  queueScheduledPublications(site,runner);
  const job=site.activeJobs()[0];expect(job.payload.scheduleId).toBe(schedule.id);
  await runner.wait(job.id,15000);
  expect(site.release()!.entries[0].title).toBe('scheduled');expect(site.store.get('entry',row.id)!.value.title).toBe('Later draft');
  expect(site.store.get('publication-schedule',schedule.id)!.value.status).toBe('complete');
},20000);

it('serves immutable program assets with variant-aware validators and HEAD metadata',async()=>{
  const site=fixture(),file=join(site.root,'media','program-hash.js');writeFileSync(file,'const value=42;'.repeat(500));
  const request=(headers:Record<string,string>={},method='GET')=>new Request('http://localhost/_admin/assets/program-hash.js',{headers,method});
  const first=await assetResponse(file,request({'Accept-Encoding':'gzip'}),'text/javascript');
  expect(first.headers.get('Cache-Control')).toContain('immutable');expect(first.headers.get('Content-Encoding')).toBe('gzip');
  const gzipEtag=first.headers.get('ETag')!;expect((await first.arrayBuffer()).byteLength).toBe(Number(first.headers.get('Content-Length')));
  const unchanged=await assetResponse(file,request({'Accept-Encoding':'gzip','If-None-Match':gzipEtag}),'text/javascript');expect(unchanged.status).toBe(304);
  const plain=await assetResponse(file,request({'Accept-Encoding':'gzip;q=0','If-None-Match':gzipEtag}),'text/javascript');expect(plain.status).toBe(200);expect(plain.headers.get('Content-Encoding')).toBeNull();
  const head=await assetResponse(file,request({'Accept-Encoding':'gzip'},'HEAD'),'text/javascript');expect(head.headers.get('ETag')).toBe(gzipEtag);expect(await head.text()).toBe('');
});

it('honors media validators, conditional precedence and If-Range without losing range/HEAD support',async()=>{
  const site=fixture(),file=join(site.root,'media','range.txt');writeFileSync(file,'0123456789');
  const headers={'Content-Type':'text/plain','Accept-Ranges':'bytes','Cache-Control':'public,max-age=0,must-revalidate'};
  const request=(values:Record<string,string>={},method='GET')=>new Request('http://localhost/media/range.txt',{headers:values,method});
  const first=await mediaResponse(file,request(),headers),etag=first.headers.get('ETag')!;
  expect(await first.text()).toBe('0123456789');
  expect((await mediaResponse(file,request({'If-None-Match':'W/'+etag}),headers)).status).toBe(304);
  expect((await mediaResponse(file,request({'If-None-Match':'"other"','If-Modified-Since':new Date(Date.now()+60000).toUTCString()}),headers)).status).toBe(200);
  const part=await mediaResponse(file,request({'Range':'bytes=2-4','If-Range':etag}),headers);expect(part.status).toBe(206);expect(await part.text()).toBe('234');
  const changed=await mediaResponse(file,request({'Range':'bytes=2-4','If-Range':'"old"'}),headers);expect(changed.status).toBe(200);expect(await changed.text()).toBe('0123456789');
  const head=await mediaResponse(file,request({'Range':'bytes=2-4'},'HEAD'),headers);expect(head.headers.get('Content-Length')).toBe('10');expect(await head.text()).toBe('');
});
