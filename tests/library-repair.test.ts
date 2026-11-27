import {expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {entrySchema} from '@weava/contracts';
import {Site} from '@weava/core';
import {contentIcon} from '../packages/core/src/content-icons.ts';
import {repairCryptoLibrary} from '../packages/crypto-migration/src/library-repair.ts';

it('repairs previously converted layout metadata from immutable history, preserves drafts, and is repeatable',async()=>{
 const site=new Site(join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','library-repair-'+randomUUID()));
 try{
  const settings=site.settings();site.saveSettings({...settings.value,theme:'library'},settings.revision);
  site.saveEntry(entrySchema.parse({id:'resources',kind:'page',title:'Resources',path:'/resources/',status:'published'}),null);
  const original=entrySchema.parse({id:'home',kind:'page',title:'Library',path:'/',status:'published',compatibility:{main:'<section class="section wrap"><div class="section-heading"><h2>Topics</h2><a class="text-link" href="/resources/">All topics</a></div><div class="topic-grid"><a href="/resources/"><span class="topic-icon">'+contentIcon('wallet')+'</span><h3>Resources</h3></a></div></section>'}});
  site.saveEntry(original,null);site.publish();const row=site.store.get('entry','home')!;const converted={...original,compatibility:undefined,blocks:[{id:'library-1',type:'link-list',props:{title:'Topics',presentation:'topics',items:[{url:'/resources/',label:'Resources',icon:''}]}}]};site.saveEntry(converted,row.revision);site.publish();
  const another={...original,id:'draft-page',path:'/draft/',title:'Draft original'};const first=site.saveEntry(another,null);site.publish({scope:'entries',ids:[another.id],revisions:{[another.id]:first.revision}});site.saveEntry({...another,title:'Unpublished owner edit',compatibility:undefined,blocks:converted.blocks},first.revision);
  const before=site.visibleRelease()!.id,version=site.store.get('entry','home')!.revision,check=await repairCryptoLibrary(site,true);expect(check.changed).toEqual(['/']);expect(check.skippedDrafts).toEqual(['/draft/']);expect(site.visibleRelease()!.id).toBe(before);expect(site.store.get('entry','home')!.revision).toBe(version);
  const applied=await repairCryptoLibrary(site);expect(applied.changed).toEqual(['/']);const repaired=site.store.get('entry','home')!;expect(repaired.value.blocks[0].props).toMatchObject({actionUrl:'/resources/',actionLabel:'All topics',items:[{url:'/resources/',label:'Resources',icon:'wallet'}]});expect(site.store.get('entry','draft-page')!.value.title).toBe('Unpublished owner edit');expect(site.visibleRelease()!.entries.find(e=>e.id==='draft-page')!.title).toBe('Draft original');
  expect((await repairCryptoLibrary(site)).unchanged).toBe(true);expect(site.store.get('entry','home')!.revision).toBe(repaired.revision);
 }finally{site.close();}
});
