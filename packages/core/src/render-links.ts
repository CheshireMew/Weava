import { safeContentUrl, WeavaError, type Release } from '@weava/contracts';
import { load } from 'cheerio';
import { escapeHtml as e } from '../../runtime-common/src/html.ts';
import { releaseIndex } from './release-index.ts';
export function resolveContentLinks(html: string, release: Release, strict = false) {
  if (!html.includes('entry:')) return html;
  const $ = load(html, null, false);
  $('[href^="entry:"]').each((_index, element) => {
    const href = $(element).attr('href')!.slice(6),
      hashAt = href.indexOf('#');
    const id = decodeURIComponent(hashAt < 0 ? href : href.slice(0, hashAt)),
      hash = hashAt < 0 ? '' : href.slice(hashAt);
    const target = releaseIndex(release).byId.get(id);
    if (!target) {
      if (strict) throw new Error('关联内容不存在或尚未发布：' + id);
      $(element).replaceWith($(element).contents());
    } else $(element).attr('href', target.path + hash);
  });
  return $.html();
}
export function renderNavigation(
  items: import('@weava/contracts').Navigation[],
  path?: string,
  release?: Release,
): string {
  for (const item of items) if (!safeContentUrl(item.url)) throw new WeavaError('导航网址无效。');
  const html = items
    .map(
      (item) =>
        `<div class="nav-branch"><a href="${e(item.url)}"${path === item.url ? ' aria-current="page"' : ''}>${e(item.label)}</a>${item.children?.length ? `<div class="nav-children">${renderNavigation(item.children, path)}</div>` : ''}</div>`,
    )
    .join('');
  return release ? resolveContentLinks(html, release) : html;
}
