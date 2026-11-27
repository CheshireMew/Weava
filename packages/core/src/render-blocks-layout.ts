import { escapeHtml as e } from '../../runtime-common/src/html.ts';
import type { BlockRenderContext, BlockRenderer } from './render-context.ts';
import { renderNavigation as renderNavigationMarkup } from './render-links.ts';
function renderContainer(context: BlockRenderContext): string {
  const { child } = context;
  return `<section class="block">${child()}</section>`;
}
function renderColumns(context: BlockRenderContext): string {
  const { p, child } = context;
  return `<section class="columns block" style="--columns:${Math.min(4, Math.max(1, Number(p.columns) || 2))}">${child()}</section>`;
}
function renderShared(context: BlockRenderContext): string {
  const { p, release, options, renderNested } = context;

  const id = String(p.layoutId ?? '');
  if (options.layoutStack?.includes(id)) throw new Error('共享区域循环引用：' + id);
  const region = release.layouts?.find(
    (layout) => layout.id === id && layout.kind === 'region',
  );
  if (!region) throw new Error('共享区域不存在：' + id);
  return renderNested(region.blocks, {
    ...options,
    editable: false,
    layoutStack: [...(options.layoutStack ?? []), id],
  });

}
function renderSiteBrand(context: BlockRenderContext): string {
  const { release } = context;
  return `<a class="brand" href="/">${release.settings.logo ? `<img src="${e(release.settings.logo)}" alt="" width="32" height="32">` : ''}${e(release.settings.name)}</a>`;
}
function renderNavigation(context: BlockRenderContext): string {
  const { release, entry } = context;
  return `<nav class="shared-navigation">${renderNavigationMarkup(release.settings.navigation, entry?.path, release)}</nav>`;
}
export const layoutBlockRenderers: Record<string, BlockRenderer> = {
  'container': renderContainer,
  'columns': renderColumns,
  'shared': renderShared,
  'site-brand': renderSiteBrand,
  'navigation': renderNavigation,
};
