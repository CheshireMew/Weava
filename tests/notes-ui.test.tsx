import {contentWorkspaceFixture} from './content-workspace-fixture.ts';
// @vitest-environment happy-dom
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {NoteEditor} from '../apps/admin/src/NoteEditor.tsx';
import {EntryOptionsBar} from '../apps/admin/src/EntryOptionsBar.tsx';
import {NotesLibrary} from '../apps/admin/src/NotesLibrary.tsx';
import {ContentLibrary} from '../apps/admin/src/ContentLibrary.tsx';
import {useContentWorkspace} from '../apps/admin/src/useContentWorkspace.ts';
import {EditSessionsProvider} from '../apps/admin/src/EditSessions.tsx';
import {entrySchema} from '../packages/contracts/src/index.ts';
import {adminQueries} from '../apps/admin/src/query-cache.ts';
import {useContentLibrary} from '../apps/admin/src/useContentLibrary.ts';
import {api,waitJob} from '../apps/admin/src/api.ts';
import {DraftRepository} from '../apps/admin/src/draft-repository.ts';
import {importedDocument} from '../packages/core/src/imported-document.ts';
vi.mock('../apps/admin/src/Selectors.tsx',()=>({useSelectors:()=>({media:async()=>null})}));
vi.mock('../apps/admin/src/api.ts',()=>({api:vi.fn(async(path:string)=>path.startsWith('entries/query')?{items:[],total:0,pages:0}:[]),waitJob:vi.fn()}));
let host:HTMLDivElement,root:Root;
beforeEach(()=>{
 localStorage.clear();adminQueries.invalidate(true);
 vi.mocked(api).mockReset().mockImplementation(async(path:string):Promise<any>=>path.startsWith('entries/query')?{items:[],total:0,pages:0}:[]);
 (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
const noteModel=(model:any)=>({...model,author:{name:model.state?.settings.value.name??'',logo:model.state?.siteIcon??model.state?.settings.value.logo??''},recovery:{record:null}});
const entry=entrySchema.parse({id:'existing-note',kind:'content',type:'wordpress-moment',status:'published',title:'原有笔记',path:'/moments/133.html',document:{version:1,format:'html',source:'<div style="color:white!important"><p>正常正文<a href="https://example.com/">参考链接</a></p><img src="/media/a.png"></div>'}});
const row={id:entry.id,value:entry,revision:10,updatedAt:'2026-11-05T00:00:00Z'};
it.each(['content','notes'])('recovers the last %s page after deletion and refreshes the replacement cache',async tab=>{
 let model:any,total=26;
 const state=contentWorkspaceFixture({types:[]});
 vi.mocked(api).mockImplementation(async(path:string):Promise<any>=>{
  const page=Number(new URLSearchParams(path.split('?')[1]).get('page'));
  const size=Math.max(0,Math.min(25,total-(page-1)*25));
  return {items:Array.from({length:size},(_,i)=>({id:'row-'+i,value:{title:total===25?'refreshed':'original'}})),total,pages:Math.ceil(total/25),page,pageSize:25};
 });
 function View(){model=useContentLibrary(state,tab,vi.fn());return <p>{model.items[0]?.value.title}</p>;}
 await act(async()=>root.render(<View/>));
 await act(async()=>model.setLibraryPage(2));expect(model.items).toHaveLength(1);
 total=25;await act(async()=>adminQueries.invalidate(false,key=>key.startsWith('entries/query?')));
 expect(model.libraryPage).toBe(1);expect(model.items).toHaveLength(25);expect(host.textContent).toBe('refreshed');
 expect(model.libraryLoading).toBe(false);
});
it.each(['content','notes'])('shows a retryable %s failure rather than an empty library and recovers on retry',async tab=>{
 let model:any;
 const state=contentWorkspaceFixture({types:[]}),error=vi.fn();
 vi.mocked(api).mockRejectedValueOnce(new Error('暂时无法读取内容')).mockResolvedValue({items:[row],total:1,pages:1,page:1,pageSize:25} as any);
 function View(){
  const library=useContentLibrary(state,tab,error);
  model={...library,state,tab,setError:error,busy:false,record:null,pendingDrafts:[],select:async()=>{},newEntry:async()=>{},refresh:async()=>{},actions:{setError:error}};
  return tab==='notes'?<NotesLibrary model={model}/>:<ContentLibrary model={model}/>;
 }
 await act(async()=>root.render(<View/>));
 expect(host.querySelector('[role="alert"]')?.textContent).toContain('暂时无法读取内容');
 expect(host.textContent).not.toContain('还没有文章');expect(host.textContent).not.toContain('随手记点什么吧');
 await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent?.startsWith('重新读取'))!.click());
 expect(host.querySelector('[role="alert"]')).toBeNull();expect(host.textContent).toContain(entry.title);
 expect(model.libraryError).toBe('');expect(api).toHaveBeenCalledTimes(2);
});
it('uses the actual publication flag for the update button even when the saved working copy is a draft',async()=>{
 const publish=vi.fn(async()=>{}),model:any={record:{...row,published:true,value:{...row.value,status:'draft'}},saving:false,busy:false,author:{name:'作者',logo:''},recovery:{record:null},publish};
 await act(async()=>root.render(<NoteEditor model={model}/>));
 expect(host.querySelector('dialog')?.getAttribute('aria-label')).toBe('编辑笔记');
 await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='更新发布')!.click());expect(publish).toHaveBeenCalledOnce();
 model.record={...row,published:false};await act(async()=>root.render(<NoteEditor model={model}/>));
 expect(host.querySelector('dialog')?.getAttribute('aria-label')).toBe('写笔记');expect(host.querySelector('.note-composer-footer .primary')?.textContent).toBe('发布');
});
it('checks an article automatically, blocks invalid publication, and publishes only after correction',async()=>{
 let workspace:any,valid=false;const task=vi.fn(),article={...row,value:{...entry,type:'post',status:'draft' as const}};
 vi.mocked(api).mockImplementation(async(path:string):Promise<any>=>path==='entry/check'?{valid,errors:valid?[]:[{path:'author',message:'请填写作者',code:'required'}]}:path.startsWith('entries/query')?{items:[],total:0,pages:0}:[]);
 function Harness(){workspace=useContentWorkspace({state:contentWorkspaceFixture({types:[{id:'post',value:{id:'post',label:'文章',fields:[]}}]}),receiveSchedules:vi.fn(),tab:'content',compact:false,busy:false,setError:vi.fn(),notify:vi.fn(),refresh:async()=>{},task});return null;}
 await act(async()=>root.render(<EditSessionsProvider><Harness/></EditSessionsProvider>));
 await act(async()=>workspace.navigation.adopt(article));await act(async()=>workspace.editor.publish());
 expect(task).not.toHaveBeenCalled();expect(workspace.editor.contentCheck.errors[0].path).toBe('author');
 valid=true;await act(async()=>workspace.editor.publish());
 expect(task).toHaveBeenCalledWith('publish',{ids:[article.id],revisions:{[article.id]:article.revision}});
});
it('lets a note close after saving while its submitted version is publishing',async()=>{
 const persist=vi.fn(async()=>row),clear=vi.fn();const model:any={record:row,saving:false,busy:true,editorEpoch:0,persist,clear,setError:vi.fn(),update:vi.fn(),publish:vi.fn(),recovery:{record:null},author:{name:'作者'}};
 await act(async()=>root.render(<NoteEditor model={model}/>));
 const close=host.querySelector<HTMLButtonElement>('[aria-label="关闭笔记窗口"]')!;expect(close.disabled).toBe(false);
 expect([...host.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent==='正在发布…')?.disabled).toBe(true);
 await act(async()=>close.click());expect(persist).toHaveBeenCalledTimes(1);expect(clear).toHaveBeenCalledTimes(1);
});
it('keeps late edits when a durable delete finishes and does not close a different selected editor',async()=>{
 let workspace:any,finish:(value:any)=>void;const notify=vi.fn(),state={types:[]};
 vi.mocked(api).mockImplementation(async(path:string):Promise<any>=>path==='entries/delete'?{id:'delete-job'}:path.startsWith('entries/query')?{items:[],total:0,pages:0}:[]);
 vi.mocked(waitJob).mockImplementation(()=>new Promise(resolve=>finish=resolve));
 function Harness(){workspace=useContentWorkspace({state:contentWorkspaceFixture(state),receiveSchedules:vi.fn(),tab:'content',compact:false,busy:false,setError:vi.fn(),notify,refresh:async()=>{},task:vi.fn()});return null;}
 await act(async()=>root.render(<EditSessionsProvider><Harness/></EditSessionsProvider>));await act(async()=>workspace.navigation.adopt(row));
 let deleting:Promise<void>;await act(async()=>{deleting=workspace.library.actions.deleteEntry(row);});
 await act(async()=>workspace.editor.update({title:'Typed while deleting'}));await act(async()=>{finish!({status:'complete'});await deleting!;});
 expect(workspace.editor.record.value.title).toBe('Typed while deleting');expect(workspace.editor.dirty).toBe(true);expect(notify).toHaveBeenCalledWith(expect.stringContaining('新修改保留'));
 await act(async()=>workspace.navigation.adopt(row));await act(async()=>{deleting=workspace.library.actions.deleteEntry(row);});
 await act(async()=>workspace.navigation.adopt({...row,id:'other',value:{...row.value,id:'other',title:'Other editor'}}));
 await act(async()=>{finish!({status:'complete'});await deleting!;});expect(workspace.editor.record.id).toBe('other');
});
it('keeps an untouched composer clean and persists author-only edits across editor sessions',async()=>{
 let workspace:any;const notify=vi.fn();
 const state={types:[{id:'post',value:{id:'post',pathPrefix:'/posts/'}}]};
 vi.mocked(api).mockImplementation(async(path:string,body?:any):Promise<any>=>path==='entry'?{id:body.value.id,revision:1,value:body.value}:path.startsWith('entries/query')?{items:[],total:0,pages:0}:[]);
 function Harness(){workspace=useContentWorkspace({state:contentWorkspaceFixture(state),receiveSchedules:vi.fn(),tab:'content',compact:false,busy:false,setError:vi.fn(),notify,refresh:async()=>{},task:vi.fn()});return <EntryOptionsBar model={workspace.editor.settings} placement="metadata"/>;}
 await act(async()=>root.render(<EditSessionsProvider><Harness/></EditSessionsProvider>));
 vi.mocked(api).mockClear();await act(async()=>workspace.library.newEntry('post'));
 expect(workspace.editor.record.revision).toBe(0);expect(workspace.editor.record.value.title).toBe('');expect(workspace.editor.dirty).toBe(false);
 await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="设置作者"]')!.click());
 const author=document.querySelector<HTMLInputElement>('[aria-label="作者姓名"]')!;
 await act(async()=>{
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(author,'柴郡');
  author.dispatchEvent(new Event('input',{bubbles:true}));
 });
 await act(async()=>document.querySelector<HTMLButtonElement>('[aria-label="关闭作者"]')!.click());
 await act(async()=>{await workspace.editor.persist();workspace.navigation.clear();});
 expect(vi.mocked(api).mock.calls.filter(([path])=>path==='entry'||path==='entries/create')).toHaveLength(1);
 expect(api).toHaveBeenCalledWith('entry',expect.objectContaining({value:expect.objectContaining({author:'柴郡',title:''})}));
 await act(async()=>root.unmount());root=createRoot(host);
 await act(async()=>root.render(<EditSessionsProvider><Harness/></EditSessionsProvider>));await act(async()=>workspace.library.newEntry('post'));
 expect(workspace.editor.record.value.author).toBe('柴郡');expect(workspace.editor.dirty).toBe(false);
 await act(async()=>workspace.navigation.adopt({...row,value:{...row.value,author:'原作者'}}));
 expect(workspace.editor.record.value.author).toBe('原作者');
});
it('creates the requested article type and preserves the library context instead of silently filtering it',async()=>{
 let workspace:any;const state={types:[{id:'doc',value:{id:'doc',pathPrefix:'/docs/'}},{id:'post',value:{id:'post',pathPrefix:'/posts/'}}]};
 const result={id:'new-post',revision:1,value:entrySchema.parse({id:'new-post',kind:'content',type:'post',title:'新文章',path:'/posts/new/'})};
 vi.mocked(api).mockImplementation(async(path:string):Promise<any>=>path==='entries/create'?result:path.startsWith('entries/query')?{items:[result],total:26,pages:2}:[]);
 function Harness(){workspace=useContentWorkspace({state:contentWorkspaceFixture(state),receiveSchedules:vi.fn(),tab:'content',compact:false,busy:false,setError:vi.fn(),notify:vi.fn(),refresh:vi.fn(async()=>{}),task:vi.fn()});return null;}
 await act(async()=>root.render(<EditSessionsProvider><Harness/></EditSessionsProvider>));
 await act(async()=>{workspace.library.setFilter('原搜索');workspace.library.setStatus('published');workspace.library.setVisibility('private');});
 await act(async()=>workspace.library.setLibraryPage(2));
 await act(async()=>workspace.library.newEntry('post'));
 expect(api).not.toHaveBeenCalledWith('entries/create',expect.anything());expect(workspace.editor.record.revision).toBe(0);
 expect(workspace.editor.record.value.type).toBe('post');expect(workspace.library.libraryType).toBe('');expect(workspace.library.status).toBe('published');expect(workspace.library.visibility).toBe('private');expect(workspace.library.filter).toBe('原搜索');expect(workspace.library.libraryPage).toBe(2);
 vi.mocked(api).mockImplementation(async(path:string):Promise<any>=>path.startsWith('entries/query')?{items:[],total:0,pages:0}:[]);
});
it('opens imported notes as readable HTML without exposing source or article settings',async()=>{
 const update=vi.fn(),publish=vi.fn(async()=>{}),model={record:row,state:{settings:{value:{name:'作者',logo:''}}},persist:vi.fn(),clear:vi.fn(),update,publish,setError:vi.fn()};
 await act(async()=>root.render(<NoteEditor model={noteModel(model) as any}/>));
 const frame=host.querySelector('iframe')!;expect(frame.title).toBe('笔记正文编辑器');const content=new DOMParser().parseFromString(frame.srcdoc,'text/html');
 expect(content.querySelector('#page-text')?.textContent).toBe('正常正文参考链接');expect(content.querySelector('#page-text [style]')).toBeNull();expect(content.querySelector('a')?.getAttribute('href')).toBe('https://example.com/');expect(content.querySelector('img')?.getAttribute('src')).toBe('/media/a.png');
 expect(host.querySelector('dialog[open]')?.getAttribute('aria-label')).toBe('编辑笔记');expect(host.querySelector('textarea')).toBeNull();expect(host.textContent).not.toMatch(/保留的来源|封面|草稿|预览/);expect(update).not.toHaveBeenCalled();
 await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='更新发布')!.click());expect(publish).toHaveBeenCalledOnce();
});
it('distinguishes note drafts, published notes and unpublished changes without article filters or covers',async()=>{
 const model={items:[{...row,id:'draft',published:false},{...row,id:'published',published:true,hasChanges:false},{...row,id:'changed',published:true,hasChanges:true}],library:{pages:1},filter:'',setFilter:vi.fn(),select:vi.fn(),newEntry:vi.fn(),tab:'notes'};
 await act(async()=>root.render(<NotesLibrary model={model as any}/>));expect(host.textContent).toContain('写笔记');expect([...host.querySelectorAll('.entry-state')].map(node=>node.textContent)).toEqual(['草稿','已发布','有未发布修改']);expect(host.textContent).not.toMatch(/筛选|封面/);expect(host.querySelector('img,.publication-cover,select')).toBeNull();
});

