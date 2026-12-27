import { entrySchema, type Entry } from '@weava/contracts';
import type { Site } from './site.ts';
import { sourceContentHash } from './source-content.ts';
import { importedDocument } from './imported-document.ts';
import { digest } from '../../runtime-common/src/identity.ts';
import type { WordPressRoute, RouteConflict } from './wordpress-routes-schema.ts';
import type { RouteHtml } from './wordpress-route-html.ts';
type Record = ReturnType<Site['store']['get']>;

/** Existing authored bodies can only be replaced while their import baseline still matches. */
export function prepareWordPressRouteBody(
  site: Pick<Site, 'entryStore' | 'store'>,
  route: WordPressRoute,
  context: {
    id: string;
    path: string;
    existing: Record | undefined;
    mark: Record;
    html: RouteHtml;
    origin: string;
    conflicts: RouteConflict[];
  },
) {
  const { id, path, existing, mark, html, origin, conflicts } = context,
    { rewrite } = html;
  let value: Entry = existing
    ? structuredClone(existing.value)
    : entrySchema.parse({
        id,
        kind: route.kind === 'moment' ? 'content' : 'page',
        type: route.kind === 'moment' ? 'wordpress-moment' : 'post',
        title: route.title || '无标题',
        path,
        status: 'published',
        author: route.author ?? '',
        publishedAt: route.publishedAt,
        createdAt: route.publishedAt,
        allowComments: false,
        document: {
          version: 1,
          format: 'html',
          source: rewrite(route.html ?? '', path),
        },
        blocks:
          route.kind === 'page'
            ? [
                {
                  id: 'page-heading',
                  type: 'entry-heading',
                  props: { cover: 'hide' },
                },
                {
                  id: 'page-body',
                  type: 'richtext',
                  props: { text: rewrite(route.html ?? '', path) },
                },
              ]
            : [],
        source: {
          system: 'wordpress',
          id: route.sourceId,
          originalType: route.sourceType,
          originalUrl: new URL(path, origin).href,
          modifiedAt: route.modifiedAt,
        },
      });
  // Keep the owner's body, cover, layout and working state when enriching existing records.
  const beforeHash = sourceContentHash(value);
  let unchangedImport =
    !existing || (!!mark && existing.value.source?.importedContentHash === beforeHash);
  if (existing) {
    const original = site.store.get('import', existing.id);
    const revision = original?.value.targetRevision;
    const historical = revision ? site.entryStore.revision(existing.id, revision) : undefined;
    unchangedImport ||=
      !!historical && beforeHash === sourceContentHash(entrySchema.parse(historical));
  }
  if ((route.kind === 'article' || route.kind === 'moment') && route.html !== undefined) {
    if (!unchangedImport)
      conflicts.push({
        path,
        reason: '目标正文已被编辑，不能用旧站渲染结果替换',
      });
    else {
      value.document = importedDocument(rewrite(route.html, path, true));
      const originals = html.originalImages(route.html, path);
      value.source = {
        ...value.source,
        renderedBodySha256: digest(route.html),
        wordpressMediaUrls: originals,
      };
    }
  }
  if (existing && mark && route.kind === 'page' && route.html !== undefined) {
    const html = rewrite(route.html, path);
    value.title = route.title;
    value.document = { version: 1, format: 'html', source: html };
    value.blocks = [
      { id: 'page-heading', type: 'entry-heading', props: { cover: 'hide' } },
      { id: 'page-body', type: 'richtext', props: { text: html } },
    ];
    delete value.source?.wordpressArchive;
  }
  return { value, unchangedImport };
}
