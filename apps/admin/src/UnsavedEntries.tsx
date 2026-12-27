import { isNoteType } from '@weava/contracts';
import type { ContentLibraryModel } from './content-models.ts';

export function UnsavedEntries({
  model,
  notes = false,
}: {
  model: Pick<ContentLibraryModel, 'pendingDrafts' | 'record' | 'state' | 'items' | 'select'>;
  notes?: boolean;
}) {
  const pending = new Map<string, { title: string; updatedAt: number }>();
  for (const copy of model.pendingDrafts ?? []) {
    const { id, value } = copy.record;
    if (id === model.record?.id || model.items.some((row) => row.id === id)) continue;
    const type = model.state?.types.find((row) => row.id === value.type);
    if (!!isNoteType(type?.value) !== notes || (pending.get(id)?.updatedAt ?? -1) >= copy.updatedAt)
      continue;
    pending.set(id, {
      title: value.title || (notes ? '未命名笔记' : '未命名文章'),
      updatedAt: copy.updatedAt,
    });
  }
  if (!pending.size) return null;
  return (
    <div className="recovery-banner" role="status">
      有尚未保存到网站的{notes ? '笔记' : '文章'}。
      {[...pending].map(([id, item]) => (
        <button key={id} onClick={() => void model.select(id)}>
          恢复 {item.title}
        </button>
      ))}
    </div>
  );
}
