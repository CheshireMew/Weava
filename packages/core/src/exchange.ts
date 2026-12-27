import {
  contentViewSchema,
  creationTemplateSchema,
  writingSnippetSchema,
  entrySchema,
  layoutSchema,
  typeSchema,
  WeavaError,
  type Layout,
  type Settings,
  type Term,
} from '@weava/contracts';
import { digest } from '../../runtime-common/src/identity.ts';
import { canonicalJson } from '../../runtime-common/src/json.ts';
import { saveContentView, saveCreationTemplate, saveWritingSnippet } from './authoring.ts';
import { saveLayout } from './layouts.ts';
import type { Site } from './site.ts';
import { StagedEntries } from './staged-entries.ts';
import { saveTerm as saveTermRecord } from './taxonomy.ts';
import {previewImport} from './import-preview.ts';

export interface SiteExchange {
  version: 1;
  settings?: Settings;
  types?: unknown[];
  entries?: unknown[];
  terms?: Term[];
  layouts?: Layout[];
  contentViews?: unknown[];
  creationTemplates?: unknown[];
  writingSnippets?: unknown[];
  redirects?: Record<string, { target: string; entryId?: string }>;
}
export interface ImportOptions {
  mode?: 'create' | 'merge';
  dryRun?: boolean;
  revisions?: Record<string, number>;
}
export function exportSite(site: Pick<Site, 'settings' | 'store' | 'terms'>) {
  return {
    version: 1 as const,
    settings: site.settings().value,
    types: site.store.list('type').map((row) => row.value),
    entries: site.store.list('entry').map((row) => row.value),
    terms: site.terms().map((row) => row.value),
    layouts: site.store.list('layout').map((row) => row.value),
    redirects: Object.fromEntries(site.store.list('redirect').map((row) => [row.id, row.value])),
    contentViews: site.store.list('content-view').map((row) => row.value),
    creationTemplates: site.store.list('creation-template').map((row) => row.value),
    writingSnippets: site.store.list('writing-snippet').map(row => row.value),
  };
}
const comparable = (scope: string, value: any) =>
  scope === 'entry' ? { ...value, updatedAt: undefined } : value;
function fingerprint(scope: string, value: any) {
  return digest(canonicalJson(comparable(scope, value)));
}

export type ImportSite = Pick<
  Site,
  | 'root' | 'store' | 'terms' | 'entryStore' | 'settings' | 'extensionBlockDefinitions'
  | 'fieldWidgets' | 'validateBlocks' | 'saveTerm' | 'saveSettings' | 'saveType' | 'saveEntry'
>;
export type MediaImportSite = ImportSite & Pick<Site, 'media' | 'jobStore'>;

