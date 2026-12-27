import { createContext, useContext, type ComponentType } from 'react';
import type { Document } from '@weava/contracts';
import type { SelectedMedia } from '../media-models.ts';

export interface EditorProps {
  value: Document;
  onChange: (value: Document) => void;
  onMedia: () => Promise<SelectedMedia | null>;
  onError: (message: string) => void;
  toolbarTarget?: HTMLElement | null;
  entryId?: string;
  outputFormat?: 'lexical' | 'markdown';
  placeholder?: string;
  compact?: boolean;
  snippets?: boolean;
}
export const EditorContext = createContext<ComponentType<EditorProps> | null>(null);

/** Portals keep the parent editor's implementation without importing its plugin tree again. */
export function NestedEditor(props: EditorProps) {
  const Editor = useContext(EditorContext);
  if (!Editor) throw new Error('嵌套编辑器需要在正文编辑器中打开。');
  return <Editor {...props} />;
}
