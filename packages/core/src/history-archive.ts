import {entryMediaReferences} from './media-references.ts';
import {join} from 'node:path';
import {mkdirSync,openSync,writeSync,closeSync} from 'node:fs';
import type {Site} from './site.ts';
import {WeavaError,type Entry} from '@weava/contracts';
import {digest,now,uuid} from '../../runtime-common/src/identity.ts';
import {inside} from '../../runtime-common/src/paths.ts';
import {SCHEMA_VERSION} from './schema-version.ts';
import {atomicJson} from '../../runtime-common/src/files.ts';
import {loadRelease,restoreReleaseStorage} from './publication-store.ts';

type HistoryStore = Pick<Site, 'store'>;
type HistorySite = Pick<Site, 'root' | 'store'>;


import {digestFile,jsonLines} from './file-io.ts';
import {indexRevisionMedia} from './media-reference-index.ts';
import {directWrite,type CommitWrite} from './job-receipts.ts';
import {historyFiles} from './archive-integrity.ts';
import {prunePages} from './publication-pages.ts';
import {historyDirectory} from './history-directory.ts';

export interface HistoryRetention { before: string; keepReleases?: number; keepRevisions?: number }
interface Plan { options: Required<HistoryRetention>; releaseIds: string[]; revisions: number[]; privateMedia: string[]; protectedReleases: number; protectedRevisions: number; review: string }
function objectKeys(site:HistoryStore, data: string): string[] {
  const manifest = JSON.parse(data);
  if (manifest.storageVersion !== 2) return [];
  const keys:string[]=manifest.entryKeys;
  if(!keys.length&&manifest.catalogKey){
    const get=site.store.raw.prepare('SELECT data FROM publication_objects WHERE key=?');
    const load=(key:string)=>JSON.parse((get.get(key) as {data:string}).data);
    const root=load(manifest.catalogKey);
    for(const page of root.pages??[]){
      keys.push(page);
      for(const item of load(page))keys.push(item.key);
    }
  }
  return [...keys, manifest.catalogKey, manifest.settingsKey, manifest.typesKey, manifest.redirectsKey, manifest.termsKey, manifest.layoutsKey].filter(Boolean);
}
export function planHistoryArchive(site: HistoryStore, input: HistoryRetention): Plan {
  const options = { before: input.before, keepReleases: input.keepReleases ?? 20, keepRevisions: input.keepRevisions ?? 20 };
  if (!Number.isFinite(Date.parse(options.before)) || !Number.isSafeInteger(options.keepReleases) || options.keepReleases < 1 || !Number.isSafeInteger(options.keepRevisions) || options.keepRevisions < 1) throw new WeavaError('归档时间和保留数量无效，至少保留一个版本。');
  options.before = new Date(options.before).toISOString();
  const releases = site.store.raw.prepare('SELECT id,data,created_at FROM releases ORDER BY created_at DESC,rowid DESC').all() as { id: string; data: string; created_at: string }[];
  const protectedReleases = new Set([site.store.state('release'), ...releases.slice(0,options.keepReleases).map((row) => row.id)]);
  const releaseIds = releases.filter((row) => row.created_at < options.before && !protectedReleases.has(row.id)).map((row) => row.id);
  const removing=new Set(releaseIds);
  const protectedRevisions = new Set((site.store.raw.prepare('SELECT revision FROM records').all() as {revision:number}[]).map((row) => row.revision));
  for (const row of releases.filter((row) => !removing.has(row.id))) for (const entry of loadRelease(site.store.raw,row.data).entries) if (entry.revisionId) protectedRevisions.add(entry.revisionId);
  for (const row of site.store.list('publication-schedule')) if (['scheduled','running','failed'].includes(row.value.status)) protectedRevisions.add(row.value.entryRevision);
  for (const row of site.store.list('publication-plan')) if (['draft','scheduled','failed'].includes(row.value.status)) for (const action of row.value.actions) protectedRevisions.add(action.revision);
  const seen = new Map<string,number>(), revisions: number[] = [], privateMedia = new Set<string>();
  for(const row of releases.filter((row)=>removing.has(row.id))){const release=loadRelease(site.store.raw,row.data);for(const entry of release.entries)if(entry.visibility==='private')for(const path of entryMediaReferences(entry,release))privateMedia.add(path);}
  for (const row of site.store.raw.prepare('SELECT revision,scope,id,data,created_at FROM revisions ORDER BY revision DESC').iterate() as Iterable<{revision:number;scope:string;id:string;data:string;created_at:string}>) {
    const key = row.scope + ':' + row.id, count = (seen.get(key) ?? 0) + 1; seen.set(key,count);
    if (protectedRevisions.has(row.revision) || count <= options.keepRevisions || row.created_at >= options.before) { protectedRevisions.add(row.revision); continue; }
    revisions.push(row.revision);
    if (row.scope === 'entry') { const entry: Entry = JSON.parse(row.data); if (entry.visibility === 'private') for (const path of entryMediaReferences(entry)) privateMedia.add(path); }
  }
  const state = { options, releaseIds, revisions, current: site.store.state('release'), maxRevision: (site.store.raw.prepare('SELECT MAX(revision) n FROM revisions').get() as any).n, releaseCount: releases.length };
  return { options, releaseIds, revisions, privateMedia: [...privateMedia], protectedReleases: releases.length-releaseIds.length, protectedRevisions: protectedRevisions.size, review: digest(state) };
}
const readLines = jsonLines;
function writeRows(path: string, rows: Iterable<unknown>,index?:(row:any,offset:number,bytes:number)=>void) {
  const handle = openSync(path,'wx'); let count = 0,offset=0;
  try { for (const row of rows) { const bytes=Buffer.from(JSON.stringify(row)+'\n');let written=0;while(written<bytes.length)written+=writeSync(handle,bytes,written,bytes.length-written);index?.(row,offset,bytes.length);offset+=bytes.length;count++; } } finally { closeSync(handle); }
  return { count, hash: digestFile(path) };
}
export function historyArchives(site: HistoryStore) { return site.store.list('history-archive').map((row) => ({id:row.id,...row.value,revision:row.revision})); }
function historyManifest(site: HistorySite, id: string, verify=false) {
  const row = site.store.get('history-archive',id);
  if (!row) throw new WeavaError('历史归档不存在。',404);
  return historyFiles(site.root,id,row.value.manifestHash,undefined,verify);
}
export function verifyHistoryArchive(site: HistorySite, id: string) {
  return historyManifest(site,id,true);
}
export async function archiveHistory(site: HistorySite, options: HistoryRetention, review: string,commit:CommitWrite=directWrite):Promise<{archived:boolean;releases:number;revisions:number;id?:string;path?:string}> {
  const db=site.store.raw;
  const version=db.pragma('data_version',{simple:true});
  const plan = planHistoryArchive(site,options); if (plan.review !== review) throw new WeavaError('历史或工作稿已经变化，请重新预检归档。',409);
  if (!plan.releaseIds.length && !plan.revisions.length) return { archived:false,releases:0,revisions:0 };
  const id = uuid(), folder = join(site.root,'archives','history',id); mkdirSync(folder,{recursive:true});
  const keys = new Set<string>();
  const getRelease = site.store.raw.prepare('SELECT id,data,created_at FROM releases WHERE id=?'), getRevision = site.store.raw.prepare('SELECT revision,scope,id,data,created_at,label FROM revisions WHERE revision=?');
  const releases=(function*(){for(const id of plan.releaseIds){const row=getRelease.get(id) as any;objectKeys(site,row.data).forEach(key=>keys.add(key));yield row;}})();
  const revisions=(function*(){for(const revision of plan.revisions)yield getRevision.get(revision);})();
  const getObject = site.store.raw.prepare('SELECT key,kind,data FROM publication_objects WHERE key=?');
  const files = [
    ['releases.jsonl',releases],['revisions.jsonl',revisions],['objects.jsonl',(function*(){for(const key of keys) yield getObject.get(key);})()],
  ] as const;
  const objectLocations:{key:string;offset:number;bytes:number}[]=[];
  const directoryPath=join(folder,'directory.jsonl'),directory=openSync(directoryPath,'wx');let directoryCount=0;
  let manifests:{name:string;count:number;hash:string}[];
  try{
    manifests=files.map(([name,rows])=>({name,...writeRows(join(folder,name),rows,(row,offset,bytes)=>{
      if(name==='objects.jsonl'){objectLocations.push({key:row.key,offset,bytes});return;}
      const kind=name==='releases.jsonl'?'releases':'revisions';
      const summary=kind==='releases'?{id:row.id,createdAt:row.created_at}:{revision:row.revision,id:row.id,scope:row.scope,createdAt:row.created_at,label:row.label};
      const line=Buffer.from(JSON.stringify({kind,...summary})+'\n');let written=0;while(written<line.length)written+=writeSync(directory,line,written,line.length-written);directoryCount++;
    })}));
  }finally{closeSync(directory);}
  manifests.push({name:'directory.jsonl',count:directoryCount,hash:digestFile(directoryPath)});
  const manifest = {version:1,schemaVersion:SCHEMA_VERSION,id,createdAt:now(),options:plan.options,files:manifests,review};
  atomicJson(join(folder,'manifest.json'),manifest);
  for (const file of manifests) if (digestFile(join(folder,file.name)) !== file.hash) throw new WeavaError('归档写入校验失败。');
  // Trace references outside the writer, then reject any concurrent change.
  const used=new Set<string>(),removed=new Set(plan.releaseIds);
  for(const row of db.prepare('SELECT id,data FROM releases').iterate() as Iterable<{id:string;data:string}>)
    if(!removed.has(row.id))objectKeys(site,row.data).forEach(key=>used.add(key));
  const unused=(db.prepare('SELECT key FROM publication_objects').all() as {key:string}[]).filter(row=>!used.has(row.key));
  const manifestHash=digestFile(join(folder,'manifest.json'));
  return commit(()=>db.transaction(() => {
    if (db.pragma('data_version',{simple:true}) !== version) throw new WeavaError('历史或工作稿已经变化，已准备的归档继续保留，请重新预检。',409);
    const locate=site.store.raw.prepare('INSERT OR IGNORE INTO archived_publication_objects VALUES(?,?,?,?)');
    for(const location of objectLocations)locate.run(location.key,id,location.offset,location.bytes);
    const removeMember = site.store.raw.prepare('DELETE FROM publication_members WHERE release_id=?'), removeRelease = site.store.raw.prepare('DELETE FROM releases WHERE id=?'), removeRevision = site.store.raw.prepare('DELETE FROM revisions WHERE revision=?');
    for (const id of plan.releaseIds) { removeMember.run(id); removeRelease.run(id); site.store.raw.prepare('DELETE FROM published_entry_revisions WHERE release_id=?').run(id); site.store.raw.prepare('DELETE FROM public_media_paths WHERE release_id=?').run(id); site.store.raw.prepare('DELETE FROM search_documents WHERE release_id=?').run(id); site.store.raw.prepare('DELETE FROM search_fts WHERE release_id=?').run(id); }
    for (const revision of plan.revisions) removeRevision.run(revision);
    prunePages(db);
    const removeObject = db.prepare('DELETE FROM publication_objects WHERE key=?');
    for(const row of unused)removeObject.run(row.key);
    site.store.raw.exec('DELETE FROM publication_fts WHERE object_key NOT IN (SELECT object_key FROM publication_members);DELETE FROM publication_search_keys WHERE key NOT IN (SELECT object_key FROM publication_members)');
    site.store.put('history-archive',id,{createdAt:manifest.createdAt,releases:plan.releaseIds.length,revisions:plan.revisions.length,path:folder,manifestHash,privateMedia:plan.privateMedia},null,'归档历史');
    return {archived:true,id,path:folder,releases:plan.releaseIds.length,revisions:plan.revisions.length};
  }).immediate());
}
export function historyArchiveContents(site: HistorySite,id: string, options: {page?:number;pageSize?:number}={}) {
  const {folder,manifest} = historyManifest(site,id);
  return historyDirectory(site,id,folder,digest(manifest),options);
}
export function restoreHistoryArchive(site: HistorySite,id: string,commit:CommitWrite=directWrite) {
  const {folder} = verifyHistoryArchive(site,id), releases = readLines(join(folder,'releases.jsonl')), revisions = readLines(join(folder,'revisions.jsonl')), objects = readLines(join(folder,'objects.jsonl'));
  const db = site.store.raw;
  return commit(()=>db.transaction(() => {
    for (const row of objects) { const current = db.prepare('SELECT kind,data FROM publication_objects WHERE key=?').get(row.key) as any; if (current && (current.kind !== row.kind || current.data !== row.data)) throw new WeavaError('归档对象与当前对象冲突。',409); db.prepare('INSERT OR IGNORE INTO publication_objects VALUES(?,?,?)').run(row.key,row.kind,row.data); }
    let restoredRevisions = 0, restoredReleases = 0;
    for (const row of revisions) {
      const current = db.prepare('SELECT scope,id,data,created_at,label FROM revisions WHERE revision=?').get(row.revision) as any;
      if (current) { if (current.scope !== row.scope || current.id !== row.id || current.data !== row.data || current.created_at !== row.created_at || current.label !== row.label) throw new WeavaError('归档修订与当前修订冲突。',409); continue; }
      db.prepare('INSERT INTO revisions(revision,scope,id,data,created_at,label) VALUES(?,?,?,?,?,?)').run(row.revision,row.scope,row.id,row.data,row.created_at,row.label);if(row.scope==='entry')indexRevisionMedia(db,row.revision,JSON.parse(row.data)); restoredRevisions++;
    }
    for (const row of releases) {
      const current = db.prepare('SELECT data FROM releases WHERE id=?').get(row.id) as any;
      if (current) { if (current.data !== row.data) throw new WeavaError('归档公开版本与当前版本冲突。',409); continue; }
      restoreReleaseStorage(db,row.data); restoredReleases++;
    }
    return {id,restoredReleases,restoredRevisions,currentReleaseId:site.store.state('release')};
  }).immediate());
}
export async function compactDatabase(site: HistorySite) {
  return site.store.maintain(async () => {
  const folder = join(site.root,'archives','database-maintenance'); mkdirSync(folder,{recursive:true}); const backup = join(folder,'before-compact-'+uuid()+'.sqlite');
  await site.store.raw.backup(backup);
  site.store.raw.pragma('wal_checkpoint(TRUNCATE)'); site.store.raw.exec('VACUUM');
  const integrity = site.store.raw.pragma('integrity_check',{simple:true}); if (integrity !== 'ok') throw new WeavaError('数据库整理后的完整性检查失败。');
  return {compacted:true,backup,integrity};
  });
}
