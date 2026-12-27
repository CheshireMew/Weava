import { lazy, Suspense, type DragEvent, type ClipboardEvent } from 'react';
import type { SelectedMedia } from '../Selectors.tsx';
import { allowFileDrop } from '../file-drop.tsx';
import { FormattingToolbar, ToolbarOutlet } from './FormattingToolbar.tsx';
import { MarkdownDialogs } from './MarkdownDialogs.tsx';
import { fenceAt } from './markdown-text.ts';
import { useMarkdownCommands } from './useMarkdownCommands.ts';
import type { UploadAnchor } from './SourceCode.tsx';
import { useMarkdownEditing } from './useMarkdownEditing.ts';
import {markdownLink, markdownMedia} from '../../../../packages/runtime-common/src/writing-format.ts';
import {markdownVideoAt, pasteMarkdownAddress} from './markdown.ts';
import {VideoPlayer} from './VideoPlayer.tsx';
const SourceCode = lazy(() => import('./SourceCode.tsx'));

export function MarkdownEditor({
  source,
  onChange,
  onMode,
  onMedia,
  onDrop,
  onPaste,
  target,
  compact,
  snippets,
  uploading,
  onError,
  entryId,
}: {
  entryId?: string;
  source: string;
  onChange: (source: string) => void;
  onMode: () => void;
  onMedia: () => Promise<SelectedMedia | null>;
  onDrop: (event: DragEvent<HTMLElement>, offset: number, anchor?: UploadAnchor) => void;
  onPaste?: (event: ClipboardEvent<HTMLElement>, offset: number, anchor?: UploadAnchor) => void;
  target?: HTMLElement | null;
  compact: boolean;
  snippets: boolean;
  uploading: boolean;
  onError: (message: string) => void;
}) {
  const editing = useMarkdownEditing(source, onChange);
  const commands = useMarkdownCommands(editing, { onMedia, onError, entryId });
  const { field, large, range } = editing;
  const preview = markdownVideoAt(source, range.start);
  function paste(event: ClipboardEvent<HTMLElement>, offset: number) {
    onPaste?.(event, offset, field.current?.uploadAnchor);
    if (event.defaultPrevented || event.clipboardData.files.length) return;
    editing.flush();
    const next = pasteMarkdownAddress(editing.source(), editing.capture(), event.clipboardData.getData('text/plain'));
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    if (field.current?.pasteSnapshot) field.current.pasteSnapshot(next);
    else editing.commit(next);
  }
  function toggleVideo() {
    if (!preview) return;
    editing.flush();
    const current = markdownVideoAt(editing.source(), editing.capture().start);
    if (!current || current.video.url !== preview.video.url || current.linked !== preview.linked) return;
    const {video: {url}, caption, linked} = current;
    const text = linked ? markdownMedia({kind: 'video', url, caption}) : markdownLink(caption || url, url);
    editing.replace(text, current, text.length);
  }
  const fence = fenceAt(source, range.start);
  const line = source.slice(
    range.start === 0 ? 0 : source.lastIndexOf('\n', range.start - 1) + 1,
    range.start,
  );
  const blockType = fence
    ? 'code'
    : /^#{1,6} /.test(line)
      ? 'h' + /^#+/.exec(line)![0].length
      : /^>/.test(line)
        ? 'quote'
        : 'paragraph';
  return (
    <>
      <ToolbarOutlet target={target}>
        <FormattingToolbar
          mode="source"
          onMode={() => {
            editing.flush();
            onMode();
          }}
          compact={compact}
          snippets={snippets}
          uploading={uploading}
          onAction={commands.action}
          blockType={blockType}
          onBlock={commands.block}
          codeLanguage={fence?.language ?? 'text'}
          onLanguage={commands.language}
        />
      </ToolbarOutlet>
      <div className="markdown-workspace">
      <div className="markdown-source"
        onKeyDownCapture={(event) => {
          if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
          const key = event.key.toLowerCase(),
            command =
              key === 'b'
                ? 'bold'
                : key === 'i'
                  ? 'italic'
                  : key === 'k'
                    ? 'link'
                    : key === 'z'
                      ? event.shiftKey
                        ? 'redo'
                        : 'undo'
                      : key === 'y'
                        ? 'redo'
                        : undefined;
          if (command) {
            event.preventDefault();
            event.stopPropagation();
            commands.action(command);
          }
        }}
      >
        {large ? (
          <Suspense fallback={<p role="status">正在打开源码…</p>}>
            <SourceCode
              ref={field}
              source={source}
              historyRevision={editing.historyRevision}
              onInput={(source, start, end) => editing.commit({ source, start, end }, false)}
              onSelection={editing.select}
              onDrop={(event, offset) => onDrop(event, offset, field.current?.uploadAnchor)}
              onPaste={paste}
            />
          </Suspense>
        ) : (
          <textarea
            ref={(element) => {
              field.current = element;
            }}
            className="markdown-editor"
            aria-label="正文源码"
            value={source}
            spellCheck={false}
            onBeforeInput={editing.remember}
            onSelect={() => {
              const at = editing.capture();
              editing.select(at.start, at.end);
            }}
            onChange={(event) =>
              editing.commit({ source: event.target.value, ...editing.capture() }, false)
            }
            onDragOver={allowFileDrop}
            onDrop={(event) => onDrop(event, event.currentTarget.selectionStart)}
            onPaste={(event) => paste(event, event.currentTarget.selectionStart)}
          />
        )}
      </div>
      {preview && <aside className="markdown-video" aria-label="视频预览">
        {preview.linked
          ? <button type="button" onClick={toggleVideo}>转为播放器</button>
          : <VideoPlayer src={preview.video.url}>
              <button type="button" onClick={toggleVideo}>转为普通链接</button>
            </VideoPlayer>}
      </aside>}
      </div>
      <MarkdownDialogs commands={commands} source={source} />
    </>
  );
}
