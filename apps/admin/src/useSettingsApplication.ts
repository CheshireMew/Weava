import {adminQueries} from './query-cache.ts';
import {affectedQueries} from './query-effects.ts';
import type { ContentState } from './content-models.ts';
import { useEffect, useRef, useState } from 'react';
import { api, waitJob } from './api.ts';
import type { AutosaveState } from './useAutosave.ts';

import type { ApiOutput } from '@weava/contracts/api';
type ApplicationJob=ApiOutput<'job'>;

/** Observe the durable commands returned by explicit edits. Mounting a panel is read-only. */
export class SettingsApplication {
  private job?: ApplicationJob;
  private attempted = 0;
  private requested = 0;
  private applied = 0;
  private running: Promise<void> | null = null;
  state: AutosaveState = { phase: 'saved', error: '', retry: () => this.flush() };
  constructor(private apply: (job?:ApplicationJob,retry?:boolean) => Promise<void>, private changed: () => void, private completed: () => void = () => {}) {}
  private status(phase: AutosaveState['phase'], error = '') {
    this.state = { phase, error, retry: () => this.flush() }; this.changed();
  }
  request = (job?:ApplicationJob) => {
    if(job && this.job?.id===job.id)return;
    this.job=job;
    this.requested++;
    void this.flush().catch(() => {});
  };
  resumePending = (job:ApplicationJob) => { if(!this.requested) this.request(job); };
  flush = async (): Promise<void> => {
    if (this.running) return this.running;
    if (this.applied === this.requested) return;
    this.status('saving');
    this.running = (async () => {
      while (this.applied < this.requested) {
        const version = this.requested;
        const retry=this.attempted===version;
        this.attempted=version;
        try { await this.apply(this.job,retry); this.applied = version; }
        catch (error: any) {
          if (this.requested > version) continue;
          this.status('error', '设置已保存，更新网站失败：' + error.message);
          throw error;
        }
      }
      this.status('saved');
      this.completed();
    })().finally(() => { this.running = null; });
    return this.running;
  };
}

export function useSettingsApplication(refresh: () => Promise<any>, onApplied?: () => void,onRefreshError?:(message:string)=>void,contentEnabled=true) {
  const latest = useRef({ refresh, onApplied,onRefreshError,contentEnabled }); latest.current = { refresh, onApplied,onRefreshError,contentEnabled };
  const [, render] = useState(0), mounted = useRef(true);
  const controller = useRef<SettingsApplication | null>(null);
  if (!controller.current) controller.current = new SettingsApplication(async (job,retry) => {
    if (latest.current.contentEnabled && job) {
      let target=job;
      if(retry && typeof job.payload?.applicationId==='string') {
        const current=await api(`job/${encodeURIComponent(job.id)}`);
        target=['queued','running','complete'].includes(current.status) ? current : await api('publish',{applicationId:job.payload.applicationId});
      }
      await waitJob(target,()=>{});
    }
    void latest.current.refresh().catch(error=>latest.current.onRefreshError?.('设置已生效，刷新页面数据失败：'+error.message));
  }, () => { if (mounted.current) render(value => value + 1); }, () => { if (mounted.current) latest.current.onApplied?.(); });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return controller.current;
}

export function useSiteSettings(state:ContentState|null,sync:()=>Promise<unknown>,
  notify:(message:string,duration?:number)=>void,setError:(message:string)=>void) {
  const settingsApplication = useSettingsApplication(sync, () => notify('已保存并生效', 2600),setError,!state?.features||state.features.includes('content'));
  useEffect(() => {
    if (state?.application) settingsApplication.resumePending(state.application);
  }, [state?.application, settingsApplication]);
  async function saveSiteSettings(value: ContentState['settings']['value'], revision: number) {
    // One revalidation after both saving and applying. Forms still receive their
    // saved revision immediately, so newer edits can continue while it publishes.
    const end=adminQueries.beginWrite(affectedQueries(['settings','publication']));
    try{
      const row=await api('settings',{value,revision,apply:true});
      settingsApplication.request(row.application);void settingsApplication.flush().then(()=>end(),()=>end());
      return row;
    }catch(error){end();throw error;}
  }
  return {settingsApplication,saveSiteSettings};
}
