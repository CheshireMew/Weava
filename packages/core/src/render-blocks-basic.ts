import { escapeHtml as e } from '../../runtime-common/src/html.ts';
import { renderCode as renderCodeMarkup } from './code-blocks.ts';
import { renderDocument, sanitize } from './documents.ts';
import type { BlockRenderContext, BlockRenderer } from './render-context.ts';
function renderLinkList(context: BlockRenderContext): string {
  const { p } = context;
  return `<section class="block"><h2>${e(p.title ?? '')}</h2><ul>${(p.items ?? []).map((item: any) => `<li><a href="${e(item.url)}">${e(item.label)}</a><p>${e(item.description ?? '')}</p></li>`).join('')}</ul></section>`;
}
function renderText(context: BlockRenderContext): string {
  const { text } = context;
  return `<section class="prose block">${text()}</section>`;
}
function renderHero(context: BlockRenderContext): string {
  const { b, p, entry } = context;
  return `<section class="hero block"><span class="eyebrow">${e(p.eyebrow ?? '')}</span><h1 data-weava-edit="${e(b.id)}:title">${e(p.title ?? entry?.title ?? '')}</h1><p data-weava-edit="${e(b.id)}:description">${e(p.description ?? '')}</p>${p.buttonLabel ? `<a class="button" href="${e(p.buttonUrl ?? '/')}">${e(p.buttonLabel)}</a>` : ''}${p.image ? `<img src="${e(p.image)}" alt="${e(p.alt)}" width="1200" height="600">` : ''}</section>`;
}
function renderButton(context: BlockRenderContext): string {
  const { p, t } = context;
  return `<div class="block"><a class="button" href="${e(p.url ?? '/')}">${e(p.label ?? t('了解更多'))}</a></div>`;
}
function renderImageText(context: BlockRenderContext): string {
  const { p, text } = context;
  return `<section class="image-text block"><img src="${e(p.src)}" alt="${e(p.alt)}" loading="lazy"><div><h2>${e(p.title)}</h2>${text()}</div></section>`;
}
function renderImage(context: BlockRenderContext): string {
  const { p } = context;
  return `<figure class="block"><img src="${e(p.src)}" alt="${e(p.alt)}" loading="lazy">${p.caption ? `<figcaption>${e(p.caption)}</figcaption>` : ''}</figure>`;
}
function renderGallery(context: BlockRenderContext): string {
  const { p } = context;
  return `<div class="gallery block">${(p.images ?? []).map((i: any) => `<figure><img src="${e(i.src ?? i)}" alt="${e(i.alt)}" loading="lazy">${i.caption ? `<figcaption>${e(i.caption)}</figcaption>` : ''}</figure>`).join('')}</div>`;
}
function renderVideo(context: BlockRenderContext): string {
  const { p } = context;
  return `<figure class="block"><video src="${e(p.src)}" poster="${e(p.poster ?? '')}" controls preload="metadata" playsinline></video>${p.caption ? `<figcaption>${e(p.caption)}</figcaption>` : ''}</figure>`;
}
function renderAttachment(context: BlockRenderContext): string {
  const { p, t } = context;
  return `<p class="block"><a href="${e(p.url)}" download>${e(p.label ?? t('下载附件'))}</a></p>`;
}
function renderFaq(context: BlockRenderContext): string {
  const { p } = context;
  return `<section class="block" data-weava-faq>${(p.items ?? []).map((i: any) => `<details><summary>${e(i.question)}</summary><div class="prose">${renderDocument({ version: 1, format: 'markdown', source: i.answer ?? '' })}</div></details>`).join('')}</section>`;
}
function renderCallout(context: BlockRenderContext): string {
  const { p, text } = context;
  return `<aside class="callout block">${p.title ? `<strong>${e(p.title)}</strong>` : ''}${text()}</aside>`;
}
function renderCode(context: BlockRenderContext): string {
  const { p } = context;
  return renderCodeMarkup(String(p.source ?? ''), String(p.language ?? 'text'), {
    lineNumbers: p.lineNumbers === 'show',
    highlight: p.highlight,
  });
}
function renderDivider(context: BlockRenderContext): string {
  const { } = context;
  return '<hr class="block">';
}
function renderSpacer(context: BlockRenderContext): string {
  const { p } = context;
  return `<div style="height:${Math.min(240, Math.max(0, Number(p.height) || 32))}px" aria-hidden="true"></div>`;
}
function renderCompatibility(context: BlockRenderContext): string {
  const { p } = context;
  return sanitize(String(p.html ?? ''));
}
export const basicBlockRenderers: Record<string, BlockRenderer> = {
  'link-list': renderLinkList,
  'text': renderText,
  'richtext': renderText,
  'hero': renderHero,
  'button': renderButton,
  'image-text': renderImageText,
  'image': renderImage,
  'gallery': renderGallery,
  'video': renderVideo,
  'attachment': renderAttachment,
  'faq': renderFaq,
  'callout': renderCallout,
  'code': renderCode,
  'divider': renderDivider,
  'spacer': renderSpacer,
  'compatibility': renderCompatibility,
};
