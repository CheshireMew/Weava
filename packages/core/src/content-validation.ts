import {
  entrySchema,
  fieldDefaults,
  fieldIssues,
  effectiveFields,
  contentBlockIssues,
  isReservedContentPath,
  isNoteType,
  hasNoteContent,
  WeavaError,
  type Entry,
  type FieldIssue,
  type ContentType,
} from '@weava/contracts';
import type { EntryRepository } from './entry-repository.ts';
import type { FieldWidget, Block } from '@weava/contracts';
import { normalizePath } from './paths.ts';
import { renderDocument } from './documents.ts';
import { validateSeo } from './seo.ts';
import { checkDocumentStructure } from './document-inspection.ts';

export interface EntryValidationSite {
  entryStore: Pick<EntryRepository, 'get' | 'type'>;
  fieldWidgets: Record<string, FieldWidget>;
  settings(): { value: { domain: string } };
  validateBlocks(blocks: Block[], publishing?: boolean): void;
}
export interface EntryCheck {
  valid: boolean;
  errors: FieldIssue[];
  value?: Entry;
}
export type EntryReferences = Entry[] | ReadonlyMap<string, Entry>;
/** The same readiness rules apply to HTTP checks, direct publication and schedules. */
export function publicationContentIssues(entry: Entry, definition?: ContentType): FieldIssue[] {
  if (entry.kind === 'content' && isNoteType(definition))
    return hasNoteContent(entry.document) ? [] : [{path:'document',message:'先写点内容再发布。',code:'required'}];
  return entry.title.trim() ? [] : [{path:'title',message:'请填写标题。',code:'required'}];
}
export function assertContentBlocks(blocks: Block[], definition: Pick<ContentType, 'allowedBlocks'>) {
  const blocked = contentBlockIssues(blocks, definition);
  if (blocked.length)
    throw new WeavaError(blocked.map((issue) => issue.message).join('；'), 400, blocked);
}
export function checkEntry(
  site: EntryValidationSite,
  value: unknown,
  options: { required?: boolean; references?: EntryReferences } = {},
): EntryCheck {
  const parsed = entrySchema.safeParse(value);
  if (!parsed.success)
    return {
      valid: false,
      errors: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
        code: issue.code,
      })),
    };
  const input = parsed.data,
    errors: FieldIssue[] = [];
  const previous = site.entryStore.get(input.id)?.value;
  const run = (path: string, fn: () => void) => {
    try {
      fn();
    } catch (error: any) {
      errors.push({ path, message: error.message, code: 'invalid' });
    }
  };
  run('path', () => {
    input.path = normalizePath(input.path);
    if (isReservedContentPath(input.path)) throw new WeavaError('这个网址由系统使用。');
  });
  input.fields = { ...previous?.fields, ...input.fields };
  const definition = site.entryStore.type(input.type)?.value;
  if (options.required !== false) errors.push(...publicationContentIssues(input, definition));
  if (input.kind === 'content') {
    if (!definition) errors.push({ path: 'type', message: '内容类型不存在。', code: 'type' });
    else {
      errors.push(...contentBlockIssues(input.blocks, definition));
      let fields = definition.fields;
      run('fields', () => {
        fields = effectiveFields(definition.fields, site.fieldWidgets);
      });
      input.fields = fieldDefaults(fields, input.fields);
      const references = Array.isArray(options.references)
        ? new Map(options.references.map((entry) => [entry.id, entry]))
        : options.references;
      errors.push(
        ...fieldIssues(fields, input.fields, {
          prefix: 'fields.',
          required: options.required,
          reference: (id) =>
            id === input.id ? input : (references?.get(id) ?? site.entryStore.get(id)?.value),
          requireReferences: options.required !== false,
        }),
      );
    }
  }
  run('seo', () => validateSeo(input, site.settings().value.domain));
  run('document', () => {
    if (options.required === false) checkDocumentStructure(input.document);
    else renderDocument(input.document);
  });
  run('blocks', () => {
    site.validateBlocks(input.blocks, options.required !== false);
    const body = (items: Entry['blocks']): boolean =>
      items.some((block) => block.type === 'entry-body' || body(block.children ?? []));
    if (body(input.blocks)) throw new WeavaError('内容正文占位只用于模板，页面内容不能引用自身。');
  });
  return { valid: errors.length === 0, errors, value: input };
}

export function prepareEntryCandidate(
  site: EntryValidationSite,
  value: unknown,
  options: Parameters<typeof checkEntry>[2] = {},
) {
  const result = checkEntry(site, value, options);
  if (!result.valid)
    throw new WeavaError(
      result.errors.map((error) => error.message).join('；'),
      400,
      result.errors,
    );
  return result.value!;
}
