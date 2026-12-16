import {entryRecoveryModel} from '../apps/admin/src/entry-recovery-model.ts';
// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { entrySchema, type Entry, type Revision } from '@weava/contracts';
import { EditSessionsProvider } from '../apps/admin/src/EditSessions.tsx';
import { EntryRecovery } from '../apps/admin/src/EntryRecovery.tsx';
import { useEntryEditor } from '../apps/admin/src/useEntryEditor.ts';
import { DraftRepository, type DraftDatabase, type DraftRow } from '../apps/admin/src/draft-repository.ts';
import { localDrafts } from '../apps/admin/src/local-drafts.ts';
import {contentCommands} from '../apps/admin/src/content-commands.ts';
import {adminQueries} from '../apps/admin/src/query-cache.ts';
import {HtmlPageText} from '../apps/admin/src/ImportedContentEditor.tsx';
import {SelectorsProvider} from '../apps/admin/src/Selectors.tsx';
import {isEditorComposing} from '../apps/admin/src/editor-composition.ts';

const mocks = vi.hoisted(() => ({ api: vi.fn(),waitJob:vi.fn(),download:vi.fn(), repository: null as DraftRepository | null }));
vi.mock('../apps/admin/src/content-download.ts',()=>({downloadEntry:mocks.download}));
vi.mock('../apps/admin/src/api.ts', () => ({ api: mocks.api,waitJob:mocks.waitJob }));
vi.mock('../apps/admin/src/draft-repository.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../apps/admin/src/draft-repository.ts')>(),
  drafts: () => mocks.repository!,
}));

let root: Root, host: HTMLDivElement, model: ReturnType<typeof useEntryEditor>;
let server: Revision<Entry>, rows: Map<string, DraftRow>;
let htmlEditor=false;
const setError = vi.fn();
function Harness() {
  model = useEntryEditor({ setError, onSaved:vi.fn(), receiveSchedules:vi.fn(), compact: false });
  return <><EntryRecovery model={entryRecoveryModel(model,setError)} />{htmlEditor&&model.record&&<HtmlPageText value={String(model.record.value.document.source)} onChange={source=>model.update({document:{version:1,format:'html',source}})}/>}</>;
}
async function mount() {
  root = createRoot(host);
  await act(async () => root.render(<EditSessionsProvider><SelectorsProvider><Harness /></SelectorsProvider></EditSessionsProvider>));
  await act(async () => model.select(server.id));
}
async function advance(milliseconds: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); });
}
function closePage() {
  const event = new Event('beforeunload', { cancelable: true });
  Object.defineProperty(event, 'returnValue', { value: '', writable: true });
  window.dispatchEvent(event);
  return event as BeforeUnloadEvent;
}
it('keeps editor selection and returning to the list in sync with the URL',async()=>{
  window.history.replaceState(null,'','/admin/?panel=notes&entry=old');
  await mount();expect(new URLSearchParams(location.search).get('entry')).toBe(server.id);
  expect(new URLSearchParams(location.search).get('panel')).toBe('notes');
  await act(async()=>model.clear());expect(new URLSearchParams(location.search).has('entry')).toBe(false);
  const listUrl=location.href;await act(async()=>model.select(server.id,false));expect(location.href).toBe(listUrl);
  await act(async()=>model.clear(false));expect(location.href).toBe(listUrl);
});
it('saves a body before its title without inserting placeholder text or losing its author',async()=>{
  await mount();
  const blank={id:'new-article',revision:0,updatedAt:'',value:entrySchema.parse({id:'new-article',kind:'content',path:'/new-article/',title:'',author:'柴郡'})};
  await act(async()=>model.adopt(blank));mocks.api.mockClear();
  expect(new URLSearchParams(location.search).has('entry')).toBe(false);
  await act(async()=>model.update({document:{version:1,format:'markdown',source:'先写正文'}}));await advance(1200);
  expect(mocks.api).toHaveBeenCalledWith('entry',expect.objectContaining({revision:null,value:expect.objectContaining({title:'',author:'柴郡',document:expect.objectContaining({source:'先写正文'})})}));
  expect(model.record?.revision).toBe(1);expect(model.record?.value.title).toBe('');expect(model.dirty).toBe(false);
});
it('does not retain an empty new article after text is erased before autosave',async()=>{
  await mount();
  await act(async()=>model.adopt({id:'empty',revision:0,updatedAt:'',value:entrySchema.parse({id:'empty',kind:'content',path:'/empty/',title:''})}));mocks.api.mockClear();
  await act(async()=>model.update({title:'随后清空'}));await advance(250);
  await act(async()=>model.update({title:''}));await advance(1500);
  expect(model.dirty).toBe(false);expect(rows.has('empty')).toBe(false);expect(closePage().defaultPrevented).toBe(false);
  expect(mocks.api).not.toHaveBeenCalledWith('entry',expect.anything());
});
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-03T00:00:00Z'));
  localStorage.clear();
  htmlEditor=false;adminQueries.invalidate(true);
  host = document.createElement('div'); document.body.append(host);
  server = { id: 'article', revision: 1, updatedAt: '', value: entrySchema.parse({ id: 'article', kind: 'page', path: '/article/', title: '原文' }) };
  rows = new Map();
  const database: DraftDatabase = {async read(id){return structuredClone(rows.get(id));},async readAll(){return structuredClone([...rows.values()]);}, async transact(id, change) {
    const result = change(structuredClone(rows.get(id)), [...rows.values()].map(({ copies, ...metadata }) => metadata));
    for (const key of result.remove ?? []) rows.delete(key);
    if (result.row) rows.set(id, structuredClone(result.row));
    return structuredClone(rows.get(id)?.copies ?? []);
  } };
  mocks.repository = new DraftRepository(database, localStorage);
  setError.mockClear(); mocks.api.mockReset();
  mocks.api.mockImplementation(async (path: string, body?: any) => {
    if (path === 'entry') {
      server = { ...body, id: body.value.id, revision: body.revision + 1, updatedAt: new Date().toISOString(), value: { ...body.value, updatedAt: new Date().toISOString() } };
      return structuredClone(server);
    }
    return path.startsWith('entry/') ? structuredClone(server) : [];
  });
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  localStorage.clear(); vi.useRealTimers();
});

