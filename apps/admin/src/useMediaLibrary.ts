import { useEffect, useState } from 'react';
import { useMediaQuery } from './useMediaQuery.ts';
import { useDebouncedValue } from './useDebouncedValue.ts';
export { useMediaOptimizationRefresh } from './useMediaQuery.ts';
export function useMediaLibrary() {
  const [query, setQuery] = useState(''),
    [kind, setKind] = useState(''),
    [page, setPage] = useState(1),
    [archived, setArchived] = useState(false),
    [epoch, setEpoch] = useState(0);
  const [checked, setChecked] = useState<string[]>([]);
  const [group, setGroup] = useState('');
  const searchTerm = useDebouncedValue(query);
  const { path, queryResult, groupQuery, groups, result } = useMediaQuery({ searchTerm, kind, group, archived, page, setPage });
  const loading = queryResult.loading;
  const refresh = () => setEpoch((value) => value + 1);
  useEffect(() => { setChecked([]); }, [path]);
  useEffect(() => {
    if (epoch) {
      void queryResult.refresh().catch(() => {});
      void groupQuery.refresh().catch(() => {});
    }
  }, [epoch]);
  useEffect(() => {
    setChecked(previous => previous.filter(id => queryResult.data?.items.some(row => row.id === id)));
  }, [queryResult.data]);
  return {
    query,
    setQuery,
    kind,
    setKind,
    page,
    setPage,
    archived,
    setArchived,
    checked,
    setChecked,
    group,
    setGroup,
    groups,
    result,
    loading,
    error: queryResult.error || groupQuery.error,
    refresh,
    searchTerm,
  };
}
