import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { adoptSite, restoreCheckpoint } from './operations.ts';
import { loadInstallation, siteRoot, json, atomic } from './state.ts';
import { protectedUpgrade, type UpgradeOptions } from './upgrade.ts';
import { requestHost } from './host.ts';
import { checkService } from './service-check.ts';
import { ensureManager } from './site-service.ts';

export async function transitionSite(
  home: string,
  id: string | undefined,
  programId?: string,
  adoptPath?: string,
  buildId?: string,
  options: UpgradeOptions = {},
  defaultSite?: string,
) {
  const install = loadInstallation(home),
    root = adoptPath ? resolve(adoptPath) : siteRoot(install, id ?? defaultSite ?? 'demo');
  const chosenId =
    id ??
    (existsSync(join(root, 'site.json')) ? json(join(root, 'site.json')).id : undefined) ??
    basename(root);
  if (install.sites[chosenId] && json(join(root, 'site.json')).version === 2) {
    await ensureManager(home);
    return protectedUpgrade(home, root, chosenId, programId, buildId, options);
  }
  let wasRunning = false;
  try {
    const state = await requestHost(home, 'status');
    wasRunning = state.sites.some((s: any) => s.id === chosenId && s.status === 'running');
    if (wasRunning) await requestHost(home, 'stop', { id: chosenId });
  } catch (e: any) {
    if (wasRunning) throw e;
  }
  let result: Awaited<ReturnType<typeof adoptSite>> | undefined;
  try {
    result = await adoptSite(home, root, chosenId, programId, buildId);
    await ensureManager(home);
    await requestHost(home, 'start', { id: chosenId, validation: true });
    await checkService(root, { homepage: true });
    await requestHost(home, 'activate', { id: chosenId });
    const journal = json(join(root, '.weava-update.json'));
    atomic(join(root, '.weava-update.json'), {
      ...journal,
      status: 'complete',
      completedAt: new Date().toISOString(),
    });
    return { ...result, verified: true };
  } catch (e) {
    await requestHost(home, 'stop', { id: chosenId }).catch(() => {});
    if (result) {
      restoreCheckpoint(result.point, root);
      const journal = json(join(root, '.weava-update.json'));
      atomic(join(root, '.weava-update.json'), {
        ...journal,
        status: 'rolled-back',
        error: String(e),
      });
    }
    if (wasRunning) await requestHost(home, 'start', { id: chosenId }).catch(() => {});
    throw e;
  }
}
