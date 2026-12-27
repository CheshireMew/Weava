import * as z from 'zod';
import { safeContentUrl } from './urls.ts';

export const blockControlSchema = z.object({
  key: z.string(),
  label: z.string(),
  control: z.enum(['text', 'textarea', 'number', 'media', 'content', 'url', 'select']),
  options: z.array(z.string()).optional(),
  required: z.boolean().optional(),
});
export type BlockControl = z.infer<typeof blockControlSchema>;
export interface BlockDefinition {
  label: string;
  fields: BlockControl[];
  schema: z.ZodType<Record<string, any>>;
}
const string = z.string().optional();
const number = (min: number, max: number) => z.number().finite().min(min).max(max).optional();
const props = (shape: Record<string, z.ZodType>) => z.object(shape).passthrough();
const field = (
  key: string,
  label: string,
  control: BlockControl['control'] = 'text',
  required = false,
): BlockControl => ({ key, label, control, required });
const list = {
  title: string,
  contentType: string,
  category: string,
  tag: string,
  author: string,
  query: string,
  filters: z.enum(['show', 'hide']).optional(),
  sort: z.enum(['date', 'title', 'oldest']).optional(),
  limit: number(1, 500),
  pageKey: string,
  fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
};
export const blockDefinitions: Record<string, BlockDefinition> = {
  collection: {
    label: '内容集合',
    fields: [field('title', '标题'), field('contentType', '内容类型'), field('category', '分类'),
      field('tag', '标签'), field('query', '关键词'), field('limit', '每页数量', 'number'),
      { ...field('sort', '排序', 'select'), options: ['date', 'title', 'oldest'] },
      { ...field('presentation', '展示方式', 'select'), options: ['cards', 'list', 'catalog'] },
      field('columns', '卡片列数（3 或 4）', 'number'),
      field('actionLabel', '栏目链接文字'),field('actionUrl', '栏目链接', 'url'),
      field('stageNumber', '阶段编号'),
      { ...field('layout', '课程布局', 'select'), options: ['default', 'feature'] },
      field('buttonLabel', '课程按钮文字'),field('buttonUrl', '课程按钮链接', 'url'),
      field('moreLabel', '完整目录文字'),field('moreUrl', '完整目录链接', 'url'),
      { ...field('filters', '访客筛选', 'select'), options: ['show', 'hide'] }],
    schema: props({ ...list, ids: z.array(z.string()).optional(), pagination: z.boolean().optional(),
      basePath: string, presentation: z.enum(['cards', 'list', 'catalog']).optional(),
      columns:z.union([z.literal(3),z.literal(4)]).optional(),featured:z.boolean().optional(),
      layout:z.enum(['default','feature']).optional(),stageNumber:string,
      actionLabel:string,actionUrl:string,buttonLabel:string,buttonUrl:string,moreLabel:string,moreUrl:string }),
  },
  'link-list': {
    label: '链接目录', fields: [field('title', '标题'),
      { ...field('presentation', '展示方式', 'select'), options: ['tiles', 'topics', 'steps', 'links'] },
      field('actionLabel','栏目链接文字'),field('actionUrl','栏目链接','url')],
    schema: props({ title: string, presentation: z.enum(['tiles','topics','steps','links']).optional(),actionLabel:string,actionUrl:string,
      items: z.array(props({ label: z.string(), url: z.string(), description: string, icon: string,tone:z.enum(['gold','dark','accent']).optional() })).optional() }),
  },
  code: {
    label: '代码',
    fields: [
      field('source', '代码', 'textarea'),
      field('language', '语言'),
      { ...field('lineNumbers', '行号', 'select'), options: ['show', 'hide'] },
      field('highlight', '重点行，例如 1,3-5'),
    ],
    schema: props({
      source: string,
      language: string,
      lineNumbers: z.enum(['show', 'hide']).optional(),
      highlight: string,
    }),
  },
  text: {
    label: '文字',
    fields: [field('text', '内容', 'textarea')],
    schema: props({ text: string }),
  },
  richtext: {
    label: '正文',
    fields: [field('text', '内容', 'textarea')],
    schema: props({ text: string }),
  },
  hero: {
    label: '主视觉',
    fields: [
      field('eyebrow', '眉题'),
      field('title', '标题'),
      field('description', '说明', 'textarea'),
      field('buttonLabel', '按钮文字'),
      field('buttonUrl', '按钮网址', 'url'),
      field('image', '图片', 'media'),
    ],
    schema: props({
      eyebrow: string,
      title: string,
      description: string,
      buttonLabel: string,
      buttonUrl: string,
      image: string,
      alt: string,
    }),
  },
  button: {
    label: '按钮',
    fields: [field('label', '文字'), field('url', '网址', 'url', true)],
    schema: props({ label: string, url: string }),
  },
  'image-text': {
    label: '图文',
    fields: [
      field('title', '标题'),
      field('text', '正文', 'textarea'),
      field('src', '图片', 'media', true),
      field('alt', '图片说明'),
    ],
    schema: props({ title: string, text: string, src: string, alt: string }),
  },
  container: { label: '分组', fields: [], schema: props({}) },
  columns: {
    label: '多列',
    fields: [field('columns', '列数', 'number')],
    schema: props({ columns: z.number().int().min(1).max(4).optional() }),
  },
  image: {
    label: '图片',
    fields: [
      field('src', '图片', 'media', true),
      field('alt', '图片说明'),
      field('caption', '图注'),
    ],
    schema: props({ src: string, alt: string, caption: string }),
  },
  gallery: {
    label: '画廊',
    fields: [],
    schema: props({
      images: z
        .array(z.union([z.string(), props({ src: z.string(), alt: string, caption: string })]))
        .optional(),
    }),
  },
  video: {
    label: '视频',
    fields: [
      field('src', '播放地址', 'media', true),
      field('poster', '封面', 'media'),
      field('caption', '说明'),
    ],
    schema: props({ src: string, poster: string, caption: string }),
  },
  attachment: {
    label: '附件',
    fields: [field('url', '附件', 'media', true), field('label', '文字')],
    schema: props({ url: string, label: string }),
  },
  'content-list': {
    label: '内容列表',
    fields: [
      field('title', '标题'),
      field('contentType', '内容类型'),
      field('category', '分类'),
      field('tag', '标签'),
      field('query', '关键词'),
      { ...field('sort', '排序', 'select'), options: ['date', 'title', 'oldest'] },
      { ...field('filters', '访客筛选', 'select'), options: ['show', 'hide'] },
      field('limit', '每页数量', 'number'),
    ],
    schema: props(list),
  },
  cards: {
    label: '卡片列表',
    fields: [
      field('title', '标题'),
      field('contentType', '内容类型'),
      { ...field('filters', '访客筛选', 'select'), options: ['show', 'hide'] },
      field('limit', '每页数量', 'number'),
    ],
    schema: props(list),
  },
  taxonomy: {
    label: '分类目录',
    fields: [field('basePath', '分类入口', 'url')],
    schema: props({ basePath: string }),
  },
  'content-detail': {
    label: '正文引用',
    fields: [field('entryId', '内容', 'content')],
    schema: props({ entryId: string }),
  },
  faq: {
    label: '常见问题',
    fields: [],
    schema: props({
      items: z.array(props({ question: z.string(), answer: z.string() })).optional(),
    }),
  },
  callout: {
    label: '提示',
    fields: [field('title', '标题'), field('text', '正文', 'textarea')],
    schema: props({ title: string, text: string }),
  },
  divider: { label: '分隔线', fields: [], schema: props({}) },
  spacer: {
    label: '留白',
    fields: [field('height', '高度', 'number')],
    schema: props({ height: number(0, 240) }),
  },
  compatibility: {
    label: '来源兼容内容',
    fields: [field('html', '来源 HTML', 'textarea')],
    schema: props({ html: string }),
  },
  'entry-heading': {
    label: '内容标题',
    fields: [{ ...field('cover', '封面', 'select'), options: ['show', 'hide'] }],
    schema: props({ cover: z.enum(['show', 'hide']).optional() }),
  },
  'entry-body': { label: '内容正文', fields: [], schema: props({}) },
  'entry-fields': {
    label: '内容字段',
    fields: [field('keys', '字段名称，留空显示全部')],
    schema: props({ keys: string }),
  },
  'entry-toc': { label: '正文目录', fields: [], schema: props({}) },
  shared: {
    label: '共享区域',
    fields: [field('layoutId', '共享区域', 'select', true)],
    schema: props({ layoutId: string }),
  },
  'site-brand': { label: '网站标识', fields: [], schema: props({}) },
  navigation: { label: '网站导航', fields: [], schema: props({}) },
};

export const blockTypes = Object.keys(blockDefinitions);

export function validateBlockProps(
  type: string,
  value: Record<string, any>,
  publishing = false,
  definition = blockDefinitions[type],
) {
  if (!definition) return;
  const parsed = definition.schema.safeParse(value);
  if (!parsed.success)
    throw new Error(
      `${definition.label}区块参数无效：${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('；')}`,
    );
  for (const field of definition.fields)
    if (
      ['url', 'media'].includes(field.control) &&
      value[field.key] &&
      !safeContentUrl(value[field.key], field.control === 'media')
    )
      throw new Error(`${definition.label}区块的${field.label}网址无效。`);
  if (type === 'gallery')
    for (const image of value.images ?? [])
      if (!safeContentUrl(typeof image === 'string' ? image : image.src, true))
        throw new Error('相册图片网址无效。');
  if (type === 'video' && value.poster && !safeContentUrl(value.poster, true))
    throw new Error('视频封面网址无效。');
  if (publishing)
    for (const f of definition.fields)
      if (f.required && !String(value[f.key] ?? '').trim())
        throw new Error(`${definition.label}区块需要填写${f.label}。`);
}
