import { expect,it } from 'vitest';
import { join } from 'node:path';
import { Site } from '../packages/core/src/site.ts';
import { executeManagedJob } from '../packages/core/src/managed-jobs.ts';
import { createAdminDispatcher } from '../apps/web/src/api/dispatch.ts';

it('commits a task once, rolls back its changes on error, and refuses late cancelled writes',()=>{
  const site=new Site(join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','task-commit-'+crypto.randomUUID()));
  try{
    const job=site.createJob('storage-scan');
    expect(()=>site.jobStore.commitResult(job.id,()=>{
      site.store.setState('test-result','partial');
      throw new Error('interrupted');
    })).toThrow('interrupted');
    expect(site.store.state('test-result')).toBeUndefined();
    expect(site.job(job.id).status).toBe('queued');
    const result=site.jobStore.commitResult(job.id,()=>({written:true}));
    expect(site.jobStore.commitResult(job.id,()=>{throw new Error('replayed');})).toEqual(result);
    const stopped=site.createJob('storage-scan');
    site.jobStore.cancelJob(stopped.id);
    expect(()=>site.jobStore.commitResult(stopped.id,()=>site.store.setState('test-result','late'))).toThrow(/取消/);
    expect(site.store.state('test-result')).toBeUndefined();
  }finally{site.close();}
});
it.each(['cancelled','failed'] as const)('exposes the same %s terminal state through the job and log APIs',async status=>{
  const site=new Site(join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','managed-job-'+crypto.randomUUID()));
  try{
    const job=site.createJob('unknown-operation',{});
    site.updateJob(job.id,{status:'running',workerPid:process.pid});
    if(status==='cancelled')site.jobStore.cancelJob(job.id);
    await expect(executeManagedJob(site,site.job(job.id),async()=>{throw new Error('unused renderer');})).rejects.toThrow();
    const dispatch=createAdminDispatcher({site} as any),url=new URL('http://localhost/api/admin/v1/logs?id='+job.id),context={url,request:new Request(url)} as any;
    const jobUrl=new URL('http://localhost/api/admin/v1/job/'+job.id);
    const state=await (await dispatch('job',{id:job.id},undefined,{url:jobUrl,request:new Request(jobUrl)} as any)).json();
    const log=await (await dispatch('logs',{},undefined,context)).json();
    const terminal=log.text.trim().split('\n').map((line:string)=>JSON.parse(line)).at(-1);
    expect(state.status).toBe(status);expect(terminal.status).toBe(state.status);expect(terminal.jobId).toBe(job.id);
  }finally{site.close();}
});
