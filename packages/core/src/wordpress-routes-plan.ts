import { isDeepStrictEqual } from 'node:util';
import { entrySchema, WeavaError, type Entry } from '@weava/contracts';
import type { Site } from './site.ts';
import { normalizePath } from './paths.ts';
import { sourceContentHash } from './source-content.ts';
import { bindBlockTerms } from './taxonomy.ts';
import { digest } from '../../runtime-common/src/identity.ts';
import { wordpressRouteMedia, wordpressRouteHtml } from './wordpress-route-html.ts';
import { prepareWordPressRouteBody } from './wordpress-route-body.ts';
import { applyWordPressRouteMetadata } from './wordpress-route-metadata.ts';
import { inspectWordPressCompatibility } from './wordpress-routes-extension.ts';
import type { WordPressRoutes } from './wordpress-routes-schema.ts';

export function prepareWordPressRoutes(
  site: Pick<Site, 'entryStore' | 'settings' | 'store' | 'terms'>,
  snapshot: WordPressRoutes,
  target: string,
  dryRun: boolean,
) {
  const origin = new URL(snapshot.origin).origin;
  if (new URL(site.settings().value.domain).origin !== origin)
    throw new WeavaError('旧站域名与目标网站不一致，请先核对本站域名。');
  const rows = site.store.list('entry'),
    media = wordpressRouteMedia(site, target),
    html = wordpressRouteHtml(snapshot, media);
  const prepared: {
    entry: Entry;
    revision: number | null;
    marker: string;
    hash: string;
    changed: boolean;
  }[] = [];
  const conflicts: { path: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const route of snapshot.routes) {
    const path = normalizePath(route.path);
    if (seen.has(path)) throw new WeavaError('来源网址重复：' + path);
    seen.add(path);
    const existing = rows.find((row) => row.value.path === path);
    if (route.kind === 'article' && (!existing || existing.value.source?.system !== 'wordpress'))
      throw new WeavaError('请先迁移这篇 WordPress 文章：' + path);
    if (
      existing &&
      existing.value.source?.system !== 'wordpress' &&
      !existing.id.startsWith('wordpress:') &&
      existing.id !== 'newsletter:archive'
    )
      conflicts.push({ path, reason: '这个网址已由其他内容使用' });
    const marker = 'wordpress-route:' + path,
      mark = site.store.get('import', marker);
    if (mark && existing?.revision !== mark.value.targetRevision)
      conflicts.push({ path, reason: '上次迁移后目标内容已被编辑' });
    const id =
      existing?.id ?? 'wordpress:' + (route.sourceId ?? 'route:' + digest(path).slice(0, 20));
    let { value, unchangedImport } = prepareWordPressRouteBody(site, route, {
      id,
      path,
      existing,
      mark,
      html,
      origin,
      conflicts,
    });
    applyWordPressRouteMetadata(value, route, snapshot, path);
    value.blocks = bindBlockTerms(
      value.blocks,
      site.terms().map((row) => row.value),
    );
    if (unchangedImport) value.source!.importedContentHash = sourceContentHash(value);
    value = entrySchema.parse(value);
    const hash = digest(value);
    const current = existing ? entrySchema.parse(existing.value) : null;
    if (current)
      current.blocks = bindBlockTerms(
        current.blocks,
        site.terms().map((row) => row.value),
      );
    const changed =
      !current ||
      !isDeepStrictEqual(JSON.parse(JSON.stringify(current)), JSON.parse(JSON.stringify(value)));
    prepared.push({
      entry: value,
      revision: existing?.revision ?? null,
      marker,
      hash,
      changed,
    });
  }
  const compatibility = inspectWordPressCompatibility(target, conflicts);
  const summary = {
    routes: prepared.length,
    added: prepared.filter((item) => item.revision === null).length,
    updated: prepared.filter((item) => item.revision !== null && item.changed).length,
    changes: prepared
      .filter((item) => item.changed)
      .map((item) => ({ id: item.entry.id, path: item.entry.path })),
    conflicts,
    dryRun,
    published: false,
  };
  return { prepared, compatibility, summary };
}
export type WordPressRoutePlan = ReturnType<typeof prepareWordPressRoutes>;
