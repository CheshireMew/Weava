import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { requestHost } from './host.ts';
import { maintenance, proxyDirectory } from './proxy.ts';
import { atomic, canonical, json, loadInstallation, programFor } from './state.ts';
import { restoreUpgradeData, startCheckedSite, verifyActivatedProxy } from './upgrade-service.ts';
import { hasEnteredActivation, hasStopped, withUpgradeLock, type UpgradeAttempt } from './upgrade-state.ts';
const pendingPreparations=new Set(['maintenance','stopped','recovery-required']);

/** An interrupted online preparation owns recovery even before a migration
 * journal has been written. A completed adoption may still be on disk. */
export function needsOnlineRecovery(root:string,record:any) {
  const file=join(root,'.weava-preparation.json');
  if(!existsSync(file))return false;
  if(!record?.adoption||record.online)return true;
  return ['complete','rolled-back'].includes(record.status) && pendingPreparations.has(json(file).status);
}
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
      wasRunning, launch: attempt.context.launch,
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
      await startCheckedSite(home, root, id, false, attempt.context.launch);
      recovered = true;
    } catch (recoveryError) {
      atomic(preparationFile, {
        version: 1,
        operation,
        id, status: 'recovery-required',
        wasRunning, launch: attempt.context.launch, work,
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
  if (!wasRunning && !options.check && !hasEnteredActivation(attempt) && attempt.phase !== 'complete') {
    try { await requestHost(home, 'stop', { id }); }
    catch (error) { throw new Error((attempt.failure ? String(attempt.failure) + '；' : '') + '无法恢复网站原先的停止状态，请检查 host status：' + String(error)); }
  }
}
export async function recoverProtected(home: string, root: string, restoreData = false) {
  return withUpgradeLock(root, async () => {
    const file = join(root, '.weava-preparation.json');
    const prepared = json<any>(file);
    const journalFile = join(root, '.weava-update.json');
    const record = existsSync(journalFile) ? json<any>(journalFile) : null;
    // The descriptor and program selection are themselves being restored.
    const target = canonical(root);
    const registrations = Object.entries(loadInstallation(home).sites).filter(([,site])=>canonical(site.root)===target);
    if(registrations.length!==1) throw new Error('无法从登记目录确定待恢复的网站。');
    const id=registrations[0][0];
    if((record?.id && record.id!==id) || (record?.root && canonical(record.root)!==target) ||
       (prepared.id && prepared.id!==id)) throw new Error('升级记录与登记网站不一致。');
    const pendingPreparation = pendingPreparations.has(prepared.status);
    const differentOperation=record && record.online?.operation!==prepared.operation;
    // A newer preparation can stop before it has created a checkpoint. Never
    // borrow the completed migration or activation marker of an older operation.
    const superseded=pendingPreparation && differentOperation && ['complete','rolled-back'].includes(record.status);
    const journal=superseded?null:record;
    const marker=join(proxyDirectory(home,id),'active.json');
    const owner=journal?.online?.operation??prepared.operation;
    if(existsSync(marker)&&json(marker).operation!==owner)throw new Error('维护标记不属于待恢复的升级，未修改网站。');
    if (journal?.writesEnabled && journal.status!=='restoring' && journal.status !== 'rolled-back' && !restoreData) {
      if (
        journal.status === 'complete' &&
        !['stopped', 'maintenance', 'activation-failed'].includes(prepared.status)
      )
        throw new Error('已完成升级；回退数据需要明确使用 --restore-data。');
      const operation = journal.online?.operation ?? prepared.operation;
      // The journal must remain pending until recovery has verified the real
      // service. Validation startup keeps a restarted instance behind maintenance
      // while allowing the existing upgrade journal to remain authoritative.
      await startCheckedSite(home, root, id, true, journal.launch ?? prepared.launch);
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
    if(restore){
      maintenance(home,id,true,operation);
      atomic(file,{...prepared,id,operation,status:'recovery-required'});
    }
    await requestHost(home, 'stop', { id });
    // The committed migration journal remains authoritative even for old sites
    // whose preparation record was overwritten by an earlier --check.
    if (restore) {
      const p = programFor(loadInstallation(home), journal.programId);
      await restoreUpgradeData(home, root, p, journal.point, journalFile);
    }
    if(prepared.wasRunning!==false)await startCheckedSite(home, root, id, false, journal?.launch ?? prepared.launch);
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
