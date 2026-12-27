import { it, expect } from 'vitest';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { entrySchema } from '@weava/contracts';
import { Site, digest, Analytics } from '@weava/core';
import { migrateWordPress, migrateWordPressViews } from '../packages/core/src/migrate-wordpress.ts';

it('imports WordPress Markdown, paths, covers and privacy without duplicating or overwriting edited articles', async () => {
  const base = (process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests')+'/wordpress-' + Date.now(), source = join(base,'source'), target = join(base,'target');
  mkdirSync(join(source,'media'),{ recursive:true });
  mkdirSync(join(source,'articles'),{ recursive:true });
  const image = await sharp({ create:{ width:20,height:20,channels:3,background:'#315c4c' } }).png().toBuffer();
  writeFileSync(join(source,'media/photo.png'),image);
  const full = await sharp({ create:{ width:80,height:80,channels:3,background:'#315c4c' } }).png().toBuffer();
  const thumbnail = await sharp({ create:{ width:10,height:10,channels:3,background:'#315c4c' } }).png().toBuffer();
  writeFileSync(join(source,'media/full.png'),full);
  writeFileSync(join(source,'media/thumbnail.png'),thumbnail);
  const body = '## 原文\n\n![封面](https://blog.example.com/wp-content/uploads/photo.png){.alignnone}\n\n[https://blog.example.com](https://blog.example.com)\n\n```text\n[https://blog.example.com](https://blog.example.com)\n```';
  writeFileSync(join(source,'articles/1.md'),body);
  writeFileSync(join(source,'articles/2.md'),'私密内容');
  const article = (id:string,status:string) => ({ id,status,title:'原文章 '+id,slug:'post-'+id,
    original_url:status==='private'?'https://blog.example.com/?p='+id:'https://blog.example.com/write/post-'+id+'/',
    source_fields:{ post_content:id==='1'?body:'私密内容' }, body_file:'articles/'+id+'.md',body_sha256:digest(id==='1'?body:'私密内容'),
    categories:[{ term_id:'1',slug:'write',name:'写作' }],tags:[],postmeta:{ _wp_old_slug:['older-'+id] },
    created_at_gmt:'2025-12-01 00:00:00',modified_at_gmt:'2026-01-01 00:00:00',
    cover_local_path:id==='1'?'media/photo.png':null,author:{ display_name:'作者' } });
  const json = (file:string,value:unknown) => writeFileSync(join(source,file),JSON.stringify(value));
  json('wordpress-source.json',{ schema:'wordpress-source-export-v1',options:{ home:'https://blog.example.com',blogname:'博客',blogdescription:'内容',WPLANG:'zh_CN',timezone_string:'Asia/Shanghai' } });
  json('articles.json',[article('1','publish'),article('2','private')]);
  json('media-url-map.json',[
    { source_url:'https://blog.example.com/wp-content/uploads/photo.png',original_urls:[],local_path:'media/photo.png',status:'verified',sha256:digest(image) },
    { source_url:'https://blog.example.com/wp-content/uploads/full.png',original_urls:[],local_path:'media/full.png',status:'verified',sha256:digest(full) },
    { source_url:'https://blog.example.com/wp-content/uploads/thumbnail.png',original_urls:[],local_path:'media/thumbnail.png',status:'verified',sha256:digest(thumbnail) },
  ]);
  const dry = await migrateWordPress(source,target,true);
  expect(dry.privateArticles).toBe(1);
  expect(dry.media).toBe(1);
  await migrateWordPress(source,target);
  const site = new Site(target);
  const first = site.store.get('entry','wordpress:1')!;
  expect(site.store.list('media').map(row => row.id)).toEqual([digest(image).slice(0,24)]);
  expect(site.redirect(new URL('https://blog.example.com/wp-content/uploads/full.png'))).toBeNull();
  expect(first.value.document.source).toContain('/media/'+digest(image).slice(0,24)+'.png');
  expect(first.value.document.source).toContain('[https://blog.example.com](/)');
  expect(first.value.document.source).not.toContain('{.alignnone}');
  expect(first.value.document.source).toContain('```text\n[https://blog.example.com](https://blog.example.com)\n```');
  expect(first.value.path).toBe('/write/post-1/');
  expect(first.value.publishedAt).toBe('2025-12-01T00:00:00Z');
  expect(site.store.get('entry','wordpress:2')!.value.visibility).toBe('private');
  expect(site.visibleRelease()!.entries.some((e)=>e.id==='wordpress:2')).toBe(false);
  expect(site.redirect(new URL('https://blog.example.com/write/older-1/'))).toBe('/write/post-1/');
  const releaseId = site.release()!.id;
  site.close();
  expect((await migrateWordPress(source,target) as any).changed).toBe(false);
  const legacy = new Site(target);
  const legacyRelease = legacy.release()!;
  legacy.store.raw.prepare('UPDATE releases SET data=? WHERE id=?').run(JSON.stringify({ ...legacyRelease, redirects: {} }), legacyRelease.id);
  legacy.close();
  expect((await migrateWordPress(source,target) as any).changed).toBe(true);
  const repaired = new Site(target);
  expect(repaired.redirect(new URL('https://blog.example.com/?p=1'))).toBe('/write/post-1/');
  const repairedReleaseId = repaired.release()!.id;
  repaired.close();
  expect((await migrateWordPress(source,target) as any).changed).toBe(false);
  json('views.json',{ schema:'wordpress-view-totals-v1',sourceId:'wordpress:example:views',capturedAt:'2026-10-28T00:00:00Z',entries:[{postId:'1',views:120},{postId:'2',views:3}] });
  const imported = await migrateWordPressViews(join(source,'views.json'),target);
  expect(imported.views).toBe(123);
  expect(imported.publicViews).toBe(120);
  expect((await migrateWordPressViews(join(source,'views.json'),target)).changed).toBe(0);
  const analytics = new Analytics(target);
  expect(analytics.report(new URLSearchParams()).views).toBe(0);
  expect(analytics.lifetime().lifetimeViews).toBe(123);
  analytics.close();
const editedSite = new Site(target);
  const testEntry=entrySchema.parse({id:'local',kind:'page',title:'公开内容',path:'/local/'});
  expect(editedSite.release()!.id).toBe(repairedReleaseId);
  const local=editedSite.saveEntry(testEntry,null);
  editedSite.publish({ids:[local.id]});
  editedSite.saveEntry({...local.value,title:'尚未确认的修改'},local.revision);
  editedSite.store.put('redirect','/not-ready/',{target:'/local/'},null);
  editedSite.close();
  json('articles.json',[article('1','publish'),{...article('2','private'),title:'新私密内容'}]);
  await migrateWordPress(source,target);
  const after=new Site(target);
  expect(after.release()?.entries.find(e=>e.id==='local')?.title).toBe('公开内容');
  expect(after.release()?.redirects?.['/not-ready/']).toBeUndefined();
  expect(after.store.get('entry','wordpress:2')?.value.title).toBe('新私密内容');
  after.saveEntry({ ...first.value,title:'站主修改' },first.revision);
  after.close();
  await expect(migrateWordPress(source,target,true)).rejects.toThrow(/目标存在修改/);
  await expect(migrateWordPress(source,target)).rejects.toThrow(/目标存在修改/);
  const deletedTarget=join(base,'deleted');
  await migrateWordPress(source,deletedTarget);
  const deleted=new Site(deletedTarget),item=deleted.store.get('entry','wordpress:1')!;
  deleted.withdraw(item.id,item.revision);
  const unpublished=deleted.store.get('entry',item.id)!;
  deleted.entryStore.moveToTrash(item.id,unpublished.value,unpublished.revision,new Date().toISOString());
  deleted.close();
  for(const title of ['原文章 1','来源也有修改']){
    json('articles.json',[{...article('1','publish'),title},article('2','private')]);
    for(const dry of [true,false])await expect(migrateWordPress(source,deletedTarget,dry)).rejects.toMatchObject({status:409,details:expect.arrayContaining([expect.objectContaining({reason:'目标内容已被删除'})])});
  }
  expect(readFileSync(join(source,'articles/1.md'),'utf8')).toBe(body);
});
