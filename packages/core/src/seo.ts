import { load } from 'cheerio';
import { siteText, WeavaError, schemaTypes, type Entry, type Release, type Seo } from '@weava/contracts';
import { escape as e } from './documents.ts';
import { canonicalLocation } from './seo-canonical.ts';
import { metadataGraph } from './seo-graph.ts';
import { evidenceCurrent, validDate, webUrl } from './seo-values.ts';
export { evidenceCurrent, validDate, webUrl } from './seo-values.ts';
import { queryEntries } from './query.ts';
import { contentCover } from './entry-cover.ts';
import {publishedSource} from './release-reader.ts';

export interface PageMetadata {
  title: string; socialTitle: string; description: string; canonical: string; robots: string;
  canonicalTag?: boolean;
  icon?: string;
  image: string; imageAlt: string; ogType: string; language: string; siteName: string;
  schema: Record<string, any>; indexable: boolean; pagination: Record<string, number>;
  sources?: { title: string; description: string; image: string };
}
export type MetadataContribution = Partial<Seo> & { schema?: Record<string, any>[] };
export function validateSeo(entry: Entry, domain: string) {
  for (const value of [entry.seo?.canonical, entry.seo?.image, entry.seo?.authorUrl]) if (value) webUrl(value, domain);
  const ids = new Set<string>();
  for (const item of entry.evidence ?? []) {
    if (ids.has(item.id)) throw new WeavaError('来源编号重复：' + item.id);
    ids.add(item.id);
    if (item.url) webUrl(item.url, domain);
    for (const date of [item.verifiedAt, item.validUntil]) if (date && !validDate(date)) throw new WeavaError('核验和到期日期需要是有效的 YYYY-MM-DD 日期。');
    if (item.verifiedAt && item.validUntil && item.validUntil < item.verifiedAt) throw new WeavaError('来源到期日期不能早于核验日期。');
    if (item.status === 'verified' && (!item.claim.trim() || !item.url || !item.verifiedAt)) throw new WeavaError('已核验来源需要说法、网址与核验日期。');
    if (item.status === 'verified' && item.verifiedAt! > new Date().toISOString().slice(0, 10)) throw new WeavaError('已核验来源不能使用未来的核验日期。');
  }
}
export function renderEvidence(entry: Entry) {
  if (!entry.evidence?.length) return '';
  return `<section class="prose entry-evidence" data-weava-evidence aria-label="来源与核验"><h2>来源与核验</h2><dl>${entry.evidence.map((item) =>
    `<div id="evidence-${e(item.id)}"><dt>${e(item.claim)}</dt><dd>${item.url ? `<a href="${e(item.url)}">${e(item.title || item.url)}</a>` : e(item.title || '来源待补充')} · ${e(evidenceCurrent(item) ? '已核验' : item.status === 'verified' ? '需要复核' : '待核验')}${item.verifiedAt ? ` · 核验 ${e(item.verifiedAt)}` : ''}${item.validUntil ? ` · 有效至 ${e(item.validUntil)}` : ''}</dd></div>`).join('')}</dl></section>`;
}
export function renderAuthor(entry: Entry, language: string) {
  const bio = entry.seo?.authorBio?.trim(), url = entry.seo?.authorUrl;
  if (!entry.author.trim() || (!bio && !url)) return '';
  const label = e(siteText(language, '关于作者')), name = e(entry.author);
  return `<section class="prose entry-author" data-weava-author aria-label="${label}"><h2>${label}</h2><p><strong>${url ? `<a href="${e(url)}" rel="author">${name}</a>` : name}</strong></p>${bio ? `<p>${e(bio)}</p>` : ''}</section>`;
}
export function customEvidence(html: string, entry: Entry, language = 'zh-CN') {
  const details = renderEvidence(entry) + renderAuthor(entry, language);
  if (!details) return html;
  const $ = load(html); $('[data-weava-evidence], [data-weava-author]').remove();
  ($('main').length ? $('main').first() : $('body')).append(details);
  return $.html();
}
export function pageMetadata(entry: Entry | undefined, release: Release, url: URL, options: { preview?: boolean; missing?: boolean; html?: string; media?: boolean; contribution?: MetadataContribution } = {}): PageMetadata {
  const settings = release.settings, base = settings.domain.replace(/\/$/, ''), seo = { ...options.contribution, ...entry?.seo };
  const socialTitle = seo.title || entry?.title || siteText(settings.language,options.missing ? '页面未找到' : '搜索');
  const contentType = release.types.find(type => type.id === entry?.type);
  const templates = { ...settings.seo?.templates, ...contentType?.seoTemplates };
  const contentDescription = entry?.description.trim() || (!entry || entry.path === '/' ? settings.description.trim() : '');
  const variables: Record<string, string> = { title: entry?.title || socialTitle, description: contentDescription,
    siteName: settings.name, type: contentType?.label || '', author: entry?.author || '',
    page: '1' };
  const expand = (template: string) => template.replace(/\{(title|description|siteName|type|author|page)\}/g, (_match, key: string) => variables[key]).replace(/\s+/g, ' ').trim();
  let description = seo.description ?? contentDescription;
  const {canonical, pagination, filtered, wordpressPage} = canonicalLocation(entry, release, url, seo.canonical);
  variables.page = String(Math.max(1, ...Object.values(pagination)));
  const templateDescription = entry && seo.description === undefined && templates.description ? expand(templates.description) : '';
  if (templateDescription) description = templateDescription;
  const hidden = options.preview || entry?.visibility === 'private';
  const indexable = !hidden && !options.missing && !!entry && entry.indexable !== false && !filtered;
  let robots = hidden ? 'noindex,nofollow' : indexable ? 'index,follow' : 'noindex,follow';
  const sourceRobots = publishedSource(entry)?.wordpressSeo?.robots;
  if (!hidden && typeof sourceRobots === 'string') {
    const inherited = sourceRobots.split(',').map((value: string) => value.trim()).filter((value: string) => /^(max-(image-preview|snippet|video-preview):|nosnippet$|noimageindex$|notranslate$)/i.test(value));
    if (inherited.length) robots += ',' + inherited.join(',');
  }
  const cover = entry && !seo.image ? contentCover(entry) : '';
  const pageImage = seo.image || cover;
  const image = pageImage || settings.seo?.image || settings.logo || '';
  const imageUrl = image ? webUrl(image, base) : '';
  const {graph, article} = metadataGraph({
    entry, release, seo, base, canonical, socialTitle, description, image, imageUrl, pageImage, hidden, options,
  });
  const templateTitle = entry && !seo.title && templates.title ? expand(templates.title) : '';
  let title = seo.documentTitle || templateTitle || (socialTitle === settings.name ? socialTitle : `${socialTitle} · ${settings.name}`);
  if (wordpressPage && wordpressPage > 1) {
    const archive = publishedSource(entry)!.wordpressArchive;
    const result = queryEntries(release.entries.filter(entry => entry.visibility !== 'private'), { kind: 'content', type: archive.contentType,
      author: archive.author, category: archive.category, tag: archive.tag, pageSize: archive.pageSize }, release.types, release.terms);
    title = archive.titleTemplate ? archive.titleTemplate.replaceAll('{page}', String(wordpressPage)).replaceAll('{pages}', String(result.pages)) : `${title} - 第${wordpressPage}页`;
  } else if (Object.keys(pagination).length && !seo.documentTitle && !templates.title?.includes('{page}')) {
    const pageLabel = siteText(settings.language, '第 {page} 页', { page: variables.page });
    if (!socialTitle.endsWith(pageLabel) && !title.endsWith(pageLabel)) title += ` · ${pageLabel}`;
  }
  return { title, socialTitle, description, canonical, canonicalTag: publishedSource(entry)?.wordpressSeo?.canonicalPresent !== false, robots,
    image: imageUrl, imageAlt: seo.imageAlt || '', ogType: article ? 'article' : 'website', language: settings.language, siteName: settings.name, icon: settings.logo,
    schema: { '@context': 'https://schema.org', '@graph': graph }, indexable, pagination,
    sources: {
      title: entry?.seo?.documentTitle || entry?.seo?.title ? '单篇设置' : seo.documentTitle || seo.title ? '扩展设置' : templateTitle ? (contentType?.seoTemplates?.title ? '内容类型模板' : '网站默认模板') : '文章标题',
      description: entry?.seo?.description !== undefined ? '单篇设置' : seo.description !== undefined ? '扩展设置' : templateDescription ? (contentType?.seoTemplates?.description ? '内容类型模板' : '网站默认模板') : entry?.description?.trim() ? '文章摘要' : description ? '网站简介' : '',
      image: entry?.seo?.image ? '单篇设置' : seo.image ? '扩展设置' : cover ? '内容封面' : settings.seo?.image ? '网站默认图' : image ? '网站标志' : '',
    } };
}
/** Apply the same metadata contract to full-document extension renders. */
export function composeMetadata(html: string, meta: PageMetadata, options: { preview?: boolean; embedded?: boolean; track?: boolean; releaseId?: string } = {}) {
  const $ = load(html);
  $('head title, head meta[name="description"], head meta[name="robots"], head link[rel="canonical"], head meta[property^="og:"], head meta[name^="twitter:"], script[data-weava-seo]').remove();
  if (meta.icon !== undefined) $('head link').filter((_index, element) => /(^|\s)icon(\s|$)/i.test($(element).attr('rel') ?? '')).remove();
  // Legacy JSON-LD remains available as extra properties, while identity and indexing stay authoritative.
  const graph = [...meta.schema['@graph']];
  $('script[type="application/ld+json"]').each((_i, element) => {
    try {
      const value = JSON.parse($(element).html() || ''), nodes = Array.isArray(value) ? value : value['@graph'] ?? [value];
      for (const node of nodes) {
        if (!node || !node['@type']) continue;
        const primary = schemaTypes.includes(node['@type']) && (!node.url || node.url === meta.canonical);
        const index = primary ? graph.findIndex((item) => item['@id'] === meta.canonical + '#content') : graph.findIndex((item) => node['@id'] ? item['@id'] === node['@id'] : item['@type'] === node['@type'] && (!node.url || item.url === node.url));
        const extra = { ...node };
        if (primary) for (const key of ['headline', 'name', 'url', 'datePublished', 'dateModified', 'author', 'citation', 'publisher']) delete extra[key];
        if (index < 0) graph.push(extra); else graph[index] = { ...extra, ...graph[index] };
      }
      $(element).remove();
    } catch { /* Keep malformed extension JSON-LD visible to the audit. */ }
  });
  $('head').append(metadataHead({ ...meta, schema: { ...meta.schema, '@graph': graph } }));
  if (options.preview) $('script').not('[type="application/ld+json"]').remove();
  $('body').attr('data-track', options.track ? 'true' : 'false');
  if (options.releaseId) $('body').attr('data-release', options.releaseId);
  if (options.track && !$('script[src="/weava-analytics.js"]').length) $('body').append('<script src="/weava-analytics.js" defer></script>');
  if (!options.embedded && $('[data-copy-code]').length && !$('script[src="/weava-code.js"]').length) $('body').append('<script src="/weava-code.js" defer></script>');
  return $.html();
}
export function siteIconHead(logo: string) {
  return logo ? `<link rel="icon" href="${e(logo)}" data-weava-site-icon>` : '';
}
export function metadataHead(meta: PageMetadata) {
  return siteIconHead(meta.icon ?? '') + `<title>${e(meta.title)}</title><meta name="description" content="${e(meta.description)}"><meta name="robots" content="${meta.robots}">${meta.canonicalTag === false ? '' : `<link rel="canonical" href="${e(meta.canonical)}">`}<meta property="og:title" content="${e(meta.socialTitle)}"><meta property="og:description" content="${e(meta.description)}"><meta property="og:url" content="${e(meta.canonical)}"><meta property="og:type" content="${meta.ogType}"><meta property="og:site_name" content="${e(meta.siteName)}"><meta property="og:locale" content="${e(meta.language.replace('-', '_'))}"><meta name="twitter:card" content="${meta.image ? 'summary_large_image' : 'summary'}">${meta.image ? `<meta property="og:image" content="${e(meta.image)}"><meta property="og:image:alt" content="${e(meta.imageAlt)}"><meta name="twitter:image" content="${e(meta.image)}">` : ''}<script type="application/ld+json" data-weava-seo>${JSON.stringify(meta.schema).replaceAll('<', '\\u003c')}</script>`;
}
