import { textFor, WeavaError, type Block, type Entry, type PublishedEntry, type Release } from '@weava/contracts';
import { escapeHtml as e } from '../../runtime-common/src/html.ts';
import { articleOutline, renderDocument } from './documents.ts';
import { recommendedEntries, renderDocumentNavigation } from './editorial.ts';
import { layoutFor } from './layouts.ts';
import { basicBlockRenderers } from './render-blocks-basic.ts';
import { contentBlockRenderers } from './render-blocks-content.ts';
import { layoutBlockRenderers } from './render-blocks-layout.ts';
import { listsBlockRenderers } from './render-blocks-lists.ts';
import { boundProps, decorateBlock, type BlockRenderers, type RenderOptions } from './render-context.ts';
import { resolveContentLinks } from './render-links.ts';
import { renderAuthor, renderEvidence } from './seo.ts';
export { cards } from './render-cards.ts';
export type { RenderOptions } from './render-context.ts';
export { renderFields } from './render-fields.ts';
export { renderNavigation, resolveContentLinks } from './render-links.ts';
const builtins = { ...basicBlockRenderers, ...contentBlockRenderers, ...layoutBlockRenderers, ...listsBlockRenderers };
export function renderBlocks(blocks: Block[], release: Release, entry?: Entry, custom: BlockRenderers = {}, options: RenderOptions = {}): string {
  const t = textFor(release.settings.language);
  const render = (items: Block[]): string => items.map(b => {
    const p = boundProps(b, entry, release, options.strict), bound = { ...b, props: p };
    const override = options.blockRenderer?.(bound, release, entry);
    const handler = Object.hasOwn(builtins, b.type) ? builtins[b.type] : undefined;
    const html = override !== undefined ? override : handler ? handler({
      b: bound, p, release, entry, options, t,
      child: () => render(b.children ?? []), text: () => renderDocument({ version: 1, format: 'markdown', source: String(p.text ?? '') }),
      renderNested: (blocks, next) => renderBlocks(blocks, release, entry, custom, next),
      renderBody: (target, next) => renderEntryBody(target, release, custom, next),
    }) : custom[b.type]?.(bound, release, entry);
    if (html === undefined) throw new Error('区块渲染器未注册：' + b.type);
    return decorateBlock(b, html, options);
  }).join('');
  return resolveContentLinks(render(blocks), release, options.strict);
}
export function renderEntryBody(
  entry: Entry,
  release: Release,
  custom: Record<string, (block: Block, release: Release, entry?: Entry) => string> = {},
  options: RenderOptions = {},
) {
  if (options.bodyStack?.includes(entry.id))
    throw new WeavaError('正文引用形成循环：' + [...options.bodyStack, entry.id].join(' → '));
  const next = { ...options, bodyDepth: 1, bodyStack: [...(options.bodyStack ?? []), entry.id] };
  let html = entry.blocks.length
    ? renderBlocks(entry.blocks, release, entry, custom, next)
    : `<article class="prose">${resolveContentLinks((entry as PublishedEntry).html ?? renderDocument(entry.document), release, options.strict)}</article>`;
  const heading = (blocks: Block[]): boolean =>
    blocks.some((block) => block.type === 'entry-heading' || heading(block.children ?? []));
  if (heading(layoutFor(entry, release).blocks))
    html = html.replace(/<(\/?)h1(?=[\s>])/gi, '<$1h2');
  return articleOutline(html).html;
}
export function renderEntryTemplate(
  entry: Entry,
  release: Release,
  custom: Record<string, (block: Block, release: Release, entry?: Entry) => string> = {},
  options: RenderOptions = {},
) {
  const t = textFor(release.settings.language);
  const template = layoutFor(entry, release);
  const nav = options.validation
    ? { before: '', after: '' }
    : renderDocumentNavigation(entry, release);
  const related =
    !options.validation && entry.kind === 'content' && release.settings.theme !== 'newsletter'
      ? recommendedEntries(entry, release)
      : [];
  const body =
    renderBlocks(template.blocks, release, entry, custom, {
      ...options,
      editable: options.editTemplate,
      editBody: options.editTemplate ? false : options.editable,
    }) + renderEvidence(entry) + renderAuthor(entry, release.settings.language);
  return `<div class="entry-template template-${e(template.id)}${entry.documentation ? ' has-documentation' : ''}" data-template="${e(template.id)}">${nav.before}${entry.documentation ? `<div class="doc-content">${body}</div>` : body}${nav.after}${related.length ? `<section class="related-content"><h2>${e(t("相关内容"))}</h2>${related.map((item) => `<a href="${e(item.path)}">${e(item.title)}</a>`).join('')}</section>` : ''}</div>`;
}
export function renderSharedRegion(
  position: 'header' | 'before' | 'after' | 'footer',
  release: Release,
  entry?: Entry,
  custom: Record<string, (block: Block, release: Release, entry?: Entry) => string> = {},
  options: RenderOptions = {},
) {
  const id = release.settings.regions?.[position];
  return id
    ? renderBlocks(
      [{ id: position, type: 'shared', props: { layoutId: id } }],
      release,
      entry,
      custom,
      options,
    )
    : '';
}
