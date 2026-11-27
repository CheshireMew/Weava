import {expect,it} from 'vitest';
import {defaultSettings,entrySchema} from '@weava/contracts';
import {publicDocumentResponse} from '../apps/web/src/public-documents.ts';

it('groups multiple videos under one canonical page and excludes noindex pages',async()=>{
 const domain='https://example.com',entry={...entrySchema.parse({id:'video',kind:'content',title:'两个视频',path:'/videos/one/'}),html:'<video src="/video/one"></video><video src="/video/two"></video>'};
 const release={id:'r',settings:{...defaultSettings,domain},entries:[entry,{...entry,id:'hidden',path:'/hidden/',indexable:false}],types:[]} as any;
 const xml=await publicDocumentResponse(release,new URL(domain+'/sitemap-videos.xml'))!.text();
 expect(xml.match(/<url>/g)).toHaveLength(1);
 expect(xml.match(/<video:video>/g)).toHaveLength(2);
 expect(xml).toContain('<loc>'+domain+'/videos/one/</loc>');
 expect(xml).not.toContain('/hidden/');
});
