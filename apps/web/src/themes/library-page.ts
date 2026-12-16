import type {PublishedEntry,Release} from '@weava/contracts';
import {load} from 'cheerio';
import { articleOutline, renderDocument, renderEntryTemplate, resolveContentLinks } from '@weava/core/render';
import { renderEvidence, renderAuthor } from '@weava/core/seo';
import { responsiveImages } from '@weava/core/media';
import type { MediaDisplaySource } from '@weava/core/media';
import {libraryBlocks} from './library-render.ts';

/** The selected theme prepares the same body for both page output and metadata. */
export function prepareLibraryPage(site:MediaDisplaySource,release:Release,entry:PublishedEntry|undefined,url:URL,blocks:Record<string,any>){
 const article=entry?.kind==='content';
 let heading='';
 const details=entry?renderEvidence(entry)+renderAuthor(entry,release.settings.language):'';
 const templatePage=!!entry&&!article&&!!entry.template;
 let body=entry?responsiveImages(site,article?renderEntryTemplate(entry,release,blocks,{url}):libraryBlocks(entry.blocks,release,entry,url,blocks,templatePage)):'';
 if(article){
  const document=load(body,null,false),header=document('.article-heading').first();
  heading=header.toString();header.remove();
  // Library places recommendations below the reading column.
  document('.related-content').remove();
  document('article.prose').each((_i,node)=>{document(node).replaceWith(document(node).contents());});
  body=document.html();
 }
 const hasHeading=/<h1\b/i.test(body);
 if(entry&&!article&&!templatePage&&hasHeading&&!entry.blocks.some(block=>block.type==='hero')){
  const document=load(body,null,false);document('h1').first().text(entry.title);body=document.html();
 }
 const pageDocument=entry&&!article&&!entry.blocks.length&&!templatePage?resolveContentLinks(renderDocument(entry.document),release):'';
 const embeddedToc=load(body,null,false)('.document-outline').length>0;
 const readingPage=!!entry&&!article&&entry.blocks.every(block=>['richtext','text'].includes(block.type));
 return {heading,body,details,hasHeading,embeddedToc,templatePage,readingPage,outline:articleOutline(body),pageDocument,metadataHtml:heading+body+pageDocument+(pageDocument?details:'')};
}
export type LibraryPage=ReturnType<typeof prepareLibraryPage>;
