import { Site } from '@weava/core/site';
import { Analytics } from '@weava/core/analytics';
import { Engagement } from '@weava/core/engagement';
import { atomicJson, now } from '@weava/core/runtime';
import { extension } from '@weava/core/extensions';
import { JobRunner, TaskResults } from '@weava/core/operations';
import {join,resolve} from 'node:path';
import {existsSync,readFileSync} from 'node:fs';
import { siteFeatures } from '@weava/core/site';
import { BusinessStore, websiteContext } from '@weava/core/site';
import { loadSiteRenderer } from '@weava/core/site';
import { migrateWebsite } from '@weava/core/site';
import { readJobLog } from '@weava/core/operations';
import { httpRequests } from '@weava/core/http-runtime';
import { queueAutomaticBackup } from '@weava/core/operations';
import { recoverMediaDeletions } from '@weava/core/media';
import type {Release} from '@weava/contracts';
const root=resolve(process.env.WEAVA_SITE??resolve(process.env.WEAVA_FRAMEWORK??process.cwd(),'../WeavaSites/demo'));
const runtimeFile=join(root,'runtime.json');
if(existsSync(runtimeFile)){
 const old=JSON.parse(readFileSync(runtimeFile,'utf8'));let alive=false;
 if(old.status!=='stopped'&&old.pid!==process.pid){try{process.kill(old.pid,0);alive=true;}catch{}if(alive)throw new Error('这个站点已经由另一个进程运行。');}
}
export const site=new Site(root);
recoverMediaDeletions(site);
export const features=siteFeatures(root);
let actualAnalytics:Analytics|undefined;
function openAnalytics(){
 return actualAnalytics??=new Analytics(root,{busyTimeoutMs:0,entryPaths:()=>site.entryStore.paths()});
}
export const analytics=new Proxy({} as Analytics,{get(_target,key){
 if(!features.includes('analytics'))throw new Error('网站没有启用访问统计。');
 if(key==='recordMissing'||key==='recordCrawler')return (...args:unknown[])=>{
   if(!maintenance)void jobs.query(key==='recordMissing'?'analytics-missing':'analytics-crawler',{args}).catch(()=>{});
 };
 const connection=openAnalytics(),value=(connection as any)[key];return typeof value==='function'?value.bind(connection):value;
}});
export const engagement=new Engagement(site.store.raw,site.engagementSecret());
export const jobs=new JobRunner(site,{framework:process.env.WEAVA_PROGRAM_ROOT??process.env.WEAVA_FRAMEWORK??process.cwd(),worker:process.env.WEAVA_WORKER,source:process.env.WEAVA_SOURCE_WORKER==='1'||import.meta.env.MODE==='development',schedulePublications:features.includes('content')});
export const reports=new TaskResults(jobs);
let actualBusiness:BusinessStore|undefined;
export const business=new Proxy({} as BusinessStore,{get(_target,key){actualBusiness??=new BusinessStore(root);const value=(actualBusiness as any)[key];return typeof value==='function'?value.bind(actualBusiness):value;}});
export let maintenance=process.env.WEAVA_VALIDATION==='1';
export let validating=process.env.WEAVA_VALIDATION==='1';
export const siteExtension=extension(site,features.includes('analytics')?{analytics}:{},{startPaused:true});
export const siteRenderer=loadSiteRenderer(root).then(async renderer=>{const file=join(root,'program.json');if(existsSync(file))await migrateWebsite(root,JSON.parse(readFileSync(file,'utf8')).siteBuildId,'open');return renderer;});
export const contextFor=(request:Request,preview=false,entry?:any,snapshot?:Release|null)=>websiteContext(site,business,{enqueue:jobs.enqueue.bind(jobs),get:site.job.bind(site),log:(id,offset)=>{site.job(id);return readJobLog(join(site.root,'logs',id+'.log'),offset);}},request,preview,entry,validating&&!!process.env.WEAVA_UPGRADE_PROBE&&request.headers.get('x-weava-upgrade-probe')===process.env.WEAVA_UPGRADE_PROBE,snapshot);
const state={publicOrigin:process.env.WEAVA_PUBLIC_ORIGIN || undefined,pid:process.pid,status:'starting',startedAt:now(),port:Number(process.env.PORT??4322),nonce:process.env.WEAVA_RUN_NONCE??'',programId:process.env.WEAVA_PROGRAM_ID??''};
export let ready=false;
const initialization=Promise.all([siteExtension,siteRenderer]).then(async([manager])=>{
 const failed=manager.status().filter(row=>row.enabled&&row.status!=='active');
 if(failed.length)throw new Error(failed.map(r=>r.id+'：'+r.error).join('；'));
 if(features.includes('analytics')){const stats=openAnalytics();if(!validating)void stats.geo.update(false).catch(()=>{});}
 // Validation is a hard gate before activation. Ordinary restarts must leave
 // the administration and repair APIs available even with broken content.
 if(features.includes('content') && validating)await jobs.warmPublication();
 await manager.pause(maintenance);
 if(!maintenance)site.recoverJobs();
 site.store.raw.pragma('busy_timeout=0');
 ready=true;jobs.pause(maintenance);if(!maintenance)jobs.pump();atomicJson(runtimeFile,{...state,status:'running'});
 if(features.includes('content') && !maintenance)void jobs.warmPublication().catch(error=>console.error('公开内容校验失败，可在后台修复。',error));
});
void initialization.catch(error=>{console.error('网站初始化失败',error);process.exitCode=1;setTimeout(()=>process.exit(1),10);});
atomicJson(runtimeFile,state);
const tick=async()=>{if(maintenance||!ready)return;site.recoverJobs();queueAutomaticBackup(site,jobs);jobs.pump();if(features.includes('content'))jobs.refreshSchedule();};
const watch=setInterval(()=>{void tick().catch(e=>console.error(e));},5000);watch.unref();
const geoWatch=setInterval(()=>{if(!maintenance&&actualAnalytics)void actualAnalytics.geo.update(false).catch(()=>{});},86400000);geoWatch.unref();
let stopping=false;
async function shutdown(){
 if(stopping)return;stopping=true;clearInterval(watch);clearInterval(geoWatch);await jobs.stop();
 try{await (await siteExtension).stop();actualAnalytics?.close();actualBusiness?.close();site.close();}
 catch(e){console.error('网站关闭失败',e);}
 atomicJson(runtimeFile,{...state,status:'stopped'});process.exit(0);
}
let controls=Promise.resolve();
// Older hosts sent a bare resume for both activation and a cancelled stop.
// Once a validating process has been drained, only explicit activation is safe.
let validationDrainRequested=false;
async function control(message:{action:string;timeoutMs?:number;intent?:string}) {
 await initialization;
 const manager=await siteExtension;
 if(message.action==='initialize'){await manager.initialize();return {initialized:true};}
 if(message.action==='resume'){
   const legacyActivation=message.intent===undefined && !validationDrainRequested;
   if(validating && message.intent!=='activate' && !legacyActivation)throw new Error('验证中的网站不能通过取消停止开放写入。');
   if(validating)site.recoverJobs();
   await manager.pause(false);
   validating=false;maintenance=false;jobs.pause(false);jobs.pump();
   return {resumed:true};
 }
 if(message.action!=='drain')throw new Error('未知的网站控制请求。');
 if(validating)validationDrainRequested=true;
 const wasPaused=maintenance;
 maintenance=true;jobs.pause(true);
 try{
   await manager.pause(true);
   const until=Date.now()+(message.timeoutMs??300000);
   while(Date.now()<until){
     const count=(site.store.raw.prepare("SELECT COUNT(*) n FROM jobs WHERE status='running'").get() as {n:number}).n;
     if(!count&&!httpRequests.pending&&!manager.pendingTasks&&!jobs.pendingQueries){
       void jobs.stopQueries();
       while(jobs.queryProcessCount&&Date.now()<until)await new Promise(r=>setTimeout(r,50));
       if(!jobs.queryProcessCount)return {drained:true};
     }
     await new Promise(r=>setTimeout(r,100));
   }
   throw new Error('仍有任务运行，已取消停止并保留原运行模式。');
 }catch(error){
   if(!wasPaused&&!validating){await manager.pause(false);maintenance=false;jobs.pause(false);}
   throw error;
 }
}
process.on('message',(message:any)=>{
 if(message?.type!=='weava-control')return;
 if(message.action==='shutdown'){void shutdown();return;}
 const answer=(value?:unknown,error?:string)=>process.send?.({controlId:message.controlId,value,error});
 controls=controls.then(()=>control(message)).then(value=>{answer(value);},error=>{answer(undefined,error.message);});
});
process.once('disconnect',()=>{void shutdown();});
process.once('SIGTERM',()=>{void shutdown();});process.once('SIGINT',()=>{void shutdown();});
process.once('exit',()=>{if(!stopping)atomicJson(runtimeFile,{...state,status:'stopped'});});
