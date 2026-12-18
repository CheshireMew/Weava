import { useState } from 'react';
import {normalizeContentUrl, safeContentUrl} from '@weava/contracts';
import { useSelectors, type SelectedMedia } from '../Selectors.tsx';
import {
  escapeWritingHtml,
  inlineCode,
  markdownLink,
  markdownMedia,
} from '../../../../packages/runtime-common/src/writing-format.ts';
import type { FormatAction } from './FormattingToolbar.tsx';
import type { WritingInsert } from './WritingDialogs.tsx';
import {
  fenceAt,
  markdownBlock,
  wrapMarkdown,
  wrapMarkdownHtml,
  type Selection,
} from './markdown-text.ts';
import type { MarkdownEditing } from './useMarkdownEditing.ts';

export function useMarkdownCommands(
  editing: MarkdownEditing,
  options: {
    entryId?: string;
    onMedia: () => Promise<SelectedMedia | null>;
    onError: (message: string) => void;
  },
) {
  const selectors = useSelectors();
  const [link, setLink] = useState<{
      kind: 'link' | 'video';
      selection: Selection;
    } | null>(null),
    [url, setUrl] = useState('');
  const [insert, setInsert] = useState<{
    kind: WritingInsert | 'snippets';
    selection: Selection;
  } | null>(null);
  const block = (type: string) => {
    editing.flush();
    editing.transform((source, at) => markdownBlock(source, at, type));
  };
  const wrapHtml = (tag: string, className?: string) =>
    editing.transform((source, at) => wrapMarkdownHtml(source, at, tag, className));
  function action(command: FormatAction) {
    editing.flush();
    if (command === 'undo' || command === 'redo') editing.undo(command);
    else if (command === 'bold' || command === 'italic' || command === 'strikethrough')
      editing.transform((source, at) =>
        wrapMarkdown(source, at, { bold: '**', italic: '*', strikethrough: '~~' }[command]),
      );
    else if (command === 'inline-code') {
      const at = editing.capture();
      editing.replace(
        (editing.source().slice(at.start, at.end) || '代码')
          .split('\n')
          .map((line) => (line ? inlineCode(line) : ''))
          .join('\n'),
        at,
      );
    } else if (['underline', 'superscript', 'subscript'].includes(command))
      wrapHtml({ underline: 'u', superscript: 'sup', subscript: 'sub' }[command as 'underline']);
    else if (command.startsWith('color:') || command.startsWith('highlight:')) {
      const at = editing.capture(),
        text = editing.source().slice(at.start, at.end) || '文字',
        [kind, value] = command.split(':');
      if (value === 'none')
        editing.replace(
          text.replace(
            kind === 'color'
              ? /<span class="weava-color-[^"]*">([\s\S]*?)<\/span>/g
              : /<mark(?: class="weava-highlight-[^"]*")?>([\s\S]*?)<\/mark>/g,
            '$1',
          ),
          at,
        );
      else wrapHtml(kind === 'color' ? 'span' : 'mark', `weava-${kind}-${value}`);
    } else if (command.startsWith('align:')) {
      const alignment = command.slice(6),
        at = editing.capture(),
        text = editing.source().slice(at.start, at.end) || '正文';
      editing.insertBlock(
        alignment === 'left'
          ? text.replace(/^<div class="weava-align-[^"]*">\s*([\s\S]*?)\s*<\/div>$/, '$1')
          : `<div class="weava-align-${alignment}">\n\n${text}\n\n</div>`,
        at,
      );
    } else if (['quote', 'bullet', 'ordered', 'code'].includes(command)) block(command);
    else if (command === 'link' || command === 'video') {
      setUrl('');
      setLink({ kind: command, selection: editing.capture() });
    } else if (command === 'table')
      editing.insertBlock(
        '| 标题 | 标题 | 标题 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n| 内容 | 内容 | 内容 |',
      );
    else if (command === 'divider') editing.insertBlock('---');
    else if (['button', 'footnote', 'details', 'snippets'].includes(command))
      setInsert({
        kind: command as WritingInsert | 'snippets',
        selection: editing.capture(),
      });
    else if (command === 'media') {
      const at = editing.capture();
      void options
        .onMedia()
        .then((media) => {
          if (media)
            editing.insertBlock(
              markdownMedia({
                ...media,
                alt: media.alt || media.name || '下载附件',
              }),
              at,
            );
        })
        .catch((error) => options.onError(error.message));
    }
  }
  function language(value: string) {
    editing.flush();
    const at = editing.capture(),
      source = editing.source(),
      active = fenceAt(source, at.start);
    if (!active) return;
    const prefix = active.marker + value + '\n',
      difference = prefix.length - (active.body - active.start);
    editing.commit({
      source: source.slice(0, active.start) + prefix + source.slice(active.body),
      start: Math.max(active.start + prefix.length, at.start + difference),
      end: Math.max(active.start + prefix.length, at.end + difference),
    });
  }
  function insertLink(address: string, title = '链接文字') {
    if (!link || !address.trim()) return;
    address = normalizeContentUrl(address);
    if (!safeContentUrl(address, link.kind === 'video')) {options.onError('链接地址无效，请检查网址。'); return;}
    const selected = editing.source().slice(link.selection.start, link.selection.end);
    if (link.kind === 'video')
      editing.insertBlock(markdownMedia({ kind: 'video', url: address.trim() }), link.selection);
    else {
      const result = markdownLink(selected || title, address.trim(), !!selected);
      editing.replace(result, link.selection, 1, result.lastIndexOf(']('));
    }
    setLink(null);
  }
  function chooseContent() {
    if (!link) return;
    const { start, end } = link.selection,
      source = editing.source();
    const context = source.slice(start, end) || source.slice(Math.max(0, start - 180), start + 180);
    const selection = options.entryId
      ? selectors.contentLink({
          id: options.entryId,
          context: context.trim().slice(0, 500),
        })
      : selectors.content();
    void selection
      .then((content) => {
        if (content) insertLink('entry:' + encodeURIComponent(content.id), content.title);
      })
      .catch((error) => options.onError(error.message));
  }
  function insertWriting(value: { title: string; url: string; source: string }) {
    if (!insert) return;
    const at = insert.selection;
    if (insert.kind === 'button')
      editing.replace(
        `<a class="weava-link-button" href="${escapeWritingHtml(value.url)}">${escapeWritingHtml(value.title)}</a>`,
        at,
      );
    else if (insert.kind === 'details')
      editing.insertBlock(
        `<details class="weava-details"><summary>${escapeWritingHtml(value.title)}</summary>\n\n${editing.source().slice(at.start, at.end) || '补充内容'}\n\n</details>`,
        at,
      );
    else {
      const label = 'note-' + crypto.randomUUID().slice(0, 8),
        ref = `[^${label}]`,
        body = editing.source();
      editing.commit({
        source:
          body.slice(0, at.start) +
          ref +
          body.slice(at.end) +
          `\n\n[^${label}]: ` +
          value.source.split('\n').join('\n    '),
        start: at.start + ref.length,
        end: at.start + ref.length,
      });
    }
    setInsert(null);
  }
  return {
    action,
    block,
    language,
    link,
    url,
    setUrl,
    closeLink: () => setLink(null),
    insertLink,
    chooseContent,
    insert,
    closeInsert: () => setInsert(null),
    insertWriting,
    insertSnippet: (value: string) => {
      if (insert) editing.insertBlock(value, insert.selection);
    },
  };
}
export type MarkdownCommands = ReturnType<typeof useMarkdownCommands>;
