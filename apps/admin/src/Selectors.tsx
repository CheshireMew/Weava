import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { MediaPicker } from './MediaPicker.tsx';
import { ContentPicker, type ContentOptions, type SelectedContent } from './ContentPicker.tsx';
import type { MediaSelectionOptions, SelectedMedia } from './media-models.ts';
export type { SelectedMedia } from './media-models.ts';
export type { SelectedContent } from './ContentPicker.tsx';

type Picker =
  | { type: 'media'; options: MediaSelectionOptions; resolve: (value: SelectedMedia | null) => void }
  | { type: 'content'; options: ContentOptions; resolve: (value: SelectedContent | null) => void };
const Context = createContext<{
  media: (kind?: string | MediaSelectionOptions, groupId?: string) => Promise<SelectedMedia | null>;
  content: (options?: ContentOptions['reference']) => Promise<SelectedContent | null>;
  contentLink: (link: NonNullable<ContentOptions['link']>) => Promise<SelectedContent | null>;
} | null>(null);
export function useSelectors() {
  const value = useContext(Context);
  if (!value) throw new Error('Missing selector provider');
  return value;
}

export function SelectorsProvider({ children }: { children: ReactNode }) {
  const pending = useRef<Picker | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      pending.current?.resolve(null);
    },
    [],
  );
  function open(next: Picker) {
    pending.current?.resolve(null);
    generation.current++;
    pending.current = next;
    setPicker(next);
  }
  function close() {
    if (pending.current !== picker) return false;
    pending.current = null;
    setPicker(null);
    return true;
  }
  return (
    <Context.Provider
      value={{
        media: (kind, groupId) =>
          new Promise((resolve) =>
            open({
              type: 'media',
              resolve,
              options: typeof kind === 'string' ? { kind, groupId } : (kind ?? { groupId }),
            }),
          ),
        content: (reference) =>
          new Promise((resolve) => open({ type: 'content', options: { reference }, resolve })),
        contentLink: (link) =>
          new Promise((resolve) => open({ type: 'content', options: { link }, resolve })),
      }}
    >
      {children}
      {picker?.type === 'media' && (
        <MediaPicker
          key={generation.current}
          picker={picker.options}
          finish={(value) => {
            if (close()) picker.resolve(value);
          }}
        />
      )}
      {picker?.type === 'content' && (
        <ContentPicker
          key={generation.current}
          picker={picker.options}
          finish={(value) => {
            if (close()) picker.resolve(value);
          }}
        />
      )}
    </Context.Provider>
  );
}
