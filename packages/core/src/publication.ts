import { WeavaError, type PublishOptions, type Release } from '@weava/contracts';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../../runtime-common/src/files.ts';
import { digest, now, uuid } from '../../runtime-common/src/identity.ts';
import { canonicalJson } from '../../runtime-common/src/json.ts';
import { builtInLayouts } from './layouts.ts';
import { entryCover } from './entry-cover.ts';
import { validatePublicationEntries, validatePublicationRelease } from './publication-checks.ts';
import { RetryablePublicationConflict, type PublicationSite } from './publication-context.ts';
import { publicationInputsCurrent } from './publication-inputs.ts';
import {
  projectPublicationEntries,
  projectPublicationLayouts,
  projectPublicationTerms,
} from './publication-projection.ts';
import { projectPublicationRoutes } from './publication-routes.ts';
import {applicationFor,clearApplication} from './settings-intent.ts';
import { publicationSnapshot } from './publication-snapshot.ts';
import { prepareReleaseStorage, writeReleaseStorage } from './publication-store.ts';
import {
  immutableDigest,
  restoreValidation,
  validationSnapshot,
  validationRuntimeIdentity,
} from './publication-validation.ts';
import { projectSettingTerms } from './taxonomy.ts';
import {BoundedCache} from './cache.ts';
export { RetryablePublicationConflict, type PublicationSite } from './publication-context.ts';

export function preparePublication(site: PublicationSite, options: PublishOptions = {}) {
  return site.store.raw.transaction(() => buildPublication(site, options))();
}
interface ImportSelection {
  ids: string[];
  withdrawIds?: string[];
  settings: boolean;
  routes?: string[];
  label:string;
}

/** Offline import owns only the reviewed entries, settings and route keys.
 * Keeping one release also avoids exposing an intermediate mixed version. */
export function publishImport(site:PublicationSite, selection:ImportSelection) {
  const {ids,withdrawIds,label}=selection;
  const options:PublishOptions=ids.length || withdrawIds?.length
    ? {scope:'entries',ids,withdrawIds,label} : {scope:'routes',label};
  return site.store.raw.transaction(()=>{
    const prepared=buildPublication(site,options,selection);
    return commitPublication(site,prepared,options);
  }).immediate();
}
function buildPublication(site: PublicationSite, options: PublishOptions, imported?:ImportSelection) {
  const context = publicationSnapshot(site, options);
  const { inputs, scope, previous, snapshot } = context;
  if(imported?.settings && previous){
    context.watch('settings');
    context.settings=snapshot.settings.value;
  }
  if(imported && previous){
    context.watch('type');
    const used=new Set(snapshot.drafts.map(row=>row.value.type));
    context.types=[...previous.types,...snapshot.types.filter(type=>used.has(type.id) && !previous.types.some(old=>old.id===type.id))];
  }
  if(imported?.routes?.length)context.watch('redirect',imported.routes);
  const time = now(),
    entries = projectPublicationEntries(context, options, time);
  const terms = projectPublicationTerms(site, context, entries);
  const settings =
    imported?.settings || !['entries', 'layouts', 'routes'].includes(scope) || !previous
      ? projectSettingTerms(context.settings, terms)
      : context.settings;
  const paths = validatePublicationEntries(site, entries, settings, context.types);
  const redirects = projectPublicationRoutes(
    previous,
    imported ? Object.fromEntries((imported.routes??[]).filter(key=>snapshot.aliases[key]).map(key=>[key,snapshot.aliases[key]])) : ['all', 'routes'].includes(scope) ? snapshot.aliases : {},
    entries,
    paths,
  );
  const release: Release = {
    id: uuid(),
    createdAt: time,
    entries: [...entries.values()],
    settings,
    types: context.types,
    redirects,
    terms,
    label: options.label ?? (scope === 'settings' ? '发布设置' : '发布'),
  };
  projectPublicationLayouts(context, release);
  validatePublicationRelease(site, release, entries, paths);
  if (options.failAt === 'validate') throw new WeavaError('测试：发布校验失败。');
  const before = new Map(previous?.entries.map((entry) => [entry.id, entry]) ?? []);
  const previousTypes=new Map(previous?.types.map(type=>[type.id,type]));
  const currentTypes=new Map(release.types.map(type=>[type.id,type]));
  const affectedTypes=[...new Set([...previousTypes.keys(),...currentTypes.keys()])]
    .filter(id=>digest(previousTypes.get(id)??null)!==digest(currentTypes.get(id)??null));
  const changes = {
    scope,
    baseReleaseId: previous?.id ?? null,
    typesChanged: affectedTypes.length>0,
    affectedTypes,
    settingsChanged: digest(previous?.settings ?? null) !== digest(settings),
    layoutsChanged: digest(previous?.layouts ?? builtInLayouts) !== digest(release.layouts),
    routesChanged: digest(previous?.redirects ?? {}) !== digest(redirects),
    termsChanged: digest(previous?.terms ?? []) !== digest(terms),
    entries: release.entries
      .filter(
        (entry) =>
          before.get(entry.id) !== entry &&
          (!before.has(entry.id) ||
            immutableDigest(before.get(entry.id)!) !== immutableDigest(entry)),
      )
      .map((entry) => ({
        id: entry.id,
        title: entry.title,
        path: entry.path,
        url: new URL(entry.path, release.settings.domain).href,
        cover: entryCover(entry, release.types.find((type) => type.id === entry.type)),
        description: entry.description,
        author: entry.author,
        visibility: entry.visibility,
        revision: entry.revisionId,
        action: before.has(entry.id) ? ('update' as const) : ('add' as const),
      })),
    removed: [...before.values()]
      .filter((entry) => !entries.has(entry.id))
      .map(({ id, title, path }) => ({ id, title, path })),
  };
  const revisions = inputs.flatMap((input) => input.rows.map((row) => row.revision));
  const reviewRevision = revisions.length
    ? revisions.reduce((maximum, revision) => Math.max(maximum, revision), 0)
    : null;
  if (options.reviewRevision !== undefined && options.reviewRevision !== reviewRevision)
    throw new RetryablePublicationConflict('待发布内容已变化，请重新查看发布内容。');
  return { release, changes, reviewRevision, inputs };
}

