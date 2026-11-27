import { load } from 'cheerio';
import { defaultSettings, type Settings } from '@weava/contracts';
import { normalizePath } from './paths.ts';
import { renderDocument } from './documents.ts';
import { entryMediaReferences } from './media-references.ts';
import { readWordPressSource } from './wordpress-source.ts';
import { convertWordPressContent } from './wordpress-source-content.ts';

/** Preparation validates and converts the source without changing the target. */
export function prepareWordPressImport(source: string, target: string) {
  const input = readWordPressSource(source),
    converted = convertWordPressContent(input);
  const { raw, articles, home, media, replacements } = input;
  const { entries, categories, redirects, paths, skipped } = converted;
  // Export archives contain originals and WordPress size variants. Import only
  // the actual destinations used by bodies, image links, covers and fields.
  const referenced = new Set(entries.flatMap((entry) => [...entryMediaReferences(entry)]));
  for (const [hash, item] of media) if (!referenced.has(item.url)) media.delete(hash);
  const retainedUrls = new Set([...media.values()].map((item) => item.url));
  for (const [oldPath] of redirects) if (paths.has(oldPath)) redirects.delete(oldPath);
  for (const [from, to] of replacements)
    if (from.startsWith('/wp-content/uploads/') && retainedUrls.has(to))
      redirects.set(normalizePath(from), { target: to });
  const unresolved: any[] = [];
  for (const entry of entries) {
    const $ = load(renderDocument(entry.document));
    $('a[href^="/"],img[src^="/"]').each((_i, node) => {
      const url = $(node).attr('href') ?? $(node).attr('src') ?? '';
      const parsed = new URL(url, home);
      const path = normalizePath(parsed.pathname);
      const queryKey =
        path === '/' && parsed.searchParams.has('p') ? '/?p=' + parsed.searchParams.get('p') : path;
      if (
        !paths.has(path) &&
        !redirects.has(queryKey) &&
        !path.startsWith('/media/') &&
        !['/rss.xml', '/sitemap.xml', '/search/'].includes(path)
      )
        unresolved.push({ id: entry.id, url });
    });
  }
  const settings: Settings = {
    ...defaultSettings,
    name: raw.options.blogname,
    description: raw.options.blogdescription,
    domain: home.origin,
    language: raw.options.WPLANG?.replace('_', '-') || 'zh-CN',
    timezone: raw.options.timezone_string || 'Asia/Shanghai',
    footer: '© ' + raw.options.blogname,
    navigation: [
      { label: '首页', url: '/' },
      ...[...categories].map(([slug, term]) => ({
        label: term.name,
        url: '/' + (raw.options.category_base || 'category') + '/' + slug + '/',
      })),
    ],
    taxonomies: [...categories].map(([id, term]) => ({
      id,
      label: term.name,
      description: term.description,
    })),
  };
  const summary = {
    source,
    target,
    articles: entries.filter((e) => e.kind === 'content').length,
    publicArticles: entries.filter((e) => e.kind === 'content' && e.visibility === 'public').length,
    privateArticles: entries.filter((e) => e.visibility === 'private').length,
    pages: entries.filter((e) => e.kind === 'page').length,
    media: media.size,
    redirects: redirects.size,
    convertedAlignmentMarkers: articles.reduce(
      (count, a) => count + (a.source_fields.post_content.match(/\{\.alignnone\}/g)?.length ?? 0),
      0,
    ),
    skipped,
    unresolved,
  };
  return { source, target, entries, media, redirects, settings, summary };
}
export type WordPressImportPlan = ReturnType<typeof prepareWordPressImport>;