it('automatically saves after typing stops, clears recovery storage, and only blocks closing while unsaved', async () => {
  await mount(); expect(closePage().defaultPrevented).toBe(false);
  await act(async () => model.update({ title: '自动保存的文章' }));
  const closing = closePage();
  expect(closing.defaultPrevented).toBe(true);
  expect(closing.returnValue).toBe('文章没有保存，是否确认关闭');
  await advance(250);
  expect(rows.get('article')?.copies).toHaveLength(1);
  expect(mocks.api.mock.calls.filter(([path]) => path === 'entry')).toHaveLength(0);
  await advance(950);
  expect(server.value.title).toBe('自动保存的文章'); expect(model.dirty).toBe(false);
  expect(rows.has('article')).toBe(false); expect(localDrafts('article')).toEqual([]);
  expect(closePage().defaultPrevented).toBe(false);
});

it('keeps local recovery during composition and waits for the completed text before autosaving', async () => {
  await mount();
  await act(async () => document.dispatchEvent(new Event('compositionstart', { bubbles: true })));
  await act(async () => model.update({ title: 'zhong' }));
  await advance(1500);
  expect(rows.get('article')?.copies[0].record.value.title).toBe('zhong');
  expect(mocks.api.mock.calls.filter(([path]) => path === 'entry')).toHaveLength(0);
  await act(async () => {
    model.update({ title: '中文' });
    document.dispatchEvent(new Event('compositionend', { bubbles: true }));
  });
  await advance(1200);
  expect(server.value.title).toBe('中文');
  expect(model.dirty).toBe(false);
});

it('keeps the last keystroke on immediate close and offers one recoverable draft after reopening', async () => {
  await mount();
  await act(async () => model.update({ document: { version: 1, format: 'markdown', source: '刚输入的最后一句' } }));
  expect(closePage().defaultPrevented).toBe(true);
  expect(rows.has('article')).toBe(false);
  expect(localDrafts('article')[0].record.value.document.source).toBe('刚输入的最后一句');
  await act(async () => root.unmount()); await mount();
  expect(model.recoveryCopies).toHaveLength(1);
  expect(model.restoreLocal?.value.document.source).toBe('刚输入的最后一句');
  await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === '恢复到编辑器')!.click());
  expect(model.record?.value.document.source).toBe('刚输入的最后一句');
  await advance(1200);
  expect(server.value.document.source).toBe('刚输入的最后一句');
  expect(rows.has('article')).toBe(false); expect(model.restoreLocal).toBeNull();
});

