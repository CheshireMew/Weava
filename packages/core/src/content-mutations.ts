import type { Site } from './site.ts';
import type { ExtensionManager } from './extension-manager.ts';
import { schedulePublication } from './schedules.ts';
import { savePublicationPlan } from './publication-plans.ts';
import { type EntryDeletionSite, deleteContent } from './entry-actions.ts';
import { type PublicationSite, readPublicationCandidate } from './publication.ts';
import { WeavaError } from '@weava/contracts';
type MutationSite = PublicationSite & EntryDeletionSite & Pick<Site, 'jobStore' | 'withdrawalOptions'>;
export async function executeContentMutation(
  site: MutationSite,
  manager: Pick<ExtensionManager, 'validateRelease'> | undefined,
  operation: string,
  payload: any,
  jobId: string,
) {
  const commit: import('./job-receipts.ts').CommitWrite = (action) =>
    site.jobStore.commitResult(jobId, action);
  if (operation === 'schedule-create')
    return schedulePublication(site, payload.id, payload.revision, payload.dueAt, Date.now(), commit);
  if (operation === 'plan-save')
    return savePublicationPlan(site, payload.value, payload.revision ?? null, Date.now(), commit);
  if (operation === 'withdraw' || operation === 'entry-delete') {
    const options = site.withdrawalOptions(payload.id, payload.revision);
    if (options) await manager!.validateRelease(readPublicationCandidate(site, options).release);
    site.jobStore.assertTask();
    return commit(() =>
      operation === 'entry-delete'
        ? deleteContent(site, payload.id, payload.revision, options)
        : site.withdraw(payload.id, payload.revision, !!payload.archive, options),
    );
  }
  throw new WeavaError('未知内容操作：' + operation);
}
