import * as z from 'zod';
import { schemaTypes, seoTemplatesSchema } from './seo.ts';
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
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    minLength: z.number().int().nonnegative().optional(),
    maxLength: z.number().int().nonnegative().optional(),
    minItems: z.number().int().nonnegative().optional(),
    maxItems: z.number().int().nonnegative().optional(),
    condition: z
      .object({
        field: z.string().min(1),
        operator: z.enum(['equals', 'notEquals', 'hasValue']),
        value: z.union([z.string(), z.number(), z.boolean()]).optional(),
      })
      .optional(),
    referenceTypes: z.array(z.string().min(1)).min(1).optional(),
    referenceFilters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    summaryField: z.string().optional(),
    widget: z.string().optional(),
    pattern: z.string().max(500).optional(),
  }),
);
export interface FieldDefinition {
  key: string;
  label: string;
  type: 'text' | 'richtext' | 'number' | 'boolean' | 'date' | 'select' | 'media' | 'reference' | 'group';
  required?: boolean;
  multiple?: boolean;
  options?: string[];
  optionLabels?: Record<string, string>;
  filterable?: boolean;
  fields?: FieldDefinition[];
  defaultValue?: unknown;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  condition?: {
    field: string;
    operator: 'equals' | 'notEquals' | 'hasValue';
    value?: string | number | boolean;
  };
  referenceTypes?: string[];
  referenceFilters?: Record<string, string | number | boolean>;
  summaryField?: string;
  widget?: string;
  pattern?: string;
}
export const fieldWidgetSchema = z.object({
  label: z.string().min(1),
  type: z.enum(['text', 'number']),
  control: z.enum(['color', 'range', 'textarea', 'url']),
  pattern: z.string().max(500).optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  minLength: z.number().int().nonnegative().optional(),
  maxLength: z.number().int().nonnegative().optional(),
});
export type FieldWidget = z.infer<typeof fieldWidgetSchema>;
export const typeSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  label: z.string().min(1),
  fields: z.array(fieldSchema),
  format: z.enum(['article', 'note']).optional(),
  allowedBlocks: z.array(z.string().min(1)).optional(),
  pathPrefix: z.string().default('/posts/'),
  template: z.string().default('article'),
  schemaType: z.enum(schemaTypes).optional(),
  seoTemplates: seoTemplatesSchema.optional(),
  admin: z
    .object({
      fields: z
        .array(z.object({ key: z.string(), width: z.enum(['full', 'half']).default('full') }))
        .optional(),
      columns: z.array(z.string()).optional(),
      sort: z
        .enum(['title', '-title', 'publishedAt', '-publishedAt', 'updatedAt', '-updatedAt'])
        .optional(),
    })
    .optional(),
});
export type ContentType = z.infer<typeof typeSchema>;
