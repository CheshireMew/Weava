import type { Job } from '@weava/contracts';
import type { Site } from './site.ts';
import type { TaskService } from './task-service.ts';

export interface JobLifecycle {
  started: (job: Job) => void;
  failed: (job: Job, error: { message: string }) => void;
}
/** Reconciles managed IPC execution with durable task state, including a lost success reply. */
export class JobExecution {
  constructor(
    private site: Pick<Site, 'jobStore' | 'job' | 'updateJob'>,
    private lifecycle: JobLifecycle,
  ) {}
  run(job: Job, service: Pick<TaskService, 'run'>, settled: () => void) {
    this.lifecycle.started(job);
    const heartbeat = this.heartbeat(job.id);
    void service
      .run('managed-job', { jobId: job.id, deadlineAt: job.deadlineAt })
      .then(
        (result) => {
          if (this.site.jobStore.open && this.site.job(job.id).status !== 'complete')
            this.site.updateJob(job.id, {
              status: 'complete',
              message: '已完成。',
              result,
            });
        },
        (error: any) => {
          if (!this.site.jobStore.open) return;
          const current = this.site.job(job.id);
          if (current.status === 'complete') return;
          this.lifecycle.failed(current, error);
          this.site.updateJob(job.id, {
            status: current.cancelRequestedAt ? 'cancelled' : 'failed',
            message: current.cancelRequestedAt ? '任务已取消。' : error.message,
            errorStatus: error.status ?? 400,
            errorDetails: error.details,
          });
        },
      )
      .finally(() => {
        clearInterval(heartbeat);
        settled();
      });
  }
  private heartbeat(id: string) {
    const timer = setInterval(() => {
      try {
        if (!this.site.jobStore.open) return;
        const job = this.site.job(id);
        // A backup can reserve writes; its process and IPC deadline still track liveness.
        if (job.status === 'running' && job.operation !== 'backup')
          this.site.updateJob(id, { heartbeatAt: Date.now() });
      } catch (error: any) {
        if (!['SQLITE_BUSY', 'SQLITE_LOCKED'].includes(error.code))
          console.error('任务心跳写入失败：', error);
      }
    }, 1000);
    timer.unref();
    return timer;
  }
}
