import {load} from 'cheerio';
import type {Seo} from '@weava/contracts';
/** Preserve source search metadata independently of the target theme/title template. */
export function importedPageMetadata(html:string,domain:string):{seo:Partial<Seo>;indexable?:boolean}{
 const $=load(html),single=(values:string[],name:string)=>{const unique=[...new Set(values.map(v=>v.replace(/\s+/g,' ').trim()))];if(unique.length>1)throw Error('来源页面包含互相冲突的'+name+'。');return unique[0];};
 const title=single($('title').map((_,e)=>$(e).text()).get(),'搜索标题'),description=single($('meta[name="description" i]').map((_,e)=>$(e).attr('content')??'').get(),'搜索描述'),canonical=single($('link[rel~="canonical"]').map((_,e)=>$(e).attr('href')??'').get(),'canonical');
 const seo:Partial<Seo>={};if(title!==undefined)seo.documentTitle=title;if(description!==undefined)seo.description=description;
 if(canonical){const url=new URL(canonical,domain);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('来源页面 canonical 无效。');seo.canonical=url.href;}
 const directives=$('meta[name="robots" i],meta[name="googlebot" i]').map((_,e)=>$(e).attr('content')??'').get();
 return {seo,...(directives.length?{indexable:!directives.some(v=>v.toLowerCase().split(/[\s,]+/).some(token=>['noindex','none'].includes(token)))}:{})};
}
