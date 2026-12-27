export { api, submitJob, ApiError } from './admin-client.ts';

export async function waitJob(...args: Parameters<typeof import('./task-tracker.ts').waitTrackedJob>) {
  const { waitTrackedJob } = await import('./task-tracker.ts');
  return waitTrackedJob(...args);
}
