import * as z from 'zod';
import {contentSorts} from './content-query.ts';
export {contentSorts,type ContentSort} from './content-query.ts';
export { z };
export * from './urls.ts';
export * from './timezone.ts';
export * from './site-locale.ts';
export * from './blocks.ts';
export * from './analytics.ts';
export * from './fields.ts';
export * from './content-blocks.ts';
export * from './content-format.ts';
export * from './referral-links.ts';
export const VERSION = '0.2.0';
export const API_VERSION = 1;
export const schemaTypes = ['Article', 'TechArticle', 'WebPage', 'CollectionPage', 'AboutPage', 'ProfilePage', 'Product', 'SoftwareApplication', 'CreativeWork'] as const;
export const seoSchema = z.object({
  title: z.string().max(300).optional(), description: z.string().max(2000).optional(),
  documentTitle: z.string().max(600).optional(),
  canonical: z.string().optional(), image: z.string().optional(), imageAlt: z.string().optional(),
  schemaType: z.enum(schemaTypes).optional(), authorType: z.enum(['Person', 'Organization']).optional(), authorUrl: z.string().optional(),
  authorBio: z.string().max(500).optional(),
});
export const seoTemplatesSchema = z.object({
  title: z.string().max(600).optional(), description: z.string().max(2000).optional(),
}).refine(value => Object.values(value).every(template => !template || !/\{([^{}]+)\}/g.test(template.replace(/\{(title|description|siteName|type|author|page)\}/g, ''))), 'SEO 模板仅支持 title、description、siteName、type、author、page 变量。');
export const siteSeoSchema = z.object({
  publisherType: z.enum(['Person', 'Organization']).optional(), publisherName: z.string().optional(),
  publisherUrl: z.string().optional(), image: z.string().optional(), sameAs: z.array(z.string()).max(30).optional(),
  templates: seoTemplatesSchema.optional(),
});
export const evidenceSchema = z.object({
  id: z.string().min(1), claim: z.string().default(''), title: z.string().default(''), url: z.string().default(''),
  status: z.enum(['pending', 'verified']).default('pending'), verifiedAt: z.string().optional(), validUntil: z.string().optional(),
});
export type Evidence = z.infer<typeof evidenceSchema>;
export type Seo = z.infer<typeof seoSchema>;
export const fieldSchema: z.ZodType<FieldDefinition> = z.lazy(() =>
  z.object({
    key: z.string().regex(/^[a-zA-Z][\w-]*$/),
    label: z.string().min(1),
    type: z.enum([
      'text',
      'richtext',
      'number',
      'boolean',
      'date',
      'select',
      'media',
      'reference',
      'group',
    ]),
    required: z.boolean().optional(),
    multiple: z.boolean().optional(),
    options: z.array(z.string()).optional(),
    optionLabels: z.record(z.string(), z.string()).optional(),
    filterable: z.boolean().optional(),
    fields: z.array(fieldSchema).optional(),
    defaultValue: z.unknown().optional(),
    min: z.number().finite().optional(), max: z.number().finite().optional(),
    minLength: z.number().int().nonnegative().optional(), maxLength: z.number().int().nonnegative().optional(),
    minItems: z.number().int().nonnegative().optional(), maxItems: z.number().int().nonnegative().optional(),
    condition: z.object({ field: z.string().min(1), operator: z.enum(['equals', 'notEquals', 'hasValue']), value: z.union([z.string(), z.number(), z.boolean()]).optional() }).optional(),
    referenceTypes: z.array(z.string().min(1)).min(1).optional(),
    referenceFilters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    summaryField: z.string().optional(),
    widget: z.string().optional(), pattern: z.string().max(500).optional(),
  }),
);
export interface FieldDefinition {
  key: string;
  label: string;
  type:
    | 'text'
    | 'richtext'
    | 'number'
    | 'boolean'
    | 'date'
    | 'select'
    | 'media'
    | 'reference'
    | 'group';
  required?: boolean;
  multiple?: boolean;
  options?: string[];
  optionLabels?: Record<string,string>;
  filterable?: boolean;
  fields?: FieldDefinition[];
  defaultValue?: unknown;
  min?: number; max?: number;
  minLength?: number; maxLength?: number;
  minItems?: number; maxItems?: number;
  condition?: { field: string; operator: 'equals' | 'notEquals' | 'hasValue'; value?: string | number | boolean };
  referenceTypes?: string[];
  referenceFilters?: Record<string, string | number | boolean>;
  summaryField?: string;
  widget?: string; pattern?: string;
}
export const fieldWidgetSchema = z.object({ label: z.string().min(1), type: z.enum(['text','number']), control: z.enum(['color','range','textarea','url']), pattern: z.string().max(500).optional(), min: z.number().finite().optional(), max: z.number().finite().optional(), minLength: z.number().int().nonnegative().optional(), maxLength: z.number().int().nonnegative().optional() });
export type FieldWidget = z.infer<typeof fieldWidgetSchema>;
export const typeSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  label: z.string().min(1),
  fields: z.array(fieldSchema),
  format: z.enum(['article','note']).optional(),
  allowedBlocks: z.array(z.string().min(1)).optional(),
  pathPrefix: z.string().default('/posts/'),
  template: z.string().default('article'),
  schemaType: z.enum(schemaTypes).optional(),
  seoTemplates: seoTemplatesSchema.optional(),
  admin: z.object({
    fields: z.array(z.object({ key: z.string(), width: z.enum(['full', 'half']).default('full') })).optional(),
    columns: z.array(z.string()).optional(),
    sort: z.enum(['title', '-title', 'publishedAt', '-publishedAt', 'updatedAt', '-updatedAt']).optional(),
  }).optional(),
});
export type ContentType = z.infer<typeof typeSchema>;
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
export interface Block {
  id: string;
  type: string;
  props: Record<string, any>;
  children?: Block[];
  bindings?: Record<string, { source: 'entry' | 'field' | 'site'; key: string }>;
  style?: {
    width?: 'normal' | 'wide' | 'full'; align?: 'left' | 'center' | 'right';
    padding?: number; gap?: number; background?: string;
    textColor?: string; fontSize?: number; headingSize?: number;
    columns?: { desktop: number; tablet: number; mobile: number };
  };
}
export const blockSchema: z.ZodType<Block> = z.lazy(() =>
  z.object({
    id: z.string().min(1),
    type: z.string().min(1),
    props: z.record(z.string(), z.any()).default({}),
    children: z.array(blockSchema).optional(),
    bindings: z.record(z.string(), z.object({ source: z.enum(['entry', 'field', 'site']), key: z.string().min(1) })).optional(),
    style: z.object({ width: z.enum(['normal', 'wide', 'full']).optional(), align: z.enum(['left', 'center', 'right']).optional(),
      padding: z.number().min(0).max(160).optional(), gap: z.number().min(0).max(120).optional(),
      background: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
      textColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
      fontSize: z.number().min(14).max(32).optional(), headingSize: z.number().min(20).max(72).optional(),
      columns: z.object({ desktop: z.number().int().min(1).max(6), tablet: z.number().int().min(1).max(4), mobile: z.number().int().min(1).max(2) }).optional() }).optional(),
  }),
);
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
  editorial: z.object({ featured: z.boolean().default(false), weight: z.number().finite().default(0), relatedIds: z.array(z.string()).max(20).default([]) }).optional(),
  documentation: z.object({ group: z.string().trim().min(1).max(100), order: z.number().finite().default(0), parentId: z.string().optional() }).optional(),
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
  id: z.string().min(1), name: z.string().trim().min(1).max(100), archived: z.boolean().default(false),
  query: z.object({
    kind: z.enum(['content', 'page']), type: z.string().optional(), query: z.string().optional(),
    status: z.enum(['all', 'published', 'changed', 'draft', 'archived']).optional(),
    visibility: z.enum(['all', 'public', 'private']).optional(), category: z.string().optional(), tag: z.string().optional(),
    fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    sort: z.enum(contentSorts).optional(),
  }),
});
export type ContentView = z.infer<typeof contentViewSchema>;
export const creationTemplateSchema = z.object({
  id: z.string().min(1), name: z.string().trim().min(1).max(100), archived: z.boolean().default(false),
  kind: z.enum(['content', 'page']), type: z.string().default('post'),
  initial: entrySchema.pick({ title: true, description: true, summaryMode: true, allowComments: true, editorial: true, documentation: true, author: true, cover: true, categories: true, tags: true, termIds: true, fields: true, document: true, blocks: true, template: true, seo: true, visibility: true, indexable: true }).partial(),
});
export type CreationTemplate = z.infer<typeof creationTemplateSchema>;
export const mediaGroupSchema = z.object({ id: z.string().min(1).refine((id) => id !== '__ungrouped__'), label: z.string().trim().min(1).max(100), archived: z.boolean().default(false) });
export type MediaGroup = z.infer<typeof mediaGroupSchema>;
export const imageSpecSchema = z.object({ width: z.number().int().min(16).max(2400), height: z.number().int().min(16).max(2400).optional(), fit: z.enum(['cover','contain']).default('cover'), format: z.enum(['webp','avif','jpeg','png']).default('webp'), quality: z.number().int().min(20).max(100).default(82) });
export const imagePresetSchema = z.object({ id: z.string().min(1), label: z.string().trim().min(1).max(100), archived: z.boolean().default(false), spec: imageSpecSchema });
export type ImageSpec = z.infer<typeof imageSpecSchema>;
export const layoutSchema = z.object({
  id: z.string().regex(/^[a-zA-Z][\w:-]*$/), label: z.string().min(1),
  kind: z.enum(['template', 'region', 'pattern']),
  appliesTo: z.enum(['page', 'content', 'any']).default('any'), blocks: z.array(blockSchema),
});
export type Layout = z.infer<typeof layoutSchema>;
export interface Revision<T> {
  id: string;
  revision: number;
  value: T;
  updatedAt: string;
  published?: boolean;
  hasChanges?: boolean;
}
export interface Navigation {
  label: string;
  url: string;
  children?: Navigation[];
}
export interface Term {
  id: string;
  kind: 'category' | 'tag';
  label: string;
  slug: string;
  parentId?: string;
  archived?: boolean;
}
export { advertisementSlots, advertisementsSchema } from './advertisements.ts';
export type { AdvertisementPosition, Advertisements } from './advertisements.ts';

