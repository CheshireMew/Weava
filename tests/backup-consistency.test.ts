import {afterEach,expect,it,vi} from 'vitest';
import fs,{mkdirSync,writeFileSync,appendFileSync,readFileSync,existsSync,renameSync,readdirSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join,basename} from 'node:path';
import {randomUUID} from 'node:crypto';
import Database from 'better-sqlite3';
import {Site} from '../packages/core/src/site.ts';
import {Analytics} from '../packages/core/src/analytics.ts';
import {BusinessStore} from '../packages/core/src/site-sdk.ts';
import {createBackup,verifyBackup} from '../packages/core/src/backup.ts';
import {maintenanceReferences} from '../packages/core/src/maintenance-reference-cache.ts';
import {recordAnalyticsResult} from '../packages/core/src/job-receipts.ts';
import {deleteMedia} from '../packages/core/src/media-deletion.ts';
const base=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','backup-consistency-'+randomUUID());
const sites:Site[]=[],databases:Database.Database[]=[];let sequence=0;
function fixture(){const site=new Site(join(base,String(sequence++)));sites.push(site);writeFileSync(join(site.root,'media/file.txt'),'original');const row=site.store.put('media','file',{url:'/media/file.txt',name:'file.txt',derivatives:[]},null);return {site,row};}
afterEach(()=>{vi.restoreAllMocks();syncBuiltinESMExports();databases.splice(0).forEach(db=>db.close());sites.splice(0).forEach(site=>site.close());});
it('protects srcset paths stored inside JSON and rebuilds older cached scans',()=>{
  const {site}=fixture(),path='/media/protected.png';
  site.store.put('layout','image',{html:'<picture><source srcset="'+path+' 2x"></picture>'},null);
  expect(maintenanceReferences(site)).toContain(path);
  const cache=new Database(join(site.root,'cache/maintenance.sqlite'));
  cache.exec('DELETE FROM refs; PRAGMA user_version=1');cache.close();
  expect(maintenanceReferences(site)).toContain(path);
});
it('refuses to certify a backup whose registered history has disappeared',async()=>{
  const {site}=fixture();
  site.store.put('history-archive',randomUUID(),{manifestHash:'missing'},null);
  await expect(createBackup(site,join(base,'missing-history'))).rejects.toThrow(/归档/);
});
it('requires the files belonging to registered, unrestored analytics archives',async()=>{
  const {site}=fixture(),stats=new Analytics(site.root);
  try{
    stats.raw.prepare('INSERT INTO analytics_archives VALUES(?,?,?,?,?,?,?,?,?,?,NULL)')
      .run(randomUUID(),'missing','2025-01-01','2024-12-01','review','missing',1,1,0,0);
  }finally{stats.close();}
  await expect(createBackup(site,join(base,'missing-analytics'))).rejects.toThrow(/归档/);
});
it('recovers the outcome of a committed backup or analytics mutation when its worker reply is lost',async()=>{
  const {site}=fixture(),backup=site.createJob('backup',{}),archive=site.createJob('analytics-archive',{});
  site.updateJob(backup.id,{status:'running'});
  const copy=await createBackup(site,join(base,'receipt-backup'),'test',backup.id);
  site.updateJob(archive.id,{status:'running'});
  const stats=new Database(join(site.root,'analytics.sqlite'));databases.push(stats);
  stats.transaction(()=>recordAnalyticsResult(stats,archive.id,{archived:7})).immediate();
  site.jobStore.recoverJobs();
  expect(site.job(backup.id)).toMatchObject({status:'complete',result:{path:copy.path}});
  expect(site.job(archive.id)).toMatchObject({status:'complete',result:{archived:7}});
});
it.each(['hard-links','read-handles'])('pins a common snapshot with %s while allowing concurrent saves, telemetry and media deletion',async(mode)=>{
  const {site,row}=fixture(),writer=new Site(site.root);sites.push(writer);writer.store.raw.pragma('busy_timeout=1');
  const log=join(site.root,'logs/task.log');writeFileSync(log,'before');
  if(mode==='read-handles'){vi.spyOn(fs,'linkSync').mockImplementation(()=>{throw Object.assign(new Error('Controlled cross-volume destination'),{code:'EXDEV'});});syncBuiltinESMExports();}
  const analytics=new Analytics(site.root);analytics.close();const business=new BusinessStore(site.root,'migrate');business.put('test','value','before');business.close();
  const stats=new Database(join(site.root,'analytics.sqlite')),data=new Database(join(site.root,'business.sqlite'));databases.push(stats,data);stats.pragma('busy_timeout=1');data.pragma('busy_timeout=1');
  const original=Database.prototype.backup;let attempted=false;
  vi.spyOn(Database.prototype,'backup').mockImplementation(async function(this:Database.Database,file:string,options?:any){
    const result=await original.call(this,file,options);
    if(basename(file)==='weava.sqlite'){
      attempted=true;
      expect(()=>writer.store.put('test','during-backup',{saved:true},null)).not.toThrow();
      expect(()=>deleteMedia(writer,row.id,row.revision)).not.toThrow();
      expect(()=>stats.prepare("UPDATE analytics_health SET last_accepted='after'").run()).not.toThrow();
      expect(()=>data.prepare("UPDATE website_data SET data='\"after\"'").run()).not.toThrow();
      appendFileSync(log,'after');
    }
    return result;
  });
  const backup=await createBackup(site,join(base,'backups'));expect(attempted).toBe(true);expect(verifyBackup(backup.path).files).toEqual(expect.arrayContaining([expect.objectContaining({path:'media/file.txt'})]));
  expect(readFileSync(join(backup.path,'media/file.txt'),'utf8')).toBe('original');
  expect(readFileSync(join(backup.path,'logs/task.log'),'utf8')).toBe('before');expect(readFileSync(log,'utf8')).toBe('beforeafter');
  for(const [name,sql,expected]of [
    ['weava.sqlite',"SELECT COUNT(*) value FROM records WHERE scope='test' AND id='during-backup'",0],
    ['analytics.sqlite','SELECT last_accepted value FROM analytics_health WHERE id=1',null],
    ['business.sqlite',"SELECT data value FROM website_data WHERE collection='test' AND id='value'",'"before"'],
  ] as const){const snapshot=new Database(join(backup.path,name),{readonly:true});try{expect((snapshot.prepare(sql).get() as any).value).toBe(expected);}finally{snapshot.close();}}
  expect(existsSync(join(site.root,'media/file.txt'))).toBe(false);
  expect(()=>writer.store.put('test','after-backup',{saved:true},null)).not.toThrow();
  data.prepare("UPDATE website_data SET data='\"after\"'").run();
});
it('rejects filesystem changes outside SQLite and does not publish a success manifest',async()=>{
  const {site}=fixture();mkdirSync(join(site.root,'public'));writeFileSync(join(site.root,'public/logo.svg'),'<svg/>');
  const original=Database.prototype.backup;
  vi.spyOn(Database.prototype,'backup').mockImplementation(async function(this:Database.Database,file:string,options?:any){const result=await original.call(this,file,options);writeFileSync(join(site.root,'public/logo.svg'),'<svg>changed externally</svg>');return result;});
  const destination=join(base,'changed-backup');await expect(createBackup(site,destination)).rejects.toThrow(/文件发生变化/);
  expect(readdirSync(destination).every(name=>!existsSync(join(destination,name,'manifest.json')))).toBe(true);
  expect(()=>site.store.put('test','released',{ok:true},null)).not.toThrow();
});
it('verifies media references even when a missing file was omitted from the manifest',async()=>{
  const {site}=fixture(),backup=await createBackup(site,join(base,'verified-backups'));
  const file=join(backup.path,'manifest.json'),manifest=JSON.parse(readFileSync(file,'utf8'));
  renameSync(join(backup.path,'media/file.txt'),join(backup.path,'media/retained-fixture.txt'));
  manifest.files=manifest.files.filter((item:{path:string})=>item.path!=='media/file.txt');writeFileSync(file,JSON.stringify(manifest));
  expect(()=>verifyBackup(backup.path)).toThrow(/缺少媒体记录引用/);
});
