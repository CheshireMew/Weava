import type { Job } from '@weava/contracts';
import type { Site } from './site.ts';
import type { TaskService } from './task-service.ts';

export interface JobLifecycle {
  started: (job: Job) => void;
  failed: (job: Job, error: { message: string }) => void;
}
/** Reconciles managed IPC execution with durable task state, including a lost success reply. */
export class JobExecution {
  private pending = new Map<string, () => void>();
  /** Keep a lost reply pending during a competing SQLite write. Only the
   * reconciliation is retried by the scheduler, never the business command. */
  flush() {
    for (const [id, finish] of this.pending) {
      finish();
      this.pending.delete(id);
    }
  }
  constructor(
    private site: Pick<Site, 'jobStore' | 'job' | 'updateJob'>,
    private lifecycle: JobLifecycle,
  ) {}
  run(job: Job, service: Pick<TaskService, 'run'>, settled: () => void) {
    const defer = (finish: () => void) => {
      this.pending.set(job.id, finish);
      settled();
    };
    try {
      this.lifecycle.started(job);
      void service.run('managed-job', {jobId:job.id, deadlineAt:job.deadlineAt}).then(
        result => defer(() => {
          const current = this.site.job(job.id);
          if (current.status === 'running')
            this.site.updateJob(job.id, {status:'complete',message:'已完成。',result});
        }),
        error => defer(() => this.fail(job.id, error)),
      );
    } catch (error) {
      this.pending.set(job.id, () => this.fail(job.id,error));
    }
  }
  private fail(id:string, error:any) {
    const current=this.site.job(id);
    if (current.status==='complete') return;
    const resolved=current.status==='running'
      ? this.site.updateJob(id, {
          status:current.cancelRequestedAt?'cancelled':'failed',
          message:current.cancelRequestedAt?'任务已取消。':error.message,
          errorStatus:error.status??400, errorDetails:error.details,
        })
      :current;
    if(resolved.status==='failed'||resolved.status==='cancelled')this.lifecycle.failed(resolved,error);
  }

}
