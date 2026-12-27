import { existsSync, readFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { publishImport, type PublicationSite } from './publication.ts';
import { checkImportedRecords, type MigrationReader } from './migration-target.ts';
import type { Site } from './site.ts';
import { digest, now } from '../../runtime-common/src/identity.ts';
import { atomicJson } from '../../runtime-common/src/files.ts';
import { uploadMedia } from './media-files.ts';
import type { WordPressImportPlan } from './wordpress-source-plan.ts';

export function checkWordPressTargets(get: MigrationReader, plan: WordPressImportPlan) {
  const { entries } = plan;
  const desired = entries.map((entry) => ({ entry, hash: digest(entry) }));
  const settingsMark = checkImportedRecords(
    get,
    entries.map((entry) => entry.id),
    'wordpress:settings',
  );
  return { desired, settingsMark };
}

export async function stageWordPressAssets(site: Pick<Site, 'media' | 'root' | 'settings'>, plan: WordPressImportPlan) {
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
  site: PublicationSite & Pick<Site, 'saveType' | 'saveEntry' | 'saveSettings'>,
  plan: WordPressImportPlan,
  archive: string,
) {
  const { settings, redirects, summary, target, entries } = plan;
  const ids: string[] = [],
    withdrawIds: string[] = [];
  let changed = false,
    routesChanged = false;
  site.store.raw
    .transaction(() => {
      const { desired, settingsMark } = checkWordPressTargets(
        (scope, id) => site.store.get(scope, id),
        plan,
      );
      const updateSettings = settingsMark?.value.hash !== digest(settings);
      const previous = site.release();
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
        if (entry.status === 'published') ids.push(entry.id);
        else if (previous?.entries.some((row) => row.id === entry.id)) withdrawIds.push(entry.id);
        site.store.put(
          'import',
          entry.id,
          { hash, targetRevision: saved.revision },
          marker?.revision ?? null,
        );
        changed = true;
      }
      if (updateSettings) {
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
      if (changed || routesChanged || !previous)
        publishImport(site, {
          ids,
          withdrawIds,
          settings: updateSettings,
          routes: [...redirects.keys()],
          label: '从 WordPress 迁移',
        });
    })
    .immediate();
  const report = {
    ...summary,
    completedAt: now(),
    changed: changed || routesChanged,
    releaseId: site.release()?.id,
    entries: entries.map((entry) => ({
      id: entry.id,
      path: entry.path,
      visibility: entry.visibility,
    })),
    sourcePreserved: archive,
  };
  atomicJson(join(target, 'imports', 'wordpress-migration-report.json'), report);
  return report;
}
