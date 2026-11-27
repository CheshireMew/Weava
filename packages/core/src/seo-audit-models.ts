import type { Block, Entry, Release } from '@weava/contracts';
import type { AuditResponse, CrawlState } from './seo-crawl.ts';
import type { PageMetadata } from './seo.ts';
export interface SeoFinding {
  id: string;
  rule: string;
  severity: 'error' | 'warning' | 'info';
  entryId: string;
  path: string;
  message: string;
  action: string;
  evidence: string;
  groupId?: string;
}
export interface SeoDuplicateGroup { id: string; rule: string; paths: string[] }
export interface SeoAudit {
  id: string;
  rulesVersion: 1 | 2 | 3;
  createdAt: string;
  releaseId: string;
  basis: string;
  target: 'draft' | 'published';
  coverage: {
    eligible: number;
    checked: number;
    unavailable: number;
    excludedPrivate: number;
    source: string;
    paginationChecked: number;
    linkDiscoveryComplete: boolean;
  };
  pages: {
    id: string;
    path: string;
    revision: number;
    status: 'checked' | 'unavailable';
    indexable?: boolean;
    canonical?: string;
    httpStatus?: number;
    facts?: { title: string; description: string; contentHash: string; links: string[] };
  }[];
  findings: SeoFinding[];
  duplicateGroups?: SeoDuplicateGroup[];
  crawl?: CrawlState;
}
export interface SeoAuditOptions {
  target?: SeoAudit['target']; basis?: string;
  render?: (entry: Entry, release: Release) => Promise<string | null>;
  metadata?: (entry: Entry, release: Release, url: URL, options: { html: string }) => Promise<PageMetadata>;
  responses?: Record<string, AuditResponse>; previous?: SeoAudit; crawl?: CrawlState; customPaths?: string[];
  blocks?: Record<string, (block: Block, release: Release, entry?: Entry) => string>;
  progress?: (checked: number, total: number) => void;
}
