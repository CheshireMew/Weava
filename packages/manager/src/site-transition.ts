import { basename, join, resolve } from 'node:path';
import { adoptSite, restoreAdoption, settleRegistration, withLease } from './operations.ts';
import {
  assertSiteIdentity,
  programFor,
  loadInstallation,
  siteRoot,
  json,
  atomic,
} from './state.ts';
import { protectedUpgrade, type UpgradeOptions } from './upgrade.ts';
import { withUpgradeLock } from './upgrade-state.ts';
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
  const site = json(join(root, 'site.json'));
  const selector = id ?? defaultSite ?? 'demo';
  const chosenId =
    (adoptPath ? id : install.sites[selector] ? selector : undefined) ?? site.id ?? basename(root);
  assertSiteIdentity(install, root, chosenId, !adoptPath || !!options.check);
  if (install.sites[chosenId] && site.version === 2) {
    await ensureManager(home, false);
    return protectedUpgrade(home, root, chosenId, programId, buildId, options);
  }
  return withUpgradeLock(root, async () => {
    assertSiteIdentity(loadInstallation(home), root, chosenId);
    const status = await ensureManager(home, false);
    if (
      status.sites.some((s: any) => s.id === chosenId && ['running', 'starting'].includes(s.status))
    )
      throw new Error('接管前请先停止旧网站。');
    const result = await adoptSite(home, root, chosenId, programId, buildId);
    const path = join(root, '.weava-update.json');
    const journal = json(path);
    try {
      await requestHost(home, 'start', { id: chosenId, validation: true });
      await requestHost(home, 'initialize', { id: chosenId });
      await checkService(root, { homepage: true });
      atomic(path, { ...journal, status: 'activating', writesEnabled: true });
    } catch (error) {
      try {
        const stopped = await requestHost(home, 'stop', { id: chosenId });
        if (stopped.status !== 'stopped') throw new Error('未确认网站已停止。');
        await withLease(home, root, programFor(install, result.programId), async () =>
          restoreAdoption(home, root, journal, error),
        );
      } catch (recovery) {
        throw new Error(
          String(error) + '；接管恢复尚未完成，请执行 site recover。' + String(recovery),
        );
      }
      throw error;
    }
    // Activation can accept writes before its acknowledgement reaches the caller.
    try {
      await requestHost(home, 'activate', { id: chosenId });
      settleRegistration(home, root, journal, true);
      atomic(path, {
        ...journal,
        status: 'complete',
        writesEnabled: true,
        completedAt: new Date().toISOString(),
      });
    } catch (error) {
      throw new Error(String(error) + '；网站可能已接收写入，已保留数据，请执行 site recover。');
    }
    return { ...result, verified: true };
  });
}
