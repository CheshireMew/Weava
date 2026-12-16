import type { Block } from '@weava/contracts';
import { escapeHtml as e } from '../../runtime-common/src/html.ts';
import { articleOutline, renderDocument } from './documents.ts';
import type { BlockRenderContext, BlockRenderer } from './render-context.ts';
import { renderFields } from './render-fields.ts';
import { bodyContainsCover } from './entry-cover.ts';
function renderContentDetail(context: BlockRenderContext): string {
  const { p, release, entry, options, renderBody } = context;

  const target = p.entryId ? release.entries.find((e) => e.id === p.entryId) : entry;
  return `<div class="referenced-body block">${target ? renderBody(target, { ...options, editable: false }) : ''}</div>`;

}
function renderEntryHeading(context: BlockRenderContext): string {
  const { p, release, entry, t } = context;

  if (!entry) return '';
  const date = entry.publishedAt
    ? new Intl.DateTimeFormat(release.settings.language, {
      timeZone: release.settings.timezone,
      dateStyle: 'medium',
    }).format(new Date(entry.publishedAt))
    : '';
  const cover = entry.cover && p.cover !== 'hide' && (p.cover === 'show' || !bodyContainsCover(entry, release.settings.domain));
  return `<header class="article-heading"><h1>${e(entry.title)}</h1>${entry.visibility === 'private' ? `<span>${e(t('私密'))}</span>` : ''}<div class="meta">${e(entry.author)}${date ? (entry.author ? ' · ' : '') + `<time datetime="${e(entry.publishedAt!)}">${e(date)}</time>` : ''}</div>${cover ? `<img class="cover" src="${e(entry.cover)}" alt="">` : ''}</header>`;

}
function renderEntryBody(context: BlockRenderContext): string {
  const { entry, options, renderBody } = context;

  if (!entry) return '';
  if (options.bodyDepth) throw new Error('内容正文不能循环引用。');
  return renderBody(entry, {
    ...options,
    editable: options.editBody ?? options.editable,
  });

}
function renderEntryToc(context: BlockRenderContext): string {
  const { entry, options, t, renderNested } = context;

  if (!entry) return '';
  const strip = (blocks: Block[]): Block[] =>
    blocks
      .filter((block) => block.type !== 'entry-toc')
      .map((block) => ({
        ...block,
        ...(block.children ? { children: strip(block.children) } : {}),
      }));
  const html = entry.blocks.length
    ? renderNested(strip(entry.blocks), {
      ...options,
      editable: false,
      bodyDepth: 1,
    })
    : renderDocument(entry.document);
  const outline = articleOutline(html);
  return outline.items.length
    ? `<nav class="document-outline" aria-label="${e(t('正文目录'))}">${outline.items.map((item) => `<a href="#${e(item.id)}" style="--outline-depth:${item.level - 2}">${e(item.title)}</a>`).join('')}</nav>`
    : '';

}
function renderEntryFields(context: BlockRenderContext): string {
  const { p, release, entry } = context;

  if (!entry) return '';
  const fields = release.types.find((type) => type.id === entry.type)?.fields ?? [];
  const keys = String(p.keys ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean);
  if (keys.some((key) => !fields.some((field) => field.key === key)))
    throw new Error('模板引用的内容字段不存在。');
  return renderFields(
    keys.length ? fields.filter((field) => keys.includes(field.key)) : fields,
    entry.fields,
    release,
  );

}
export const contentBlockRenderers: Record<string, BlockRenderer> = {
  'content-detail': renderContentDetail,
  'entry-heading': renderEntryHeading,
  'entry-body': renderEntryBody,
  'entry-toc': renderEntryToc,
  'entry-fields': renderEntryFields,
};
