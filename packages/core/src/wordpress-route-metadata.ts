import type { Entry } from '@weava/contracts';
import { normalizePath } from './paths.ts';
import type { WordPressRoute, WordPressRoutes } from './wordpress-routes-schema.ts';

/** SEO and archive layout describe the imported route, separately from its body conversion. */
export function applyWordPressRouteMetadata(
  value: Entry,
  route: WordPressRoute,
  snapshot: WordPressRoutes,
  path: string,
) {
  value.seo = {
    ...value.seo,
    documentTitle: route.documentTitle,
    description: route.description,
    canonical: route.canonical,
    ...(route.image ? { image: route.image } : {}),
  };
  value.indexable = route.indexable && !snapshot.randomPaths.includes(path);
  value.source = {
    system: 'wordpress',
    modifiedAt: route.modifiedAt,
    ...value.source,
    wordpressRoute: path,
  };
  if (route.robots !== undefined)
    value.source.wordpressSeo = {
      robots: route.robots,
      canonicalPresent: route.canonicalPresent,
    };
  if (route.responsePath) value.source.wordpressResponsePath = route.responsePath;
  if (route.sitemapImage !== undefined) value.source.wordpressSitemapImage = route.sitemapImage;
  if (snapshot.sitemapGroups)
    value.source.wordpressSitemapGroups = snapshot.sitemapGroups
      .filter((group) => group.paths.some((item) => normalizePath(item) === path))
      .map((group) => group.path);
  if (path === '/')
    value.source.wordpressCompatibility = {
      sitemaps: snapshot.sitemaps,
      randomPaths: snapshot.randomPaths,
      sitemapGroups: snapshot.sitemapGroups,
      robotsText: snapshot.robotsText,
      httpRedirects: snapshot.httpRedirects,
    };
  if (route.archive) {
    value.source.wordpressArchive = route.archive;
    const {
      contentType,
      pageSize,
      targetPath: _target,
      titleTemplate: _title,
      ...filters
    } = route.archive;
    if (!route.archive.targetPath || route.archive.targetPath === path) {
      const lists = value.blocks.filter((block) => ['content-list', 'cards'].includes(block.type));
      if (lists.length) {
        value.blocks = value.blocks.map((block) =>
          lists.includes(block)
            ? {
                ...block,
                props: {
                  ...block.props,
                  contentType,
                  limit: pageSize,
                  ...filters,
                },
              }
            : block,
        );
        if (!value.blocks.some((block) => ['entry-heading', 'hero'].includes(block.type)))
          value.blocks.unshift({
            id: 'archive-heading',
            type: 'entry-heading',
            props: { cover: 'hide' },
          });
      } else
        value.blocks = [
          {
            id: 'archive-heading',
            type: 'entry-heading',
            props: { cover: 'hide' },
          },
          {
            id: 'archive-list',
            type: 'content-list',
            props: { contentType, limit: pageSize, ...filters },
          },
        ];
    } else
      value.blocks = value.blocks.map((block) =>
        ['content-list', 'cards'].includes(block.type)
          ? { ...block, props: { ...block.props, limit: pageSize } }
          : block,
      );
  }
}
