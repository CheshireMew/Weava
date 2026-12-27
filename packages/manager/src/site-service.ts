import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { FeatureId } from '../../contracts/src/installation.ts';
import { ensureHost, requestHost, type ServerOptions } from './host.ts';
import { withUpgradeLock } from './upgrade-state.ts';
import { applyFeatures, restoreAdoption, settleRegistration, withLease } from './operations.ts';
import {
  assertSiteIdentity,
  atomic,
  descriptor,
  json,
  loadInstallation,
  programFor,
  selected,
  siteRoot,
} from './state.ts';
import { recoverProtected, needsOnlineRecovery } from './upgrade-recovery.ts';
import { checkService } from './service-check.ts';

export function pickSite(home: string, id: string, verifyFiles = true) {
  const install = loadInstallation(home),
    root = siteRoot(install, id);
  const siteId = descriptor(root).id;
  assertSiteIdentity(install, root, install.sites[id] ? id : siteId, true);
  return {
    install,
    root,
    id: descriptor(root).id,
    p: selected(install, root, verifyFiles),
  };
}
export type ManagedSite = ReturnType<typeof pickSite>;
export function ensureManager(home: string, autostart = true) {
  const install = loadInstallation(home);
  return ensureHost(home, install.node, join(home, 'manager/manager.mjs'), autostart);
}
export async function startSite(
  home: string,
  s: ManagedSite,
  foreground: boolean,
  port: number | undefined,
  announce: (result: any) => void,
  server?: ServerOptions,
) {
  await ensureManager(home, false);
  const result = await requestHost(home, 'start', { id: s.id, port, server });
  if (foreground) {
    announce(result);
    await new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>;
      let stopping = false;
      function finish(error?: unknown) {
        clearTimeout(timer);
        process.off('SIGINT', interrupt);
        if (error) reject(error);
        else resolve();
      }
      function interrupt() {
        stopping = true;
        clearTimeout(timer);
        void requestHost(home, 'stop', { id: s.id }).then(() => finish(), finish);
      }
      async function poll() {
        try {
          const status = await requestHost(home, 'status');
          if (stopping) return;
          const current = status.sites.find((r: any) => r.id === s.id);
          if (!current || current.status === 'stopped') return finish();
          if (current.status === 'failed')
            return finish(new Error('网站进程退出，请查看 site logs。'));
          timer = setTimeout(poll, 1000);
        } catch (error) {
          if (!stopping) finish(error);
        }
      }
      process.once('SIGINT', interrupt);
      timer = setTimeout(poll, 1000);
    });
  } else announce(result);
}

export async function changeSiteFeatures(home: string, s: ManagedSite, features: FeatureId[]) {
  return withUpgradeLock(s.root, async () => {
    const before = descriptor(s.root);
    const state = (await ensureManager(home, false)).sites.find((r: any) => r.id === s.id);
    const running = state && ['starting', 'running'].includes(state.status);
    const start = async () => {
      await requestHost(home, 'start', { id: s.id, port: state.port, server: state.server });
      await checkService(s.root, { homepage: true });
    };
    if (running) await stopConfirmed(home, s.id);
    try {
      await applyFeatures(home, s.root, s.p, features);
      if (running) await start();
    } catch (error) {
      try {
        if (running) await stopConfirmed(home, s.id);
        await withLease(home, s.root, s.p, async () => atomic(join(s.root, 'site.json'), before));
        if (running) await start();
      } catch (recovery) {
        throw new Error(String(error) + '；原功能恢复未通过验证。' + String(recovery));
      }
      throw error;
    }
    return { features };
  });
}

async function stopConfirmed(home: string, id: string) {
  const result = await requestHost(home, 'stop', { id });
  if (result.status !== 'stopped') throw new Error('未确认网站已停止。');
}

export async function recoverSite(home: string, id: string | undefined, restoreData = false) {
  const install = loadInstallation(home),
    root = siteRoot(install, id ?? 'demo');
  const path = join(root, '.weava-update.json');
  const current = existsSync(path) ? json(path) : null;
  const siteId =
    current?.id ??
    (existsSync(join(root, 'site.json')) ? json(join(root, 'site.json')).id : null) ??
    basename(root);
  if (existsSync(join(root, 'site.json')))
    assertSiteIdentity(install, root, id && install.sites[id] ? id : siteId);
  if (needsOnlineRecovery(root, current)) {
    await ensureManager(home, false);
    return recoverProtected(home, root, restoreData);
  }
  return withUpgradeLock(root, async () => {
    const journal = json(path);
    if (journal.status === 'rolled-back') return { recovered: false, point: null };
    if (journal.status === 'complete' && !restoreData)
      throw new Error('已完成升级；回退数据需要 --restore-data。');
    const p = programFor(install, journal.programId);
    await ensureManager(home, false);
    if (!restoreData && journal.status!=='restoring' && (journal.writesEnabled || (journal.status === 'selected' && !journal.id))) {
      await requestHost(home, 'start', { id: siteId, validation: true });
      await checkService(root, { homepage: true });
      await requestHost(home, 'activate', { id: siteId });
      settleRegistration(home, root, journal, true);
      atomic(path, {
        ...journal,
        status: 'complete',
        writesEnabled: true,
        recoveredAt: new Date().toISOString(),
      });
      return { recovered: true, point: null, dataPreserved: true };
    }
    await stopConfirmed(home, siteId);
    await withLease(home, root, p, async () => restoreAdoption(home, root, journal));
    return { recovered: true, point: journal.point };
  });
}
