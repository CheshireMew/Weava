import { existsSync, readFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { WeavaError } from '@weava/contracts';
import type { Site } from './site.ts';
import { digest, now } from '../../runtime-common/src/identity.ts';
import { atomicJson } from '../../runtime-common/src/files.ts';
import { uploadMedia } from './media-files.ts';
import type { WordPressImportPlan } from './wordpress-source-plan.ts';

export function checkWordPressTargets(site: Site, plan: WordPressImportPlan) {
  const { entries } = plan;
  const desired = entries.map((entry) => ({ entry, hash: digest(entry) }));
  const conflicts: any[] = [];
  for (const { entry } of desired) {
    const existing = site.store.get('entry', entry.id),
      marker = site.store.get('import', entry.id);
    if (existing && existing.revision !== marker?.value.targetRevision)
      conflicts.push({ id: entry.id, reason: '目标内容已被编辑' });
  }
  const settingsMark = site.store.get('import', 'wordpress:settings');
  if (settingsMark && site.settings().revision !== settingsMark.value.targetRevision)
    conflicts.push({ id: 'settings', reason: '目标设置已被编辑' });
  if (conflicts.length) throw new WeavaError('目标存在修改，未覆盖内容。', 409, conflicts);
  return { desired, settingsMark };
}

export async function stageWordPressAssets(site: Site, plan: WordPressImportPlan) {
  const { media, source, target } = plan;
  const files = [...media.values()];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: 2 }, async () => {
      while (cursor < files.length) {
        const item = files[cursor++];
        await uploadMedia(site, readFileSync(item.file), item.name);
      }
    }),
  );
  const archive = join(target, 'imports', 'wordpress');
  mkdirSync(archive, { recursive: true });
  for (const name of [
    'wordpress-source.json',
    'articles.json',
    'attachments.json',
    'site.json',
    'article-links.csv',
    'media-url-map.json',
    'verification.json',
    'checksums.sha256',
  ])
    if (existsSync(join(source, name))) copyFileSync(join(source, name), join(archive, name));
  return archive;
}

/** All content, settings, aliases and the visible release still commit together. */
export function commitWordPressImport(
  site: Site,
  plan: WordPressImportPlan,
  targets: ReturnType<typeof checkWordPressTargets>,
  archive: string,
) {
  const { settings, redirects, summary, target } = plan,
    { desired, settingsMark } = targets;
  let changed = false,
    routesChanged = false;
  site.store.raw
    .transaction(() => {
      if (!site.store.get('type', 'post'))
        site.saveType(
          {
            id: 'post',
            label: '文章',
            fields: [],
            pathPrefix: '/posts/',
            template: 'article',
          },
          null,
        );
      for (const { entry, hash } of desired) {
        const marker = site.store.get('import', entry.id);
        if (marker?.value.hash === hash) continue;
        const existing = site.store.get('entry', entry.id);
        const saved = site.saveEntry(entry, existing?.revision ?? null);
        site.store.put(
          'import',
          entry.id,
          { hash, targetRevision: saved.revision },
          marker?.revision ?? null,
        );
        changed = true;
      }
      if (settingsMark?.value.hash !== digest(settings)) {
        const saved = site.saveSettings(settings, site.settings().revision);
        site.store.put(
          'import',
          'wordpress:settings',
          { hash: digest(settings), targetRevision: saved.revision },
          settingsMark?.revision ?? null,
        );
        changed = true;
      }
      for (const [from, value] of redirects) {
        const row = site.store.get('redirect', from);
        if (!row || digest(row.value) !== digest(value)) {
          site.store.put('redirect', from, value, row?.revision ?? null);
          routesChanged = true;
        }
        if (digest(site.release()?.redirects?.[from] ?? null) !== digest(value))
          routesChanged = true;
      }
      if (changed || !site.release()) site.publish({ label: '从 WordPress 迁移' });
      else if (routesChanged) site.publish({ scope: 'routes', label: '发布 WordPress 旧网址' });
    })
    .immediate();
  const report = {
    ...summary,
    completedAt: now(),
    changed: changed || routesChanged,
    releaseId: site.release()?.id,
    entries: desired.map(({ entry }) => ({
      id: entry.id,
      path: entry.path,
      visibility: entry.visibility,
    })),
    sourcePreserved: archive,
  };
  atomicJson(join(target, 'imports', 'wordpress-migration-report.json'), report);
  return report;
}
