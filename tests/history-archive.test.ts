import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Site, planHistoryArchive, archiveHistory, restoreHistoryArchive, verifyHistoryArchive, historyArchiveContents, historyArchives, compactDatabase, schedulePublication } from '@weava/core';
import { entrySchema } from '@weava/contracts';
import {legacyStorage} from './fixtures/legacy-storage.ts';
import {searchRelease} from '../packages/core/src/publication-store.ts';
const base = (process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests')+'/history-archive-' + Date.now(), sites: Site[] = []; let sequence = 0;
const create = () => { const site = new Site(base + '/' + sequence++); sites.push(site); return site; };
const options = { before:'2099-01-01T00:00:00Z',keepReleases:1,keepRevisions:1 };
const seed = (site: Site) => {
  const releases: string[] = [], revisions: number[] = [];
  let row = site.saveEntry(entrySchema.parse({id:'page',kind:'page',title:'页面 0',path:'/page/',status:'published',blocks:[{id:'text',type:'text',props:{text:'第 0 版正文'}}]}),null);
  revisions.push(row.revision); releases.push(site.publish().id);
  for(let index=1;index<6;index++){row=site.saveEntry({...row.value,title:'页面 '+index,blocks:[{id:'text',type:'text',props:{text:'第 '+index+' 版正文'}}]},row.revision);revisions.push(row.revision);releases.push(site.publish().id);}
  return {releases,revisions,row};
};
afterEach(() => sites.splice(0).forEach((site) => site.close()));
describe('reversible history maintenance',()=>{
  it('keeps v21 release rows usable across new publications and rollback',()=>{
    const original=create();
    const first=original.saveEntry(entrySchema.parse({id:'old',title:'Legacy',kind:'page',path:'/legacy/',status:'published'}),null);
    const old=original.publish(),root=original.root;
    const raw=original.store.raw.prepare('SELECT data FROM releases WHERE id=?').pluck().get(old.id);
    legacyStorage(original.store.raw,21);
    original.close();sites.splice(sites.indexOf(original),1);
    const site=new Site(root,{mode:'migrate'});sites.push(site);
    expect(site.store.raw.prepare('SELECT data FROM releases WHERE id=?').pluck().get(old.id)).toBe(raw);
    expect(site.search('Legacy')).toHaveLength(1);
    const second=site.saveEntry({...first.value,title:'Modern'},first.revision);
    site.publish({ids:[first.id]});
    expect(site.search('Modern')).toHaveLength(1);
    expect(site.entryStore.publishedRevision(first.id)).toBe(second.revision);
    site.rollback(old.id);
    expect(site.entryStore.publishedRevision(first.id)).toBe(first.revision);
    expect(site.search('Legacy')).toHaveLength(1);
  });
  it('shares unchanged catalog pages, revisions and search rows through archival, restore and rollback',async()=>{
    const site=create(),db=site.store.raw;
    for(let i=0;i<40;i++)site.saveEntry(entrySchema.parse({id:'doc-'+i,title:'Original '+i,kind:'page',path:'/doc-'+i+'/',status:'published'}),null);
    const before=site.publish();
    const counts=()=>['publication_members','published_entry_revisions',"publication_objects WHERE kind='catalog-page'"].map(table=>
      (db.prepare('SELECT count(*) n FROM '+table).get() as {n:number}).n);
    const previous=counts(),selected=site.store.get('entry','doc-7')!;
    const row=site.saveEntry({...selected.value,title:'Replacement'},selected.revision);
    const after=site.publish({ids:[row.id]});
    expect(counts()).toEqual(previous.map(value=>value+1));
    const revision=()=>db.prepare('SELECT revision FROM current_entry_revisions WHERE entry_id=?').pluck().get(row.id);
    expect(revision()).toBe(row.revision);
    expect(site.search('Replacement').map(item=>item.id)).toEqual([row.id]);
    expect(searchRelease(db,before,'Replacement')).toHaveLength(0);
    const plan=planHistoryArchive(site,options),archive=await archiveHistory(site,options,plan.review);
    expect(counts()).toEqual(previous);
    expect(site.release(after.id)?.entries).toHaveLength(40);
    expect(site.search('Original')).toHaveLength(39);
    restoreHistoryArchive(site,archive.id!);
    site.rollback(before.id);
    expect(revision()).toBe(selected.revision);
    expect(site.search('Original')).toHaveLength(40);
    expect(site.release()!.entries.find(item=>item.id===row.id)?.title).toBe('Original 7');
    const restored=counts();
    site.publish({scope:'entries',withdrawIds:['doc-3']});
    expect(counts()).toEqual([restored[0],restored[1],restored[2]+1]);
    expect(site.release()?.entries.some(item=>item.id==='doc-3')).toBe(false);
    expect(site.search('Original')).toHaveLength(39);
  });
  it('serves the exact lazy body to an existing reader after the old release is archived',async()=>{
    const site=create();const first=site.saveEntry(entrySchema.parse({id:'old',kind:'page',title:'Old',path:'/old/',document:{version:1,format:'markdown',source:'First body'}}),null);
    site.publish({ids:[first.id]});const reader=new Site(site.root);sites.push(reader);const pinned=reader.release()!;
    site.saveEntry({...first.value,document:{version:1,format:'markdown',source:'Second body'}},first.revision);site.publish({ids:[first.id]});
    const plan=planHistoryArchive(site,options);await archiveHistory(site,options,plan.review);
    expect(site.releases()).toHaveLength(1);expect(pinned.entries.find(entry=>entry.id===first.id)!.document.source).toBe('First body');
    expect(searchRelease(reader.store.raw,pinned,'First body').map(entry=>entry.id)).toEqual([first.id]);
  });
  it('protects current content, the active release, retained history and scheduled revisions before archival',async()=>{
    const site=create(),{releases,revisions,row}=seed(site);
    const scheduled=schedulePublication(site,row.id,row.revision,new Date(Date.now()+60000).toISOString());
    const changed=site.saveEntry({...row.value,title:'计划之后的工作稿'},row.revision);
    const plan=planHistoryArchive(site,options);expect(plan.releaseIds).toEqual(expect.arrayContaining(releases.slice(0,-1)));expect(plan.releaseIds).not.toContain(releases.at(-1));expect(plan.revisions).not.toContain(scheduled.value.entryRevision);expect(plan.revisions).not.toContain(changed.revision);
    const archived=await archiveHistory(site,options,plan.review);expect(archived.archived).toBe(true);expect(site.release()!.id).toBe(releases.at(-1));expect(site.store.get('entry','page')!.revision).toBe(changed.revision);expect(site.history('page').map((row)=>row.revision)).toContain(scheduled.value.entryRevision);
    expect(site.release(releases[0])).toBeNull();expect(()=>site.rollback(releases[0])).toThrow(/不存在/);
    const listed=historyArchiveContents(site,archived.id!);expect(listed.revisions.map((row)=>row.revision)).toContain(revisions[0]);expect(listed.releases.map((row)=>row.id)).toContain(releases[0]);
  });
  it('verifies and restores archived immutable versions without changing current workdrafts or public state',async()=>{
    const site=create(),{releases,row}=seed(site),before=site.release()!,plan=planHistoryArchive(site,options),archived=await archiveHistory(site,options,plan.review);
    expect(site.search('第 5 版正文')).toHaveLength(1);expect(verifyHistoryArchive(site,archived.id!).manifest.version).toBe(1);
    const restored=restoreHistoryArchive(site,archived.id!);expect(restored.restoredReleases).toBe(5);expect(site.store.get('entry','page')!.revision).toBe(row.revision);expect(site.release()!.id).toBe(before.id);
    expect(restoreHistoryArchive(site,archived.id!)).toMatchObject({restoredReleases:0,restoredRevisions:0});
    site.rollback(releases[0]);expect(site.search('第 0 版正文')).toHaveLength(1);expect(site.release()!.entries[0].title).toBe('页面 0');
  });
  it('rejects stale preflight and damaged archive files without removing active history',async()=>{
    const site=create(),{row}=seed(site),plan=planHistoryArchive(site,options);site.saveEntry({...row.value,title:'预检后的修改'},row.revision);
    await expect(archiveHistory(site,options,plan.review)).rejects.toThrow(/重新预检/);expect(site.releases()).toHaveLength(6);
    const next=planHistoryArchive(site,options),archived=await archiveHistory(site,options,next.review),path=join(archived.path!,'objects.jsonl'),original=readFileSync(path);writeFileSync(path,original.toString()+'damaged');
    expect(()=>restoreHistoryArchive(site,archived.id!)).toThrow(/校验失败/);expect(site.releases()).toHaveLength(1);writeFileSync(path,original);expect(verifyHistoryArchive(site,archived.id!).manifest.id).toBe(archived.id);
  });
  it('pages the lightweight directory without hashing object payloads, while restore still verifies them',async()=>{
    const site=create();seed(site);const plan=planHistoryArchive(site,options),archive=await archiveHistory(site,options,plan.review);
    const path=join(archive.path!,'objects.jsonl');writeFileSync(path,'damaged payload');
    const first=historyArchiveContents(site,archive.id!,{page:1,pageSize:2}),next=historyArchiveContents(site,archive.id!,{page:2,pageSize:2});
    expect(first.totalReleases).toBe(5);expect(first.releases).toHaveLength(2);expect(next.releases).toHaveLength(2);expect(first.releases[0].id).not.toBe(next.releases[0].id);expect(first.pages).toBeGreaterThan(1);
    expect(()=>restoreHistoryArchive(site,archive.id!)).toThrow(/校验失败/);
  });
  it('keeps privacy of archived private media and compacts only after creating a readable database copy',async()=>{
    const site=create();let row=site.saveEntry(entrySchema.parse({id:'page',kind:'page',title:'私密旧稿',path:'/private/',visibility:'private',cover:'/media/private-old.png'}),null);
    for(let index=0;index<4;index++) row=site.saveEntry({...row.value,title:'新稿 '+index,cover:''},row.revision);
    const plan=planHistoryArchive(site,options),archive=await archiveHistory(site,options,plan.review);expect(site.isPrivateMedia('/media/private-old.png')).toBe(true);expect(historyArchives(site)).toHaveLength(1);
    const result=await compactDatabase(site);expect(result.integrity).toBe('ok');expect(readFileSync(result.backup).subarray(0,15).toString()).toBe('SQLite format 3');expect(verifyHistoryArchive(site,archive.id!).manifest.version).toBe(1);
  });
});
