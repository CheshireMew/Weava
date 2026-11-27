import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { requestHost } from './host.ts';
import { maintenance, proxyDirectory } from './proxy.ts';
import { atomic, descriptor, json, loadInstallation, programFor } from './state.ts';
import { restoreUpgradeData, startCheckedSite, verifyActivatedProxy } from './upgrade-service.ts';
import { hasEnteredActivation, hasStopped, withUpgradeLock, type UpgradeAttempt } from './upgrade-state.ts';
export async function failUpgrade(attempt: UpgradeAttempt, error: unknown): Promise<never> {
  const { home, root, id, candidate, prior, journalFile, preparationFile, wasRunning } = attempt.context;
  const { operation } = attempt;
  const { work, result } = attempt;

  attempt.failure = error;
  if (hasEnteredActivation(attempt)) {
    if (!attempt.marked) {
      maintenance(home, id, true, operation);
      attempt.marked = true;
    }
    atomic(journalFile, {
      ...json<any>(journalFile),
      status: 'activation-failed',
      writesEnabled: true,
      error: String(error),
    });
    atomic(preparationFile, {
      version: 1,
      operation,
      status: 'activation-failed',
      writesEnabled: true,
      work,
      prior,
      wasRunning,
      error: String(error),
    });
    throw new Error(
      String(error) +
      '；新版本可能已接收写入，当前数据已保留。请执行 site recover 检查并恢复服务。',
    );
  }
  let recovered = !hasStopped(attempt);
  if (hasStopped(attempt)) {
    try {
      if (!attempt.marked) {
        maintenance(home, id, true, operation);
        attempt.marked = true;
      }
      await requestHost(home, 'stop', { id });
      if (result)
        await restoreUpgradeData(home, root, candidate, result.point, journalFile, error);
      else if (
        existsSync(journalFile) &&
        json(journalFile).status !== 'rolled-back' &&
        json(journalFile).online?.operation === operation
      )
        throw new Error('迁移恢复尚未完成，请执行 site recover。');
      await startCheckedSite(home, root, id);
      recovered = true;
    } catch (recoveryError) {
      atomic(preparationFile, {
        version: 1,
        operation,
        status: 'recovery-required',
        work,
        error: String(error),
        recoveryError: String(recoveryError),
      });
      attempt.failure = new Error(
        String(error) + '；恢复未完成，维护响应已保留：' + String(recoveryError),
      );
      throw attempt.failure;
    }
  }
  if (attempt.marked && recovered) maintenance(home, id, false, operation);
  if (attempt.phase !== 'preflight')
    atomic(preparationFile, {
      version: 1,
      operation,
      status: hasStopped(attempt) ? 'rolled-back' : 'preflight-failed',
      work,
      error: String(error),
    });
  throw error;
}
export async function restoreOriginalStoppedState(attempt: UpgradeAttempt) {
  const { home, id, wasRunning, options } = attempt.context;
  if (!wasRunning && !hasEnteredActivation(attempt) && (options.check || attempt.phase !== 'complete')) {
    try { await requestHost(home, 'stop', { id }); }
    catch (error) { throw new Error((attempt.failure ? String(attempt.failure) + '；' : '') + '无法恢复网站原先的停止状态，请检查 host status：' + String(error)); }
  }
}
export async function recoverProtected(home: string, root: string, restoreData = false) {
  return withUpgradeLock(root, async () => {
    const file = join(root, '.weava-preparation.json'),
      prepared = json<any>(file),
      id = descriptor(root).id;
    const journalFile = join(root, '.weava-update.json'),
      journal = existsSync(journalFile) ? json<any>(journalFile) : null;
    if (journal?.writesEnabled && journal.status !== 'rolled-back' && !restoreData) {
      if (
        journal.status === 'complete' &&
        !['stopped', 'maintenance', 'activation-failed'].includes(prepared.status)
      )
        throw new Error('已完成升级；回退数据需要明确使用 --restore-data。');
      const operation = journal.online?.operation ?? prepared.operation;
      // The journal must remain pending until recovery has verified the real
      // service. Validation startup keeps a restarted instance behind maintenance
      // while allowing the existing upgrade journal to remain authoritative.
      await startCheckedSite(home, root, id, true);
      await requestHost(home, 'activate', { id });
      maintenance(home, id, false, operation);
      try {
        const origin = loadInstallation(home).sites[id]?.proxyOrigin,
          probe = journal.activationProbe;
        await verifyActivatedProxy(origin, probe ?? {});
        atomic(journalFile, {
          ...journal,
          status: 'complete',
          recoveredAt: new Date().toISOString(),
        });
        atomic(file, { ...prepared, status: 'complete', recoveredAt: new Date().toISOString() });
        return { recovered: true, point: null, dataPreserved: true };
      } catch (error) {
        maintenance(home, id, true, operation);
        throw error;
      }
    }
    const pendingPreparation = ['maintenance', 'stopped', 'recovery-required'].includes(
      prepared.status,
    );
    const pendingJournal = journal && !['complete', 'rolled-back'].includes(journal.status);
    const restore =
      !!journal?.point &&
      !!journal.online?.operation &&
      journal.status !== 'rolled-back' &&
      (restoreData ||
        pendingJournal ||
        (pendingPreparation && journal.online.operation === prepared.operation));
    if (restoreData && !restore)
      throw new Error('没有可回退的数据恢复点；未修改网站数据或运行状态。');
    if (!restoreData && !pendingPreparation && !pendingJournal) {
      if (journal?.status === 'complete' || prepared.status === 'complete')
        throw new Error('已完成升级；回退数据需要明确使用 --restore-data。');
      return { recovered: false, point: null };
    }
    if (pendingJournal && !restore)
      throw new Error('升级恢复记录不完整，未修改网站；请检查 .weava-update.json。');
    const operation = restore ? journal.online.operation : prepared.operation;
    const marker = join(proxyDirectory(home, id), 'active.json');
    if (existsSync(marker) && ![operation, prepared.operation].includes(json(marker).operation))
      throw new Error('维护标记不属于待恢复的升级，未修改网站。');
    await requestHost(home, 'stop', { id });
    // The committed migration journal remains authoritative even for old sites
    // whose preparation record was overwritten by an earlier --check.
    if (restore) {
      const p = programFor(loadInstallation(home), journal.programId);
      await restoreUpgradeData(home, root, p, journal.point, journalFile);
    }
    await startCheckedSite(home, root, id);
    if (existsSync(marker)) maintenance(home, id, false, json(marker).operation);
    atomic(file, {
      ...prepared,
      operation,
      status: 'rolled-back',
      recoveredAt: new Date().toISOString(),
    });
    return { recovered: true, point: restore ? journal.point : null };
  });
}
