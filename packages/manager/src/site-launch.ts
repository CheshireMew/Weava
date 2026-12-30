import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadInstallation, selected, descriptor, inspect, json, rememberVerification } from './state.ts';
import { processAlive } from '../../runtime-common/src/process-owner.ts';
export interface ServerOptions {
  origin: string;
  backupRoot: string;
}
function serverEnvironment(server?: ServerOptions) {
  if (!server) return {};
  if (
    new URL(server.origin).protocol !== 'https:' ||
    new URL(server.origin).origin !== server.origin ||
    !server.backupRoot
  )
    throw new Error('服务器启动需要 HTTPS 网站地址和备份目录。');
  return {
    WEAVA_TRUST_PROXY: '1',
    WEAVA_TRUSTED_PROXIES: '127.0.0.1,::1',
    WEAVA_REQUIRE_HTTPS: '1',
    WEAVA_BACKUP_ROOT: server.backupRoot,
    WEAVA_PUBLIC_ORIGIN: server.origin,
  };
}

export function prepareLaunch(
  home: string,
  id: string,
  validation: boolean,
  port?: number,
  serverOptions?: ServerOptions,
) {
  const env = serverEnvironment(serverOptions);
  const config = loadInstallation(home),
    registered = config.sites[id];
  if (!registered) throw new Error('网站未登记：' + id);
  const root = registered.root;
  const journal = join(root, '.weava-update.json');
  const phase = existsSync(journal) ? json(journal).status : null;
  if (phase === 'restoring' || (phase && !['complete', 'rolled-back'].includes(phase) && !validation))
    throw new Error('网站更新尚未完成，请执行 site recover。');
  const site = { ...descriptor(root) },
    program = selected(config, root),
    database = inspect(root);
  if (port !== undefined) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('端口无效。');
    site.port = port;
  }
  if (database.schemaVersion !== program.manifest.schemaVersion)
    throw new Error('网站数据库与所选程序不兼容，请执行 site update。');
  const oldRuntime = existsSync(join(root, 'runtime.json')) ? json(join(root, 'runtime.json')) : null;
  if (oldRuntime?.status !== 'stopped' && oldRuntime?.pid && processAlive(oldRuntime.pid, oldRuntime.startedAt))
    throw new Error('站点已有未受本托管器管理的进程，拒绝重复启动。');
  if (program.dependencyStamp !== config.programs[program.manifest.id].dependencyStamp)
    rememberVerification(home, program);
  return {
    root,
    programId: program.manifest.id,
    port: site.port,
    launch(nonce: string, probeToken?: string) {
      return spawn(config.node, [join(program.root, 'web/server/entry.mjs')], {
        cwd: program.root,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        env: {
          ...process.env,
          WEAVA_TRUST_PROXY: '0',
          WEAVA_REQUIRE_HTTPS: '0',
          WEAVA_BACKUP_ROOT: config.backupRoot,
          WEAVA_PUBLIC_ORIGIN: '',
          ...site.environment,
          ...env,
          WEAVA_VALIDATION: validation ? '1' : '0',
          WEAVA_UPGRADE_PROBE: validation ? (probeToken ?? '') : '',
          WEAVA_SITE: root,
          WEAVA_SITE_ID: id,
          WEAVA_PROGRAM_ID: program.manifest.id,
          WEAVA_INSTALLATION: home,
          WEAVA_PROGRAM_ROOT: program.root,
          WEAVA_FRAMEWORK: program.root,
          WEAVA_ADMIN_DIST: join(program.root, 'admin'),
          WEAVA_WORKER: join(program.root, 'runtime/worker.mjs'),
          WEAVA_SOURCE_WORKER: '0',
          WEAVA_DATABASE_MODE: 'open',
          WEAVA_RUN_NONCE: nonce,
          HOST: '127.0.0.1',
          PORT: String(site.port),
          NODE_ENV: 'production',
        },
      });
    },
  };
}
