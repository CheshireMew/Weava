import { requestHost } from './host.ts';
import { activateUpgrade, enterUpgradeMaintenance, migrateUpgrade, validateUpgrade } from './upgrade-activation.ts';
import { prepareUpgrade } from './upgrade-preflight.ts';
import { failUpgrade, restoreOriginalStoppedState } from './upgrade-recovery.ts';
import { createUpgradeAttempt, prepareUpgradeContext, withUpgradeLock, type UpgradeOptions } from './upgrade-state.ts';
export { recoverProtected } from './upgrade-recovery.ts';
export { publicProgramFingerprint, withUpgradeLock } from './upgrade-state.ts';
export type { UpgradeOptions } from './upgrade-state.ts';
export type UpgradeResult = (Awaited<ReturnType<typeof activateUpgrade>> |
  Extract<Awaited<ReturnType<typeof prepareUpgradeContext>>, { unchanged: true }> |
{ checked: true; passed: boolean; accepted: boolean; report: string; approval: string; oldSiteStopped: false }) & { report?: string; approval?: string };
/** Each phase owns its work; the attempt records progress for failure recovery. */
export async function protectedUpgrade(home: string, root: string, id: string, programId: string | undefined, buildId: string | undefined, options: UpgradeOptions = {}): Promise<UpgradeResult> {
  return withUpgradeLock(root, async () => {
    const context = await prepareUpgradeContext(home, root, id, programId, buildId, options);
    if (context.unchanged === true) return context;
    const attempt = createUpgradeAttempt(context);
    try {
      if (!context.wasRunning && !options.check) await requestHost(home, 'start', { id });
      const preparation = await prepareUpgrade(attempt);
      if (options.check) return { checked: true, passed: preparation.report.passed, accepted: !preparation.report.passed, report: preparation.reportFile, approval: preparation.approval, oldSiteStopped: false };
      const probe = await enterUpgradeMaintenance(attempt, preparation);
      await migrateUpgrade(attempt, preparation);
      const validation = await validateUpgrade(attempt, preparation, probe);
      return await activateUpgrade(attempt, preparation, validation);
    } catch (error) { return await failUpgrade(attempt, error); }
    finally { await restoreOriginalStoppedState(attempt); }
  });
}
