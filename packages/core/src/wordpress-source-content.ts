import { readFileSync } from 'node:fs';
import { load } from 'cheerio';
import { entrySchema, WeavaError, type Entry } from '@weava/contracts';
import { inside } from '../../runtime-common/src/paths.ts';
import { normalizePath } from './paths.ts';
import { plain, renderDocument } from './documents.ts';
import { sourceContentHash } from './source-content.ts';
import { wordpressMarkdownRewriter } from './wordpress-source-links.ts';
import type { WordPressSource } from './wordpress-source.ts';

function convertArticles(input: WordPressSource) {
  const { source, articles, assets, home, media, replacements } = input;
  const rewrite = wordpressMarkdownRewriter(home, replacements);
  const entries: Entry[] = [];
  const categories = new Map<string, any>(),
    tags = new Map<string, any>();
  const redirects = new Map<string, { target: string; entryId?: string }>();
  redirects.set('/feed/', { target: '/rss.xml' });
  const skipped: any[] = [];
  const paths = new Map<string, string>();
  for (const article of articles) {
    if (article.status === 'auto-draft' && !article.source_fields.post_content) {
      skipped.push({
        id: article.id,
        reason: '空自动草稿',
        preservedInSource: true,
      });
      continue;
    }
    const visibility = article.status === 'private' ? 'private' : 'public';
    const category = article.categories[0]?.slug ?? 'posts';
    const path = normalizePath(
      article.status === 'private'
        ? '/' + category + '/' + article.slug + '/'
        : new URL(article.original_url, home).pathname,
    );
    const originalBody = readFileSync(inside(source, article.body_file), 'utf8');
    const body = rewrite(originalBody);
    const title = load('<span>' + article.title + '</span>')('span').text();
    const metadata = article.postmeta ?? {};
    const date = (gmt: string) =>
      gmt && !gmt.startsWith('0000-') ? gmt.replace(' ', 'T') + 'Z' : undefined;
    const description =
      metadata.seo_desc?.[0] ||
      article.excerpt ||
      plain(renderDocument({ version: 1, format: 'markdown', source: body })).slice(0, 160);
    const coverAsset = assets.find((a) => a.local_path === article.cover_local_path);
    const value = entrySchema.parse({
      id: 'wordpress:' + article.id,
      kind: 'content',
      type: 'post',
      title,
      path,
      visibility,
      status: ['publish', 'private'].includes(article.status)
        ? 'published'
        : article.status === 'trash'
          ? 'archived'
          : 'draft',
      author: article.author?.display_name ?? '',
      description: plain(description),
      cover: coverAsset ? (media.get(coverAsset.sha256)?.url ?? '') : '',
      categories: article.categories.map((t: any) => t.name),
      tags: article.tags.map((t: any) => t.name),
      document: { version: 1, format: 'markdown', source: body },
      createdAt: date(article.created_at_gmt),
      publishedAt: date(article.created_at_gmt),
      source: {
        system: 'wordpress',
        id: article.id,
        originalUrl: article.original_url,
        originalStatus: article.status,
        originalSlug: article.slug,
        originalBodySha256: article.body_sha256,
        modifiedAt: date(article.modified_at_gmt),
        metadata,
        categories: article.categories,
        tags: article.tags,
      },
    });
    value.source!.importedContentHash = sourceContentHash(value);
    entries.push(value);
    paths.set(path, value.id);
    for (const term of article.categories)
      if (visibility === 'public') categories.set(term.slug, term);
    for (const term of article.tags) if (visibility === 'public') tags.set(term.slug, term);
    redirects.set('/?p=' + article.id, { target: path, entryId: value.id });
    for (const oldSlug of metadata._wp_old_slug ?? []) {
      const oldPath = normalizePath(
        path.slice(0, path.lastIndexOf('/', path.length - 2) + 1) + oldSlug + '/',
      );
      if (oldPath !== path) redirects.set(oldPath, { target: path, entryId: value.id });
    }
  }
  return { entries, categories, tags, redirects, skipped, paths };
}

function addArchivePages(input: WordPressSource, converted: ReturnType<typeof convertArticles>) {
  const { raw } = input,
    { entries, categories, tags, paths } = converted;
  const page = (id: string, title: string, path: string, blocks: any[]) =>
    entrySchema.parse({
      id,
      kind: 'page',
      title,
      path,
      blocks,
      status: 'published',
    });
  const block = (id: string, type: string, props: any) => ({ id, type, props });
  entries.push(
    page('wordpress:home', raw.options.blogname, '/', [
      block('blog-heading', 'hero', {
        title: raw.options.blogname,
        description: raw.options.blogdescription,
      }),
      block('blog-articles', 'content-list', {
        contentType: 'post',
        limit: 500,
      }),
    ]),
  );
  for (const [taxonomy, terms, basePath] of [
    ['category', categories, raw.options.category_base || 'category'],
    ['tag', tags, raw.options.tag_base || 'tag'],
  ] as const) {
    for (const [slug, term] of terms) {
      const path = normalizePath('/' + basePath + '/' + slug + '/');
      if (paths.has(path)) continue;
      entries.push(
        page('wordpress:' + taxonomy + ':' + term.term_id, term.name, path, [
          block('archive-heading', 'hero', {
            title: term.name,
            description: term.description || '',
          }),
          block('archive-articles', 'content-list', {
            [taxonomy]: term.name,
            contentType: 'post',
            limit: 500,
          }),
        ]),
      );
    }
  }
  for (const entry of entries) {
    const existing = paths.get(entry.path);
    if (existing && existing !== entry.id)
      throw new WeavaError('WordPress 来源网址重复：' + entry.path);
    paths.set(entry.path, entry.id);
  }
}

export function convertWordPressContent(input: WordPressSource) {
  const converted = convertArticles(input);
  addArchivePages(input, converted);
  return converted;
}
