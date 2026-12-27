import type { Job } from '@weava/contracts';
import { jobLane } from './job-operations.ts';

/** Backup excludes every lane; other lanes keep independent concurrency limits. */
export function nextQueuedJob<T extends Pick<Job, 'id' | 'operation'>>(
  queued: T[],
  running: Pick<Job, 'operation'>[],
  concurrency: number,
) {
  if (running.some((job) => job.operation === 'backup')) return;
  const barrier = queued.findIndex(job => job.operation === 'backup');
  if (barrier === 0) return running.length ? undefined : queued[0];
  return (barrier > 0 ? queued.slice(0, barrier) : queued).find((job) => {
    const lane = jobLane(job.operation),
      active = running.filter((job) => jobLane(job.operation) === lane).length;
    return lane === 'isolated' ? active < concurrency : active === 0;
  });
}
