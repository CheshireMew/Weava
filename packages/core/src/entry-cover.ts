import { load } from 'cheerio';
import { createHash } from 'node:crypto';
import {isNoteType,type ContentType,type Block,type Entry,type PublishedEntry} from '@weava/contracts';
import { firstDocumentImage } from './document-inspection.ts';
import {defaultCoverIds} from '../../runtime-common/src/default-covers.ts';
import {publishedDisplay} from './release-reader.ts';

function firstImage(html: string) {
  if(!/<img\b/i.test(html))return '';
  return load(html, null, false)('img[src]').first().attr('src') ?? '';
}
const publishedImages=new WeakMap<object,{html:string;image:string}>();

/** A new article ID selects a local photo that stays fixed across edits and refreshes. */
export function defaultArticleCover(entry: Pick<Entry, 'id' | 'kind' | 'type' | 'defaultCoverId'>, definition?: Pick<ContentType, 'id' | 'format'>): string {
  if (entry.kind !== 'content' || isNoteType(definition ?? {id: entry.type})) return '';
  const index = createHash('sha256').update(entry.id).digest().readUInt32BE(0) % defaultCoverIds.length;
  const chosen = entry.defaultCoverId !== undefined && defaultCoverIds.includes(entry.defaultCoverId) ? entry.defaultCoverId : defaultCoverIds[index];
  return '/default-covers/picsum-' + chosen + '.webp';
}

function firstBodyImage(entry: Entry | PublishedEntry): string {
  if ('html' in entry){
    const cached=publishedImages.get(entry);if(cached?.html===entry.html)return cached.image;
    const image=firstImage(entry.html);publishedImages.set(entry,{html:entry.html,image});return image;
  }
  if (!entry.blocks?.length) return firstDocumentImage(entry.document);
  const visit = (blocks: Block[]): string => {
    for (const block of blocks) {
      const p = block.props;
      let src = '';
      if (['image', 'image-text'].includes(block.type)) src = p.src ?? '';
      else if (block.type === 'hero') src = p.image ?? '';
      else if (block.type === 'gallery') {
        const image = p.images?.[0];
        src = typeof image === 'string' ? image : image?.src ?? '';
      } else if (['text', 'richtext'].includes(block.type)) src = firstDocumentImage({ version: 1, format: 'markdown', source: String(p.text ?? '') });
      else if (block.type === 'compatibility') src = firstImage(String(p.html ?? ''));
      if (src) return src;
      const child = visit(block.children ?? []);
      if (child) return child;
    }
    return '';
  };
  return visit(entry.blocks);
}

export function contentCover(entry: Entry | PublishedEntry): string {
  return entry.cover || publishedDisplay(entry)?.bodyCover || (publishedDisplay(entry)?'':firstBodyImage(entry));
}

/** A cover selected from the body need not be printed a second time above it. */
export function bodyContainsCover(entry: Entry | PublishedEntry, base: string): boolean {
  if (!entry.cover) return false;
  const normalize = (value: string) => {
    try { const url = new URL(value, base); return decodeURI(url.origin + url.pathname); }
    catch { return value; }
  };
  const cover = normalize(entry.cover);
  if (!('html' in entry)) return normalize(firstBodyImage(entry)) === cover;
  const $ = load(entry.html ?? '', null, false);
  return $('img').toArray().some(node => {
    const image = $(node), source = image.closest('[data-zoom]').attr('data-zoom') || image.attr('data-weava-original') || image.attr('src');
    return !!source && normalize(source) === cover;
  });
}

/** Manual cover, first body image, then a stable local photo for imageless articles. */
export function entryCover(entry: Entry | PublishedEntry, definition?:Pick<ContentType,'id'|'format'>): string {
  if(isNoteType(definition??{id:entry.type}))return '';
  return contentCover(entry) || defaultArticleCover(entry, definition);
}
