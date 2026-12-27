import { useEffect, useRef, useState } from 'react';
import { useSelectors } from './Selectors.tsx';
import { registerCompositionDocument } from './editor-composition.ts';
import { bindFileDrop, UploadStatus, useFileUploads } from './file-drop.tsx';
/** Edit an imported HTML fragment in place, retaining its surrounding markup.
 * The isolated document cannot execute imported scripts or event handlers. */
export function HtmlPageText({
  value,
  onChange,
  minHeight = 260,
  cleanFormatting = false,
  label = cleanFormatting ? '笔记正文' : '网页正文',
}: {
  value: string;
  onChange: (value: string) => void;
  minHeight?: number;
  cleanFormatting?: boolean;
  label?: string;
}) {
  const displayHtml = (html: string) => {
    if (!cleanFormatting) return html;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('style,script').forEach((node) => node.remove());
    doc.body.querySelectorAll('*').forEach((node) => {
      node.removeAttribute('style');
      node.removeAttribute('class');
    });
    return doc.body.innerHTML;
  };
  const frame = useRef<HTMLIFrameElement>(null),
    current = useRef({ value, onChange });
  const uploads = useFileUploads(),
    detach = useRef<() => void>(() => {});
  const boundEditor = useRef<HTMLElement | null>(null);
  current.current = { value, onChange };
  const applied = useRef(value),
    selectedImage = useRef<HTMLImageElement | null>(null);
  const savedSelection = useRef<Range | null>(null),
    observer = useRef<ResizeObserver | null>(null);
  const [height, setHeight] = useState(minHeight),
    [imageSelected, setImageSelected] = useState(false);
  const [initial] = useState(value);
  const selectors = useSelectors();
  const body = () => frame.current?.contentDocument?.getElementById('page-text');
  const changed = () => {
    const editor = body();
    if (editor) {
      applied.current = editor.innerHTML;
      current.current.onChange(editor.innerHTML);
    }
  };
  useEffect(() => {
    const editor = body();
    if (editor && value !== applied.current) {
      editor.innerHTML = displayHtml(value);
      applied.current = value;
    }
  }, [value]);
  useEffect(
    () => () => {
      observer.current?.disconnect();
      detach.current();
    },
    [],
  );
  const rememberSelection = () => {
    const selection = frame.current?.contentWindow?.getSelection();
    savedSelection.current = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  };
  const restoreSelection = () => {
    const editor = body(),
      selection = frame.current?.contentWindow?.getSelection();
    editor?.focus();
    if (savedSelection.current && selection) {
      selection.removeAllRanges();
      selection.addRange(savedSelection.current);
    }
  };
  const command = (name: string, argument?: string) => {
    restoreSelection();
    frame.current?.contentDocument?.execCommand(name, false, argument);
    changed();
  };
  return (
    <div className="page-html-editor">
      <div className="page-text-toolbar" role="toolbar" aria-label="网页正文格式">
        <button
          type="button"
          onMouseDown={(event) => {
            event.preventDefault();
            rememberSelection();
          }}
          onClick={() => command('bold')}
        >
          加粗
        </button>
        <button
          type="button"
          onMouseDown={(event) => {
            event.preventDefault();
            rememberSelection();
          }}
          onClick={() => command('italic')}
        >
          斜体
        </button>
        <button
          type="button"
          onMouseDown={(event) => {
            event.preventDefault();
            rememberSelection();
          }}
          onClick={() => {
            const url = window.prompt('链接网址');
            if (url) command('createLink', url);
          }}
        >
          链接
        </button>
        <button
          type="button"
          onMouseDown={rememberSelection}
          onClick={async () => {
            const image = selectedImage.current,
              media = await selectors.media('image');
            if (!media) return;
            if (image?.isConnected) {
              image.setAttribute('src', media.url);
              image.setAttribute('alt', media.alt ?? media.name);
              for (const attribute of ['srcset', 'sizes', 'data-src', 'data-srcset', 'data-lazy'])
                image.removeAttribute(attribute);
              changed();
            } else {
              const element = frame.current!.contentDocument!.createElement('img');
              element.setAttribute('src', media.url);
              element.setAttribute('alt', media.alt ?? media.name);
              command('insertHTML', element.outerHTML);
            }
          }}
        >
          {imageSelected ? '更换图片' : '插入图片'}
        </button>
      </div>
      <iframe
        ref={frame}
        title={label + '编辑器'}
        sandbox="allow-same-origin"
        style={{ height }}
        srcDoc={`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>html{font:16px/1.8 system-ui,sans-serif;color:#222;background:#fff}body{margin:0;padding:${cleanFormatting ? '8px 0' : '20px'}}main{min-height:${minHeight - 50}px;outline:none;overflow-wrap:anywhere}img,video{max-width:100%;height:auto}a{color:#285e9c}table{max-width:100%}pre{white-space:pre-wrap}.is-file-dragging{outline:2px dashed #315c4c;outline-offset:-3px}</style></head><body><main id="page-text" contenteditable="true" role="textbox" aria-label="${label}" aria-multiline="true">${displayHtml(initial)}</main></body></html>`}
        onLoad={() => {
          const editor = body(),
            doc = frame.current?.contentDocument;
          if (!editor || !doc) return;
          if (boundEditor.current === editor) return;
          // Keep source bytes unchanged until an actual editing event occurs.
          if (current.current.value !== initial) editor.innerHTML = displayHtml(current.current.value);
          detach.current();
          boundEditor.current = editor;
          const detachComposition = registerCompositionDocument(doc);
          const upload = (files: File[], range: Range) => {
            uploads.upload(files, (row) => {
              if (!editor.isConnected) throw new Error('正文已经切换，图片已保存在媒体库中。');
              if (!editor.contains(range.startContainer)) {
                range.selectNodeContents(editor);
                range.collapse(false);
              }
              const image = doc.createElement('img');
              image.src = row.value.url;
              image.alt = row.value.alt ?? row.value.name;
              const selection = doc.defaultView?.getSelection(),
                previous = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
              selection?.removeAllRanges();
              selection?.addRange(range);
              // Use native editing when available so Ctrl+Z can undo the insertion.
              if (
                typeof doc.execCommand === 'function' &&
                doc.execCommand('insertHTML', false, image.outerHTML)
              ) {
                if (selection?.rangeCount) {
                  const inserted = selection.getRangeAt(0);
                  range.setStart(inserted.endContainer, inserted.endOffset);
                }
                range.collapse(true);
              } else {
                range.insertNode(image);
                range.setStartAfter(image);
                range.collapse(true);
              }
              if (previous && editor.contains(previous.startContainer)) {
                selection?.removeAllRanges();
                selection?.addRange(previous);
              }
              changed();
            });
          };
          const detachDrop = bindFileDrop(editor, upload);
          detach.current = () => {
            detachComposition();
            detachDrop();
            editor.removeEventListener('input', changed);
          };
          editor.addEventListener('input', changed);
          editor.addEventListener('click', (event) => {
            if ((event.target as Element).closest('a')) event.preventDefault();
            const image = (event.target as Element).closest('img');
            selectedImage.current = image;
            setImageSelected(!!image);
          });
          observer.current?.disconnect();
          observer.current = new ResizeObserver(() =>
            setHeight(Math.max(minHeight, doc.body.scrollHeight)),
          );
          observer.current.observe(doc.body);
        }}
      />
      <UploadStatus uploads={uploads} />
    </div>
  );
}
