import { useLayoutEffect, useRef, useState } from 'react';
import type { SourceInput } from './SourceCode.tsx';
import {
  insertMarkdownBlock,
  replaceText,
  type Selection,
  type Snapshot,
} from './markdown-text.ts';

/** Owns source history and DOM selection; text transformations are independent of React. */
export function useMarkdownEditing(source: string, onChange: (source: string) => void) {
  const field = useRef<SourceInput | null>(null),
    large = useRef(source.length > 40000).current;
  const current = useRef(source),
    selection = useRef<Selection>({ start: 0, end: 0 });
  const pending = useRef<(Selection & { scroll: number }) | null>(null);
  const history = useRef<{ undo: Snapshot[]; redo: Snapshot[] }>({
    undo: [],
    redo: [],
  });
  const historyRevision = useRef(0);
  const [range, setRange] = useState<Selection>(selection.current);
  // External changes include completed uploads and must invalidate older undo snapshots.
  if (current.current !== source) {
    current.current = source;
    history.current = { undo: [], redo: [] };
    historyRevision.current++;
  }
  useLayoutEffect(() => {
    if (!pending.current || !field.current) return;
    const next = pending.current;
    pending.current = null;
    field.current.focus({ preventScroll: true });
    field.current.setSelectionRange(next.start, next.end);
    field.current.scrollTop = next.scroll;
  });
  const capture = () => {
    const element = field.current;
    return element
      ? { start: element.selectionStart, end: element.selectionEnd }
      : selection.current;
  };
  function emit(next: Snapshot, focus = true) {
    current.current = next.source;
    selection.current = { start: next.start, end: next.end };
    if (focus)
      pending.current = {
        ...selection.current,
        scroll: field.current?.scrollTop ?? 0,
      };
    onChange(next.source);
    setRange({ ...selection.current });
  }
  function commit(next: Snapshot, focus = true) {
    if (!large && next.source !== current.current) {
      history.current.undo.push({
        source: current.current,
        ...selection.current,
      });
      if (history.current.undo.length > 100) history.current.undo.shift();
      history.current.redo = [];
    }
    emit(next, focus);
  }
  function select(start: number, end: number) {
    selection.current = { start, end };
    setRange({ start, end });
  }
  function undo(command: 'undo' | 'redo') {
    if (large) {
      field.current?.[command]?.();
      return;
    }
    const next = history.current[command].pop();
    if (!next) return;
    history.current[command === 'undo' ? 'redo' : 'undo'].push({
      source: current.current,
      ...capture(),
    });
    emit(next);
  }
  return {
    field,
    large,
    range,
    historyRevision: historyRevision.current,
    capture,
    commit,
    select,
    undo,
    source: () => current.current,
    flush: () => {
      field.current?.flush?.();
      selection.current = capture();
    },
    remember: () => {
      selection.current = capture();
    },
    transform: (change: (source: string, at: Selection) => Snapshot) =>
      commit(change(current.current, capture())),
    replace: (text: string, at = capture(), start = 0, end = text.length) =>
      commit(replaceText(current.current, at, text, start, end)),
    insertBlock: (text: string, at = capture()) =>
      commit(insertMarkdownBlock(current.current, at, text)),
  };
}
export type MarkdownEditing = ReturnType<typeof useMarkdownEditing>;
