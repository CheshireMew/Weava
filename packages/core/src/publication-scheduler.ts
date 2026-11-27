import type { Job } from '@weava/contracts';
import type { Site } from './site.ts';
import { operationsInLane } from './job-operations.ts';
import { queueScheduledPublications } from './schedules.ts';

const publications = operationsInLane('publication');
/** Tracks publication deadlines independently of worker scheduling and process ownership. */
export class PublicationScheduler {
  private timer?: ReturnType<typeof setTimeout>;
  private dueAt: number | null = null;
  private lastAttempt = 0;
  constructor(
    private site: Pick<Site, 'store' | 'jobStore' | 'publication' | 'activeJobs'>,
    private jobs: {
      enqueue: (operation: string, payload: any, key?: string) => Job;
    },
    private enabled: () => boolean,
  ) {}
  stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.dueAt = null;
  }
  completed(job: Job) {
    if (job.operation === 'publish' && job.status === 'complete') this.lastAttempt = 0;
  }
  refresh() {
    if (!this.enabled() || !this.site.jobStore.open) {
      this.stop();
      return;
    }
    const due = this.site.publication.nextDueAt();
    if (this.timer && due === this.dueAt) return;
    this.stop();
    this.dueAt = due;
    if (
      due === null ||
      this.site
        .activeJobs()
        .some(
          (job) =>
            publications.includes(job.operation) ||
            (job.operation === 'backup' && job.status === 'running'),
        )
    )
      return;
    const delay = Math.min(
      2147483647,
      Math.max(0, due - Date.now(), this.lastAttempt + 1000 - Date.now()),
    );
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.enabled() || !this.site.jobStore.open) return;
      if (
        this.site
          .activeJobs()
          .some((job) => job.operation === 'backup' && job.status === 'running') ||
        due > Date.now()
      ) {
        this.refresh();
        return;
      }
      this.lastAttempt = Date.now();
      try {
        queueScheduledPublications(this.site, this.jobs);
      } catch (error) {
        console.error('定时发布检查失败', error);
      }
      this.refresh();
    }, delay);
    this.timer.unref();
  }
}
