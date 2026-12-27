import { jobLane, jobStarted, jobFailed, jobCancelled } from './job-operations.ts';
import { WeavaError, type Job } from '@weava/contracts';
import type { Site } from './site.ts';
import { TaskService } from './task-service.ts';
import { siteFeatures, operationFeature } from './site-features.ts';
import { JobProcesses } from './job-processes.ts';
import { JobExecution } from './job-execution.ts';
import { PublicationScheduler } from './publication-scheduler.ts';
import { nextQueuedJob } from './job-queue.ts';
import type { JobRunnerOptions } from './job-runner-options.ts';
export type { JobRunnerOptions } from './job-runner-options.ts';

/** Coordinates queue policy and owned executors. Domain transitions live in job operations. */
export class JobRunner {
  private timer: ReturnType<typeof setInterval>;
  private stopped = false;
  private stopping?: Promise<void>;
  private paused = true;
  private retryAt = 0;
  private failures = 0;
  private administrationWarm = false;
  private backgroundWarm?: Promise<unknown>;
  private concurrency: number;
  private timeoutMs: number;
  private service: TaskService;
  private background: TaskService;
  private publication: TaskService;
  private signals: TaskService;
  private contentFailure?: {release?:string; message:string};
  get publicationWarning(){
    return this.contentFailure && this.contentFailure.release===this.site.publication.currentId()
      ? this.contentFailure.message : undefined;
  }
  private processes: JobProcesses;
  private execution: JobExecution;
  private scheduler: PublicationScheduler;
  pause(value: boolean) {
    this.paused = value;
    if (!value && this.signals?.isStopped)this.signals=new TaskService(this.site.root,this.options,1);
    if (!value && this.service?.isStopped)
      this.service = new TaskService(this.site.root, this.options);
    if (!value && this.background?.isStopped)
      this.background = new TaskService(this.site.root, this.options, 1);
    if (!value && this.publication?.isStopped)
      this.publication = new TaskService(this.site.root, this.options, 1);
    this.refreshSchedule();
  }
  refreshSchedule() {
    this.scheduler.refresh();
  }
  get pendingQueries() {
    return this.signals.pending + this.service.pending + this.background.pending + this.publication.pending;
  }
  get queryProcessCount() {
    return this.signals.processCount + this.service.processCount + this.background.processCount + this.publication.processCount;
  }
  stopQueries(graceMs = 5000) {
    return Promise.all([
      this.signals.stop(graceMs),
      this.service.stop(graceMs),
      this.background.stop(graceMs),
      this.publication.stop(graceMs),
    ]).then(() => {});
  }
  constructor(
    private site: Pick<
      Site,
      'root' | 'jobStore' | 'job' | 'activeJobs' | 'updateJob' | 'media' | 'publication' | 'store'
    >,
    private options: JobRunnerOptions,
  ) {
    this.paused = options.startPaused ?? true;
    this.timeoutMs = options.timeoutMs ?? Number(process.env.WEAVA_JOB_TIMEOUT_MS ?? 1800000);
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 1)
      throw new WeavaError('任务执行期限必须是正整数毫秒。');
    this.signals = new TaskService(site.root, options, 1);
    this.service = new TaskService(site.root, options);
    this.background = new TaskService(site.root, options, 1);
    this.publication = new TaskService(site.root, options, 1);
    this.processes = new JobProcesses(site, options, () => this.pump());
    this.execution = new JobExecution(site, {
      started: (job) => jobStarted(site, job),
      failed: (job, error) => jobFailed(site, job, error),
    });
    this.scheduler = new PublicationScheduler(
      site,
      this,
      () => !!this.options.schedulePublications && !this.stopped && !this.paused,
    );
    this.concurrency = Math.max(1, Math.min(4, options.concurrency ?? 2));
    this.timer = setInterval(() => this.pump(), 250);
    this.timer.unref();
  }
  enqueue(operation: string, payload: any, key?: string): Job {
    const feature = operationFeature(operation);
    if (feature && !siteFeatures(this.site.root).includes(feature))
      throw new WeavaError('网站未启用此任务所需功能。', 404);
    if (this.stopped) throw new WeavaError('服务正在停止，请稍后重试。', 503);
    const job = this.site.jobStore.enqueueManaged(
      operation,
      payload,
      this.options.maxQueued ?? 128,
      key,
    );
    // Commands/import staging can enqueue inside an outer transaction. A reused
    // process may read immediately, so dispatch only after that transaction commits.
    if (this.site.jobStore.inTransaction) queueMicrotask(() => this.pump());
    else this.pump();
    return this.site.job(job.id);
  }
  pump() {
    if (!this.site.jobStore.open || Date.now() < this.retryAt) return;
    try {
      this.poll();
      this.failures = 0;
      this.retryAt = 0;
    } catch (error: any) {
      this.retryAt = Date.now() + Math.min(5000, 100 * 2 ** Math.min(this.failures++, 6));
      if (!['SQLITE_BUSY', 'SQLITE_LOCKED'].includes(error.code))
        console.error('任务调度失败，将重试：', error.message);
    }
  }
  private poll() {
    this.execution.flush();
    this.processes.flushExits();
    if (this.stopped || this.paused || !this.site.jobStore.hasManagedQueue()) return;
    // A backup can hold the write reservation; keep idle polling read-only.
    if (
      this.site.activeJobs().some((job) => job.operation === 'backup' && job.status === 'running')
    )
      return;
    for (;;) {
      const claimed = this.site.jobStore.claimNext(
        (queued, running) => nextQueuedJob(queued, running, this.concurrency),
        this.timeoutMs,
      );
      if (!claimed) break;
      try {
        if (jobLane(claimed.operation) === 'isolated') this.processes.launch(claimed);
        else this.runService(claimed);
      } catch (error: any) {
        this.site.updateJob(claimed.id, {
          status: 'failed',
          workerPid: undefined,
          message: error.message,
        });
      }
    }
  }
  async warmPublication() {
    const release=this.site.publication.currentId();
    try {
      const result=await this.publication.run('publication-warm', {});
      this.contentFailure=undefined;
      return result;
    } catch(error:any) {
      this.contentFailure={release,message:error.message+(error.details?' '+JSON.stringify(error.details):'')};
      throw error;
    }
  }
  warmBackground() {
    if (this.paused || this.stopped) return Promise.resolve();
    if (this.backgroundWarm && this.background.processCount) return this.backgroundWarm;
    const work = this.background.run('background-warm', {}).catch((error) => {
      if (this.backgroundWarm === work) this.backgroundWarm = undefined;
      throw error;
    });
    this.backgroundWarm = work;
    return work;
  }
  warmAdministration() {
    if (this.administrationWarm || this.paused || this.stopped) return;
    this.administrationWarm = true;
    void Promise.all([this.service.run('command-warm', {}), this.warmBackground()]).catch(() => {
      this.administrationWarm = false;
    });
  }
  private runService(job: Job) {
    const lane = jobLane(job.operation),
      service =
        lane === 'publication'
          ? this.publication
          : lane === 'command'
            ? this.service
            : this.background;
    this.execution.run(job, service, () => {
      this.pump();
      if (this.site.jobStore.open) this.scheduler.completed(this.site.job(job.id));
      this.refreshSchedule();
    });
  }
  async wait(id: string, timeoutMs = 120000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const job = this.site.job(id);
      if (job.status === 'complete') return job.result;
      if (!['queued', 'running'].includes(job.status))
        throw new WeavaError(job.message, job.errorStatus ?? 400, {
          jobId: id,
          cause: job.errorDetails,
        });
      if (Date.now() > deadline)
        throw new WeavaError('任务仍在执行，可在任务列表继续查看。', 503, {
          jobId: id,
        });
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  /** Return an already-finished interactive command in its submission response. */
  async observe(id: string, maximumMs = 300) {
    const until = Date.now() + maximumMs;
    for (;;) {
      const job = this.site.job(id);
      if (!['queued', 'running'].includes(job.status) || Date.now() >= until) return job;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  query(operation: string, payload: any) {
    const feature = operationFeature(operation);
    if (feature && !siteFeatures(this.site.root).includes(feature))
      return Promise.reject(new WeavaError('网站未启用此任务所需功能。', 404));
    return (
      ['analytics-collect','analytics-crawler','analytics-missing'].includes(operation)
        ? this.signals
        : ['publication-review', 'publication-plan-review'].includes(operation)
        ? this.publication
        : this.service
    ).run(operation, payload);
  }
  cancel(id: string) {
    const job = this.site.jobStore.cancelJob(id);
    if (job.cancelRequestedAt) {
      this.service.cancelJob(id);
      this.background.cancelJob(id);
      this.publication.cancelJob(id);
    }
    jobCancelled(this.site, job);
    return job;
  }
  command(operation: string, payload: any, key?: string) {
    if (key) return this.enqueue(operation, payload, key);
    const feature = operationFeature(operation);
    if (feature && !siteFeatures(this.site.root).includes(feature))
      throw new WeavaError('网站未启用此任务所需功能。', 404);
    if (this.stopped) throw new WeavaError('服务正在停止，请稍后重试。', 503);
    const job = this.site.jobStore.enqueueCommand(
      operation,
      payload,
      this.options.maxQueued ?? 128,
    );
    if (this.site.jobStore.inTransaction) queueMicrotask(() => this.pump());
    else this.pump();
    return this.site.job(job.id);
  }
  /** Join owned resources before the caller closes the site's connections. */
  stop(graceMs = 5000): Promise<void> {
    if (this.stopping) return this.stopping;
    this.stopped = true;
    clearInterval(this.timer);
    this.scheduler.stop();
    return (this.stopping = Promise.all([
      this.stopQueries(graceMs),
      this.processes.stop(graceMs),
    ]).then(() => {}));
  }
}
