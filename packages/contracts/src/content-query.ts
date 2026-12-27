export const contentSorts = [
  'relevance',
  'date',
  'oldest',
  'title',
  '-title',
  'publishedAt',
  '-publishedAt',
  'updatedAt',
  '-updatedAt',
] as const;
export type ContentSort = (typeof contentSorts)[number];

export interface ContentQuery {
  page?: number;
  pageSize?: number;
  kind?: 'content' | 'page';
  type?: string;
  author?: string;
  category?: string;
  tag?: string;
  query?: string;
  sort?: ContentSort;
  fields?: Record<string, string | number | boolean>;
}
export interface PageResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  pages: number;
}
