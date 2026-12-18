import { normalizeContentUrl, safeContentUrl, textFor, WeavaError, type Release } from '@weava/contracts';
import { randomUUID } from 'node:crypto';
import { load } from 'cheerio';
import { escapeHtml as e } from '../../runtime-common/src/html.ts';
import { releaseIndex } from './release-index.ts';
export function resolveContentLinks(html: string, release: Release, strict = false) {
  if (!html.includes('entry:')) return html;
  const $ = load(html, null, false);
  $('[href^="entry:"]').each((_index, element) => {
    const href = $(element).attr('href')!.slice(6),
      hashAt = href.indexOf('#');
    let id: string;
    try { id = decodeURIComponent(hashAt < 0 ? href : href.slice(0, hashAt)); }
    catch {
      if (strict) throw new WeavaError('关联内容地址编码无效：' + href);
      $(element).replaceWith($(element).contents());
      return;
    }
    const hash = hashAt < 0 ? '' : href.slice(hashAt);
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
  const t = textFor(release?.settings.language ?? 'zh-CN');
  const render = (items: import('@weava/contracts').Navigation[]): string => items.map(item => {
    const url = normalizeContentUrl(item.url);
    if (!safeContentUrl(url)) throw new WeavaError('导航网址无效。');
    const id = item.children?.length ? 'weava-nav-' + randomUUID() : '';
    return `<div class="nav-branch"${id ? ' data-weava-nav-branch' : ''}><a href="${e(url)}"${path === url ? ' aria-current="page"' : ''}>${e(item.label)}</a>${id ? `<button type="button" data-weava-nav-toggle data-weava-nav-label="${e(item.label)}" aria-controls="${id}" aria-expanded="false" aria-label="${e(t('展开子导航：{name}', {name:item.label}))}"><span aria-hidden="true">⌄</span></button><div class="nav-children" data-weava-submenu id="${id}" hidden>${render(item.children!)}</div>` : ''}</div>`;
  }).join('');
  const html = render(items);
  const $ = load(release ? resolveContentLinks(html, release) : html, null, false);
  if (!path) return $.html();
  const base = release?.settings.domain || 'https://weava.invalid';
  const current = new URL(path, base), candidates: {node: any; path: string}[] = [];
  $('a[href]').each((_i, node) => {
    const link = $(node); link.removeAttr('aria-current');
    const target = new URL(link.attr('href')!, base);
    if (target.origin !== current.origin) return;
    if (target.pathname === current.pathname) link.attr('aria-current', 'page');
    else if (target.pathname !== '/' && current.pathname.startsWith(target.pathname.replace(/\/$/, '') + '/'))
      candidates.push({node, path:target.pathname});
  });
  if (!$('a[aria-current="page"]').length && candidates.length) {
    const closest = Math.max(...candidates.map(item => item.path.length));
    for (const candidate of candidates) if (candidate.path.length === closest) $(candidate.node).attr('aria-current', 'location');
  }
  return $.html();
}
