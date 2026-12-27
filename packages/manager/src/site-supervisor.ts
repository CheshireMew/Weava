import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareLaunch, type ServerOptions } from './site-launch.ts';
interface Managed {
  child?: ChildProcess;
  status: string;
  nonce: string;
  failures: number;
  wanted: boolean;
  programId?: string;
  root: string;
  launch: { validation: boolean; port: number; server?: ServerOptions; probeToken?: string };
  timer?: ReturnType<typeof setTimeout>;
  ready?: Promise<any>;
}
function view(id: string, state: Managed) {
  return {
    id,
    status: state.status,
    port: state.launch.port,
    server: state.launch.server,
    pid: state.child?.pid ?? null,
    nonce: state.nonce,
    programId: state.programId,
    failures: state.failures,
  };
}
async function control(
  state: Managed,
  action: string,
  timeoutMs = 300000,
  intent?: 'activate' | 'cancel-drain',
) {
  const child = state.child;
  if (!child || child.exitCode !== null) return;
  const id = randomUUID();
  return new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.off('message', receive);
      reject(new Error('网站仍有任务或请求运行，已取消本次停止。'));
    }, timeoutMs + 1000);
    const receive = (message: any) => {
      if (message?.controlId !== id) return;
      clearTimeout(timer);
      child.off('message', receive);
      message.error ? reject(new Error(message.error)) : resolve(message.value);
    };
    child.on('message', receive);
    child.send({ type: 'weava-control', controlId: id, action, timeoutMs, intent });
  });
}

export function createSiteSupervisor(home: string, log: (id: string, bytes: Buffer | string) => void) {
  const managed = new Map<string, Managed>();
  let closing = false;
  async function start(
    id: string,
    validation = false,
    port?: number,
    probeToken?: string,
    serverOptions?: ServerOptions,
  ) {
    if (closing) throw new Error('托管进程正在关闭。');
    const current = managed.get(id);
    if (current?.child && current.child.exitCode === null) {
      if (port !== undefined && port !== current.launch.port)
        throw new Error('网站已运行在端口 ' + current.launch.port + '，请先停止后再更换端口。');
      if (
        serverOptions &&
        (current.launch.server?.origin !== serverOptions.origin ||
          current.launch.server.backupRoot !== serverOptions.backupRoot)
      )
        throw new Error('网站已按其他参数运行，请先停止。');
      if (current.ready) return current.ready;
      return view(id, current);
    }
    clearTimeout(current?.timer);
    if (validation) serverOptions ??= current?.launch.server;
    const launch = prepareLaunch(home, id, validation, port, serverOptions);
    const { root } = launch;
    const state: Managed = {
      root,
      nonce: randomUUID(),
      status: 'starting',
      failures: current?.failures ?? 0,
      wanted: true,
      programId: launch.programId,
      launch: { validation, port: launch.port, probeToken, server: serverOptions },
    };
    managed.set(id, state);
    const child = launch.launch(state.nonce, probeToken);
    state.child = child;
    child.stdout!.on('data', (b) => log(id, b));
    child.stderr!.on('data', (b) => log(id, b));
    child.on('error', (e) => {
      log(id, String(e) + '\n');
      if (!child.pid) state.child = undefined;
    });
    child.on('exit', (code, signal) => {
      const restart = state.status === 'running' && state.wanted;
      state.child = undefined;
      state.status = state.wanted ? 'failed' : 'stopped';
      log(id, JSON.stringify({ event: 'exit', code, signal }) + '\n');
      if (restart) {
        state.failures++;
        if (state.failures < 5)
          state.timer = setTimeout(
            () => {
              if (!state.wanted || managed.get(id) !== state) return;
              void start(
                id,
                state.launch.validation,
                state.launch.port,
                state.launch.probeToken,
                state.launch.server,
              ).catch((e) => log(id, String(e) + '\n'));
            },
            Math.min(30000, 1000 * 2 ** state.failures),
          );
      }
    });
    state.ready = (async () => {
      const until = Date.now() + (validation ? 150000 : 60000);
      while (
        Date.now() < until &&
        state.child === child &&
        child.exitCode === null &&
        child.signalCode === null
      ) {
        try {
          const response = await fetch('http://127.0.0.1:' + launch.port + '/__health', {
            signal: AbortSignal.timeout(1000),
            headers: { Authorization: 'Bearer ' + readFileSync(join(root, 'cli-token'), 'utf8') },
          });
          const health = (await response.json()) as any;
          if (state.wanted && state.child === child && response.ok && health.nonce === state.nonce) {
            state.status = 'running';
            state.ready = undefined;
            const healthy = setTimeout(() => {
              state.failures = 0;
            }, 60000);
            healthy.unref();
            return view(id, state);
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 200));
      }
      state.wanted = false;
      state.ready = undefined;
      state.status = 'failed';
      if (child.connected) child.send({ type: 'weava-control', action: 'shutdown' });
      throw new Error('网站启动未通过就绪检查，请查看 site logs。');
    })();
    return state.ready;
  }
  async function stop(id: string, timeoutMs = 300000) {
    const state = managed.get(id);
    if (!state) return { id, status: 'stopped' };
    state.wanted = false;
    clearTimeout(state.timer);
    try {
      await control(state, 'drain', timeoutMs);
      const child = state.child;
      if (child) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('网站关闭未完成，请检查日志。')), 30000);
          child.once('exit', () => {
            clearTimeout(timer);
            resolve();
          });
          child.send({ type: 'weava-control', action: 'shutdown' });
        });
      }
    } catch (e) {
      state.wanted = true;
      if (!state.launch.validation) await control(state, 'resume', 1000, 'cancel-drain').catch(() => {});
      throw e;
    }
    state.status = 'stopped';
    return view(id, state);
  }

  async function resume(id: string, activate: boolean) {
    const state = managed.get(id);
    if (!state?.child || state.status !== 'running') throw new Error('网站未运行。');
    await control(state, activate ? 'resume' : 'initialize', 300000, activate ? 'activate' : undefined);
    if (activate) state.launch = { ...state.launch, validation: false, probeToken: undefined };
    return view(id, state);
  }
  async function restart(id: string, timeout?: number) {
    const prior = managed.get(id)?.launch;
    await stop(id, timeout);
    return start(id, false, prior?.port, undefined, prior?.server);
  }
  async function shutdown(timeout?: number) {
    closing = true;
    try {
      for (const id of managed.keys()) await stop(id, timeout);
    } catch (error) {
      closing = false;
      throw error;
    }
  }
  const status = () => [...managed].map(([id, s]) => view(id, s));
  return { start, stop, resume, restart, shutdown, status };
}
