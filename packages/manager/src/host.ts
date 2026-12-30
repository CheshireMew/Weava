import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { loadInstallation, atomic } from './state.ts';
import { listenHost, requestHost } from './host-protocol.ts';
import { createSiteSupervisor } from './site-supervisor.ts';
export { pipeName, requestHost } from './host-protocol.ts';
export type { ServerOptions } from './site-launch.ts';

export async function ensureHost(home: string, node: string, entry: string, autostart = true) {
  try {
    return await requestHost(home, 'status');
  } catch {}
  const child = spawn(
    node,
    [entry, '--installation', home, 'host', 'run', ...(autostart ? [] : ['--no-autostart'])],
    {
      cwd: home,
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      env: { ...process.env, WEAVA_INSTALLATION: home },
    },
  );
  child.unref();
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    try {
      return await requestHost(home, 'status');
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('托管进程未能启动，请运行 host run 查看原因。');
}
export async function serveHost(home: string, autostart = true) {
  const install = loadInstallation(home);
  mkdirSync(join(home, 'logs'), { recursive: true });
  if (!existsSync(join(home, 'control-token')))
    writeFileSync(join(home, 'control-token'), randomBytes(32).toString('hex'), {
      flag: 'wx',
      mode: 0o600,
    });
  function log(id: string, bytes: Buffer | string) {
    const file = join(home, 'logs', id + '.log');
    if (existsSync(file) && statSync(file).size > 8 * 1024 * 1024) {
      const tail = readFileSync(file).subarray(-4 * 1024 * 1024);
      writeFileSync(file, tail);
    }
    appendFileSync(file, bytes);
  }
  const sites = createSiteSupervisor(home, log);
  let stopping: Promise<void> | undefined;
  function shutdown(timeoutMs?: number) {
    stopping ??= sites.shutdown(timeoutMs).then(
      () => {
        server.close(() => process.exit(0));
        // Let the shutdown reply flush, but don't wait indefinitely for idle IPC clients.
        setTimeout(() => process.exit(0), 1000).unref();
      },
      (error) => {
        stopping = undefined;
        throw error;
      },
    );
    return stopping;
  }
  const server = await listenHost(home, async (action, args) => {
    switch (action) {
      case 'status':
        return { protocol: 2, pid: process.pid, sites: sites.status() };
      case 'start':
        return sites.start(args.id, args.validation === true, args.port, args.probeToken, args.server);
      case 'activate':
      case 'initialize':
        return sites.resume(args.id, action === 'activate');
      case 'stop':
        return sites.stop(args.id, args.timeoutMs);
      case 'restart':
        return sites.restart(args.id, args.timeoutMs);
      case 'shutdown':
        await shutdown(args.timeoutMs);
        return { stopped: true };
      default:
        throw new Error('未知托管操作：' + action);
    }
  });
  try {
    atomic(join(home, 'host.json'), {
      pid: process.pid,
      nonce: randomUUID(),
      startedAt: new Date().toISOString(),
    });
  } catch (error) {
    server.close();
    throw error;
  }
  const stopOnSignal = () => {
    void shutdown().catch((error) => console.error(error));
  };
  process.on('SIGINT', stopOnSignal);
  process.on('SIGTERM', stopOnSignal);
  for (const [id, site] of Object.entries(install.sites))
    if (autostart && site.autostart) void sites.autostart(id).catch((e) => log(id, String(e) + '\n'));
}
