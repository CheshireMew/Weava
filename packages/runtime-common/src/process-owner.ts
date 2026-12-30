import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';

const selfStarted = Date.now() - process.uptime() * 1000;
let ticksPerSecond: number | undefined;

function startedAt(pid: number) {
  if (pid === process.pid) return selfStarted;
  const options = { encoding: 'utf8', timeout: 2500, windowsHide: true, stdio: 'pipe' } as const;
  if (process.platform === 'win32') {
    const shell = join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32/WindowsPowerShell/v1.0/powershell.exe',
    );
    const command = `([DateTimeOffset][Diagnostics.Process]::GetProcessById(${pid}).StartTime).ToUnixTimeMilliseconds()`;
    return Number(
      execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', command], options),
    );
  }
  if (process.platform === 'linux') {
    // /proc field 2 is a parenthesized name which can itself contain ')' and spaces.
    const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    if (fields[0] === 'Z' || fields[0] === 'X') return Infinity;
    ticksPerSecond ??= Number(execFileSync('getconf', ['CLK_TCK'], options));
    const elapsed = Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]);
    if (ticksPerSecond > 0 && elapsed > 0)
      return Date.now() - (elapsed - Number(fields[19]) / ticksPerSecond) * 1000;
  }
  if (process.platform === 'darwin')
    return Date.parse(
      execFileSync('ps', ['-p', String(pid), '-o', 'lstart='], {
        ...options,
        env: { ...process.env, LC_ALL: 'C' },
      }).trim(),
    );
  return NaN;
}

/** A PID can only own a durable record if the process already existed when
 * the record was written. Missing evidence must never evict a live writer. */
export function processAlive(pid: number, observedAt?: string | number) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch (error: any) {
    if (error.code === 'ESRCH') return false;
  }
  const at = typeof observedAt === 'string' ? Date.parse(observedAt) : observedAt;
  if (!at || !Number.isFinite(at)) return true;
  if (at < Date.now() - (uptime() + 2) * 1000) return false;
  try {
    const start = startedAt(pid);
    // Allow for clock granularity in the OS process table.
    return !(start > at + (process.platform === 'linux' ? 50 : 1));
  } catch {
    return true;
  }
}

export function workerAlive(job: { workerPid?: number; heartbeatAt?: number; updatedAt: string }) {
  if (!job.workerPid) return false;
  // A freshly beating worker needs no external process-table lookup on every
  // write. A stale heartbeat alone is never a reason to take over a task.
  const at = job.heartbeatAt ?? job.updatedAt;
  if (
    job.workerPid !== process.pid &&
    job.heartbeatAt &&
    Math.abs(Date.now() - job.heartbeatAt) < 5000
  )
    return processAlive(job.workerPid);
  return processAlive(job.workerPid, at);
}
