import {join,relative,resolve} from 'node:path';
import {existsSync,mkdirSync,readFileSync,copyFileSync,renameSync,lstatSync} from 'node:fs';
import Database from 'better-sqlite3';
import {walk,atomicJson} from '../../runtime-common/src/files.ts';
import {uuid,now} from '../../runtime-common/src/identity.ts';
import {inside} from '../../runtime-common/src/paths.ts';
import {mediaFile,mediaIdentity} from './paths.ts';
import {Site} from './site.ts';
import {WeavaError,VERSION} from '@weava/contracts';
import {assertMaintenanceAvailable,withInstanceMaintenance} from './instance-access.ts';
import {pathWithin} from './paths.ts';
import {digestFile} from './file-io.ts';
import {repairSiteBuildLink} from './build-links.ts';
import {siteRoutes} from './site-routes.ts';
import {loadSiteRenderer} from './site-render.ts';
import {BusinessStore,websiteContext} from './site-sdk.ts';
import {migrateWebsite} from './site-migrations.ts';
import {backupSource,backupPolicy} from './backup-management.ts';
import { selectedProgram } from './programs.ts';
import {analyticsFile,historyFiles,checkArchiveFile,type ArchiveCheck} from './archive-integrity.ts';
import {pinBackupFiles} from './backup-snapshot.ts';

