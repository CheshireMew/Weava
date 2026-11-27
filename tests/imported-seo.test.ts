import {expect,it} from 'vitest';
import {importedPageMetadata} from '../packages/core/src/imported-seo.ts';
import {defaultSettings,entrySchema} from '@weava/contracts';
import {pageMetadata} from '../packages/core/src/seo.ts';
import {convertCryptoLibrary} from '../packages/crypto-migration/src/library.ts';
it('preserves source search metadata when a different theme and site title template are used',()=>{
 const imported=importedPageMetadata('<title>A precise source title</title><meta name="description" content="Source search description"><link rel="canonical" href="/manual/"><meta name="robots" content="NOINDEX, follow">','https://docs.example');
 const entry=entrySchema.parse({id:'manual',kind:'page',title:'Editable body title',path:'/manual/',description:'Body description',seo:imported.seo,indexable:imported.indexable});const release={id:'r',settings:{...defaultSettings,name:'Different Brand',domain:'https://docs.example',theme:'library',seo:{templates:{title:'{title} — {siteName}'}}},types:[],entries:[entry]} as any;
 const result=pageMetadata(entry,release,new URL('https://docs.example/manual/'));expect(result.title).toBe('A precise source title');expect(result.description).toBe('Source search description');expect(result.canonical).toBe('https://docs.example/manual/');expect(result.indexable).toBe(false);
});
it('does not invent absent metadata and refuses ambiguous canonical destinations',()=>{
 expect(importedPageMetadata('<p>Only body text</p>','https://example.com')).toEqual({seo:{}});expect(()=>importedPageMetadata('<link rel="canonical" href="/a/"><link rel="canonical" href="/b/">','https://example.com')).toThrow(/冲突/);
});
it('uses the common metadata importer while converting old source layouts',()=>{
 const entry=entrySchema.parse({id:'home',kind:'page',title:'Body title',path:'/',compatibility:{head:'<title>Preserved full source title</title><meta name="description" content="Source snippet">',main:'<section><p>Text</p></section>'}});const result=convertCryptoLibrary([entry],defaultSettings,[]);expect(result.entries[0].seo).toMatchObject({documentTitle:'Preserved full source title',description:'Source snippet'});
});
