import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'cheerio';
import type { Site } from './site.ts';
import { normalizePath } from './paths.ts';
import type { WordPressRoutes } from './wordpress-routes-schema.ts';

export function wordpressRouteMedia(site: Pick<Site, 'store'>, target: string) {
  const media = new Map(
    site.store
      .list('redirect')
      .filter((row) => row.id.startsWith('/wp-content/uploads/'))
      .map((row) => [row.id, row.value.target as string]),
  );
  const mediaManifest = join(target, 'imports', 'wordpress', 'media-url-map.json');
  if (existsSync(mediaManifest)) {
    const byHash = new Map(
      site.store.list('media').map((row) => [row.value.hash, row.value.url as string]),
    );
    for (const asset of JSON.parse(readFileSync(mediaManifest, 'utf8').replace(/^\uFEFF/, ''))) {
      const local = byHash.get(asset.sha256);
      if (!local) continue;
      for (const url of [asset.source_url, ...(asset.original_urls ?? [])])
        if (url) media.set(url, local);
    }
  }
  return media;
}

export function wordpressRouteHtml(snapshot: WordPressRoutes, media: Map<string, string>) {
  const origin = new URL(snapshot.origin).origin;
  const sourcePaths = new Set(snapshot.routes.map((route) => normalizePath(route.path)));
  const rewrite = (html: string, path: string, preserveEmbeds = false) => {
    const $ = load(html, null, false);
    // Imported pages use native rendering; old theme scripts and forms are not executable content.
    $(
      preserveEmbeds ? 'script,style,form,object,embed' : 'script,style,form,iframe,object,embed',
    ).remove();
    $('img').each((_i, node) => {
      const image = $(node),
        original =
          image.attr('data-src') || image.attr('data-original') || image.attr('data-lazy-src');
      if (original) image.attr('src', original);
      image
        .removeAttr('data-src')
        .removeAttr('data-original')
        .removeAttr('data-lazy-src')
        .removeAttr('data-srcset');
    });
    $('[href],[src],[poster],[srcset]').each((_i, node) => {
      for (const attribute of ['href', 'src', 'poster']) {
        const value = $(node).attr(attribute);
        if (!value) continue;
        if (media.has(value)) {
          $(node).attr(attribute, media.get(value)!);
          continue;
        }
        if (value === new URL(origin).host) {
          $(node).attr(attribute, '/');
          continue;
        }
        try {
          const url = new URL(value, new URL(path, origin));
          let pathname = decodeURI(url.pathname);
          if (pathname.endsWith('.html/') && sourcePaths.has(pathname.slice(0, -1)))
            pathname = pathname.slice(0, -1);
          if (url.origin === origin)
            $(node).attr(
              attribute,
              media.get(normalizePath(pathname)) ?? pathname + url.search + url.hash,
            );
        } catch {}
      }
      // The media renderer supplies new responsive sizes; old WP derivative lists are not needed.
      $(node).removeAttr('srcset').removeAttr('sizes');
    });
    return $.html();
  };
  function originalImages(html: string, path: string) {
    const originals: Record<string, string> = {},
      $ = load(html, null, false);
    $('img').each((_i, node) => {
      const original =
        $(node).attr('data-src') ||
        $(node).attr('data-original') ||
        $(node).attr('data-lazy-src') ||
        $(node).attr('src');
      if (!original) return;
      try {
        const url = new URL(original, new URL(path, origin));
        const local =
          media.get(original) ??
          (url.origin === origin ? media.get(normalizePath(url.pathname)) : undefined);
        if (local) originals[local] = url.href;
      } catch {}
    });
    return originals;
  }
  return { rewrite, originalImages };
}
export type RouteHtml = ReturnType<typeof wordpressRouteHtml>;
