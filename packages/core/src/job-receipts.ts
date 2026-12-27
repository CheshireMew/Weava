import Database from 'better-sqlite3';
import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import type {Job} from '@weava/contracts';
import type {Storage} from './storage.ts';

/** Cross-store operations commit their proof in the store owning the mutation. */
export function recordAnalyticsResult<T>(db:Database.Database, jobId:string|undefined, result:T) {
  if (jobId) {
    if (!db.inTransaction) throw new Error('统计操作与任务结果需要一并提交。');
    db.exec('CREATE TABLE IF NOT EXISTS analytics_job_receipts(job_id TEXT PRIMARY KEY,result TEXT NOT NULL)');
    db.prepare('INSERT INTO analytics_job_receipts VALUES(?,?)').run(jobId,JSON.stringify(result));
  }
  return result;
}

export function committedResult(store:Storage, job:Job) {
  if(job.operation==='backup' && job.backupDestination) {
    const file=join(job.backupDestination,'manifest.json');
    if(!existsSync(file))return;
    const manifest=JSON.parse(readFileSync(file,'utf8'));
    if(manifest.jobId===job.id && manifest.version===1)
      return {id:manifest.id,path:job.backupDestination,files:manifest.files.length};
  }
  if(['analytics-archive','analytics-restore'].includes(job.operation)){
    const file=join(store.root,'analytics.sqlite');
    if(!existsSync(file))return;
    const db=new Database(file,{readonly:true,fileMustExist:true,timeout:0});
    try{
      if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='analytics_job_receipts'").get())return;
      const row=db.prepare('SELECT result FROM analytics_job_receipts WHERE job_id=?').get(job.id) as {result:string}|undefined;
      if(row)return JSON.parse(row.result);
    }finally{db.close();}
  }
  // Reconcile an upload committed by a pre-transactional worker after a restart.
  if(job.operation==='media' && job.payload?.uploadId) {
    const upload=store.raw.prepare("SELECT path FROM media_uploads WHERE job_id=? AND id=? AND status='complete'").get(job.id,job.payload.uploadId) as {path:string}|undefined;
    if(upload) {
      const row=store.raw.prepare("SELECT id FROM records WHERE scope='media' AND json_extract(data,'$.url')=?").get('/'+upload.path.replaceAll('\\','/')) as {id:string}|undefined;
      if(row)return store.get('media',row.id);
    }
  }
}

/** Only the synchronous write phase runs in the task transaction. */
export type CommitWrite = <T>(action:()=>T)=>T;
export const directWrite:CommitWrite = action=>action();
