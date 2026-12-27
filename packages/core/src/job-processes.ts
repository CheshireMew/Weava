import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Job } from '@weava/contracts';
import type { Site } from './site.ts';
import type { JobRunnerOptions } from './job-runner-options.ts';

/** Owns isolated workers, their bounded logs and shutdown; no business handlers. */
export class JobProcesses {
  readonly children = new Map<string, ChildProcess>();
  private exited = new Map<string, string>();
  private stopping?: Promise<void>;
  constructor(
    private site: Pick<Site, 'root' | 'jobStore' | 'job' | 'updateJob'>,
    private options: JobRunnerOptions,
    private onExit: () => void,
  ) {}
  flushExits() {
    for (const [id, message] of this.exited) {
      const job = this.site.job(id);
      if (['queued', 'running'].includes(job.status))
        this.site.updateJob(id, {
          status: 'failed',
          workerPid: undefined,
          message,
        });
      this.exited.delete(id);
    }
  }
  launch(job: Job) {
    const framework = this.options.framework,
      worker = this.options.worker ?? join(framework, 'dist', 'worker.mjs');
    const compiled = !this.options.source && existsSync(worker);
    const args = [
      '--max-old-space-size=768',
      ...(compiled
        ? [worker]
        : ['--import', 'tsx', join(framework, 'packages/core/src/worker.ts')]),
      this.site.root,
      job.id,
    ];
    const child = spawn(process.execPath, args, {
      cwd: framework,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, WEAVA_SITE: this.site.root },
    });
    this.children.set(job.id, child);
    // The supervisor claims its own PID before starting the execution thread.
    const log = createWriteStream(join(this.site.root, 'logs', job.id + '.log'), { flags: 'a' });
    let bytes = 0,
      truncated = false;
    const capture = (data: Buffer) => {
      const maximum = this.options.logBytes ?? 8 * 1024 * 1024;
      if (bytes < maximum) {
        const part = data.subarray(0, maximum - bytes);
        bytes += part.length;
        if (!log.write(part)) {
          child.stdout?.pause();
          child.stderr?.pause();
        }
      } else if (!truncated) {
        truncated = true;
        log.write('\n[日志已达到上限，后续输出省略；任务状态及错误仍可查询。]\n');
      }
    };
    log.on('drain', () => {
      child.stdout?.resume();
      child.stderr?.resume();
    });
    log.on('error', (error) => {
      console.error('Task log failed:', error.message);
      child.stdout?.resume();
      child.stderr?.resume();
    });
    child.stdout!.on('data', capture);
    child.stderr!.on('data', capture);
    child.once('error', (error) => {
      this.exited.set(job.id, error.message);
      this.onExit();
    });
    child.once('close', (code) => {
      this.children.delete(job.id);
      if (!this.site.jobStore.open) {
        log.end();
        return;
      }
      if (!this.exited.has(job.id)) this.exited.set(job.id, '任务进程意外退出：' + code);
      if (truncated) log.write('\n[任务结果请查看任务状态。]\n');
      log.end();
      this.onExit();
    });
  }
  stop(graceMs: number): Promise<void> {
    if (this.stopping) return this.stopping;
    const children = [...this.children].map(
      ([id, child]) =>
        new Promise<void>((resolve) => {
          const timer = setTimeout(
            () => {
              this.exited.set(id, '服务停止，任务进程已中断。');
              child.kill();
            },
            Math.max(1, graceMs),
          );
          child.once('close', () => {
            clearTimeout(timer);
            resolve();
          });
        }),
    );
    return (this.stopping = Promise.all(children).then(() => {}));
  }
}
