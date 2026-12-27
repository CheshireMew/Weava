import * as z from 'zod';
import { contentSorts } from './content-query.ts';
import { blockSchema } from './layout.ts';
import { seoSchema, evidenceSchema } from './seo.ts';
export const documentSchema = z.discriminatedUnion('format', [
  z.object({ version: z.literal(1), format: z.literal('markdown'), source: z.string() }),
  z.object({
    version: z.literal(1),
    format: z.literal('lexical'),
    source: z.record(z.string(), z.unknown()),
  }),
  z.object({ version: z.literal(1), format: z.literal('html'), source: z.string() }),
]);
export type Document = z.infer<typeof documentSchema>;
const timestamp = z.string().refine((value) => Number.isFinite(Date.parse(value)), '日期无效');
export const entrySchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['content', 'page']),
  type: z.string().default('post'),
  title: z.string().max(300),
  path: z.string().startsWith('/'),
  description: z.string().default(''),
  summaryMode: z.enum(['manual', 'marker', 'auto']).default('auto'),
  rssMode: z.enum(['inherit', 'summary', 'full']).optional(),
  author: z.string().default(''),
  cover: z.string().default(''),
  defaultCoverId: z.number().int().positive().optional(),
  categories: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  termIds: z.object({ categories: z.array(z.string()), tags: z.array(z.string()) }).optional(),
  fields: z.record(z.string(), z.any()).default({}),
  document: documentSchema.default({ version: 1, format: 'markdown', source: '' }),
  blocks: z.array(blockSchema).default([]),
  template: z.string().optional(),
  status: z.enum(['draft', 'published', 'archived']).default('draft'),
  visibility: z.enum(['public', 'private']).default('public'),
  indexable: z.boolean().default(true),
  allowComments: z.boolean().default(true),
  editorial: z
    .object({
      featured: z.boolean().default(false),
      weight: z.number().finite().default(0),
      relatedIds: z.array(z.string()).max(20).default([]),
    })
    .optional(),
  documentation: z
    .object({
      group: z.string().trim().min(1).max(100),
      order: z.number().finite().default(0),
      parentId: z.string().optional(),
    })
    .optional(),
  createdAt: timestamp.optional(),
  updatedAt: timestamp.optional(),
  publishedAt: timestamp.optional(),
  compatibility: z.record(z.string(), z.any()).optional(),
  source: z.record(z.string(), z.any()).optional(),
  seo: seoSchema.optional(),
  evidence: z.array(evidenceSchema).max(200).optional(),
});
export type Entry = z.infer<typeof entrySchema>;
export const contentViewSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(100),
  archived: z.boolean().default(false),
  query: z.object({
    kind: z.enum(['content', 'page']),
    type: z.string().optional(),
    query: z.string().optional(),
    status: z.enum(['all', 'published', 'changed', 'draft', 'archived']).optional(),
    visibility: z.enum(['all', 'public', 'private']).optional(),
    category: z.string().optional(),
    tag: z.string().optional(),
    fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    sort: z.enum(contentSorts).optional(),
  }),
});
export type ContentView = z.infer<typeof contentViewSchema>;
export const creationTemplateSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(100),
  archived: z.boolean().default(false),
  kind: z.enum(['content', 'page']),
  type: z.string().default('post'),
  initial: entrySchema
    .pick({
      title: true,
      description: true,
      summaryMode: true,
      allowComments: true,
      editorial: true,
      documentation: true,
      author: true,
      cover: true,
      categories: true,
      tags: true,
      termIds: true,
      fields: true,
      document: true,
      blocks: true,
      template: true,
      seo: true,
      visibility: true,
      indexable: true,
    })
    .partial(),
});
export type CreationTemplate = z.infer<typeof creationTemplateSchema>;
export interface Term {
  id: string;
  kind: 'category' | 'tag';
  label: string;
  slug: string;
  parentId?: string;
  archived?: boolean;
}