export type PreparedPublication = ReturnType<typeof preparePublication>;
const candidateStorage=new WeakMap<object,BoundedCache<string,ReturnType<typeof prepareReleaseStorage>>>();
function storageCache(site:PublicationSite){let cache=candidateStorage.get(site.store);if(!cache){cache=new BoundedCache(16,16*1024*1024);candidateStorage.set(site.store,cache);}return cache;}
/** Prime immutable published data once per execution process, before accepting editor work. */
export function primePublication(site:PublicationSite){
  const current=site.release();if(!current)return;
  const release={...current,entries:[...current.entries]},entries=new Map(release.entries.map(entry=>[entry.id,entry]));
  const paths=validatePublicationEntries(site,entries,release.settings,release.types);
  validatePublicationRelease(site,release,entries,paths);
  prepareReleaseStorage(site.store.raw,release);
}
function candidateOptions(options: PublishOptions) {
  const { candidateId, jobId, failAt, ...value } = options;
  return digest(canonicalJson(value));
}
export function publicationRuntimeKey(site: PublicationSite) {
  return digest([
    'publication-candidate-v3',
    validationRuntimeIdentity,
    existsSync(join(site.root, 'program.json'))
      ? readFileSync(join(site.root, 'program.json'), 'utf8')
      : (process.env.WEAVA_FRAMEWORK ?? process.cwd()),
    walk(join(site.root, 'extensions')).filter(file => !file.replaceAll('\\','/').startsWith(join(site.root,'extensions/state').replaceAll('\\','/')+'/')).map((file) => {
      const info = statSync(file);
      return [file, info.size, info.mtimeMs];
    }),
    Object.entries(site.blockRenderers).map(([key, render]) => [key, (render as any)[Symbol.for('weava.renderer.identity')] ?? String(render)]),
    site.fieldWidgets,
    site.publicationValidators.map(String),
    site.store.raw
      .prepare(
        "SELECT id,revision FROM records WHERE scope IN ('extension-config','extension-schema','extension-block') ORDER BY scope,id",
      )
      .all(),
  ]);
}
export function assertPublicationCurrent(site: PublicationSite, prepared: PreparedPublication) {
  if ((site.store.state('release') ?? null) !== prepared.changes.baseReleaseId)
    throw new RetryablePublicationConflict('公开版本已变化，请重新查看发布内容。');
  if (!prepared.inputs || !publicationInputsCurrent(site.store.raw, prepared.inputs))
    throw new RetryablePublicationConflict('待发布内容或依赖已变化，请重新查看发布内容。');
}
/** A review stores only changed entries; unchanged bodies stay in their base release. */
export function savePublicationReview(
  site: PublicationSite,
  options: PublishOptions,
  prepared: PreparedPublication,
) {
  const id = uuid(),
    reviewed: PublishOptions = {
      ...options,
      baseReleaseId: prepared.changes.baseReleaseId,
      reviewRevision: prepared.reviewRevision,
      candidateId: id,
    };
  const base = new Map(site.release()?.entries.map((entry) => [entry.id, entry]) ?? []);
  const { entries, ...release } = prepared.release;
  const payload = {
    release,
    entries: entries.map((entry) =>
      base.get(entry.id) === entry ||
      (base.has(entry.id) && immutableDigest(base.get(entry.id)!) === immutableDigest(entry))
        ? entry.id
        : entry,
    ),
    changes: prepared.changes,
    validations: entries
      .filter((entry) => base.get(entry.id) !== entry)
      .map((entry) => ({ id: entry.id, value: validationSnapshot(entry) }))
      .filter((item) => !!item.value),
    reviewRevision: prepared.reviewRevision,
    inputs: prepared.inputs,
    optionsKey: candidateOptions(reviewed),
    options: reviewed,
    runtimeKey: publicationRuntimeKey(site),
  };
  const data = JSON.stringify(payload);
  const storage=prepareReleaseStorage(site.store.raw,prepared.release);
  site.store.raw
    .transaction(() => {
      assertPublicationCurrent(site, prepared);
      site.store.raw.prepare('DELETE FROM publication_candidates WHERE expires<?').run(Date.now());
      site.store.raw
        .prepare(
          'DELETE FROM publication_candidates WHERE id IN (SELECT id FROM publication_candidates ORDER BY expires DESC LIMIT -1 OFFSET 15)',
        )
        .run();
      site.store.raw
        .prepare('INSERT INTO publication_candidates VALUES(?,?,?)')
        .run(id, data, Date.now() + 10 * 60000);
    })
    .immediate();
  const weight=[...storage.objects.values()].reduce((sum,object)=>sum+object.data.length*2,storage.manifest.length*2+data.length*2);
  storageCache(site).set(id,storage,weight);
  return { ...prepared.changes, options: reviewed };
}
export function readPublicationCandidate(
  site: PublicationSite,
  options: PublishOptions,
): PreparedPublication {
  if (!options.candidateId) return preparePublication(site, options);
  const row = site.store.raw
    .prepare('SELECT data FROM publication_candidates WHERE id=? AND expires>?')
    .get(options.candidateId, Date.now()) as { data: string } | undefined;
  if (!row) throw new WeavaError('发布预览已过期，请重新查看发布内容。', 409);
  const data = JSON.parse(row.data);
  if (
    data.optionsKey !== candidateOptions(options) ||
    data.runtimeKey !== publicationRuntimeKey(site)
  )
    throw new WeavaError('发布选项或渲染程序已变化，请重新查看发布内容。', 409);
  const base = new Map(site.release()?.entries.map((entry) => [entry.id, entry]) ?? []);
  const prepared: PreparedPublication = {
    release: {
      ...data.release,
      entries: data.entries.map((entry: any) =>
        typeof entry === 'string' ? base.get(entry) : entry,
      ),
    },
    changes: data.changes,
    reviewRevision: data.reviewRevision,
    inputs: data.inputs,
  };
  assertPublicationCurrent(site, prepared);
  if (prepared.release.entries.some((entry) => !entry))
    throw new WeavaError('候选内容已不可用，请重新查看发布内容。', 409);
  const entries = new Map(prepared.release.entries.map(entry=>[entry.id,entry]));
  for (const item of data.validations ?? []) {
    const entry = entries.get(item.id);
    if (entry) restoreValidation(entry, item.value);
  }
  // Application validators can depend on external state and must not be skipped by caching.
  for (const validate of site.publicationValidators) validate(prepared.release);
  return prepared;
}
/** The confirmation preview uses the reviewed release, including its settings and templates. */
export function readPublicationPreview(site: PublicationSite, candidateId: string): Release {
  const row = site.store.raw.prepare('SELECT data FROM publication_candidates WHERE id=? AND expires>?')
    .get(candidateId, Date.now()) as { data: string } | undefined;
  const options = row ? JSON.parse(row.data).options as PublishOptions | undefined : undefined;
  if (!options || options.candidateId !== candidateId)
    throw new WeavaError('发布预览已过期，请重新查看发布内容。', 409);
  return readPublicationCandidate(site, options).release;
}
export function commitPublication(
  site: PublicationSite,
  prepared: PreparedPublication,
  options: PublishOptions = {},
  complete?: (release: Release) => void,
  guard?: () => void,
) {
  const { release, changes } = prepared;
  assertPublicationCurrent(site, prepared);
  const cached=options.candidateId?storageCache(site).get(options.candidateId):undefined;
  const storage = cached?.release.id===release.id?cached:prepareReleaseStorage(site.store.raw, release);
  site.store.raw
    .transaction(() => {
      assertPublicationCurrent(site, prepared);
      site.store.assertTask();
      guard?.();
      if(applicationFor(site.store,options)) clearApplication(site.store);
      writeReleaseStorage(site.store.raw, storage);
      // Full publications include unpublished rows still marked "published".
      // Demote only that flag on the latest working copy, never restore the
      // historical revision pinned by a plan or overwrite a newer edit.
      for (const id of options.withdrawIds ?? []) {
        const row = site.store.get('entry', id);
        if (row?.value.status === 'published')
          site.store.put('entry', id, { ...row.value, status: 'draft', updatedAt: now() }, row.revision, '撤下');
      }
      if (options.failAt === 'commit') throw new WeavaError('测试：发布提交失败。');
      site.store.setState('release', release.id);
      complete?.(release);
      if (options.jobId)
        site.updateJob(options.jobId, {
          status: 'complete',
          message: '发布已完成。',
          result: { releaseId: release.id, entries: release.entries.length, changes },
        });
    })
    .immediate();
  return release;
}
export function publish(site: PublicationSite, options: PublishOptions = {}) {
  return commitPublication(site, readPublicationCandidate(site, options), options);
}
