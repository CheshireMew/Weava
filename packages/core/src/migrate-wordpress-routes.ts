import { readFileSync } from 'node:fs';
import { WeavaError } from '@weava/contracts';
import { Site } from './site.ts';
import { withInstanceMaintenance } from './instance-access.ts';
import { wordpressRoutesSchema } from './wordpress-routes-schema.ts';
import { prepareWordPressRoutes } from './wordpress-routes-plan.ts';
import { commitWordPressRoutes } from './wordpress-routes-commit.ts';
export { wordpressRoutesSchema } from './wordpress-routes-schema.ts';

/** Supplements WordPress imports without replacing content the owner has edited. */
export async function migrateWordPressRoutes(input: string, target: string, dryRun = false) {
  const snapshot = wordpressRoutesSchema.parse(
    JSON.parse(readFileSync(input, 'utf8').replace(/^\uFEFF/, '')),
  );
  return withInstanceMaintenance(target, async () => {
    const site = new Site(target);
    try {
      const plan = prepareWordPressRoutes(site, snapshot, target, dryRun);
      if (dryRun) return plan.summary;
      if (plan.summary.conflicts.length)
        throw new WeavaError('目标内容存在修改，未覆盖。', 409, plan.summary.conflicts);
      return await commitWordPressRoutes(site, plan, input, target);
    } finally {
      site.close();
    }
  });
}