export interface Settings {
  mediaUploadLimits?: import('./media-rules.ts').MediaUploadLimits;
  rssMode?: 'summary' | 'full';
  featuredOrder?: string[];
  sidebar?: import('./site-presentation.ts').SiteSidebar;
  siteInfo?: import('./site-info.ts').SiteInfo;
  advertisements?: import('./advertisements.ts').Advertisements;
  referralLinks?: import('./referral-links.ts').ReferralLink[];
  commentModeration?: boolean;
  themeSettings?: Record<string, Settings['themeConfig']>;
  seo?: z.infer<typeof siteSeoSchema>;
  name: string;
  domain: string;
  language: string;
  timezone: string;
  description: string;
  logo: string;
  theme: string;
  navigation: Navigation[];
  footer: string;
  themeConfig: {
    accent: string;
    background: string;
    font: string;
    width: number;
    radius: number;
    spacing: number;
  };
  taxonomies: { id: string; label: string; description?: string; slug?: string; parentId?: string; kind?: 'category' | 'tag' }[];
  extensions: Record<string, any>;
  sourceUrl: string;
  regions?: { header?: string; before?: string; after?: string; footer?: string };
}
export const defaultSettings: Settings = {
  name: 'Weava',
  domain: 'http://localhost:4322',
  language: 'zh-CN',
  timezone: 'Asia/Shanghai',
  description: '让内容有自己的空间。',
  logo: '',
  theme: 'weava',
  navigation: [
    { label: '文章', url: '/blog/' },
    { label: '作品', url: '/work/' },
    { label: '文档', url: '/docs/' },
    { label: '资源', url: '/resources/' },
  ],
  footer: '用 Weava 构建',
  themeConfig: {
    accent: '#315c4c',
    background: '#f6f5f0',
    font: 'system-ui, sans-serif',
    width: 1180,
    radius: 16,
    spacing: 24,
  },
  taxonomies: [],
  extensions: {},
  sourceUrl: '',
};
export const blockTypes = [
  'collection',
  'link-list',
  'code',
  'text',
  'richtext',
  'hero',
  'button',
  'image-text',
  'container',
  'columns',
  'image',
  'gallery',
  'video',
  'attachment',
  'content-list',
  'cards',
  'taxonomy',
  'content-detail',
  'faq',
  'callout',
  'divider',
  'spacer',
  'compatibility',
  'entry-heading',
  'entry-body',
  'entry-fields',
  'entry-toc',
  'shared',
  'site-brand',
  'navigation',
];
export interface PublishedEntry extends Entry {
  html: string;
  modifiedAt: string;
  revisionId: number;
}
export interface Release {
  id: string;
  createdAt: string;
  settings: Settings;
  entries: PublishedEntry[];
  types: ContentType[];
  label: string;
  redirects?: Record<string, { target: string; entryId?: string; disabled?: boolean }>;
  terms?: Term[];
  layouts?: Layout[];
}
export interface PublishOptions {
  candidateId?: string;
  scope?: 'all' | 'entries' | 'settings' | 'layouts' | 'terms' | 'routes';
  ids?: string[];
  label?: string;
  failAt?: string;
  jobId?: string;
  revisions?: Record<string, number>;
  settingsRevision?: number;
  baseReleaseId?: string | null;
  reviewRevision?: number | null;
  versions?: Record<string, number>;
  withdrawIds?: string[];
  withdrawRevisions?: Record<string, number>;
}
export interface ContentQuery {
  page?: number;
  pageSize?: number;
  kind?: 'content' | 'page';
  type?: string;
  author?: string;
  category?: string;
  tag?: string;
  query?: string;
  sort?: import('./content-query.ts').ContentSort;
  fields?: Record<string, string | number | boolean>;
}
export interface PageResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  pages: number;
}
export { systemRoutes, isReservedContentPath } from './routes.ts';
export interface Job {
  id: string;
  operation: string;
  status: 'queued' | 'running' | 'complete' | 'failed' | 'recovery_required' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  message: string;
  result?: any;
  payload?: any;
  workerPid?: number;
  deadlineAt?:number;
  heartbeatAt?:number;
  cancelRequestedAt?:number;
  managed?: boolean;
  errorStatus?: number;
  errorDetails?: unknown;
}
export { WeavaError } from './errors.ts';

export * from './block-tree.ts';
export * from './publication-plans.ts';

export { siteInfoSchema } from './site-info.ts';
export type { SiteInfo } from './site-info.ts';

export * from './media-rules.ts';
export type {RemoteMediaOptions,RemoteMediaLoader,RemoteMediaTransport} from './media-transport.ts';
export * from './writing.ts';
export {commentSchema,type ArticleComment} from './engagement.ts';
