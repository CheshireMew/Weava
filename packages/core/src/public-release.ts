import { normalizePath } from './paths.ts';
import { privateMedia } from './media-policy.ts';
import { searchRelease } from './publication-store.ts';
import type { Settings, Release } from '@weava/contracts';
import { shareReleaseCatalog } from './release-reader.ts';
import type { Site } from './site.ts';
import { releaseIndex } from './release-index.ts';
import { readonlyView } from './readonly-view.ts';

export class PublicRelease {
  constructor(private site: Pick<Site, 'store' | 'release'>) {}
  private publicCache = new WeakMap<Release, Release>();
  visibleRelease(includePrivate = false, id?: string): Release | null {
    const release = this.site.release(id);
    if (!release || includePrivate) return release;
    const cached = this.publicCache.get(release);
    if (cached) return cached;
    const hidden = new Set(release.entries.filter((e) => e.visibility === 'private').map((e) => e.path));
    const hiddenIds = new Set(
      release.entries.filter((entry) => entry.visibility === 'private').map((entry) => entry.id),
    );
    const navigation = (items: Settings['navigation']): Settings['navigation'] =>
      items
        .filter((item) => {
          if (item.url.startsWith('entry:'))
            return !hiddenIds.has(decodeURIComponent(item.url.slice(6)));
          try {
            const url = new URL(item.url, release.settings.domain);
            return (
              url.origin !== new URL(release.settings.domain).origin ||
              !hidden.has(normalizePath(url.pathname))
            );
          } catch {
            return true;
          }
        })
        .map((item) => ({
          ...item,
          ...(item.children ? { children: navigation(item.children) } : {}),
        }));
    const visible: Release = {
      ...release,
      entries: release.entries.filter((e) => e.visibility !== 'private'),
      settings: { ...release.settings, navigation: navigation(release.settings.navigation) },
    };
    shareReleaseCatalog(release, visible, true);
    const result = readonlyView(visible) as Release;
    this.publicCache.set(release, result);
    return result;
  }
  isPrivateMedia(path: string) {
    return privateMedia(this.site.store.raw, path);
  }
  redirect(url: URL, includePrivate = false, snapshot?: Release | null) {
    const path = normalizePath(url.pathname);
    const parameter = url.searchParams.has('p')
      ? 'p'
      : url.searchParams.has('page_id')
        ? 'page_id'
        : null;
    const queryKey =
      path === '/' && parameter ? '/?' + parameter + '=' + url.searchParams.get(parameter) : path;
    const release =
      snapshot === undefined
        ? this.visibleRelease(includePrivate)
        : snapshot
          ? this.visibleRelease(includePrivate, snapshot.id)
          : null;
    const value = release?.redirects?.[queryKey];
    if (!value || (release && releaseIndex(release).byPath.has(queryKey))) return null;
    if (value.entryId && release && !releaseIndex(release).byId.has(value.entryId)) return null;
    const target = value.entryId ? releaseIndex(release!).byId.get(value.entryId)!.path : value.target;
    if (target === path && queryKey === path) return null;
    if (!includePrivate && target.startsWith('/media/') && this.isPrivateMedia(target)) return null;
    const query = new URLSearchParams(url.search);
    if (queryKey !== path && parameter) query.delete(parameter);
    const destination = new URL(target, release!.settings.domain);
    for (const [key, value] of query) destination.searchParams.append(key, value);
    return destination.pathname + destination.search;
  }
  search(query: string, releaseId?: string) {
    const release = this.visibleRelease(false, releaseId);
    return release ? searchRelease(this.site.store.raw, release, query) : [];
  }
}