async function validateRestoredSite(root:string){
  const routes=siteRoutes(root);
  if(routes.build || existsSync(join(root,'program.json'))){
    const program=selectedProgram(root);
    if(!program)throw new WeavaError('请先准备备份所选的程序，再恢复网站。');
    if(routes.build)repairSiteBuildLink(root,routes.build.manifest.id,program.root);
  }
  const site=new Site(root);
  try{
    // Upload bytes are deliberately excluded from an online backup. Never claim
    // that the copied offsets can resume without the corresponding staged file.
    const uploads=site.store.raw.prepare("SELECT id,job_id FROM media_uploads WHERE status IN ('receiving','processing')").all() as {id:string;job_id:string|null}[];
    site.store.raw.transaction(()=>{
      for(const upload of uploads){
        site.store.raw.prepare("UPDATE media_uploads SET status='expired',expires=0,offset=0,lease=NULL,lease_until=0 WHERE id=?").run(upload.id);
        if(upload.job_id){const job=site.job(upload.job_id);if(['queued','running'].includes(job.status))site.updateJob(job.id,{status:'failed',workerPid:undefined,errorStatus:409,message:'网站已从备份恢复，请重新选择文件上传。'});}
      }
      // Request spools share the excluded upload staging area. A restored job
      // cannot execute against an absent file or retain a lease from the old process.
      for(const request of site.store.raw.prepare('SELECT job_id FROM staged_requests').all() as {job_id:string|null}[]){
        if(request.job_id){const job=site.job(request.job_id);if(['queued','running'].includes(job.status))site.updateJob(job.id,{status:'failed',workerPid:undefined,errorStatus:409,message:'网站已从备份恢复，请重新选择导入文件。'});}
      }
      site.store.raw.prepare('UPDATE staged_requests SET active_until=0,expires=0').run();
      site.recoverJobs({ restored: true });
    }).immediate();
    if(site.store.raw.pragma('integrity_check',{simple:true})!=='ok')throw new WeavaError('恢复数据库校验失败。');
    if(routes.build){
      await migrateWebsite(root,routes.build.manifest.id,'open');
      const renderer=await loadSiteRenderer(root);
      const business=new BusinessStore(root,existsSync(join(root,'business.sqlite'))?'open':'migrate');
      try{
        const paths=new Set(['/',...routes.paths,...(site.visibleRelease()?.entries.map(entry=>entry.path)??[])]);
        for(const path of paths){
          const request=new Request(new URL(path,site.settings().value.domain));
          const response=await renderer!.render(request,websiteContext(site,business,{enqueue(){throw new Error('恢复检查不执行持久任务。');}},request,true));
          if(response&&response.status>=500)throw new WeavaError('恢复后专用页面无法运行：'+path);
          await response?.body?.cancel();
        }
      }finally{business.close();}
    }
  }finally{site.close();}
}
export async function createBackup(site: Pick<Site, 'root' | 'store' | 'updateJob'>, base: string, label = '手动备份',jobId?:string) {
  const root = resolve(base);
  if (pathWithin(site.root, root))
    throw new WeavaError('备份目录必须在站点外。');
  const id = now().replace(/[:.]/g, '-') + '-' + uuid().slice(0, 8),
    folder = join(root, id);
  if(jobId)site.updateJob(jobId,{backupDestination:folder});
  mkdirSync(folder, { recursive: true });
  if(site.store.raw.inTransaction)throw new WeavaError('请在当前写入事务完成后开始备份。',409);
  const databases=['weava.sqlite','analytics.sqlite','business.sqlite'].filter(name=>existsSync(join(site.root,name)));
  // Briefly fence writers to pin all WAL read snapshots and source file identities.
  // The slow database/file copies and integrity checks run after releasing it.
  const fence=new Database(join(site.root,'weava.sqlite'),{fileMustExist:true});
  const snapshots:{name:string;db:Database.Database}[]=[];
  let pinnedFiles:ReturnType<typeof pinBackupFiles>|undefined;
  try {
    fence.pragma('busy_timeout=5000');
    for(const [index,name]of databases.slice(1).entries())fence.prepare('ATTACH DATABASE ? AS snapshot_'+index).run(join(site.root,name));
    fence.exec('BEGIN IMMEDIATE');
    for(const name of databases){
      const db=new Database(join(site.root,name),{readonly:true,fileMustExist:true});
      snapshots.push({name,db});db.exec('BEGIN');db.prepare('SELECT COUNT(*) FROM sqlite_master').get();
    }
    pinnedFiles=pinBackupFiles(site.root,folder);
    fence.exec('ROLLBACK');
    for(const {name,db} of snapshots)await db.backup(join(folder,name));
    await pinnedFiles.copy();
    pinnedFiles.close();pinnedFiles=undefined;
  } finally {
    if(fence.inTransaction)fence.exec('ROLLBACK');
    fence.close();
    for(const {db}of snapshots){if(db.inTransaction)db.exec('ROLLBACK');db.close();}
    pinnedFiles?.close();
  }
  const files = walk(folder).map((file) => ({
    path: relative(folder, file).replaceAll('\\', '/'),
    hash: digestFile(file),
  }));
  verifyBackupContents(folder,new Map(files.map(file=>[file.path.toLowerCase(),file.hash])));
  const manifest = { version: 1, framework: VERSION, source:backupSource(site.root), jobId, id, createdAt: now(), label, files };
  site.store.assertTask();
  atomicJson(join(folder, 'manifest.json'), manifest);
  return { id, path: folder, files: files.length };
}
export function verifyBackup(folder: string) {
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
  if (manifest.version !== 1 || !Array.isArray(manifest.files) || !manifest.files.length)
    throw new WeavaError('备份清单格式无效。');
  const paths = new Map<string,string>();
  for (const item of manifest.files) {
    if (!item || typeof item.path !== 'string' || item.path.includes('\\') ||
      item.path.split('/').some((part: string) => !part || part === '.' || part === '..') ||
      typeof item.hash !== 'string' || !/^[a-f0-9]{64}$/.test(item.hash) || paths.has(item.path.toLowerCase()))
      throw new WeavaError('备份清单包含无效或重复文件。');
    paths.set(item.path.toLowerCase(),item.hash);
    const file = inside(folder, item.path);
    if (
      !existsSync(file) ||
      lstatSync(file).isSymbolicLink() ||
      digestFile(file) !== item.hash
    )
      throw new WeavaError('备份校验失败：' + item.path);
  }
  if (!manifest.files.some((item: { path: string }) => item.path === 'weava.sqlite'))
    throw new WeavaError('备份清单缺少站点数据库。');
  verifyBackupContents(folder,paths);
  return manifest;
}
function verifyDatabase(file: string) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((row) => row.name));
    if (['records', 'revisions', 'releases', 'state', 'schema_migrations'].some((name) => !tables.has(name)) ||
      db.pragma('integrity_check', { simple: true }) !== 'ok') throw new WeavaError('备份数据库结构或完整性无效。');
  } finally { db.close(); }
}
function verifyBackupContents(folder:string,manifestPaths?:Map<string,string>){
  // A verified file list proves what was copied. Database references prove what had to be copied.
  const check:ArchiveCheck = manifestPaths ? (file, expected) => {
    if (!expected || manifestPaths.get(relative(folder,file).replaceAll('\\','/').toLowerCase())!==expected)
      throw new WeavaError('备份缺少登记的归档或文件已变化。'+file);
  } : checkArchiveFile;
  verifyDatabase(join(folder,'weava.sqlite'));
  for(const name of ['analytics.sqlite','business.sqlite'])if(existsSync(join(folder,name))){
    const db=new Database(join(folder,name),{readonly:true,fileMustExist:true});
    try{if(db.pragma('integrity_check',{simple:true})!=='ok')throw new WeavaError('备份数据库完整性无效：'+name);
      if(name==='analytics.sqlite' && db.prepare("SELECT 1 FROM sqlite_master WHERE name='analytics_archives'").get()){
        for(const row of db.prepare('SELECT id,hash FROM analytics_archives WHERE restored_at IS NULL').iterate() as Iterable<{id:string;hash:string}>)
          analyticsFile(folder,row.id,row.hash,check);
      }
    }finally{db.close();}
  }
  const db=new Database(join(folder,'weava.sqlite'),{readonly:true,fileMustExist:true});
  try{
    for(const row of db.prepare("SELECT id,data FROM records WHERE scope='history-archive'").iterate() as Iterable<{id:string;data:string}>)
      historyFiles(folder,row.id,JSON.parse(row.data).manifestHash,check);
    for(const row of db.prepare("SELECT data FROM records WHERE scope IN ('media','media-variant')").iterate() as Iterable<{data:string}>){
      const value=JSON.parse(row.data);
      for(const url of [value.url,...(value.derivatives??[]).map((item:{url:string})=>item.url)]){
        if(typeof url!=='string'||!url.startsWith('/media/'))continue;
        const path=mediaIdentity(url),file=mediaFile(folder,path),stat=lstatSync(file,{throwIfNoEntry:false});
        if(!stat?.isFile()||stat.isSymbolicLink()||manifestPaths&&!manifestPaths.has(relative(folder,file).replaceAll('\\','/').toLowerCase()))
          throw new WeavaError('备份缺少媒体记录引用的文件：'+url);
      }
    }
  }finally{db.close();}
}
export function copyVerifiedBackup(folder: string, target: string) {
  const manifest = verifyBackup(folder);
  mkdirSync(target, { recursive: true });
  for (const item of manifest.files as { path: string; hash: string }[]) {
    const destination = inside(target, item.path);
    mkdirSync(resolve(destination, '..'), { recursive: true });
    copyFileSync(inside(folder, item.path), destination);
    if (digestFile(destination) !== item.hash) throw new WeavaError('复制期间备份文件发生变化：' + item.path);
  }
  verifyBackupContents(target);
}
export async function restoreBackup(folder: string, target: string, backupRoot?: string) {
  verifyBackup(folder);
  return withInstanceMaintenance(target, async () => {
  await recoverRestore(target);
  if (existsSync(join(target, 'weava.sqlite'))) {
    const site = new Site(target);
    try {
      await createBackup(site, backupRoot ?? backupPolicy(site).value.path, '恢复前自动备份');
    } finally {
      site.close();
    }
  }
  const staging = target + '.restore-' + uuid();
  copyVerifiedBackup(folder, staging);
  await validateRestoredSite(staging);
  const journal = target + '.restore.json';
  atomicJson(journal, {
    target,
    staging,
    hadOriginal: existsSync(target),
    backup: target + '.retained-' + Date.now(),
    status: 'prepared',
  });
  const state = JSON.parse(readFileSync(journal, 'utf8'));
  if (existsSync(target)) renameSync(target, state.backup);
  atomicJson(journal, { ...state, status: 'displaced' });
  try {
    renameSync(staging, target);
  } catch (error) {
    if (existsSync(state.backup)) {
        atomicJson(journal, { ...state, status: 'displaced', recovering: 'original' });
        renameSync(state.backup, target);
      }
    atomicJson(journal, { ...state, status: 'rolled_back' });
    throw error;
  }
  atomicJson(journal, { ...state, status: 'complete' });
  return { restored: true, target, retained: state.backup };
  });
}
export async function recoverRestore(target: string) {
  const journal = target + '.restore.json';
  if (!existsSync(journal)) return { recovered: false };
  const state = JSON.parse(readFileSync(journal, 'utf8'));
  if (!['prepared', 'displaced'].includes(state.status)) return { recovered: false };
  if (
    state.target !== target ||
    !state.staging?.startsWith(target + '.restore-') ||
    !state.backup?.startsWith(target + '.retained-')
  )
    throw new WeavaError('恢复日志路径无效，请检查：' + journal);
  return withInstanceMaintenance(target, async () => {
      const live=existsSync(target), retained=existsSync(state.backup), staged=existsSync(state.staging);
    // The directories are the durable evidence across a crash between rename and journal writes.
    const recovering = state.recovering ?? (live
      ? (staged || (state.status==='prepared' && !retained) ? 'original' : 'installed')
      : retained ? 'original' : 'installed');
    if (!live && recovering==='installed' && state.hadOriginal)
      throw new WeavaError('原站点保留目录缺失，未覆盖恢复记录。');
    if (!live) {
      const source = recovering==='original' ? state.backup : state.staging;
      if (!existsSync(source)) throw new WeavaError('缺少恢复所需目录。');
      atomicJson(journal, { ...state, recovering });
      renameSync(source, target);
    }
  if (!existsSync(join(target, 'weava.sqlite')))
    throw new WeavaError('恢复尚未完成，缺少站点数据库。');
    const db = new Database(join(target, 'weava.sqlite'),{readonly:true,fileMustExist:true});
  try {
    const check = db.pragma('integrity_check') as any[];
    if (check.some((r) => Object.values(r)[0] !== 'ok'))
      throw new WeavaError('恢复数据库校验失败。');
  } finally {
    db.close();
  }
    if(recovering==='installed')await validateRestoredSite(target);
    atomicJson(journal, { ...state, recovering, status: 'recovered' });
  return { recovered: true, target };
  });
}
export function assertOffline(root: string) {
  assertMaintenanceAvailable(root);
}
