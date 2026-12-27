import { useState, type ComponentProps, type ReactNode } from 'react';
import { Dialog } from './Dialog.tsx';
import { useDebouncedValue } from './useDebouncedValue.ts';

export function usePickerSearch() {
  const [q, setQ] = useState(''),
    [page, setPage] = useState(1);
  const searchTerm = useDebouncedValue(q);
  return {
    q,
    searchTerm,
    page,
    setPage,
    search(value: string) {
      setQ(value);
      setPage(1);
    },
  };
}
interface PickerProps extends Pick<
  ComponentProps<typeof Dialog>,
  'onPaste' | 'onDragOver' | 'onDrop' | 'onClose' | 'children'
> {
  title: string;
  search: ReturnType<typeof usePickerSearch>;
  media?: boolean;
  loading: boolean;
  pages: number;
  actions?: ReactNode;
  upload?: ReactNode;
  groups?: ReactNode;
  overlay?: ReactNode;
}
export function PickerDialog({
  title,
  search,
  media,
  loading,
  pages,
  actions,
  upload,
  groups,
  overlay,
  children,
  ...events
}: PickerProps) {
  const { page, setPage } = search;
  return (
    <Dialog className="asset-dialog" label={title} {...events}>
      <div className="modal-title">
        <h2>{title}</h2>
        <div className="dialog-actions">
          {actions}
          <button onClick={events.onClose}>关闭</button>
        </div>
      </div>
      <div className="selector-toolbar">
        {upload}
        <input
          data-autofocus={media ? undefined : ''}
          aria-label={media ? '搜索媒体' : '查找内容'}
          placeholder="搜索"
          value={search.q}
          onChange={(event) => search.search(event.target.value)}
        />
        {groups}
      </div>
      <div className="selector-results">{children}</div>
      {pages > 1 && (
        <nav className="library-pagination" aria-label={title + '分页'}>
          <button disabled={loading || page <= 1} onClick={() => setPage((page) => page - 1)}>
            上一页
          </button>
          <span>
            {page} / {pages}
          </span>
          <button disabled={loading || page >= pages} onClick={() => setPage((page) => page + 1)}>
            下一页
          </button>
        </nav>
      )}
      {overlay}
    </Dialog>
  );
}
