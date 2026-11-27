import { load } from 'cheerio';
import { digest } from '../../runtime-common/src/identity.ts';
import type { AuditContext } from './seo-audit-state.ts';
import { robotsBlocks } from './seo-robots.ts';
function checkCrawledLinks(context: AuditContext) {
  const { options, pages, paths, release, entries, add } = context;
  if (options.crawl?.complete) for (const page of pages) for (const path of new Set(page.facts?.links ?? [])) {
    if (paths.has(path) || release.redirects?.[path] || /^\/(admin|__preview|api|media|search|video)(\/|$)/.test(path) || ['/robots.txt', '/sitemap.xml', '/rss.xml'].includes(path)) continue;
    const entry = entries.find(entry => entry.id === page.id)!;
    add(entry, 'internal-link', '站内链接没有对应公开页面。', '修正链接或发布目标内容。', path);
  }
}
function checkSitemaps(context: AuditContext) {
  const { options, entries, add, pages, base } = context;
  if (options.crawl) {
    const documents = options.crawl.documents, maps = Object.values(documents?.sitemaps ?? {});
    const sitemapUrls = new Set(maps.filter(map => !map.index && map.status === 200).flatMap(map => map.urls));
    const mapComplete = options.crawl.complete && maps.length > 0 && maps.every(map => map.status === 200);
    const reference = entries[0];
    if (reference && (!documents?.robots || documents.robots.status >= 500)) add(reference, 'robots-unavailable', 'robots.txt 未能读取，抓取策略保持未知。', '检查公开 robots.txt 的实际响应。', '', 'info');
    if (reference && !mapComplete) add(reference, 'sitemap-unavailable', '站点地图尚未完整取得。', '继续检查未读取的地图，或修复其响应状态。', '', 'info');
    for (const page of pages.filter(page => page.status === 'checked')) {
      const entry = entries.find(entry => entry.id === page.id)!;
      if (page.indexable && documents?.robots?.status === 200 && robotsBlocks(documents.robots.text, page.path)) add(entry, 'robots-blocked', '页面允许索引，但 robots.txt 阻止抓取。', '核对页面与 robots.txt 的策略。', page.path);
      if (page.canonical && URL.canParse(page.canonical) && new URL(page.canonical).origin === new URL(base).origin) {
        const target = pages.find(target => new URL(target.path, base).href === page.canonical);
        if (target?.httpStatus && (target.httpStatus < 200 || target.httpStatus >= 300)) add(entry, 'canonical-target', '规范网址未直接返回成功页面。', '修正规范网址或目标页面。', `${page.canonical} HTTP ${target.httpStatus}`);
      }
      const own = new URL(page.path, base).href;
      if (mapComplete && page.indexable && page.canonical === own && !page.id.startsWith('url:') && !sitemapUrls.has(own)) add(entry, 'sitemap-missing', '可索引的首选页面未进入站点地图。', '核对地图生成与页面元信息是否一致。', own);
      if (sitemapUrls.has(own) && (!page.indexable || page.canonical !== own)) add(entry, 'sitemap-policy', '地图收录了不应索引或声明其它首选网址的页面。', '按最终页面索引策略重新生成地图。', own);
    }
  }
}
function checkDuplicates(context: AuditContext) {
  const { titles, descriptions, contents, duplicateGroups, add } = context;
  for (const [rule, map, label] of [
    ['duplicate-title', titles, '标题'],
    ['duplicate-description', descriptions, '摘要'],
    ['duplicate-content', contents, '正文'],
  ] as const)
    for (const group of map.values())
      if (group.length > 1) {
        const paths = group.map(entry => entry.path), groupId = digest([rule, paths]).slice(0, 24);
        duplicateGroups.push({ id: groupId, rule, paths });
        for (const entry of group)
          add(
            entry,
            rule,
            `多个公开页面使用相同${label}。`,
            '确认是否重复；保留的不同页面应表达各自用途。',
            `共 ${group.length} 个页面`,
            'warning',
            groupId,
          );
      }
}
function checkDiscovery(context: AuditContext) {
  const { options, additional, incoming, entries, release, pages, add, base } = context;
  const extra = Object.entries(options.responses ?? {}).filter(([key]) => key.startsWith('url:') && additional.has(key));
  let discovery = true;
  for (const [key, response] of extra) {
    if (response.error || !response.html || response.status < 200 || response.status >= 300) {
      discovery = false;
      continue;
    }
    const $ = load(response.html),
      source = new URL(key.slice(4));
    $('a[href]').each((_i, element) => {
      try {
        const url = new URL($(element).attr('href')!, source);
        if (url.origin === source.origin && url.pathname !== source.pathname)
          incoming.add(url.pathname);
      } catch { }
    });
  }
  if (!options.responses)
    discovery = !entries.some((entry) => {
      const blocks = JSON.stringify([entry.blocks, release.layouts]);
      return /"(content-list|cards)"/.test(blocks) || entry.template === 'newsletter-archive';
    });
  const complete = pages.every((page) => page.status === 'checked') && discovery && (options.crawl?.complete ?? true);
  if (complete)
    for (const entry of entries)
      if (!entry.id.startsWith('url:') && entry.path !== '/' && entry.indexable && !incoming.has(new URL(entry.path, base).pathname))
        add(
          entry,
          'orphan',
          '未发现其它页面或导航指向这个页面。',
          '从相关页面或导航建立有意义的链接。',
        );
  return { complete, extra };
}
export function applyAuditRules(context: AuditContext) {
  checkCrawledLinks(context); checkSitemaps(context); checkDuplicates(context); return checkDiscovery(context);
}
