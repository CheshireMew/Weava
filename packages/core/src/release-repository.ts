import { queryPublicCatalog } from './public-query.ts';
import { nextPublicationTime } from './publication-time.ts';
import type { Release } from '@weava/contracts';
import type { Storage } from './storage.ts';
import { loadRelease } from './publication-store.ts';

export class ReleaseRepository {
  constructor(private store: Storage) {}
  private releaseCache = new Map<string, Release>();
  query(release: Release, input: import('@weava/contracts').ContentQuery, search = false) {
    return queryPublicCatalog(this.store.raw, release, input, search);
  }
  nextDueAt() {
    return nextPublicationTime(this.store);
  }
  recent(limit: number) {
    return this.store.raw
      .prepare('SELECT id,created_at FROM releases ORDER BY created_at DESC LIMIT ?')
      .all(limit) as { id: string; created_at: string }[];
  }
  currentId(): string | undefined {
    return this.store.state('release');
  }
  release(id?: string): Release | null {
    const key = id ?? this.store.state('release');
    if (!key) return null;
    const cached = this.releaseCache.get(key);
    if (cached)
      return !id || this.store.raw.prepare('SELECT 1 FROM releases WHERE id=?').get(key) ? cached : null;
    const row = this.store.raw.prepare('SELECT data FROM releases WHERE id=?').get(key) as
      { data: string } | undefined;
    if (!row) return null;
    const release = loadRelease(this.store.raw, row.data);
    this.releaseCache.set(key, release);
    if (this.releaseCache.size > 2) this.releaseCache.delete(this.releaseCache.keys().next().value!);
    return release;
  }
  releases() {
    return this.store.raw
      .prepare('SELECT id,created_at FROM releases ORDER BY created_at DESC')
      .all() as { id: string; created_at: string }[];
  }
}
