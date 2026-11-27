import type { ApiOutput } from '@weava/contracts/api';
import { useCallback, useEffect } from 'react';
import { adminQueries } from './query-cache.ts';
import { useAdminQuery } from './useAdminQuery.ts';

export function useMediaOptimizationRefresh(items: { value: { optimization?: { status: string } } }[], refresh: () => Promise<unknown>) {
  const pending = items.some(row => row.value.optimization?.status === 'pending');
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void refresh().catch(() => { }); }, 2000);
    return () => clearInterval(timer);
  }, [pending, refresh]);
}

/** The manager and picker share request keys, optimization updates and page recovery. */
export function useMediaQuery({ searchTerm, kind = '', group = '', archived = false, page, setPage, pageSize = 24, enabled = true }: {
  searchTerm: string;
  kind?: string;
  group?: string;
  archived?: boolean;
  page: number;
  setPage: (page: number) => void;
  pageSize?: number;
  enabled?: boolean;
}) {
  const queryPath = useCallback((value: number) => `media/query?${new URLSearchParams({ q: searchTerm, kind, page: String(value), pageSize: String(pageSize), archived: String(archived), group })}`, [searchTerm, kind, pageSize, archived, group]);
  const path = enabled ? queryPath(page) : null;
  const groupQuery = useAdminQuery<ApiOutput<'groups'>>(enabled ? 'media/groups' : null);
  const queryResult = useAdminQuery<ApiOutput<'mediaQuery'>>(path);
  const result = queryResult.data ?? { items: [], pages: 0, total: 0 };
  useMediaOptimizationRefresh(result.items, queryResult.refresh);
  useEffect(() => {
    if (!enabled || !queryResult.data || queryResult.pending || queryResult.error || page <= Math.max(1, queryResult.data.pages)) return;
    let active = true;
    // A stale cached page must finish revalidation before choosing its replacement.
    void queryResult.refresh(false).then(result => {
      if (!active || !result || page <= Math.max(1, result.pages)) return;
      const lastPage = Math.max(1, result.pages);
      adminQueries.invalidate(false, key => key === queryPath(lastPage));
      setPage(lastPage);
    }).catch(() => { });
    return () => { active = false; };
  }, [enabled, queryResult.data, queryResult.pending, queryResult.error, queryResult.refresh, page, queryPath, setPage]);
  return { path, queryResult, groupQuery, groups: groupQuery.data ?? [], result };
}