it('does not save or retitle a published legacy note when it is opened, viewed, switched or closed',async()=>{
 const original={...row,value:{...entry,title:'B-roll 是什么？',document:importedDocument('<p>在视频制作中，<strong>B-roll</strong> 指的是补充画面。</p><ul><li><p><strong>场景：</strong>完整内容。</p></li></ul>')}};
 let workspace:any;
 const state={settings:{value:{name:'作者'}},types:[{id:'wordpress-moment',value:{id:'wordpress-moment',format:'note'}}]};
 function Harness(){workspace=useContentWorkspace({state:contentWorkspaceFixture(state),receiveSchedules:vi.fn(),tab:'notes',compact:false,busy:false,setError:vi.fn(),notify:vi.fn(),refresh:vi.fn(),task:vi.fn()});return <NoteEditor model={workspace.editor}/>;}
 await act(async()=>{await import('../apps/admin/src/Editor.tsx');root.render(<EditSessionsProvider><Harness/></EditSessionsProvider>);});
 await act(async()=>workspace.navigation.adopt(original));vi.mocked(api).mockClear();
 expect(host.querySelector('.visual-editor')).not.toBeNull();
 await act(async()=>host.querySelector<HTMLElement>('.visual-editor')!.click());
 await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="切换为 Markdown"]')!.click());
 expect(workspace.editor.record.value.document).toEqual(original.value.document);
 await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="切换为富文本"]')!.click());
 expect(workspace.editor.dirty).toBe(false);expect(workspace.editor.record.value.title).toBe('B-roll 是什么？');
 await act(async()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent==='关闭')!.click());
 expect(workspace.editor.record).toBeNull();expect(vi.mocked(api).mock.calls.filter(([path])=>path==='entry')).toHaveLength(0);
 await act(async()=>workspace.navigation.adopt(original));
 await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="切换为 Markdown"]')!.click());
 const field=host.querySelector('textarea')!;field.setSelectionRange(0,2);
 await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="加粗"]')!.click());expect(workspace.editor.dirty).toBe(true);
 await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="撤销"]')!.click());
 expect(workspace.editor.dirty).toBe(false);expect(workspace.editor.record.value.title).toBe('B-roll 是什么？');
 expect(workspace.editor.record.value.document).toEqual(original.value.document);
 await act(async()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent==='关闭')!.click());
 expect(vi.mocked(api).mock.calls.filter(([path])=>path==='entry')).toHaveLength(0);
});
it('publishes a note in one step and leaves the editor only after success',async()=>{
 let workspace:any;const task=vi.fn(async()=>({status:'complete'})),notify=vi.fn();const state={settings:{value:{name:'站点'}},types:[{id:'wordpress-moment',value:{id:'wordpress-moment'}}]};
 function Harness(){workspace=useContentWorkspace({state:contentWorkspaceFixture(state),receiveSchedules:vi.fn(),tab:'notes',compact:false,busy:false,setError:vi.fn(),notify,refresh:vi.fn(),task});return null;}
 await act(async()=>root.render(<EditSessionsProvider><Harness/></EditSessionsProvider>));await act(async()=>workspace.navigation.adopt(row));await act(async()=>workspace.editor.publish());
 expect(task).toHaveBeenCalledWith('publish',{ids:[row.id],revisions:{[row.id]:row.revision}},true);expect(workspace.editor.record).toBeNull();expect(notify).toHaveBeenCalledWith('笔记已更新发布');
});
it('never exposes articles while switching to notes or waiting for a delayed notes response',async()=>{
 const state={types:[]};let model:any,resolveNotes:(value:any)=>void;
 vi.mocked(api).mockImplementation(async(path:string):Promise<any>=>{
  if(path.includes('format=note'))return new Promise(resolve=>{resolveNotes=resolve;});
  return {items:[{id:'article',value:{title:'不应显示在笔记里的文章'}}],total:1,pages:1};
 });
 function Harness({tab}:{tab:string}){model=useContentLibrary(contentWorkspaceFixture(state),tab,vi.fn());return <div>{model.items.map((item:any)=><span key={item.id}>{item.id}</span>)}</div>;}
 await act(async()=>root.render(<Harness tab="content"/>));expect(host.textContent).toBe('article');
 await act(async()=>root.render(<Harness tab="notes"/>));expect(host.textContent).toBe('');expect(model.libraryLoading).toBe(true);
 await act(async()=>resolveNotes!({items:[row],total:1,pages:1}));expect(host.textContent).toBe(row.id);expect(model.libraryLoading).toBe(false);
 vi.mocked(api).mockImplementation(async(path:string):Promise<any>=>path.startsWith('entries/query')?{items:[],total:0,pages:0}:[]);
});
it('loads all article states without a group restriction and preserves sorting and pagination',async()=>{
 let model:any;
 const items=['published','scheduled','draft'].map(id=>({id,value:{title:id}}));
 const state=contentWorkspaceFixture({types:[{id:'post',value:{id:'post'}}]});
 vi.mocked(api).mockImplementation(async(path:string):Promise<any>=>{
  const group=new URLSearchParams(path.split('?')[1]).get('group');
  const selected=group?items.filter(item=>item.id===group):items;
  return {items:selected,total:selected.length,pages:3,page:1,pageSize:25};
 });
 function View(){model=useContentLibrary(state,'content',vi.fn());return <div>{model.items.map((item:any)=><span key={item.id}>{item.id}</span>)}</div>;}
 await act(async()=>root.render(<View/>));
 await act(async()=>model.setLibraryPage(3));
 await act(async()=>model.setStatus('all'));
 expect(model.libraryPage).toBe(1);
 expect(model.items.map((item:any)=>item.id)).toEqual(['published','scheduled','draft']);
 const request=()=>new URLSearchParams(String(vi.mocked(api).mock.calls.at(-1)![0]).split('?')[1]);
 expect(request().has('group')).toBe(false);
 expect(request().get('status')).toBe('all');
 expect(request().get('format')).toBe('article');
 await act(async()=>model.setLibrarySort('title'));
 await act(async()=>model.setLibraryPage(2));
 expect(request().has('group')).toBe(false);
 expect(request().get('sort')).toBe('title');
 expect(request().get('page')).toBe('2');
});
it('restores each library view and keeps cached articles usable during a background refresh',async()=>{
 vi.useFakeTimers();
 try {
  let model:any,finish!:(value:any)=>void;
  const state=contentWorkspaceFixture({types:[{id:'post',value:{id:'post'}},{id:'note',value:{id:'note',format:'note'}}]});
  const page=(id:string)=>({items:[{id,value:{title:id}}],total:75,pages:3,page:3,pageSize:25});
  vi.mocked(api).mockImplementation(async(path:string):Promise<any>=>page(path));
  function View({tab}:{tab:string}){model=useContentLibrary(state,tab,vi.fn());return <div>{model.libraryLoading?'正在查找内容…':model.items[0]?.id}</div>;}
  await act(async()=>root.render(<View tab="content"/>));
  await act(async()=>{model.setFilter('编程');model.setStatus('published');});
  await act(async()=>vi.advanceTimersByTimeAsync(200));
  await act(async()=>model.setLibraryPage(3));
  const article=host.textContent;
  await act(async()=>root.render(<View tab="notes"/>));expect(model.filter).toBe('');expect(model.libraryPage).toBe(1);
  await act(async()=>model.setFilter('日记'));await act(async()=>vi.advanceTimersByTimeAsync(200));
  await act(async()=>root.render(<View tab="analytics"/>));
  await act(async()=>vi.advanceTimersByTimeAsync(31000));
  vi.mocked(api).mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  await act(async()=>root.render(<View tab="content"/>));
  expect(model.filter).toBe('编程');expect(model.status).toBe('published');expect(model.libraryPage).toBe(3);
  expect(model.libraryLoading).toBe(false);expect(host.textContent).toBe(article);
  await act(async()=>finish(page('刷新后的文章')));expect(host.textContent).toBe('刷新后的文章');
  vi.mocked(api).mockImplementation(async(path:string):Promise<any>=>page(path));
  await act(async()=>root.render(<View tab="notes"/>));expect(model.filter).toBe('日记');expect(model.libraryPage).toBe(1);
 } finally {vi.useRealTimers();}
});
it('opens a new note immediately without creating an empty record or inheriting an article type',async()=>{
 let workspace:any;const state={types:[{id:'post',value:{id:'post',pathPrefix:'/posts/'}},{id:'note',value:{id:'note',format:'note',pathPrefix:'/notes/'}}]};
 function Harness(){workspace=useContentWorkspace({state:contentWorkspaceFixture(state),receiveSchedules:vi.fn(),tab:'notes',compact:false,busy:false,setError:vi.fn(),notify:vi.fn(),refresh:vi.fn(),task:vi.fn()});return null;}
 await act(async()=>root.render(<EditSessionsProvider><Harness/></EditSessionsProvider>));await act(async()=>workspace.library.setLibraryType('post'));vi.mocked(api).mockClear();
 await act(async()=>workspace.editor.newEntry());expect(workspace.editor.record.value.type).toBe('note');expect(workspace.editor.record.revision).toBe(0);expect(workspace.editor.record.value.path).toMatch(/^\/notes\/[0-9a-f]{8}\/$/);expect(api).not.toHaveBeenCalledWith('entries/create',expect.anything());
 await act(async()=>{await workspace.editor.persist();workspace.navigation.clear();});expect(workspace.editor.record).toBeNull();expect(api).not.toHaveBeenCalledWith('entry',expect.anything());
});
it('keeps the whole long HTML note in one scrollable modal body with persistent controls',async()=>{
 const source='<p>开头</p>'+Array.from({length:30},(_,i)=>'<p>第'+i+'段完整内容</p>').join('')+'<h3>B-roll 的三大核心作用：</h3><p>总结：B-roll 是摆盘和配菜。</p>';
 const model={record:{...row,value:{...entry,document:{version:1,format:'html',source}}},state:{settings:{value:{name:'作者',logo:''}}},persist:vi.fn(),clear:vi.fn(),update:vi.fn(),publish:vi.fn(),setError:vi.fn()};
 await act(async()=>root.render(<NoteEditor model={noteModel(model) as any}/>));
 const frame=host.querySelector('.note-composer-body iframe')!;expect(frame.getAttribute('srcdoc')).toContain('总结：B-roll 是摆盘和配菜。');expect(host.querySelector('.note-composer-header button[aria-label="关闭笔记窗口"]')).not.toBeNull();expect(host.querySelector('.note-composer-footer .primary')?.textContent).toBe('更新发布');expect(model.update).not.toHaveBeenCalled();
});
it('keeps note settings inside the modal so the controls remain interactive',async()=>{
 const model={record:row,state:{settings:{value:{name:'作者',logo:''}}},persist:vi.fn(),clear:vi.fn(),update:vi.fn(),publish:vi.fn(),setError:vi.fn()};
 await act(async()=>root.render(<NoteEditor model={noteModel(model) as any}/>));await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="笔记设置"]')!.click());
 expect(host.querySelector('dialog .admin-popover [aria-label="笔记可见性"]')).not.toBeNull();
 await act(async()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})));expect(host.querySelector('.admin-popover')).toBeNull();expect(host.querySelector('dialog')?.open).toBe(true);
});
it('keeps edits made during publication and does not let an old completion close another note',async()=>{
 let workspace:any,complete!:(value:any)=>void;
 const task=vi.fn(()=>new Promise(resolve=>{complete=resolve;}));
 function Harness(){workspace=useContentWorkspace({state:contentWorkspaceFixture({types:[{id:'wordpress-moment',value:{id:'wordpress-moment'}}]}),receiveSchedules:vi.fn(),tab:'notes',compact:false,busy:false,setError:vi.fn(),notify:vi.fn(),refresh:vi.fn(),task});return null;}
 await act(async()=>root.render(<EditSessionsProvider><Harness/></EditSessionsProvider>));await act(async()=>workspace.navigation.adopt(row));
 let publishing:Promise<unknown>;await act(async()=>{publishing=workspace.editor.publish();await Promise.resolve();});
 await act(async()=>workspace.editor.update({document:{version:1,format:'markdown',source:'New text while publishing'}}));
 await act(async()=>{complete({status:'complete'});await publishing!;});
 expect(workspace.editor.record.value.document.source).toBe('New text while publishing');expect(workspace.editor.publicationNotice).toContain('尚未发布');
 await act(async()=>workspace.navigation.adopt(row));await act(async()=>{publishing=workspace.editor.publish();await Promise.resolve();});
 await act(async()=>workspace.navigation.adopt({...row,id:'another',value:{...row.value,id:'another'}}));
 await act(async()=>{complete({status:'complete'});await publishing!;});expect(workspace.editor.record.id).toBe('another');
});
it.each([0,17])('recovers a browser note with revision %i when the remote document is missing',async revision=>{
 const local={...row,id:'local-only',revision,value:{...row.value,id:'local-only',title:'Browser text',document:{version:1,format:'markdown',source:'Browser text'}}};
 const copy={id:local.id,sessionId:'previous-window',capturedAt:1,updatedAt:1,record:local};
 const list=vi.spyOn(DraftRepository.prototype,'list').mockResolvedValue([copy] as any),read=vi.spyOn(DraftRepository.prototype,'read').mockResolvedValue([copy] as any),save=vi.spyOn(DraftRepository.prototype,'save').mockResolvedValue([copy] as any);
 vi.mocked(api).mockImplementation(async(path:string):Promise<any>=>{if(path.startsWith('entries/query'))return {items:[],total:0,pages:0};if(path.startsWith('entry/'))throw Object.assign(new Error('内容不存在。'),{status:404});return [];});
 let workspace:any;const state={types:[{id:'wordpress-moment',value:{id:'wordpress-moment',pathPrefix:'/notes/'}}]};
 function Harness(){workspace=useContentWorkspace({state:contentWorkspaceFixture(state),receiveSchedules:vi.fn(),tab:'notes',compact:false,busy:false,setError:vi.fn(),notify:vi.fn(),refresh:vi.fn(),task:vi.fn()});return <NotesLibrary model={workspace.library}/>;}
 try{
  await act(async()=>root.render(<EditSessionsProvider><Harness/></EditSessionsProvider>));
  const recover=[...host.querySelectorAll('button')].find(button=>button.textContent==='恢复 Browser text')!;expect(recover).toBeDefined();
  await act(async()=>recover.click());
  if(revision){
    expect(workspace.editor.record.id).not.toBe(local.id);
    expect(workspace.editor.record.revision).toBe(0);
    expect(workspace.editor.record.value.status).toBe('draft');
  }else expect(workspace.editor.record.id).toBe(local.id);
  expect(workspace.editor.record.value.document.source).toBe('Browser text');expect(workspace.editor.dirty).toBe(true);expect(read).toHaveBeenCalledWith(local.id);
 }finally{await act(async()=>root.render(null));list.mockRestore();read.mockRestore();save.mockRestore();}
});

