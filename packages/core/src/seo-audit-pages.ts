import type { PublishedEntry } from '@weava/contracts';
import { load, type CheerioAPI } from 'cheerio';
import { digest } from '../../runtime-common/src/identity.ts';
import { renderEntryTemplate } from './render.ts';
import { reuseAuditPage, type AuditContext } from './seo-audit-state.ts';
import { googleRobotRules } from './seo-robots.ts';
import { structuredDataIssues } from './seo-structured-data.ts';
import { composeMetadata, evidenceCurrent, metadataHead, pageMetadata } from './seo.ts';
async function loadAuditHtml(context: AuditContext, entry: PublishedEntry) {
  const { options, publicRelease, add, pages, base } = context;
  let html = '',
    available = true;
  try {
    if (options.responses) {
      const response = options.responses[entry.id];
      if (
        !response ||
        response.error ||
        response.status < 200 ||
        response.status >= 300 ||
        !response.html
      ) {
        available = false;
        add(
          entry,
          'unavailable',
          '页面未能取得，内容检查保持未知。',
          '检查响应状态后重新读取这个页面。',
          response?.error || String(response?.status ?? 'not-fetched'),
          'info',
        );
      } else html = response.html;
    } else {
      html = (await options.render?.(entry, publicRelease)) || '';
      const body = html || renderEntryTemplate(entry, publicRelease, options.blocks),
        url = new URL(entry.path, base);
      const metadata = options.metadata
        ? await options.metadata(entry, publicRelease, url, { html: body })
        : pageMetadata(entry, publicRelease, url, { html: body });
      html = html
        ? composeMetadata(html, metadata)
        : `<html><head>${metadataHead(metadata)}</head><body><main>${body}</main></body></html>`;
    }
  } catch (error: any) {
    available = false;
    add(
      entry,
      'render',
      '页面渲染未完成，检查保持未知。',
      '修复页面或扩展的渲染错误。',
      String(error.message),
      'error',
    );
  }
  if (!available) {
    pages.push({
      id: entry.id,
      path: entry.path,
      revision: entry.revisionId,
      status: 'unavailable',
      httpStatus: options.responses?.[entry.id]?.status,
    });
    return undefined;
  }
  return html;
}
function checkPageMetadata(context: AuditContext, entry: PublishedEntry, $: CheerioAPI, canonical: string, robots: string, title: string, description: string, indexable: boolean) {
  const { release, add, base, group, titles, descriptions, contents, pages } = context;
  if ($('title').length > 1 || $('link[rel="canonical"]').length > 1)
    add(
      entry,
      'duplicate-metadata',
      '页面有重复的标题或规范地址。',
      '让统一元信息服务负责输出，扩展通过 metadata 提供补充。',
    );
  if (!$('script[type="application/ld+json"]').length)
    add(entry, 'json-ld-missing', '页面没有结构化数据。', '检查统一元信息是否进入最终页面。');
  if (!title) add(entry, 'title', '页面没有标题。', '填写页面标题或 SEO 标题。');
  if (!description)
    add(entry, 'description', '页面没有摘要。', '为页面填写能概括实际内容的摘要。');
  if (!canonical) add(entry, 'canonical', '页面缺少规范地址。', '使用统一元信息输出规范地址。');
  else
    try {
      const target = new URL(canonical);
      if (!['http:', 'https:'].includes(target.protocol)) throw new Error();
      const hidden = release.entries.find(
        (item) => item.visibility === 'private' && new URL(item.path, base).pathname === target.pathname,
      );
      if (target.origin === new URL(base).origin && hidden)
        add(
          entry,
          'canonical-private',
          '规范地址指向私密内容。',
          '选择公开的规范页面。',
          canonical,
          'error',
        );
      if (indexable && target.href === new URL(entry.path, base).href) {
        group(titles, title, entry);
        group(descriptions, description, entry);
        group(contents, pages.at(-1)!.facts!.contentHash, entry);
      }
    } catch {
      add(
        entry,
        'canonical-invalid',
        '规范地址无效。',
        '填写完整的 HTTP 或 HTTPS 地址。',
        canonical,
        'error',
      );
    }
}
function checkPageStructure(context: AuditContext, entry: PublishedEntry, $: CheerioAPI, html: string) {
  const { add } = context;
  const h1 = $('h1').length;
  if (h1 !== 1)
    add(
      entry,
      'heading',
      `页面有 ${h1} 个一级标题。`,
      '检查主标题是否清楚表达页面主题。',
      String(h1),
    );
  const missingAlt = $('img').filter((_i, node) => $(node).attr('alt') === undefined).length;
  if (missingAlt)
    add(
      entry,
      'image-alt',
      `${missingAlt} 张图片缺少说明属性。`,
      '有信息的图片填写说明，装饰图片保留空 alt。',
      String(missingAlt),
    );
  $('script[type="application/ld+json"]').each((_i, node) => {
    try {
      JSON.parse($(node).html() || '');
    } catch {
      add(entry, 'json-ld', '结构化数据不是有效 JSON。', '修复生成器或扩展输出。', '', 'error');
    }
  });
  for (const issue of structuredDataIssues(html)) add(entry, issue.rule, issue.message, '核对结构化数据与页面实际内容；缺少的真实信息需要补充，不能编造。', issue.evidence);
}
function inspectPageLinks(context: AuditContext, entry: PublishedEntry, $: CheerioAPI) {
  const { release, options, pages, base, incoming, paths, add } = context;
  $('a[href]').each((_i, node) => {
    try {
      const url = new URL($(node).attr('href')!, new URL(entry.path, base));
      if (url.origin !== new URL(base).origin) return;
      pages.at(-1)!.facts!.links.push(url.pathname);
      const redirect = release.redirects?.[url.pathname];
      const linkedPath = typeof redirect === 'string' ? redirect : (redirect?.target ?? url.pathname);
      const destination = new URL(linkedPath, base).pathname;
      if (destination !== new URL(entry.path, base).pathname) incoming.add(destination);
      if (!options.crawl &&
        !paths.has(url.pathname) &&
        !release.redirects?.[url.pathname] &&
        !/^\/(admin|__preview|api|media|search|video)(\/|$)/.test(url.pathname) &&
        !['/robots.txt', '/sitemap.xml', '/rss.xml'].includes(url.pathname)
      )
        add(
          entry,
          'internal-link',
          '站内链接没有对应公开页面。',
          '修正链接或发布目标内容。',
          url.pathname,
        );
    } catch { }
  });
  for (const item of entry.evidence ?? [])
    if (!evidenceCurrent(item))
      add(
        entry,
        'evidence',
        item.status === 'verified' ? '来源已经到期，需要复核。' : '这项说法仍待核验。',
        '补齐来源和核验日期，核对内容后标为已核验。',
        item.id,
      );
}
export async function auditEntryPage(context: AuditContext, entry: PublishedEntry) {
  const { options, pages, hashes } = context;
  if (reuseAuditPage(context, entry)) return;
  if (pages.length % 50 === 0) options.progress?.(pages.length, context.entries.length);
  const html = await loadAuditHtml(context, entry); if (html === undefined) return;
  const $ = load(html),
    canonical = $('link[rel="canonical"]').attr('href') || '',
    robots = [$('meta[name="robots"]').attr('content') || '', $('meta[name="googlebot"]').attr('content') || '', googleRobotRules(options.responses?.[entry.id]?.headers?.['x-robots-tag'])].join(',');
  const indexable = entry.indexable && !/(?:noindex|\bnone\b)/i.test(robots);
  pages.push({
    id: entry.id,
    path: entry.path,
    revision: entry.revisionId,
    status: 'checked',
    indexable,
    canonical,
    httpStatus: options.responses?.[entry.id]?.status,
    facts: {
      title: $('title').first().text().trim(), description: $('meta[name="description"]').attr('content')?.trim() || '',
      contentHash: $('main').text().trim() ? digest($('main').text().replace(/\s+/g, ' ').trim()) : '', links: []
    },
  });
  hashes.push(digest(html));
  const title = $('title').first().text().trim(),
    description = $('meta[name="description"]').attr('content')?.trim() || '';

  checkPageMetadata(context, entry, $, canonical, robots, title, description, indexable);
  checkPageStructure(context, entry, $, html);
  inspectPageLinks(context, entry, $);
}
