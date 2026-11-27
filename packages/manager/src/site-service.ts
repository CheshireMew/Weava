import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { FeatureId } from '../../contracts/src/installation.ts';
import { ensureHost, requestHost } from './host.ts';
import { applyFeatures, restoreCheckpoint } from './operations.ts';
import {
  atomic,
  descriptor,
  json,
  loadInstallation,
  programFor,
  selected,
  siteRoot,
} from './state.ts';
import { recoverProtected } from './upgrade-recovery.ts';
import { checkService } from './service-check.ts';

export function pickSite(home: string, id: string, verifyFiles = true) {
  const install = loadInstallation(home),
    root = siteRoot(install, id);
  return {
    install,
    root,
    id: descriptor(root).id,
    p: selected(install, root, verifyFiles),
  };
}
export type ManagedSite = ReturnType<typeof pickSite>;
export function ensureManager(home: string) {
  const install = loadInstallation(home);
  return ensureHost(home, install.node, join(home, 'manager/manager.mjs'));
}
export async function startSite(
  home: string,
  s: ManagedSite,
  foreground: boolean,
  port: number | undefined,
  announce: (result: any) => void,
) {
  await ensureManager(home);
  const result = await requestHost(home, 'start', { id: s.id, port });
  if (foreground) {
    announce(result);
    process.once('SIGINT', () => {
      void requestHost(home, 'stop', { id: s.id }).finally(() => process.exit(0));
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setInterval(() => {
        void requestHost(home, 'status')
          .then((status) => {
            const r = status.sites.find((r: any) => r.id === s.id);
            if (!r || ['stopped', 'failed'].includes(r.status)) {
              clearInterval(timer);
              r?.status === 'failed'
                ? reject(new Error('网站进程退出，请查看 site logs。'))
                : resolve();
            }
          })
          .catch(reject);
      }, 1000);
    });
  } else announce(result);
}

export async function changeSiteFeatures(home: string, s: ManagedSite, features: FeatureId[]) {
  let running = false;
  try {
    running = (await requestHost(home, 'status')).sites.some(
      (r: any) => r.id === s.id && r.status === 'running',
    );
    if (running) await requestHost(home, 'stop', { id: s.id });
  } catch (e) {
    if (running) throw e;
  }
  const before = descriptor(s.root);
  try {
    await applyFeatures(home, s.root, s.p, features);
    if (running) {
      await requestHost(home, 'start', { id: s.id });
      await checkService(s.root, { homepage: true });
    }
  } catch (e) {
    atomic(join(s.root, 'site.json'), before);
    if (running) await requestHost(home, 'start', { id: s.id }).catch(() => {});
    throw e;
  }
  return { features };
}

export async function recoverSite(home: string, id: string | undefined, restoreData = false) {
  const i = loadInstallation(home),
    r = siteRoot(i, id ?? 'demo');
  if (existsSync(join(r, '.weava-preparation.json'))) {
    return recoverProtected(home, r, restoreData);
  }
  const install = loadInstallation(home),
    root = siteRoot(install, id ?? 'demo'),
    path = join(root, '.weava-update.json'),
    journal = json(path),
    siteId = json(join(root, 'site.json')).id ?? basename(root);
  const s = { install, root, id: siteId };
  if (journal.status === 'complete' && !restoreData)
    throw new Error('已完成升级；回退数据需要 --restore-data。');
  await requestHost(home, 'stop', { id: s.id }).catch(() => {});
  const p = programFor(install, journal.programId);
  await (
    await import('./operations.ts')
  ).withLease(home, s.root, p, async () => {
    restoreCheckpoint(journal.point, s.root);
    atomic(path, { ...journal, status: 'rolled-back' });
  });
  return { recovered: true, point: journal.point };
}