it.each(['publishedAt','updatedAt'])('offers unsaved articles and reflects the only type’s %s order', async sort=>{
 const local={...row,id:'local-article',revision:0,value:{...entry,id:'local-article',type:'post',title:'从未保存',document:{version:1,format:'markdown',source:'第一段'}}};
 const copy={id:local.id,sessionId:'old',capturedAt:1,updatedAt:1,record:local};
 const list=vi.spyOn(DraftRepository.prototype,'list').mockResolvedValue([copy] as any);
 const read=vi.spyOn(DraftRepository.prototype,'read').mockResolvedValue([copy] as any);
 const save=vi.spyOn(DraftRepository.prototype,'save').mockResolvedValue([copy] as any);
 const discard=vi.spyOn(DraftRepository.prototype,'discard').mockResolvedValue([]);
 vi.spyOn(DraftRepository.prototype,'acknowledge').mockResolvedValue([]);
 vi.mocked(api).mockImplementation(async(path:string):Promise<any>=>{
  if(path.startsWith('entries/query'))return {items:[],total:0,pages:0};
  if(path.startsWith('entry/'))throw Object.assign(new Error('内容不存在。'),{status:404});
  if(path==='entry')return {...local,revision:1};
  return [];
 });
 let workspace:any;
 const state=contentWorkspaceFixture({types:[{id:'post',value:{id:'post',label:'文章',pathPrefix:'/posts/',fields:[],admin:{sort}}}]});
 function View(){workspace=useContentWorkspace({state,receiveSchedules:vi.fn(),tab:'content',compact:false,busy:false,setError:vi.fn(),notify:vi.fn(),refresh:vi.fn(),task:vi.fn()});return <ContentLibrary model={workspace.library}/>;}
 try {
  await act(async()=>root.render(<EditSessionsProvider><View/></EditSessionsProvider>));
  expect(host.querySelector<HTMLSelectElement>('[aria-label="内容排序"]')!.value).toBe(sort);
  expect(vi.mocked(api).mock.calls.some(([path])=>path.includes('sort='+sort))).toBe(true);
  const count=list.mock.calls.length;
  await act(async()=>window.dispatchEvent(new CustomEvent('weava-drafts-change',{detail:{id:local.id}})));
  expect(list.mock.calls.length).toBe(count);expect(read).toHaveBeenCalledWith(local.id);
  await act(async()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='恢复 从未保存')!.click());
  expect(workspace.editor.record.value.document.source).toBe('第一段');
  expect(save).toHaveBeenCalled();
  await act(async()=>workspace.editor.persist());
  expect(workspace.editor.record.revision).toBe(1);
  expect(discard).toHaveBeenCalledWith(copy);
 } finally {await act(async()=>root.render(null));vi.restoreAllMocks();}
});