it('retains a single draft and close protection when the website cannot save', async () => {
  await mount();
  mocks.api.mockImplementation(async () => { throw new Error('网站暂时无法连接'); });
  await act(async () => model.update({ title: '断线时写的文章' })); await advance(1200);
  expect(model.dirty).toBe(true); expect(setError).toHaveBeenCalledWith('网站暂时无法连接');
  await act(async () => model.update({ title: '断线后继续补充' })); await advance(17000);
  expect(rows.get('article')?.copies).toHaveLength(1);
  expect(rows.get('article')?.copies[0].record.value.title).toBe('断线后继续补充');
  expect(closePage().defaultPrevented).toBe(true);
});
it.each([false, true])('reconciles a lost save acknowledgement, including edits typed later: %s', async moreEdits => {
  await mount(); const implementation=mocks.api.getMockImplementation()!;
  let lost=false;
  mocks.api.mockImplementation(async(path:string,body?:any)=>{
    const result=await implementation(path,body);
    if(path==='entry'&&!lost){lost=true;throw Object.assign(new Error('reply lost'),{status:0});}
    return result;
  });
  await act(async()=>model.update({title:'第一版'})); await advance(1200);
  expect(server.revision).toBe(2); expect(model.dirty).toBe(true);
  if(moreEdits) await act(async()=>model.update({title:'断线后第二版'}));
  await advance(4000);
  expect(server.value.title).toBe(moreEdits?'断线后第二版':'第一版');
  expect(server.revision).toBe(moreEdits?3:2); expect(model.dirty).toBe(false);
  expect(model.conflict).toBeNull(); expect(rows.has('article')).toBe(false);
});
it('leaves a real remote conflict intact and recovers if fetching its comparison disconnects', async()=>{
  await mount(); const original=structuredClone(server); let failComparison=true;
  mocks.api.mockImplementation(async(path:string,body?:any)=>{
    if(path==='entry')throw Object.assign(new Error('conflict'),{status:409});
    if(path==='entry/merge'){
      if(failComparison){failComparison=false;throw Object.assign(new Error('offline'),{status:0});}
      return {id:server.id,base:original,remote:server,local:body.value,fields:[]};
    }
    return structuredClone(server);
  });
  server={...server,revision:2,value:{...server.value,title:'另一窗口修改'}};
  await act(async()=>model.update({title:'本窗口修改'})); await advance(1200);
  expect(model.conflictPaused).toBe(false); await advance(4000);
  expect(model.conflictPaused).toBe(true); expect(model.conflict.remote.value.title).toBe('另一窗口修改');
  expect(model.record?.value.title).toBe('本窗口修改'); expect(model.dirty).toBe(true);
});

it('clears this editing session\'s recovery draft when changes are undone to the saved content', async () => {
  await mount();
  await act(async () => model.update({ title: '稍后撤销的修改' })); await advance(250);
  closePage();
  await act(async () => model.update({ title: '原文' }));
  expect(model.dirty).toBe(false); expect(closePage().defaultPrevented).toBe(false);
  expect(rows.has('article')).toBe(false); expect(localDrafts('article')).toEqual([]);
  expect(mocks.api.mock.calls.filter(([path]) => path === 'entry')).toHaveLength(0);
});

it('does not offer stale recovery when the website saved before a closed page could acknowledge it', async () => {
  await mount();
  await act(async () => model.update({ title: '已经送达服务器' })); closePage();
  server = { ...server, revision: 2, value: { ...model.record!.value, updatedAt: new Date().toISOString() } };
  await act(async () => root.unmount()); await mount();
  expect(model.restoreLocal).toBeNull(); expect(rows.has('article')).toBe(false);
  expect(localDrafts('article')).toEqual([]);
});

