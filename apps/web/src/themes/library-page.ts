import type {PublishedEntry,Release} from '@weava/contracts';
import {load} from 'cheerio';
import { articleOutline, renderDocument, renderEntryBody, resolveContentLinks } from '@weava/core/render';
import { renderEvidence, renderAuthor } from '@weava/core/seo';
import { responsiveImages } from '@weava/core/media';
import type { MediaDisplaySource } from '@weava/core/media';
import {libraryBlocks} from './library-render.ts';

/** The selected theme prepares the same body for both page output and metadata. */
export function prepareLibraryPage(site:MediaDisplaySource,release:Release,entry:PublishedEntry|undefined,url:URL,blocks:Record<string,any>){
 const article=entry?.kind==='content';
 const details=entry?renderEvidence(entry)+renderAuthor(entry,release.settings.language):'';
 let body=entry?responsiveImages(site,article?renderEntryBody(entry,release,blocks)+details:libraryBlocks(entry.blocks,release,entry,url,blocks)):'';
 const hasHeading=/<h1\b/i.test(body);
 if(entry&&!article&&hasHeading&&!entry.blocks.some(block=>block.type==='hero')){
  const document=load(body,null,false);document('h1').first().text(entry.title);body=document.html();
 }
 const pageDocument=entry&&!article&&!entry.blocks.length?resolveContentLinks(renderDocument(entry.document),release):'';
 return {body,details,hasHeading,outline:articleOutline(body),pageDocument,metadataHtml:body+pageDocument+(pageDocument?details:'')};
}
export type LibraryPage=ReturnType<typeof prepareLibraryPage>;
