import { WeavaError } from '@weava/contracts';
import { Site } from './site.ts';
import { withInstanceMaintenance } from './instance-access.ts';
import { prepareWordPressImport } from './wordpress-source-plan.ts';
import {
  checkWordPressTargets,
  stageWordPressAssets,
  commitWordPressImport,
} from './wordpress-source-commit.ts';
export { migrateWordPressViews } from './migrate-wordpress-views.ts';

export async function migrateWordPress(source: string, target: string, dryRun = false) {
  const plan = prepareWordPressImport(source, target);
  if (dryRun) return { ...plan.summary, dryRun: true };
  return withInstanceMaintenance(target, async () => {
    if (plan.summary.unresolved.length)
      throw new WeavaError('文章中有尚未处理的站内链接。', 400, plan.summary.unresolved);
    const site = new Site(target);
    try {
      const targets = checkWordPressTargets(site, plan);
      const archive = await stageWordPressAssets(site, plan);
      return commitWordPressImport(site, plan, targets, archive);
    } finally {
      site.close();
    }
  });
}
