import type { Job } from '@weava/contracts';
import { jobLane } from './job-operations.ts';

/** Backup excludes every lane; other lanes keep independent concurrency limits. */
export function nextQueuedJob<T extends Pick<Job, 'id' | 'operation'>>(
  queued: T[],
  running: Pick<Job, 'operation'>[],
  concurrency: number,
) {
  if (running.some((job) => job.operation === 'backup')) return;
  return queued.find((job) => {
    if (job.operation === 'backup') return !running.length;
    const lane = jobLane(job.operation),
      active = running.filter((job) => jobLane(job.operation) === lane).length;
    return lane === 'isolated' ? active < concurrency : active === 0;
  });
}
