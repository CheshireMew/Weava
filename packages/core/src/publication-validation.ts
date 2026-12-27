import type { Release, PublishedEntry, Block } from '@weava/contracts';
import { load } from 'cheerio';
import { digest } from '../../runtime-common/src/identity.ts';
import { BoundedCache } from './cache.ts';
import { renderSharedRegion, renderEntryTemplate, resolveContentLinks } from './render.ts';
import { referencedLayouts, visitBlocks } from './layouts.ts';
import { mediaReferencesIn } from './media-references.ts';
import { releaseIndex } from './release-index.ts';
import { normalizePath } from './paths.ts';
import {
  publishedObjectKey,
  publishedDependencies,
  publishedValidation,
  type EntryDependencies,
  type ValidationSnapshot,
} from './release-reader.ts';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Derived checks survive process restarts, but never a rendering-code upgrade.
const moduleFile = fileURLToPath(import.meta.url),
  moduleRoot = dirname(moduleFile);
const programManifest = process.env.WEAVA_PROGRAM_ROOT
  ? join(process.env.WEAVA_PROGRAM_ROOT, 'program.json')
  : undefined;
// Split query bundles and the task executable are different files from one program.
// Their shared immutable manifest identifies the renderer across process boundaries.
const runtimeFingerprint =
  programManifest && existsSync(programManifest)
    ? digest(readFileSync(programManifest, 'utf8'))
    : digest(
        [
          ...new Set([
            moduleFile,
            ...readdirSync(moduleRoot)
              .filter((name) =>
                /^(render|documents|layouts|publication|media-references)[^/]*\.(ts|mjs|js)$/.test(name),
              )
              .map((name) => join(moduleRoot, name)),
          ]),
        ]
          .sort()
          .map((file) => [file, digest(readFileSync(file, 'utf8'))]),
      );
export const validationRuntimeIdentity = runtimeFingerprint;

const fingerprints = new WeakMap<object, string>();
/** Only use on published immutable objects, never on an in-progress editor value. */
export function immutableDigest(value: object): string {
  let key = fingerprints.get(value);
  if (!key) {
    key = publishedObjectKey(value) ?? digest({ kind: 'entry', value });
    fingerprints.set(value, key);
  }
  return key;
}
function scanReferences(value: unknown, items: Block[], targets: Set<string>) {
  let catalog = false;
  const json = JSON.stringify(value);
  for (const match of json.matchAll(/entry:([^\s"'<>#)\\]+)/g)) {
    try {
      targets.add(decodeURIComponent(match[1]));
    } catch {
      targets.add(match[1]);
    }
  }
  visitBlocks(items, (block) => {
    if (['cards', 'content-list', 'taxonomy', 'collection', 'link-list'].includes(block.type))
      catalog = true;
    if (block.type === 'content-detail' && block.props.entryId) targets.add(block.props.entryId);
  });
  return catalog;
}
const dependencyCache = new WeakMap<object, EntryDependencies>();
export function entryDependencies(entry: PublishedEntry): EntryDependencies {
  const known = publishedDependencies(entry) ?? dependencyCache.get(entry);
  if (known) return known;
  const targets = new Set<string>();
  const catalog = scanReferences([entry.document, entry.fields, entry.blocks], entry.blocks, targets);
  const result = { targets: [...targets], catalog };
  dependencyCache.set(entry, result);
  return result;
}
const validations = new WeakMap<object, ValidationSnapshot>();
export const validationSnapshot = (entry: object) =>
  validations.get(entry) ?? publishedValidation(entry);
export const restoreValidation = (entry: object, value: ValidationSnapshot) => {
  validations.set(entry, value);
};
const catalogDigests = new WeakMap<Release, string>();
function catalogDigest(release: Release) {
  let key = catalogDigests.get(release);
  if (!key) {
    key = digest(release.entries.map(immutableDigest));
    catalogDigests.set(release, key);
  }
  return key;
}
export function publicationDependencies(entry: PublishedEntry, release: Release, custom = false) {
  const index = releaseIndex(release);
  const targets = new Set<string>();
  const layouts = new Set<string>();
  let catalog = custom;
  const collect = (current: PublishedEntry) => {
    const dependencies = entryDependencies(current);
    for (const id of dependencies.targets) targets.add(id);
    catalog ||= dependencies.catalog;
    for (const layout of referencedLayouts(current, release)) {
      if (layouts.has(layout.id)) continue;
      layouts.add(layout.id);
      if (scanReferences(layout.blocks, layout.blocks, targets)) catalog = true;
    }
  };
  collect(entry);
  // Set iteration also visits newly discovered targets, once per id, even for cycles.
  for (const id of targets) {
    const target = index.byId.get(id);
    if (target && target !== entry) collect(target);
  }
  return {
    targets: [...targets]
      .sort()
      .map((id) => [id, index.byId.get(id) ? immutableDigest(index.byId.get(id)!) : null]),
    // Dynamic content and custom renderers may depend on any entry, including authored HTML.
    catalog: catalog ? catalogDigest(release) : undefined,
  };
}

export interface ValidatedReferences {
  media: string[];
  links: string[];
}
const caches = new WeakMap<object, BoundedCache<string, ValidatedReferences>>();
export function validatedReferences(
  owner: object,
  entry: PublishedEntry,
  release: Release,
  renderers: Record<string, any>,
  environment: string,
): ValidatedReferences {
  let cache = caches.get(owner);
  if (!cache) {
    cache = new BoundedCache(20000, 16 * 1024 * 1024);
    caches.set(owner, cache);
  }
  const reusable = !Object.keys(renderers).length;
  const key = reusable
    ? digest([immutableDigest(entry), environment, publicationDependencies(entry, release)])
    : '';
  const recorded = validationSnapshot(entry);
  const found = reusable ? (recorded?.key === key ? recorded.refs : cache.get(key)) : undefined;
  if (found) {
    restoreValidation(entry, { key, refs: found });
    return found;
  }
  const options = { strict: true, validation: true };
  const html = resolveContentLinks(
    renderSharedRegion('header', release, entry, renderers, options) +
      renderSharedRegion('before', release, entry, renderers, options) +
      renderEntryTemplate(entry, release, renderers, options) +
      renderSharedRegion('after', release, entry, renderers, options) +
      renderSharedRegion('footer', release, entry, renderers, options),
    release,
    true,
  );
  const media = [
    ...mediaReferencesIn([html, entry.blocks, entry.fields, entry.cover], release.settings.domain),
  ];
  const links: string[] = [];
  if (!entry.compatibility) {
    const $ = load(html);
    $('a[href]').each((_i, node) => {
      const href = $(node).attr('href') ?? '';
      if (href.startsWith('/') && !href.startsWith('//')) links.push(normalizePath(href));
    });
  }
  const result = { media, links: [...new Set(links)] };
  if (reusable) {
    restoreValidation(entry, { key, refs: result });
    return cache.set(key, result, JSON.stringify(result).length * 2 + key.length * 2);
  }
  return result;
}
