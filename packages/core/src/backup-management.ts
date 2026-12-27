import {existsSync,readdirSync,lstatSync,readFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {WeavaError,z,zonedInstants} from '@weava/contracts';
import type {Site} from './site.ts';
import {digest} from '../../runtime-common/src/identity.ts';
import {dayInZone,shiftDay} from './analytics-dates.ts';
import {canonicalPath} from '../../runtime-common/src/paths.ts';
import {pathWithin} from './paths.ts';
import type {JobRunner} from './job-runner.ts';
import { backupPolicySchema } from '../../contracts/src/backup.ts';
export { backupPolicySchema } from '../../contracts/src/backup.ts';
export function backupSource(root:string) {
 const file = join(root, 'site.json');
 const id = existsSync(file) ? JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,'')).id : undefined;
 return { id: typeof id==='string' ? id : basename(root), key: digest(canonicalPath(root)) };
}
export function defaultBackupDirectory(root:string,source=backupSource(root)){
 const base=process.env.WEAVA_BACKUP_ROOT || 'D:/Tools/weava/backups';
 return resolve(base,source.id.replace(/[^a-z0-9_-]/gi,'_').slice(0,64)+'-'+source.key.slice(0,12));
}
export function backupPolicy(site:Pick<Site,'store'|'settings'>){
  const row=site.store.get('backup-policy','site');
  return {id:'site',revision:row?.revision??null,updatedAt:row?.updatedAt??'',value:(row?.value as z.infer<typeof backupPolicySchema>|undefined)??{enabled:false,path:defaultBackupDirectory(site.store.root),time:'03:00'},timezone:site.settings().value.timezone};
}
export function saveBackupPolicy(site:Pick<Site, 'root' | 'settings' | 'store'>,value:z.infer<typeof backupPolicySchema>,revision:number|null){
  const parsed=backupPolicySchema.parse(value),path=resolve(parsed.path);
  if(pathWithin(site.root,path))throw new WeavaError('备份目录必须位于站点之外。');
  site.store.put('backup-policy','site',{...parsed,path},revision,'保存备份计划');return backupPolicy(site);
}
export function queueAutomaticBackup(site:Pick<Site, 'activeJobs' | 'jobStore' | 'settings' | 'store'>,jobs:Pick<JobRunner,'enqueue'>,clock=Date.now()){
  const policy=backupPolicy(site);if(!policy.value.enabled||site.activeJobs().some(job=>job.operation==='backup'))return null;
  const today=dayInZone(new Date(clock),policy.timezone);
  function resolveDay(day:string){const wall=Date.parse(day+'T'+policy.value.time+':00Z');for(let minute=0;minute<181;minute++){const matches=zonedInstants(new Date(wall+minute*60000).toISOString().slice(0,16),policy.timezone);if(matches.length)return matches[0];}throw new WeavaError('无法确定备份执行时间。');}
  const todayDue=resolveDay(today),due=Date.parse(todayDue)<=clock?todayDue:resolveDay(shiftDay(today,-1));
  if(policy.updatedAt&&Date.parse(due)<Date.parse(policy.updatedAt))return null;
  const key='automatic-backup:'+policy.revision+':'+due;
  if(site.jobStore.idempotent(key))return null;
  return jobs.enqueue('backup',{path:policy.value.path,label:'自动备份',scheduledAt:due},key);
}
export function recordBackupVerification(site:Pick<Site, 'store'>,path:string,error=''){
  const id=digest(resolve(path));site.store.put('backup-check',id,{path:resolve(path),checkedAt:new Date().toISOString(),error},site.store.get('backup-check',id)?.revision??null,'检查备份');
}
export function backupInventory(site:Pick<Site, 'jobStore' | 'root' | 'settings' | 'store'>,inputPath?:string){
  const path=resolve(inputPath??backupPolicy(site).value.path);
  const checks=new Map(site.store.list('backup-check').map(row=>[row.value.path,row.value]));
  const owner=backupSource(site.root), jobs=site.jobStore.backupJobs();
  const items:{id:string;path:string;source:string;createdAt:string;label:string;files:number;verifiedAt:string|null;error:string}[]=[];
  let tokenDigest:string|undefined;
  function readDirectory(directory:string, legacyOnly=false) {
    if(!existsSync(directory))return;
    let entries;
    try { entries=readdirSync(directory,{withFileTypes:true}); }
    catch(error:any) {
      if(legacyOnly && ['EACCES','EPERM','ENOENT'].includes(error.code))return;
      throw error;
    }
    for(const item of entries){
      const folder=join(directory,item.name);
      if(!item.isDirectory()||!existsSync(join(folder,'manifest.json')))continue;
      try {
        if(lstatSync(folder).isSymbolicLink())continue;
        const manifest=JSON.parse(readFileSync(join(folder,'manifest.json'),'utf8'));
        if(manifest.version!==1||!Array.isArray(manifest.files))throw new Error('备份清单无效。');
        if(legacyOnly && manifest.source)continue;
        if(manifest.source?.key && manifest.source.key!==owner.key)continue;
        const legacy=join(folder,'site.json');
        const source=manifest.source?.id??(existsSync(legacy)?JSON.parse(readFileSync(legacy,'utf8').replace(/^\uFEFF/,'')).id:null);
        if(!manifest.source && source && source!==owner.id)continue;
        // Old standalone descriptors may have no id. Match a local backup job
        // or the existing manifest fingerprint before listing it across sites.
        if(legacyOnly && !source && !jobs.some(job=>job.operation==='backup' && job.result?.path===folder)){
          const saved=manifest.files.find((file:{path:string})=>file.path==='cli-token')?.hash;
          if(!saved || saved!==(tokenDigest??=digest(readFileSync(join(site.root,'cli-token')))))continue;
        }
        const check=checks.get(folder);
        items.push({
          id:manifest.id??item.name,path:folder,
          source:manifest.source?.key?owner.id:(source??'未知站点')+'（旧备份，需核对来源）',
          createdAt:manifest.createdAt??'',label:manifest.label??'',files:manifest.files.length,
          verifiedAt:check?.checkedAt??null,error:check?.error??'',
        });
      } catch(error:any){
        if(!legacyOnly)items.push({id:item.name,path:folder,source:'来源未确认',createdAt:'',label:'无效备份',files:0,verifiedAt:null,error:error.message});
      }
    }
  }
  readDirectory(path);
  // Before per-site directories, default backups lived directly in the shared root.
  if(inputPath===undefined && path===defaultBackupDirectory(site.root,owner))readDirectory(dirname(path),true);
  return {path,items:items.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),jobs};
}
