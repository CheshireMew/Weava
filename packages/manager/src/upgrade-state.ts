import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { requestHost } from './host.ts';
import { adoptSite } from './operations.ts';
import { proxyDirectory } from './proxy.ts';
import { checkService } from './service-check.ts';
import { assertSiteIdentity, deployment, descriptor, hash, inside, json, loadInstallation, programFor, type Program } from './state.ts';

export interface UpgradeOptions {
  check?: boolean;
  acceptSeo?: string;
  refreshExtensions?: string[];
}
/** Runtime/CLI maintenance changes do not require crawling unchanged public render code. */
export function publicProgramFingerprint(program: { manifest: any }) {
  return hash([program.manifest.schemaVersion, program.manifest.files
    .filter((file: any) => file.path.startsWith('web/') || /^runtime\/site-(?:entry|build|public)\.mjs$/.test(file.path))
    .sort((a: any, b: any) => a.path.localeCompare(b.path))]);
}
export async function withUpgradeLock<T>(root: string, action: () => Promise<T>) {
  const lock = new DatabaseSync(root + '.upgrade-access.sqlite');
  try {
    lock.exec('PRAGMA busy_timeout=1000; BEGIN IMMEDIATE');
  } catch (error) {
    lock.close();
    throw new Error('网站已有升级或 SEO 检查正在执行。');
  }
  try {
    return await action();
  } finally {
    lock.exec('ROLLBACK');
    lock.close();
  }
}

export async function prepareUpgradeContext(home: string, root: string, id: string, programId: string | undefined, buildId: string | undefined, options: UpgradeOptions) {
  const installation = loadInstallation(home),
    config = descriptor(root),
    candidate = programFor(installation, programId),
    prior = deployment(root);
  assertSiteIdentity(installation, root, id, true);
  const routing = installation.sites[id], routes = routing?.staticRoutes ?? [];
  if (routes.length && !routing?.proxyOrigin) throw new Error('静态目录映射需要登记实际反向代理入口。');
  const routingHash = hash([routing?.proxyOrigin ?? null, routes]);
  const assertRouting = () => { const updated = loadInstallation(home); assertSiteIdentity(updated, root, id, true); assertBuild(); const current = updated.sites[id]; if (hash([current?.proxyOrigin ?? null, current?.staticRoutes ?? []]) !== routingHash) throw new Error('部署入口或静态目录映射已变化，请重新预检。'); };
  if (candidate.manifest.upgradeProtocol !== 2)
    throw new Error('候选程序不支持匿名 SEO 升级检查，请准备包含 upgradeProtocol 2 的新版程序。');
  buildId ??= prior.siteBuildId;
  let buildHash: string | undefined;
  if (buildId) {
    if (!/^[\w-]+$/.test(buildId)) throw new Error('网站构建编号无效。');
    const file = inside(join(root, 'site-builds'), buildId + '/site-build.json'),
      build = json(file);
    if (build.programId !== candidate.manifest.id)
      throw new Error('请先为目标程序准备配套网站构建。');
    buildHash = hash(readFileSync(file));
  }
  const sameBuild = prior.siteBuildId === buildId && prior.siteBuildHash === buildHash;
  if (buildId && prior.siteBuildId === buildId && !sameBuild)
    throw new Error('已选网站构建清单发生变化，请创建新构建后再升级。');
  function assertBuild() {
    if (buildId && hash(readFileSync(inside(join(root,'site-builds'),buildId+'/site-build.json'))) !== buildHash)
      throw new Error('演练后网站构建发生变化，请重新检查。');
  }
  const journalFile = join(root, '.weava-update.json'),
    preparationFile = join(root, '.weava-preparation.json');
  if (existsSync(journalFile) && !['complete', 'rolled-back'].includes(json(journalFile).status))
    throw new Error('上一次升级尚未完成，请先执行 site recover。');
  if (existsSync(join(proxyDirectory(home, id), 'active.json')))
    throw new Error('网站有未解除的维护状态，请先执行 site recover。');
  const hostStatus = await requestHost(home, 'status');
  if (hostStatus.protocol !== 2)
    throw new Error('请先重启已更新的托管入口，再执行具备 SEO 检查的升级。');
  const live = hostStatus.sites.find((s:any) => s.id === id && ['running', 'starting'].includes(s.status));
  if (live?.port) config.port = live.port;
  const launch = { port: config.port, server: live?.server };
  const wasRunning = hostStatus.sites.some(
    (s: any) => s.id === id && ['running', 'starting'].includes(s.status),
  );
  const extensionIds = [...new Set(options.refreshExtensions ?? [])].sort();
  if (!options.check && !extensionIds.length && wasRunning && prior.programId === candidate.manifest.id &&
    prior.manifestHash === candidate.manifestHash && sameBuild &&
    hostStatus.sites.some((s: any) => s.id === id && s.status === 'running' && s.programId === candidate.manifest.id)) {
    await checkService(root, { homepage: true, agent: 'WeavaUpgradeCheck' });
    return {
      unchanged: true, verified: true, programId: candidate.manifest.id, oldSiteStopped: false,
      timings: { preparationMs: 0, maintenanceMs: 0 }
    } as const;
  }

  return { home, root, id, options, installation, config, candidate, prior, routing, routes, routingHash, assertRouting, buildId, buildHash, journalFile, preparationFile, wasRunning, launch, sameBuild, extensionIds };
}
export type UpgradeContext = Extract<Awaited<ReturnType<typeof prepareUpgradeContext>>, { candidate: Program }>;
export type UpgradePhase = 'preflight' | 'maintenance' | 'stopped' | 'migrated' | 'validating' | 'activating' | 'complete';
const phases: UpgradePhase[] = ['preflight', 'maintenance', 'stopped', 'migrated', 'validating', 'activating', 'complete'];
export interface UpgradeAttempt {
  context: UpgradeContext; operation: string; started: number; phase: UpgradePhase; marked: boolean; work?: string;
  result?: Awaited<ReturnType<typeof adoptSite>>; maintenanceStarted: number; failure?: unknown;
}
export function createUpgradeAttempt(context: UpgradeContext): UpgradeAttempt { return { context, operation: randomUUID(), started: Date.now(), phase: 'preflight', marked: false, maintenanceStarted: 0 }; }
export function hasStopped(attempt: UpgradeAttempt) { return phases.indexOf(attempt.phase) >= phases.indexOf('stopped'); }
export function hasEnteredActivation(attempt: UpgradeAttempt) { return phases.indexOf(attempt.phase) >= phases.indexOf('activating'); }
