import type { FieldDefinition } from '@weava/contracts';
import type { ApiOutput } from '@weava/contracts/api';
import { LoadingState } from './LoadingState.tsx';
import { useAdminQuery } from './useAdminQuery.ts';
import { PickerDialog, usePickerSearch } from './PickerDialog.tsx';
export interface SelectedContent {
  id: string;
  title: string;
  path: string;
}

type ReferenceOptions = Pick<FieldDefinition, 'referenceTypes' | 'referenceFilters'>;
type LinkContext = { id: string; context: string };

export interface ContentOptions {
  reference?: ReferenceOptions;
  link?: LinkContext;
}
export function ContentPicker({
  picker,
  finish,
}: {
  picker: ContentOptions;
  finish: (value: SelectedContent | null) => void;
}) {
  const search = usePickerSearch(),
    { q, searchTerm, page } = search;
  const params = () =>
    new URLSearchParams({
      q: searchTerm,
      page: String(page),
      pageSize: '18',
      ...(picker?.reference?.referenceTypes ? { types: picker.reference.referenceTypes.join(',') } : {}),
      ...(picker?.reference?.referenceFilters
        ? { filters: JSON.stringify(picker.reference.referenceFilters) }
        : {}),
    });
  const query = useAdminQuery<ApiOutput<'queryEntries'> | ApiOutput<'queryReferences'>>(
    (picker.reference ? 'references/query?' : 'entries/query?') + params(),
  );
  const suggestions = useAdminQuery<ApiOutput<'internalLinkSuggestions'>>(
    picker?.link && !q && page === 1 ? 'seo/internal-links?' + new URLSearchParams(picker.link) : null,
  );
  const suggested = suggestions.data ?? [];
  const suggestedIds = new Set(suggested.map((item) => item.id));
  const result = query.data ?? { items: [], total: 0, pages: 0 },
    loading = query.loading;
  const selectableItems = result.items.filter(
    (row) => row.id !== picker.link?.id && !suggestedIds.has(row.id),
  );
  return (
    <PickerDialog
      title={picker.link ? '选择要链接的内容' : '选择内容'}
      search={search}
      loading={loading}
      pages={result.pages}
      onClose={() => finish(null)}
    >
      {query.error && (
        <div className="error" role="alert">
          <p>{query.error}</p>
          <button
            type="button"
            disabled={query.pending}
            onClick={() => void query.refresh().catch(() => {})}
          >
            重试
          </button>
        </div>
      )}
      {!!suggested.length && (
        <section className="seo-link-suggestions" aria-label="相关内容">
          <h3>相关内容</h3>
          {suggested.map((item) => (
            <button className="selector-item" type="button" key={item.id} onClick={() => finish(item)}>
              <strong>{item.title}</strong>
              {item.description && <small>{item.description}</small>}
            </button>
          ))}
        </section>
      )}
      {loading && <LoadingState label="读取可选内容" />}
      <div className="selector-content" aria-busy={loading}>
        {selectableItems.map(({ id, value }) => (
          <button
            key={id}
            className="selector-item"
            disabled={loading}
            onClick={() => finish({ id, title: value.title, path: value.path })}
          >
            <strong>{value.title}</strong>
            <small>{value.path}</small>
          </button>
        ))}
      </div>
      {!loading && !query.error && !selectableItems.length && !suggested.length && (
        <p role="status">{q ? '没有匹配的内容，请换个关键词。' : '还没有可以引用的内容。'}</p>
      )}
    </PickerDialog>
  );
}
