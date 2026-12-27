import * as z from 'zod';
export const schemaTypes = [
  'Article',
  'TechArticle',
  'WebPage',
  'CollectionPage',
  'AboutPage',
  'ProfilePage',
  'Product',
  'SoftwareApplication',
  'CreativeWork',
] as const;
export const seoSchema = z.object({
  title: z.string().max(300).optional(),
  description: z.string().max(2000).optional(),
  documentTitle: z.string().max(600).optional(),
  canonical: z.string().optional(),
  image: z.string().optional(),
  imageAlt: z.string().optional(),
  schemaType: z.enum(schemaTypes).optional(),
  authorType: z.enum(['Person', 'Organization']).optional(),
  authorUrl: z.string().optional(),
  authorBio: z.string().max(500).optional(),
});
export const seoTemplatesSchema = z
  .object({
    title: z.string().max(600).optional(),
    description: z.string().max(2000).optional(),
  })
  .refine(
    (value) =>
      Object.values(value).every(
        (template) =>
          !template ||
          !/\{([^{}]+)\}/g.test(
            template.replace(/\{(title|description|siteName|type|author|page)\}/g, ''),
          ),
      ),
    'SEO 模板仅支持 title、description、siteName、type、author、page 变量。',
  );
export const siteSeoSchema = z.object({
  publisherType: z.enum(['Person', 'Organization']).optional(),
  publisherName: z.string().optional(),
  publisherUrl: z.string().optional(),
  image: z.string().optional(),
  sameAs: z.array(z.string()).max(30).optional(),
  templates: seoTemplatesSchema.optional(),
});
export const evidenceSchema = z.object({
  id: z.string().min(1),
  claim: z.string().default(''),
  title: z.string().default(''),
  url: z.string().default(''),
  status: z.enum(['pending', 'verified']).default('pending'),
  verifiedAt: z.string().optional(),
  validUntil: z.string().optional(),
});
export type Evidence = z.infer<typeof evidenceSchema>;
export type Seo = z.infer<typeof seoSchema>;
