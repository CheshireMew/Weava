import { cancelApplication } from './settings-intent.ts';
import type { Site } from './site.ts';
import { digest } from '../../runtime-common/src/identity.ts';
import { immutableDigest } from './publication-validation.ts';
import { MissingPublicationObject } from './release-reader.ts';
import { readCatalog } from './publication-pages.ts';
import { prepareCatalog, writeCatalog } from './publication-catalog.ts';
import { WeavaError } from '@weava/contracts';

export class ReleaseRollback {
  constructor(
    private site: Pick<Site, 'store' | 'job' | 'updateJob' | 'release' | 'validateReleaseExtensions'>,
  ) {}
  private rollbackToken(id: string) {
    const baseReleaseId = this.site.store.state('release') ?? null;
    const target = this.site.store.raw.prepare('SELECT data FROM releases WHERE id=?').get(id) as
      { data: string } | undefined;
    if (!target) throw new WeavaError('公开版本不存在。', 404);
    return { baseReleaseId, review: digest([baseReleaseId, id, target.data]) };
  }
  /** A broken active manifest must not prevent reviewing a healthy target.
   * Keep lock errors visible and never substitute for the requested target. */
  inspectCurrent(id: string | null | undefined = this.site.store.state('release')) {
    if (!id) return { release: null, unavailable: false };
    try {
      const release = this.site.release(id);
      return { release, unavailable: !release };
    } catch (error) {
      if (!(error instanceof MissingPublicationObject || error instanceof SyntaxError)) throw error;
      return { release: null, unavailable: true };
    }
  }
  previewRollback(id: string) {
    const token = this.rollbackToken(id),
      target = this.site.release(id)!;
    const { release: current, unavailable } = this.inspectCurrent(token.baseReleaseId);
    const before = new Map(current?.entries.map((entry) => [entry.id, entry]) ?? []),
      after = new Set(target.entries.map((entry) => entry.id));
    const changed = (key: 'settings' | 'layouts' | 'types' | 'terms' | 'redirects') =>
      digest(current?.[key] ?? null) !== digest(target[key] ?? null);
    return {
      ...token,
      id,
      currentUnavailable: unavailable,
      createdAt: target.createdAt,
      label: target.label,
      settingsChanged: changed('settings'),
      layoutsChanged: changed('layouts'),
      typesChanged: changed('types'),
      termsChanged: changed('terms'),
      routesChanged: changed('redirects'),
      entries: target.entries
        .filter(
          (entry) =>
            !before.has(entry.id) || immutableDigest(before.get(entry.id)!) !== immutableDigest(entry),
        )
        .map((entry) => ({
          id: entry.id,
          title: entry.title,
          path: entry.path,
          action: before.has(entry.id) ? ('update' as const) : ('add' as const),
        })),
      removed: [...before.values()]
        .filter((entry) => !after.has(entry.id))
        .map(({ id, title, path }) => ({ id, title, path })),
    };
  }
  rollback(id: string, review?: { baseReleaseId: string | null; review: string }) {
    const release = this.site.release(id);
    if (!release) throw new WeavaError('公开版本不存在。', 404);
    this.site.validateReleaseExtensions(release);
    const raw = this.site.store.raw.prepare('SELECT data FROM releases WHERE id=?').get(id) as
      { data: string } | undefined;
    const key = raw ? JSON.parse(raw.data).catalogKey : undefined;
    const stored = key
      ? (this.site.store.raw.prepare('SELECT data FROM publication_objects WHERE key=?').get(key) as
          { data: string } | undefined)
      : undefined;
    const catalog = stored
      ? prepareCatalog(this.site.store.raw, key, readCatalog(this.site.store.raw, stored.data))
      : undefined;
    this.site.store.raw
      .transaction(() => {
        if (!this.site.store.raw.prepare('SELECT 1 FROM releases WHERE id=?').get(id))
          throw new WeavaError('公开版本不存在。', 404);
        if (review) {
          const current = this.rollbackToken(id);
          if (current.baseReleaseId !== review.baseReleaseId || current.review !== review.review)
            throw new WeavaError('公开版本已变化，请重新检查恢复内容。', 409);
        }
        cancelApplication(this.site);
        writeCatalog(this.site.store.raw, catalog);
        this.site.store.setState('release', id);
      })
      .immediate();
    return { releaseId: id };
  }
}
