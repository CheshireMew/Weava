import type { Entry, Term } from './entries.ts';
import type { ContentType } from './content-types.ts';
import type { Layout } from './layout.ts';
import type { Settings } from './settings.ts';
export interface Revision<T> {
  id: string;
  revision: number;
  value: T;
  updatedAt: string;
  published?: boolean;
  hasChanges?: boolean;
}
export interface PublishedEntry extends Entry {
  html: string;
  modifiedAt: string;
  revisionId: number;
}
export interface Release {
  id: string;
  createdAt: string;
  settings: Settings;
  entries: PublishedEntry[];
  types: ContentType[];
  label: string;
  redirects?: Record<string, { target: string; entryId?: string; disabled?: boolean }>;
  terms?: Term[];
  layouts?: Layout[];
}
export interface PublishOptions {
  candidateId?: string;
  applicationId?: string;
  scope?: 'all' | 'entries' | 'settings' | 'layouts' | 'terms' | 'routes';
  ids?: string[];
  label?: string;
  failAt?: string;
  jobId?: string;
  revisions?: Record<string, number>;
  settingsRevision?: number;
  baseReleaseId?: string | null;
  reviewRevision?: number | null;
  versions?: Record<string, number>;
  withdrawIds?: string[];
  withdrawRevisions?: Record<string, number>;
}
