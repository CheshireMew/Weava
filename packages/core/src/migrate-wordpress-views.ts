import { join } from 'node:path';
import { existsSync, readFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { WeavaError } from '@weava/contracts';
import { Site } from './site.ts';
import { Analytics } from './analytics.ts';
import { withInstanceMaintenance } from './instance-access.ts';
import { digest, now } from '../../runtime-common/src/identity.ts';
import { atomicJson } from '../../runtime-common/src/files.ts';
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8').replace(/^\ufeff/, ''));
export async function migrateWordPressViews(input: string, target: string) {
  const snapshot = read(input);
  if (snapshot.schema !== 'wordpress-view-totals-v1' || !Array.isArray(snapshot.entries))
    throw new WeavaError('不支持这个 WordPress 浏览量导出格式。');
  if (!existsSync(join(target, 'weava.sqlite'))) throw new WeavaError('请先迁移 WordPress 文章。');
  return withInstanceMaintenance(target, async () => {
    const site = new Site(target),
      analytics = new Analytics(target);
    try {
      const missing: string[] = [];
      const entries = snapshot.entries.map((item: any) => {
        const record = site.store.get('entry', 'wordpress:' + item.postId);
        if (
          !record ||
          record.value.source?.system !== 'wordpress' ||
          String(record.value.source.id) !== String(item.postId)
        )
          missing.push(String(item.postId));
        return {
          entryId: record?.id,
          path: record?.value.path,
          views: item.views,
        };
      });
      if (missing.length) throw new WeavaError('浏览量中有尚未迁移的文章。', 400, missing);
      const archive = join(target, 'imports', 'wordpress');
      mkdirSync(archive, { recursive: true });
      const fingerprint = digest(readFileSync(input)).slice(0, 16);
      const before = join(archive, 'analytics-before-views-' + fingerprint + '.sqlite');
      if (!existsSync(before)) await analytics.raw.backup(before);
      const result = analytics.importViewTotals({
        sourceId: snapshot.sourceId,
        capturedAt: snapshot.capturedAt,
        entries,
      });
      const snapshotPath = join(archive, 'views-' + fingerprint + '.json');
      if (!existsSync(snapshotPath)) copyFileSync(input, snapshotPath);
      const publicEntries =
        site.visibleRelease()?.entries.filter((item) => item.kind === 'content') ?? [];
      const counts = analytics.viewTotals(publicEntries);
      const report = {
        ...result,
        publicArticles: publicEntries.length,
        publicViews: publicEntries.reduce((sum, item) => sum + (counts.get(item.id) ?? 0), 0),
        completedAt: now(),
        source: input,
        snapshotPath,
        before,
        ranking: publicEntries
          .map((item) => ({
            id: item.id,
            path: item.path,
            title: item.title,
            views: counts.get(item.id) ?? 0,
          }))
          .sort((a, b) => b.views - a.views),
      };
      atomicJson(join(target, 'imports', 'wordpress-views-import.json'), report);
      return report;
    } finally {
      analytics.close();
      site.close();
    }
  });
}
