import { lazy, Suspense, type DragEvent, type ClipboardEvent } from 'react';
import type { SelectedMedia } from '../Selectors.tsx';
import { allowFileDrop } from '../file-drop.tsx';
import { FormattingToolbar, ToolbarOutlet } from './FormattingToolbar.tsx';
import { MarkdownDialogs } from './MarkdownDialogs.tsx';
import { fenceAt } from './markdown-text.ts';
import { useMarkdownCommands } from './useMarkdownCommands.ts';
import { useMarkdownEditing } from './useMarkdownEditing.ts';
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
  onDrop: (event: DragEvent<HTMLElement>, offset: number) => void;
  onPaste?: (event: ClipboardEvent<HTMLElement>, offset: number) => void;
  target?: HTMLElement | null;
  compact: boolean;
  snippets: boolean;
  uploading: boolean;
  onError: (message: string) => void;
}) {
  const editing = useMarkdownEditing(source, onChange);
  const commands = useMarkdownCommands(editing, { onMedia, onError, entryId });
  const { field, large, range } = editing;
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
      <div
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
              onDrop={onDrop}
              onPaste={onPaste}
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
            onPaste={(event) => onPaste?.(event, event.currentTarget.selectionStart)}
          />
        )}
      </div>
      <MarkdownDialogs commands={commands} source={source} />
    </>
  );
}
