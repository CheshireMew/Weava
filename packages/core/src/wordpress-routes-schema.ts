import { z } from '@weava/contracts';

const archiveSchema = z.object({
  contentType: z.string().default('post'),
  category: z.string().optional(),
  tag: z.string().optional(),
  author: z.string().optional(),
  pageSize: z.number().int().min(1).max(100),
  targetPath: z.string().optional(),
  titleTemplate: z.string().optional(),
});
export const wordpressRoutesSchema = z.object({
  schema: z.literal('wordpress-routes-v1'),
  origin: z.url(),
  capturedAt: z.iso.datetime(),
  sitemaps: z.array(z.string()).default([]),
  randomPaths: z.array(z.string()).default([]),
  sitemapGroups: z.array(z.object({ path: z.string(), paths: z.array(z.string()) })).optional(),
  robotsText: z.string().optional(),
  httpRedirects: z
    .array(
      z.object({
        path: z.string(),
        target: z.string(),
        status: z.union([z.literal(301), z.literal(302), z.literal(308)]),
      }),
    )
    .optional(),
  routes: z
    .array(
      z.object({
        path: z.string(),
        kind: z.enum(['article', 'page', 'moment', 'archive']),
        title: z.string(),
        sourceId: z.string().optional(),
        sourceType: z.string().optional(),
        author: z.string().optional(),
        publishedAt: z.iso.datetime().optional(),
        modifiedAt: z.iso.datetime().optional(),
        html: z.string().optional(),
        documentTitle: z.string(),
        description: z.string(),
        canonical: z.url(),
        robots: z.string().optional(),
        image: z.string().optional(),
        sitemapImage: z.string().optional(),
        canonicalPresent: z.boolean().optional(),
        responsePath: z.string().optional(),
        indexable: z.boolean(),
        archive: archiveSchema.optional(),
      }),
    )
    .min(1),
});

export type WordPressRoutes = z.infer<typeof wordpressRoutesSchema>;
export type WordPressRoute = WordPressRoutes['routes'][number];
export interface RouteConflict {
  path: string;
  reason: string;
}
