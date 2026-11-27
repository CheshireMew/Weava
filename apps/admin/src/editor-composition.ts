// HTML editors have their own document. Track composition in every editing
// document so autosave sees the same state as the editor receiving the input.
const documents = new Map<Document, { references: number; detach: () => void }>();
const active = new Set<Document>();
const listeners = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };
export const isEditorComposing = () => active.size > 0;
export function subscribeComposition(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function registerCompositionDocument(document: Document) {
  let registration = documents.get(document);
  if (!registration) {
    const start = () => { active.add(document); changed(); };
    const end = () => { if (active.delete(document)) changed(); };
    document.addEventListener('compositionstart', start, true);
    document.addEventListener('compositionend', end, true);
    registration = { references: 0, detach: () => {
      document.removeEventListener('compositionstart', start, true);
      document.removeEventListener('compositionend', end, true);
      end();
    } };
    documents.set(document, registration);
  }
  registration.references++;
  let attached = true;
  return () => {
    if (!attached) return;
    attached = false;
    if (--registration!.references === 0) {
      documents.delete(document);
      registration!.detach();
    }
  };
}
