import { useRef, useState } from 'react';
import { mediaKind } from '@weava/contracts';
import { LoadingState } from './LoadingState.tsx';
import { MediaUrlDialog } from './MediaUrlDialog.tsx';
import { PickerDialog, usePickerSearch } from './PickerDialog.tsx';
import { useMediaQuery } from './useMediaQuery.ts';
import { allowFileDrop, clipboardImages, hasDroppedFiles } from './file-drop.tsx';
import { selectedMedia, type MediaSelectionOptions } from './media-models.ts';
import type { SelectedMedia } from './media-models.ts';
import { MediaUploadList, startMediaUploads, useMediaUploads } from './media-uploads.tsx';

export function MediaPicker({
  picker,
  finish,
}: {
  picker: MediaSelectionOptions;
  finish: (value: SelectedMedia | null) => void;
}) {
  const search = usePickerSearch(),
    { q, searchTerm, page, setPage } = search;
  const [group, setGroup] = useState(picker.groupId ?? '');
  const [addressOpen, setAddressOpen] = useState(false),
    [uploadError, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const uploads = useMediaUploads();
  const {
    queryResult: query,
    groupQuery,
    groups,
    result,
  } = useMediaQuery({ searchTerm, kind: picker.kind, group, page, setPage, pageSize: 18 });
  const { loading } = query;
  const error = uploadError || query.error || groupQuery.error;
  const selectableItems = result.items.filter((row) => !picker.excludeIds?.includes(row.id));
  const uploadItems = uploads.filter(
    (item) =>
      !picker?.excludeIds?.includes(item.row?.id ?? '') &&
      (!picker?.kind || mediaKind(item.name) === picker.kind) &&
      (!group || (group === '__ungrouped__' ? !item.groupId : item.groupId === group)) &&
      item.name.toLowerCase().includes(searchTerm.toLowerCase()) &&
      (item.status !== 'complete' ||
        (page === 1 && !result.items.some((row) => row.id === item.row?.id))),
  );
  const uploadFiles = (files: File[]) => {
    if (picker?.kind && files.some((file) => mediaKind(file.name) !== picker.kind)) {
      const labels: Record<string, string> = {
        image: '图片',
        video: '视频',
        audio: '音频',
        file: '附件',
      };
      setError('请选择' + (labels[picker.kind] ?? '支持的文件') + '，文件类型需要与当前选择器一致。');
      return;
    }
    setError('');
    startMediaUploads(files, group && group !== '__ungrouped__' ? group : undefined);
  };
  return (
    <PickerDialog
      media
      title="选择媒体"
      search={search}
      pages={result.pages}
      loading={loading}
      onDragOver={(event) => {
        allowFileDrop(event);
      }}
      onDrop={(event) => {
        if (!hasDroppedFiles(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        uploadFiles(Array.from(event.dataTransfer.files));
      }}
      onClose={() => finish(null)}
      onPaste={(event) => {
        if (addressOpen || (picker.kind && picker.kind !== 'image')) return;
        const images = clipboardImages(event.clipboardData);
        if (!images.length) return;
        event.preventDefault();
        event.stopPropagation();
        uploadFiles(images);
      }}
      actions={!picker.storedOnly && <button onClick={() => setAddressOpen(true)}>粘贴网址</button>}
      upload={
        <>
          <button onClick={() => fileInput.current?.click()}>上传文件</button>
          <input
            ref={fileInput}
            type="file"
            hidden
            multiple
            accept={picker.kind === 'image' ? 'image/*' : undefined}
            onChange={(event) => {
              uploadFiles(Array.from(event.target.files ?? []));
              event.target.value = '';
            }}
          />
        </>
      }
      groups={
        <select
          aria-label="选择器媒体分组"
          value={group}
          onChange={(event) => {
            setGroup(event.target.value);
            setPage(1);
          }}
        >
          <option value="">全部分组</option>
          <option value="__ungrouped__">未分组</option>
          {groups
            .filter((row) => !row.value.archived)
            .map((row) => (
              <option key={row.id} value={row.id}>
                {row.value.label}
              </option>
            ))}
        </select>
      }
      overlay={
        addressOpen && (
          <MediaUrlDialog picker={picker} onClose={() => setAddressOpen(false)} finish={finish} />
        )
      }
    >
      {error && (
        <div className="error" role="alert">
          <p>{error}</p>
          <button
            type="button"
            disabled={query.pending || groupQuery.pending}
            onClick={() => {
              setError('');
              void Promise.allSettled([query.refresh(), groupQuery.refresh()]);
            }}
          >
            重试
          </button>
        </div>
      )}
      <MediaUploadList items={uploadItems} select={(row) => finish(selectedMedia(row))} />
      {loading && <LoadingState label="读取可选内容" />}
      <div className="selector-media" aria-busy={loading}>
        {selectableItems.map((row) => (
          <button
            key={row.id}
            className="selector-item"
            disabled={loading}
            onClick={() => finish(selectedMedia(row))}
          >
            {mediaKind(row.value.url) === 'image' && (
              <img
                src={row.value.derivatives?.[0]?.url ?? row.value.url}
                alt=""
                loading="lazy"
                width="240"
                height="160"
              />
            )}
            <strong>{row.value.name}</strong>
          </button>
        ))}
      </div>
      {!loading && !error && !selectableItems.length && !uploadItems.length && (
        <p role="status">
          {q
            ? '没有匹配的内容，请换个关键词。'
            : result.total
              ? '当前没有可选的媒体，可以上传文件或调整筛选条件。'
              : '媒体库还是空的，可以上传第一个文件。'}
        </p>
      )}
    </PickerDialog>
  );
}