it('preserves edits made during a save and clears them only after the latest request succeeds', async () => {
  await mount();
  const pending: { snapshot: any; resolve: (record: Revision<Entry>) => void }[] = [];
  mocks.api.mockImplementation((_path: string, snapshot: any) => new Promise(resolve => pending.push({ snapshot, resolve })));
  await act(async () => model.update({ title: '第一段' })); await advance(1200);
  await act(async () => model.update({ title: '继续写的第二段' })); await advance(250);
  expect(closePage().defaultPrevented).toBe(true);
  const finish = (index: number) => {
    const { snapshot, resolve } = pending[index];
    resolve({ ...snapshot, id: 'article', revision: snapshot.revision + 1, updatedAt: '', value: { ...snapshot.value, updatedAt: new Date().toISOString() } });
  };
  await act(async () => finish(0));
  expect(pending).toHaveLength(2); expect(pending[1].snapshot.revision).toBe(2);
  expect(model.dirty).toBe(true);
  expect(rows.get('article')?.copies[0].record.value.title).toBe('继续写的第二段');
  await act(async () => finish(1));
  expect(model.dirty).toBe(false); expect(model.record?.value.title).toBe('继续写的第二段');
  expect(rows.has('article')).toBe(false); expect(localDrafts('article')).toEqual([]);
  expect(closePage().defaultPrevented).toBe(false);
});
it('recomputes a delayed conflict comparison and preserves edits made while saving its result',async()=>{
  await mount();
  const pending:{path:string;body:any;resolve:(value:any)=>void}[]=[];
  mocks.api.mockImplementation((path:string,body:any)=>new Promise(resolve=>pending.push({path,body,resolve})));
  await act(async()=>model.update({title:'Edit A'}));
  let comparing:Promise<void>;
  await act(async()=>{comparing=model.showConflict(model.record!);});
  await act(async()=>model.update({title:'Edit B'}));
  const comparison=(index:number)=>({id:server.id,base:server,remote:server,local:pending[index].body.value,fields:[]});
  await act(async()=>pending[0].resolve(comparison(0)));
  expect(pending).toHaveLength(2);expect(pending[1].body.value.title).toBe('Edit B');
  await act(async()=>{pending[1].resolve(comparison(1));await comparing!;});
  const commands=()=>contentCommands({editor:model,library:{} as any,refresh:async()=>{},notify:()=>{}});
  let saving:Promise<void>;await act(async()=>{saving=commands().saveMerge({});});
  expect(pending[2].body.value.title).toBe('Edit B');
  await act(async()=>model.update({title:'Edit C'}));
  await act(async()=>pending[2].resolve({...server,revision:2,value:pending[2].body.value}));
  expect(model.record?.value.title).toBe('Edit C');expect(model.dirty).toBe(true);
  await act(async()=>{pending[3].resolve(comparison(3));await saving!;});
  expect(model.conflict.local.title).toBe('Edit C');
});
it('reconciles a completed withdrawal with edits typed while the task was running',async()=>{
 await mount();let finish:(value:any)=>void;
 mocks.waitJob.mockImplementation(()=>new Promise(resolve=>finish=resolve));
 mocks.api.mockImplementation(async(path:string,body:any)=>path==='withdraw'?{id:'withdraw-job'}:path==='entry/merge'?{id:server.id,base:server,remote:server,local:body.value}:server);
 let withdrawing:Promise<void>;await act(async()=>{withdrawing=contentCommands({editor:model,library:{} as any,refresh:async()=>{},notify:()=>{}}).withdraw();});
 await act(async()=>model.update({title:'Typed while withdrawing'}));server={...server,revision:2};
 await act(async()=>{finish!({status:'complete'});await withdrawing!;});
 expect(model.record?.value.title).toBe('Typed while withdrawing');expect(model.dirty).toBe(true);expect(model.conflict.local.title).toBe('Typed while withdrawing');
});

it('retains edits typed while the selected server recovery version is being fetched',async()=>{
  await mount();let resolve!:(row:Revision<Entry>)=>void;
  const discard=vi.spyOn(mocks.repository!,'discard');
  mocks.api.mockImplementation(()=>new Promise(done=>resolve=done));
  let recovering!:Promise<void>;await act(async()=>{recovering=entryRecoveryModel(model,setError).useServer();});
  await act(async()=>model.update({title:'New text while loading'}));
  await act(async()=>{resolve(server);await recovering;});
  expect(model.record?.value.title).toBe('New text while loading');expect(model.dirty).toBe(true);
  expect(discard).not.toHaveBeenCalled();expect(setError).toHaveBeenCalledWith(expect.stringContaining('已保留'));
});

it('keeps edits and their local draft when retiring the old recovery copy is delayed',async()=>{
  await mount();const copy={id:server.id,record:structuredClone(server),capturedAt:1,updatedAt:1,sessionId:'old-session'};
  await act(async()=>{model.setRecoveryCopies([copy]);model.setRestoreLocal(copy.record);});
  let finish!:()=>void;const discard=vi.spyOn(mocks.repository!,'discard').mockImplementation(()=>new Promise(resolve=>finish=()=>resolve([])));
  let recovering!:Promise<void>;await act(async()=>{recovering=entryRecoveryModel(model,setError).useServer();});
  expect(discard).toHaveBeenCalledWith(copy);
  await act(async()=>model.update({title:'New text during cleanup'}));await advance(250);
  await act(async()=>{finish();await recovering;});
  expect(model.record?.value.title).toBe('New text during cleanup');expect(model.dirty).toBe(true);
  expect(rows.get(server.id)?.copies.some(item=>item.record.value.title==='New text during cleanup')).toBe(true);
  discard.mockRestore();
});

