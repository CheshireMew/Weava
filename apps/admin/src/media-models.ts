import type { ApiOutput } from '@weava/contracts/api';
import { mediaKind } from '@weava/contracts';
export type MediaRecord = ApiOutput<'mediaInfo'>;
export type MediaGroup = ApiOutput<'groups'>[number];
export type MediaReferences = ApiOutput<'mediaReferences'>;
export interface SelectedMedia {
  id: string;
  url: string;
  name: string;
  alt?: string;
  caption?: string;
  kind: 'image' | 'video' | 'audio' | 'file';
}
export interface MediaSelectionOptions {
  kind?: string;
  groupId?: string;
  storedOnly?: boolean;
  excludeIds?: string[];
}
export const selectedMedia = (row: MediaRecord): SelectedMedia => ({
  ...row.value, id: row.id, kind: mediaKind(row.value.url),
});
