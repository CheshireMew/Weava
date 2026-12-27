import { hasNoteContent, type Entry, type Revision } from '@weava/contracts';
/** Treat an editor's initial empty document conversion as a no-op. All other
 * fields participate in the edit session's comparison against its original value. */
export function editEntry(row:Revision<Entry>, patch:Partial<Entry>): Revision<Entry> {
  if (!row.revision && patch.document?.format==='lexical' && !hasNoteContent(patch.document) &&
      !hasNoteContent(row.value.document) && patch.document.format!==row.value.document.format) {
    patch = {...patch,document:row.value.document};
  }
  return {...row,value:{...row.value,...patch}};
}

/** A missing remote revision must never be recreated over a trash record. */
export function detachedDraft(source:Revision<Entry>): Revision<Entry> {
  const id=crypto.randomUUID();
  const prefix=source.value.path.replace(/[^/]+\/?$/,'');
  const value:Entry={...source.value,id,path:prefix+id.slice(0,8)+'/',status:'draft'};
  delete value.publishedAt;
  delete value.createdAt;
  delete value.updatedAt;
  return {id,revision:0,updatedAt:new Date().toISOString(),value};
}