it('loads the first schedule immediately, follows its terminal state, and refreshes retries and cancellations',async()=>{
  await mount();let schedules:any[]=[];
  mocks.api.mockImplementation(async(path:string)=>{
    if(path.startsWith('schedules?'))return structuredClone(schedules);
    if(path==='schedule')return {id:'schedule-job'};
    if(path==='schedule/retry'){schedules[0].value.status='scheduled';return schedules[0];}
    if(path==='schedule/cancel'){schedules[0].value.status='cancelled';return schedules[0];}
    return server;
  });
  mocks.waitJob.mockImplementation(async()=>{schedules=[{id:'schedule',revision:1,value:{entryId:server.id,status:'scheduled',dueAt:new Date(Date.now()+1000).toISOString()}}];return {status:'complete'};});
  const commands=()=>contentCommands({editor:model,library:{} as any,refresh:async()=>{},notify:()=>{}});
  await act(async()=>model.setScheduleDueAt('2026-11-03T09:00'));
  await act(async()=>commands().schedule());expect(model.schedules[0].value.status).toBe('scheduled');
  schedules[0].value.status='failed';await advance(1200);expect(model.schedules[0].value.status).toBe('failed');
  await act(async()=>commands().changeSchedule('retry','schedule',1));expect(model.schedules[0].value.status).toBe('scheduled');
  await act(async()=>commands().changeSchedule('cancel','schedule',1));expect(model.schedules[0].value.status).toBe('cancelled');
  const calls=mocks.api.mock.calls.length;await advance(6000);expect(mocks.api.mock.calls.length).toBe(calls);
});

it('encodes the full entry ID in ordinary preview URLs',async()=>{
  server={...server,id:'article%2Fpart?x#片段',value:{...server.value,id:'article%2Fpart?x#片段'}};
  await mount();await act(async()=>contentCommands({editor:model,library:{} as any,refresh:async()=>{},notify:()=>{}}).openPreview());
  expect(model.preview).toBe('/__preview/'+encodeURIComponent(server.id)+'?revision='+server.revision);
});

it('exports through the same save path so the download includes the latest editor content',async()=>{
 await mount();await act(async()=>model.update({document:{version:1,format:'markdown',source:'刚刚输入的正文'}}));
 await act(async()=>contentCommands({editor:model,library:{} as any,refresh:async()=>{},notify:vi.fn()}).exportContent());
 expect(mocks.download).toHaveBeenLastCalledWith(expect.objectContaining({document:expect.objectContaining({source:'刚刚输入的正文'})}));expect(model.dirty).toBe(false);
});
it.each(['dirty','saved','different'])('keeps the editor after publication when current content is %s',async mode=>{
 await mount();const review:any={entries:[{id:server.id,revision:server.revision}],options:{}};
 if(mode==='different')await act(async()=>model.adopt({...server,id:'other',value:{...server.value,id:'other',title:'另一篇文章'}}));
 else {await act(async()=>model.update({title:'发布期间的新修改'}));if(mode==='saved')await advance(1200);}
 let closed:boolean|undefined;await act(async()=>{closed=contentCommands({editor:model,library:{} as any,refresh:async()=>{},notify:vi.fn()}).finishPublication(review);});
 expect(closed).toBe(false);expect(model.record?.value.title).toBe(mode==='different'?'另一篇文章':'发布期间的新修改');
});
it('returns to the list only when the editor still shows the exact reviewed version',async()=>{
 await mount();const review:any={entries:[{id:server.id,revision:server.revision}],options:{}};
 let closed:boolean|undefined;await act(async()=>{closed=contentCommands({editor:model,library:{} as any,refresh:async()=>{},notify:vi.fn()}).finishPublication(review);});
 expect(closed).toBe(true);expect(model.record).toBeNull();
});

it('preserves iframe composition locally and saves only the completed HTML input',async()=>{
  htmlEditor=true;await mount();await advance(0);const frame=host.querySelector('iframe')!,doc=frame.contentDocument!;
  doc.body.innerHTML='<main id="page-text" contenteditable="true"></main>';
  await act(async()=>frame.dispatchEvent(new Event('load')));
  const editor=doc.getElementById('page-text')!;
  await act(async()=>{editor.dispatchEvent(new Event('compositionstart',{bubbles:true}));editor.innerHTML='zhong';editor.dispatchEvent(new Event('input',{bubbles:true}));});
  expect(isEditorComposing()).toBe(true);
  await advance(1500);expect(mocks.api.mock.calls.filter(([path])=>path==='entry')).toHaveLength(0);
  expect(rows.get(server.id)?.copies[0].record.value.document.source).toBe('zhong');
  await act(async()=>{editor.innerHTML='中文';editor.dispatchEvent(new Event('input',{bubbles:true}));editor.dispatchEvent(new Event('compositionend',{bubbles:true}));});
  await advance(1200);expect(server.value.document.source).toBe('中文');expect(model.dirty).toBe(false);
});
