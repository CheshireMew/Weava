import type { Job } from '@weava/contracts';
import type { Site } from './site.ts';

export type MediaJobs = Pick<Site, 'media' | 'updateJob'>;
export function mediaOptimizationStarted(site: MediaJobs, job: Job) {
  site.updateJob(job.id, { message: '正在优化图片，原图已可使用' });
}
export function mediaOptimizationFailed(site: MediaJobs, job: Job, error: { message: string }) {
  site.media.updateOptimization(job.payload.id, {
    optimization: {
      status: 'failed',
      error: job.cancelRequestedAt ? '图片优化已取消，原图仍可使用。' : error.message,
    },
  });
}
export function mediaOptimizationCancelled(site: MediaJobs, job: Job) {
  if (job.status === 'cancelled')
    mediaOptimizationFailed(site, job, {
      message: '图片优化已取消，原图仍可使用。',
    });
}
