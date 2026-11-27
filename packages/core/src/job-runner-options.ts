export interface JobRunnerOptions {
  framework: string;
  worker?: string;
  source?: boolean;
  concurrency?: number;
  maxQueued?: number;
  logBytes?: number;
  startPaused?: boolean;
  timeoutMs?: number;
  schedulePublications?: boolean;
}
