import { existsSync, readFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Site } from './site.ts';
import { digest, now } from '../../runtime-common/src/identity.ts';
import { atomicJson } from '../../runtime-common/src/files.ts';
import { writeWordPressCompatibility } from './wordpress-routes-extension.ts';
import type { WordPressRoutePlan } from './wordpress-routes-plan.ts';

/** Files are staged first; entries, import markers and public routes retain one commit boundary. */
export async function commitWordPressRoutes(
  site: Pick<Site, 'publish' | 'release' | 'saveEntry' | 'saveType' | 'store'>,
  plan: WordPressRoutePlan,
  input: string,
  target: string,
) {
  const { prepared, compatibility, summary } = plan;
  const archive = join(target, 'imports', 'wordpress-routes');
  mkdirSync(archive, { recursive: true });
  const fingerprint = digest(readFileSync(input));
  const sourcePath = join(archive, fingerprint + '.json');
  if (!existsSync(sourcePath)) copyFileSync(input, sourcePath);
  const backup = join(archive, 'before-' + fingerprint.slice(0, 16) + '.sqlite');
  if (!existsSync(backup)) await site.store.raw.backup(backup);
  writeWordPressCompatibility(compatibility, archive);
  const changedIds = prepared.filter((item) => item.changed).map((item) => item.entry.id);
  let published = false;
  site.store.raw
    .transaction(() => {
      if (
        prepared.some((item) => item.entry.type === 'wordpress-moment') &&
        !site.store.get('type', 'wordpress-moment')
      )
        site.saveType(
          {
            id: 'wordpress-moment',
            label: '笔记',
            pathPrefix: '/moments/',
            template: 'article',
            fields: [],
          },
          null,
        );
      for (const item of prepared) {
        const saved = item.changed
          ? site.saveEntry(item.entry, item.revision)
          : site.store.get('entry', item.entry.id)!;
        const marker = site.store.get('import', item.marker);
        const value = {
          hash: item.hash,
          targetRevision: saved.revision,
          fingerprint,
        };
        if (!marker || digest(marker.value) !== digest(value))
          site.store.put('import', item.marker, value, marker?.revision ?? null);
      }
      const publicRelease = site.release();
      const aliases = Object.fromEntries(
        site.store.list('redirect').map((row) => [row.id, row.value]),
      );
      const routesChanged = Object.entries(aliases).some(
        ([key, value]) => digest(publicRelease?.redirects?.[key] ?? null) !== digest(value),
      );
      if (changedIds.length) {
        site.publish({
          scope: 'entries',
          ids: changedIds,
          label: '补齐 WordPress 页面与 SEO',
        });
        published = true;
      }
      if (routesChanged || !publicRelease) {
        site.publish({ scope: 'routes', label: '接续 WordPress 旧链接' });
        published = true;
      }
    })
    .immediate();
  const result = {
    ...summary,
    published,
    changedIds,
    releaseId: site.release()?.id,
    sourcePath,
    backup,
    completedAt: now(),
  };
  atomicJson(join(archive, 'report.json'), result);
  return result;
}
