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
  stopping?: boolean;
  launch: { validation: boolean; port?: number; server?: ServerOptions; probeToken?: string };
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
    const cleanup = () => {
      clearTimeout(timer);
      child.off('message', receive);
      child.off('exit', exited);
    };
    const exited = () => {
      cleanup();
      if (action === 'drain') resolve(undefined);
      else reject(new Error('网站进程已退出。'));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('网站仍有任务或请求运行，已取消本次停止。'));
    }, timeoutMs + 1000);
    const receive = (message: any) => {
      if (message?.controlId !== id) return;
      cleanup();
      message.error ? reject(new Error(message.error)) : resolve(message.value);
    };
    child.on('message', receive);
    child.once('exit', exited);
    child.send({ type: 'weava-control', controlId: id, action, timeoutMs, intent }, (error) => {
      if (error) {
        cleanup();
        reject(error);
      }
    });
  });
}

export function createSiteSupervisor(
  home: string,
  log: (id: string, bytes: Buffer | string) => void,
) {
  const managed = new Map<string, Managed>();
  let closing = false;
  function retry(id: string, state: Managed, interrupted = false) {
    if (!state.wanted || state.stopping || managed.get(id) !== state || state.timer) return;
    if (!interrupted) state.failures++;
    if (state.failures >= 5) {
      state.wanted = false;
      log(id, '网站连续启动失败，已停止自动重试。\n');
      return;
    }
    state.timer = setTimeout(
      () => {
        state.timer = undefined;
        if (!state.wanted || state.stopping || managed.get(id) !== state) return;
        const { validation, port, probeToken, server } = state.launch;
        void start(id, validation, port, probeToken, server, true).catch((e) =>
          log(id, String(e) + '\n'),
        );
      },
      interrupted && !state.failures ? 0 : 1000 * 2 ** state.failures,
    );
  }
  async function start(
    id: string,
    validation = false,
    port?: number,
    probeToken?: string,
    serverOptions?: ServerOptions,
    automatic = false,
  ) {
    if (closing) throw new Error('托管进程正在关闭。');
    const current = managed.get(id);
    if (current?.stopping) throw new Error('网站正在停止。');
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
    const state: Managed = {
      nonce: randomUUID(),
      status: 'starting',
      failures: automatic ? (current?.failures ?? 0) : 0,
      wanted: true,
      launch: { validation, port, probeToken, server: serverOptions },
    };
    managed.set(id, state);
    let launch: ReturnType<typeof prepareLaunch>, child: ChildProcess;
    try {
      launch = prepareLaunch(home, id, validation, port, serverOptions);
      state.programId = launch.programId;
      state.launch.port = launch.port;
      child = launch.launch(state.nonce, probeToken);
    } catch (error) {
      state.status = 'failed';
      state.wanted = automatic;
      if (automatic) retry(id, state);
      throw error;
    }
    const { root } = launch;
    state.child = child;
    child.stdout!.on('data', (b) => log(id, b));
    child.stderr!.on('data', (b) => log(id, b));
    const exited = () => {
      if (state.child !== child) return;
      const restart = state.status === 'running' || automatic;
      state.child = undefined;
      state.status = state.wanted ? 'failed' : 'stopped';
      if (restart) retry(id, state);
      else state.wanted = false;
    };
    child.on('error', (e) => {
      log(id, String(e) + '\n');
      if (!child.pid) exited();
    });
    child.once('exit', (code, signal) => {
      log(id, JSON.stringify({ event: 'exit', code, signal }) + '\n');
      exited();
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
          if (
            state.wanted &&
            state.child === child &&
            response.ok &&
            health.nonce === state.nonce
          ) {
            state.status = 'running';
            state.ready = undefined;
            const healthy = setTimeout(() => {
              state.failures = 0;
            }, 60000);
            healthy.unref();
            child.once('exit', () => clearTimeout(healthy));
            return view(id, state);
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 200));
      }
      if (!automatic) state.wanted = false;
      state.ready = undefined;
      if (state.status !== 'stopped') state.status = 'failed';
      if (state.child === child && !state.stopping) {
        if (child.connected) child.send({ type: 'weava-control', action: 'shutdown' });
        const deadline = setTimeout(() => {
          if (state.child === child) child.kill('SIGKILL');
        }, 30000);
        deadline.unref();
        child.once('exit', () => clearTimeout(deadline));
      }
      throw new Error('网站启动未通过就绪检查，请查看 site logs。');
    })();
    return state.ready;
  }
  async function terminate(state: Managed) {
    const child = state.child;
    if (!child) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('网站关闭未完成，请检查日志。')), 30000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.send({ type: 'weava-control', action: 'shutdown' }, (error) => {
        if (error) {
          clearTimeout(timer);
          reject(error);
        }
      });
    });
  }
  async function stopGroup(group: [string, Managed][], timeoutMs = 300000) {
    if (group.some(([, s]) => s.stopping)) throw new Error('网站正在停止。');
    for (const [, state] of group) {
      state.stopping = true;
      clearTimeout(state.timer);
      state.timer = undefined;
    }
    // Wait for every reply before resuming anyone. A late drain must not
    // leave a site paused after another site has refused the same shutdown.
    async function phase(action: (state: Managed) => Promise<unknown>) {
      const results = await Promise.allSettled(group.map(([, s]) => action(s)));
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
    }
    try {
      await phase((s) => control(s, 'drain', timeoutMs));
      await phase(terminate);
      for (const [, state] of group) {
        state.wanted = false;
        state.status = 'stopped';
      }
    } catch (error) {
      await phase(async (state) => {
        if (!state.launch.validation && state.child)
          await control(state, 'resume', 1000, 'cancel-drain');
      }).catch((cause) => {
        throw new AggregateError([error, cause], String(error) + '；恢复网站失败：' + cause);
      });
      throw error;
    } finally {
      for (const [id, state] of group) {
        state.stopping = false;
        // Resume a suspended retry, or restart a site that already exited
        // while another site's shutdown failed.
        if (state.wanted && !state.child) retry(id, state, true);
      }
    }
  }
  async function stop(id: string, timeoutMs?: number) {
    if (closing) throw new Error('托管进程正在关闭。');
    const state = managed.get(id);
    if (!state) return { id, status: 'stopped' };
    await stopGroup([[id, state]], timeoutMs);
    return view(id, state);
  }

  async function resume(id: string, activate: boolean) {
    const state = managed.get(id);
    if (closing || state?.stopping) throw new Error('网站正在停止。');
    if (!state?.child || state.status !== 'running') throw new Error('网站未运行。');
    await control(
      state,
      activate ? 'resume' : 'initialize',
      300000,
      activate ? 'activate' : undefined,
    );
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
      await stopGroup([...managed], timeout);
    } catch (error) {
      closing = false;
      throw error;
    }
  }
  const status = () => [...managed].map(([id, s]) => view(id, s));
  const autostart = (id: string) => start(id, false, undefined, undefined, undefined, true);
  return { start, autostart, stop, resume, restart, shutdown, status };
}
