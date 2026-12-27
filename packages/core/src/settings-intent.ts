import { WeavaError, type PublishOptions } from '@weava/contracts';
import { uuid } from '../../runtime-common/src/identity.ts';
import { siteFeatures } from './site-features.ts';
import type { Site } from './site.ts';
import type { JobRunner } from './job-runner.ts';
import type { Storage } from './storage.ts';

const key='settings-application';
type Intent = {
  id:string; jobId:string; baseReleaseId:string|null;
  settingsRevision?:number; terms:Record<string,number>;
};

function pending(store:Storage):Intent|undefined {
  const data=store.state(key);
  return data ? JSON.parse(data) : undefined;
}
export function pendingApplication(site:Pick<Site, 'job' | 'store'>) {
  const intent=pending(site.store);
  if (intent) return site.job(intent.jobId);
}
function cancelQueued(site:Pick<Site,'job'|'updateJob'>,intent?:Intent) {
  if(intent && site.job(intent.jobId).status==='queued')
    site.updateJob(intent.jobId,{status:'cancelled',message:'设置应用已被取代或取消。'});
}
export function cancelApplication(site:Pick<Site,'store'|'job'|'updateJob'>) {
  cancelQueued(site,pending(site.store));
  clearApplication(site.store);
}
export function clearApplication(store:Storage) {
  store.raw.prepare('DELETE FROM state WHERE key=?').run(key);
}

/** The edit and its durable publication command must survive or fail together.
 * Successive form saves coalesce only changes explicitly requested by an author. */
export function saveConfiguration<T extends {id:string; revision:number}>(
  site:Pick<Site, 'job' | 'root' | 'settings' | 'store' | 'updateJob'>, jobs:Pick<JobRunner,'enqueue'>, kind:'settings'|'term', apply:boolean|undefined, save:()=>T,
) {
  if(!apply || !siteFeatures(site.root).includes('content')) return save();
  return site.store.raw.transaction(()=>{
    const row=save(), baseReleaseId=site.store.state('release')??null;
    const current=pending(site.store);
    const intent:Intent={id:uuid(),jobId:'',baseReleaseId,terms:{}};
    if(current && current.baseReleaseId===baseReleaseId) {
      if(current.settingsRevision===site.settings().revision) intent.settingsRevision=current.settingsRevision;
      for(const [id,revision] of Object.entries(current.terms))
        if(site.store.get('term',id)?.revision===revision) intent.terms[id]=revision;
    }
    if(kind==='settings') intent.settingsRevision=row.revision;
    else intent.terms[row.id]=row.revision;
    const options:PublishOptions={scope:intent.settingsRevision?'settings':'terms',
      baseReleaseId,settingsRevision:intent.settingsRevision,applicationId:intent.id};
    cancelQueued(site,current);
    const application=jobs.enqueue('publish',options);
    intent.jobId=application.id;
    site.store.setState(key,JSON.stringify(intent));
    return {...row,application};
  }).immediate();
}

export function retryApplication(site:Pick<Site, 'job' | 'store'>, jobs:Pick<JobRunner,'enqueue'>, id:string) {
  return site.store.raw.transaction(()=>{
    const intent=pending(site.store);
    if(!intent || id!==intent.id || intent.baseReleaseId!==(site.store.state('release')??null))
      throw new WeavaError('发布版本或设置已变化，请重新查看。',409);
    const job=site.job(intent.jobId);
    if(job.status==='queued'||job.status==='running') return job;
    applicationFor(site.store,job.payload);
    const next=jobs.enqueue('publish',job.payload);
    site.store.setState(key,JSON.stringify({...intent,jobId:next.id}));
    return next;
  }).immediate();
}

export function applicationFor(store:Storage, options:PublishOptions) {
  if(!options.applicationId) return;
  const intent=pending(store);
  if(!intent || intent.id!==options.applicationId || intent.baseReleaseId!==options.baseReleaseId ||
     intent.settingsRevision!==options.settingsRevision || options.scope!==(intent.settingsRevision?'settings':'terms') ||
     Object.entries(intent.terms).some(([id,revision])=>store.get('term',id)?.revision!==revision))
    throw new WeavaError('设置发布已被取代或取消，请重新查看。',409);
  return intent;
}