export function importSite(site: ImportSite, source: SiteExchange, options: ImportOptions = {}) {
  if(options.dryRun)return previewImport(site,preview=>applyImport(preview,source,options));
  return applyImport(site,source,options);
}
function applyImport(site:ImportSite,source:SiteExchange,options:ImportOptions){
  if (source?.version !== 1) throw new WeavaError('不支持这个站点交换格式版本。');
  if (options.mode && !['create', 'merge'].includes(options.mode))
    throw new WeavaError('导入方式无效。');
  for (const key of [
    'entries',
    'types',
    'terms',
    'layouts',
    'contentViews',
    'creationTemplates',
    'writingSnippets',
  ] as const)
    if (source[key] !== undefined && !Array.isArray(source[key]))
      throw new WeavaError('导入的 ' + key + ' 需要是列表。');
  const types = (source.types ?? []).map((value) => typeSchema.parse(value));
  const entries =
    source.entries instanceof StagedEntries
      ? source.entries
      : (source.entries ?? []).map((value) => entrySchema.parse(value));
  const references = new Map(entries.map((entry) => [entry.id, entry]));
  const layouts = (source.layouts ?? []).map((value) => layoutSchema.parse(value));
  const views = (source.contentViews ?? []).map((value) => contentViewSchema.parse(value));
  const templates = (source.creationTemplates ?? []).map((value) =>
    creationTemplateSchema.parse(value),
  );
  const groups = [
    ['writing-snippet', (source.writingSnippets ?? []).map(value => writingSnippetSchema.parse(value))],
    ['type', types],
    ['entry', entries],
    ['term', source.terms ?? []],
    ['layout', layouts],
    ['content-view', views],
    ['creation-template', templates],
  ] as const;
  const conflicts: { scope: string; id: string; revision: number; reason: string }[] = [];
  const empty =
    !site.store.raw.prepare("SELECT 1 FROM records WHERE scope='entry' LIMIT 1").get() &&
    !site.store.state('release');
  const rows = new Map<string, { revision: number; fingerprint: string } | null>();
  const changed = (scope: string, id: string, value: any) => {
    const key = scope + ':' + id,
      row = site.store.get(scope, id),
      hash = row ? fingerprint(scope, row.value) : '';
    rows.set(key, row ? { revision: row.revision, fingerprint: hash } : null);
    if (!row || hash === fingerprint(scope, value)) return;
    if (options.mode === 'merge' && options.revisions?.[key] === row.revision) return;
    if (empty && ['type', 'settings'].includes(scope)) return;
    conflicts.push({
      scope,
      id,
      revision: row.revision,
      reason:
        options.mode === 'merge'
          ? '更新需要匹配当前修订号。'
          : '已存在不同内容，请使用合并模式并提供修订号。',
    });
  };
  for (const [scope, values] of groups) {
    const seen = new Set<string>();
    for (const value of values) {
      if (seen.has(value.id)) throw new WeavaError('导入编号重复：' + scope + ':' + value.id);
      seen.add(value.id);
      changed(scope, value.id, value);
    }
  }
  if (source.redirects && (typeof source.redirects !== 'object' || Array.isArray(source.redirects)))
    throw new WeavaError('导入网址别名需要是对象。');
  for (const [id, value] of Object.entries(source.redirects ?? {})) {
    if (
      !id.startsWith('/') ||
      !value ||
      typeof value.target !== 'string' ||
      !value.target.startsWith('/') ||
      value.target.startsWith('//') ||
      /[\r\n]/.test(id + value.target) ||
      (value.entryId !== undefined && typeof value.entryId !== 'string')
    )
      throw new WeavaError('导入的网址别名无效：' + id);
    changed('redirect', id, value);
  }
  if (source.settings) changed('settings', 'site', source.settings);
  if (conflicts.length) throw new WeavaError('导入存在冲突，未写入任何内容。', 409, conflicts);
  const report = {
    dryRun: !!options.dryRun,
    created: [] as string[],
    updated: [] as string[],
    unchanged: [] as string[],
    imported: entries.length,
    published: false,
  };
  const dryRun = new Error('rollback import preview');
  const save = (
    scope: string,
    id: string,
    value: any,
    write: (revision: number | null) => unknown,
  ) => {
    const key = scope + ':' + id,
      row = rows.get(key);
    if (row && row.fingerprint === fingerprint(scope, value)) {
      report.unchanged.push(key);
      return;
    }
    write(row?.revision ?? null);
    (row ? report.updated : report.created).push(key);
  };
  try {
    site.store.raw
      .transaction(() => {
        // Recheck revisions inside the write transaction; preflight must not authorize a later overwrite.
        for (const [key, row] of rows) {
          const split = key.indexOf(':'),
            current = site.store.raw
              .prepare('SELECT revision FROM records WHERE scope=? AND id=?')
              .get(key.slice(0, split), key.slice(split + 1)) as { revision: number } | undefined;
          if ((current?.revision ?? null) !== (row?.revision ?? null))
            throw new WeavaError('导入目标已变化，请重新预检。', 409);
        }
        // Resolve parents before their children, regardless of source file ordering.
        const pending = [...(source.terms ?? [])];
        while (pending.length) {
          const index = pending.findIndex(
            (term) => !term.parentId || site.store.get('term', term.parentId),
          );
          if (index < 0) throw new WeavaError('导入分类的上级不存在或存在循环。');
          const [term] = pending.splice(index, 1);
          // Full settings import owns its projection in this transaction. Do not
          // advance that revision while saving the preceding term records.
          save('term', term.id, term, (revision) =>
            source.settings ? saveTermRecord(site, term, revision) : site.saveTerm(term, revision),
          );
        }
        if (source.settings)
          save('settings', 'site', source.settings, (revision) =>
            site.saveSettings(source.settings!, revision!),
          );
        for (const type of types)
          save('type', type.id, type, (revision) => site.saveType(type, revision, entries));
        const layoutQueue = [...layouts];
        while (layoutQueue.length) {
          const available = layoutQueue.findIndex((layout) => {
            const references = JSON.stringify(layout.blocks).matchAll(/"layoutId":"([^"]+)"/g);
            return [...references].every((match) => !!site.store.get('layout', match[1]));
          });
          if (available < 0) throw new WeavaError('导入布局存在缺失或循环的共享区域引用。');
          const [layout] = layoutQueue.splice(available, 1);
          save('layout', layout.id, layout, (revision) => saveLayout(site, layout, revision));
        }
        for (const entry of entries)
          save('entry', entry.id, entry, (revision) =>
            site.saveEntry(entry, revision, { references }),
          );
        for (const view of views)
          save('content-view', view.id, view, (revision) => saveContentView(site, view, revision));
          for (const snippet of source.writingSnippets ?? []) {
            const value = writingSnippetSchema.parse(snippet);
            save('writing-snippet', value.id, value, revision => saveWritingSnippet(site, value, revision));
          }
        for (const template of templates)
          save('creation-template', template.id, template, (revision) =>
            saveCreationTemplate(site, template, revision),
          );
        for (const [id, value] of Object.entries(source.redirects ?? {}))
          save('redirect', id, value, (revision) =>
            site.store.put('redirect', id, value, revision),
          );
        if (options.dryRun) throw dryRun;
      })
      .immediate();
  } catch (error) {
    if (error !== dryRun) throw error;
  }
  return report;
}

export function importRevisions(site: Pick<Site, 'store'>) {
  return Object.fromEntries(
    [
      'entry',
      'type',
      'term',
      'layout',
      'settings',
      'redirect',
      'content-view',
      'creation-template',
      'writing-snippet',
    ].flatMap((scope) => site.store.list(scope).map((row) => [scope + ':' + row.id, row.revision])),
  );
}
