export interface Job {
  id: string;
  operation: string;
  status: 'queued' | 'running' | 'complete' | 'failed' | 'recovery_required' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  message: string;
  result?: any;
  payload?: any;
  workerPid?: number;
  deadlineAt?: number;
  heartbeatAt?: number;
  cancelRequestedAt?: number;
  managed?: boolean;
  /** Internal durable receipt location for multi-store operations. */
  backupDestination?: string;
  errorStatus?: number;
  errorDetails?: unknown;
}
