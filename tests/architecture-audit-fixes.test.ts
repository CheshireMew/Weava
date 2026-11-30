import {afterEach,expect,it,vi} from 'vitest';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {entrySchema,typeSchema,type PublishedEntry} from '@weava/contracts';
import {Site,Analytics} from '@weava/core';
import {checkEntry} from '../packages/core/src/content-validation.ts';
import {executeManagedJob} from '../packages/core/src/managed-jobs.ts';
import {previewMarkdownFolder} from '../packages/core/src/markdown-folder.ts';
import {queryDrafts,queryPublished,queryEntries} from '../packages/core/src/query.ts';
import {queryAdminEntries} from '../packages/core/src/admin-content.ts';
import {collectionEntries} from '../packages/core/src/collections.ts';
import {libraryBlocks,libraryCourse} from '../apps/web/src/themes/library-render.ts';
import {extension} from '../packages/core/src/extensions.ts';
import {JobRunner} from '../packages/core/src/job-runner.ts';
import {deleteMedia} from '../packages/core/src/media-deletion.ts';
import {createAdminDispatcher} from '../apps/web/src/api/dispatch.ts';
import * as fileIO from '../packages/core/src/file-io.ts';
import {wordpressFixture} from './fixtures/wordpress-wxr.ts';

const sites:Site[]=[];
const base=process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests';
function fixture(){const site=new Site(join(base,'audit-fix-'+randomUUID()));sites.push(site);site.saveType(typeSchema.parse({id:'post',label:'文章',fields:[]}),null);return site;}
const entry=(id:string,kind:'page'|'content'='page')=>entrySchema.parse({id,kind,title:id,path:'/'+id+'/',document:{version:1,format:'markdown',source:'正文'}});
afterEach(()=>{vi.restoreAllMocks();for(const site of sites.splice(0))if(site.store.raw.open)site.close();});

it('applies the same publication readiness to direct publication and content checks',()=>{
  const site=fixture();site.saveType(typeSchema.parse({id:'note',label:'笔记',format:'note',fields:[]}),null);
  for(const kind of ['page','content'] as const){
    const value={...entry(kind,kind),title:' \t '};site.saveEntry(value,null);
    expect(checkEntry(site,value).errors.some(issue=>issue.path==='title')).toBe(true);
    expect(()=>site.publish({ids:[value.id]})).toThrow(/标题/);
  }
  const empty={...entry('empty-note','content'),type:'note',document:{version:1 as const,format:'html' as const,source:'<p><br></p>'}};
  site.saveEntry(empty,null);expect(checkEntry(site,empty).errors.some(issue=>issue.path==='document')).toBe(true);
  expect(()=>site.publish({ids:[empty.id]})).toThrow(/内容/);
  const valid={...entry('note','content'),type:'note',title:''};site.saveEntry(valid,null);
  expect(checkEntry(site,valid).valid).toBe(true);expect(()=>site.publish({ids:[valid.id]})).not.toThrow();
});

it.each(['wxr','markdown'] as const)('rolls back the %s import when its durable completion cannot commit',async format=>{
  const site=fixture();let operation:string,payload:any;
  if(format==='wxr'){
    writeFileSync(join(site.root,'imports','legacy.xml'),wordpressFixture());operation='import-wxr';payload={sourcePath:'legacy.xml'};
  }else{
    const folder=join(site.root,'imports','markdown');mkdirSync(folder);writeFileSync(join(folder,'one.md'),'# Imported\n\nBody');
    operation='markdown-import';payload={path:folder,options:{review:previewMarkdownFolder(site,folder).review}};
  }
  const job=site.createJob(operation,payload),update=site.updateJob;
  site.updateJob(job.id,{status:'running',workerPid:process.pid});
  let failed=false;
  vi.spyOn(site,'updateJob').mockImplementation((id,patch)=>{
    if(patch.status==='complete'&&!failed){failed=true;throw new Error('completion write failed');}
    return update(id,patch);
  });
  const content=async()=>({manager:{} as any});
  await expect(executeManagedJob(site,job,content)).rejects.toThrow('completion write failed');
  expect(failed).toBe(true);expect(site.job(job.id).status).toBe('failed');
  expect(site.store.list('entry')).toHaveLength(0);expect(site.store.list('import-report')).toHaveLength(0);
  const retry=site.createJob(operation,payload);site.updateJob(retry.id,{status:'running',workerPid:process.pid});
  const result=await executeManagedJob(site,site.job(retry.id),content);
  expect(site.job(retry.id)).toMatchObject({status:'complete',result});expect(site.store.list('entry').length).toBeGreaterThan(0);
});

it('protects cached releases through rendering, metadata, routes, transformations and custom blocks',async()=>{
  const site=fixture();site.saveEntry(entry('page'),null);site.publish({ids:['page']});
  writeFileSync(join(site.root,'extensions','index.mjs'),`export default()=>({id:'mutator',apiVersion:1,
    render(entry,release){entry.document.source='changed';return null;},
    metadata(entry,release){release.settings.name='changed';return null;},
    route(request,release){release.entries.splice(0);return null;},
    transformHtml(html,release){release.settings.navigation.push({label:'changed',url:'/'});return html;},
    blocks:{'mutator:body'(block,release){block.props.text='changed';return '';}}
  });`);
  const manager=await extension(site,{}, {mode:'worker'});
  try{
    const release=site.visibleRelease()!,page=release.entries[0],name=release.settings.name;
    await expect(manager.render(page,release)).rejects.toThrow();
    await expect(manager.metadata(page,release,new URL('https://example.com/page/'))).rejects.toThrow();
    await expect(manager.route(new Request('https://example.com/'),release)).rejects.toThrow();
    await expect(manager.transformHtml('html',release,new URL('https://example.com/'))).rejects.toThrow();
    const block={id:'body',type:'mutator:body',props:{text:'original'}};
    expect(()=>manager.blocks['mutator:body'](block,release,page)).toThrow();expect(block.props.text).toBe('original');
    expect(()=>site.release()!.settings.name='changed').toThrow();
    expect(site.visibleRelease()!.settings.name).toBe(name);expect(site.visibleRelease()!.entries[0].document.source).toBe('正文');
    site.publicationValidators.push(candidate=>{candidate.settings.name='changed';});
    expect(()=>site.publish({ids:['page']})).toThrow();expect(site.release()!.settings.name).toBe(name);
  }finally{await manager.stop();}
});

it.each(['draft','reference','media','trash'] as const)('keeps %s totals and result rows in one concurrent read snapshot',kind=>{
  const site=fixture(),writer=new Site(site.root);sites.push(writer);
  const row=site.saveEntry(entry('one','content'),null);
  let count:string,read:()=>any,change:()=>void;
  if(kind==='draft'){
    count='SELECT COUNT(*) n FROM entry_list';read=()=>queryDrafts(site,{status:'draft'});change=()=>writer.publish({ids:[row.id]});
  }else if(kind==='reference'){
    count='SELECT COUNT(*) n FROM entry_list';read=()=>site.entryStore.references({});change=()=>writer.saveEntry({...row.value,status:'archived'},row.revision);
  }else if(kind==='media'){
    const media=site.store.put('media','image',{id:'image',url:'/media/image.png',name:'image',mime:'image/png',bytes:1},null);
    count='SELECT COUNT(*) n FROM media_list';read=()=>site.media.query(new URLSearchParams());change=()=>writer.media.archive([{id:media.id,revision:media.revision}],true);
  }else{
    site.entryStore.moveToTrash(row.id,row.value,row.revision,new Date().toISOString());
    count='SELECT COUNT(*) n FROM records';read=()=>site.entryStore.trashed();change=()=>writer.entryStore.removeTrash(row.id);
  }
  const prepare=site.store.raw.prepare.bind(site.store.raw);let changed=false;
  vi.spyOn(site.store.raw,'prepare').mockImplementation((sql:string)=>{
    const statement=prepare(sql);
    if(sql.startsWith(count)){
      const get=statement.get.bind(statement);statement.get=((...args:any[])=>{const result=get(...args);if(!changed){changed=true;change();}return result;}) as any;
    }
    return statement;
  });
  const result=read();expect(changed).toBe(true);expect(result.total).toBe(1);expect(result.items).toHaveLength(1);
  expect(read().total).toBe(0);
});

it('keeps admin publication details on the same snapshot as its draft rows',()=>{
  const site=fixture(),row=site.saveEntry(entry('one','content'),null);site.publish({ids:[row.id]});
  const writer=new Site(site.root);sites.push(writer);const prepare=site.store.raw.prepare.bind(site.store.raw);let changed=false;
  vi.spyOn(site.store.raw,'prepare').mockImplementation((sql:string)=>{
    const statement=prepare(sql);
    if(sql.startsWith('SELECT COUNT(*) n FROM entry_list')){const get=statement.get.bind(statement);statement.get=((...args:any[])=>{
      const result=get(...args);if(!changed){changed=true;writer.saveEntry({...row.value,path:'/changed/'},row.revision);writer.publish({ids:[row.id]});}return result;
    }) as any;}
    return statement;
  });
  const result=queryAdminEntries(site,{viewTotals:()=>new Map()},{countsFor:()=>new Map()},{status:'published'});
  expect(result.items[0].value.path).toBe('/one/');expect(result.items[0].publication?.path).toBe('/one/');
});

it('uses migrated collection projections for course navigation, sidebars and link counts without loading unrelated bodies',()=>{
  let site=fixture();const root=site.root;site.saveEntry(entry('lesson','content'),null);
  for(let i=0;i<20;i++)site.saveEntry({...entry('page-'+i),blocks:[{id:'collection',type:'collection',props:{presentation:'catalog',ids:['lesson']}}]},null);
  site.publish({ids:site.store.list('entry').map(row=>row.id)});const db=site.store.raw;
  // Represent a version-19 catalog and projection, with valid immutable keys.
  const release=site.release()!,manifest=JSON.parse((db.prepare('SELECT data FROM releases WHERE id=?').get(release.id) as {data:string}).data);
  const catalog=JSON.parse((db.prepare('SELECT data FROM publication_objects WHERE key=?').get(manifest.catalogKey) as {data:string}).data);
  for(const item of catalog)delete item.collections;
  const data=JSON.stringify(catalog),key=createHash('sha256').update('{"kind":"catalog","value":'+data+'}').digest('hex');
  db.prepare('INSERT OR IGNORE INTO publication_objects VALUES(?,?,?)').run(key,'catalog',data);manifest.catalogKey=key;
  db.prepare('UPDATE releases SET data=? WHERE id=?').run(JSON.stringify(manifest),release.id);
  db.exec("UPDATE publication_entry_projections SET display=json_remove(display,'$.collections');DELETE FROM schema_migrations WHERE version>=20");
  const before=db.prepare('SELECT key,data FROM publication_objects ORDER BY key').all();site.close();
  site=new Site(root,{mode:'migrate'});sites.push(site);
  expect(site.store.raw.prepare('SELECT key,data FROM publication_objects ORDER BY key').all()).toEqual(before);
  const entryKeys=new Set(manifest.entryKeys),prepare=site.store.raw.prepare.bind(site.store.raw);let bodies=0;
  vi.spyOn(site.store.raw,'prepare').mockImplementation((sql:string)=>{
    const statement=prepare(sql);
    if(sql==='SELECT data FROM publication_objects WHERE key=?'){
      const get=statement.get.bind(statement);statement.get=((key:any)=>{if(entryKeys.has(key))bodies++;return get(key);}) as any;
    }
    return statement;
  });
  const current=site.visibleRelease()!,lesson=current.entries.find(row=>row.id==='lesson')!,page=current.entries.find(row=>row.id==='page-0')!;
  expect(libraryCourse(lesson,current)).toMatchObject({position:1,total:1});
  const html=libraryBlocks([{id:'catalog',type:'collection',props:{presentation:'catalog'}},{id:'links',type:'link-list',props:{presentation:'tiles',items:[{url:'/page-0/',label:'Course'}]}}],current,page,new URL('https://example.com/page-0/'),{});
  expect(html).toContain('catalog-sidebar');expect(html).toContain('1 篇资料');expect(bodies).toBe(0);
});

it.each(['title','date','oldest','updatedAt'] as const)('keeps %s collection ordering identical to API and in-memory queries',sort=>{
  const site=fixture();
  for(const [id,title] of [['z','alpha'],['a','Alpha'],['b','Zulu'],['c','éclair']])site.saveEntry({...entry(id,'content'),title,publishedAt:'2026-01-01T00:00:00Z'},null);
  site.publish({ids:site.store.list('entry').map(row=>row.id)});const release=site.visibleRelease()!;
  const ids=(rows:PublishedEntry[])=>rows.map(row=>row.id);
  expect(ids(collectionEntries(release,{sort}))).toEqual(ids(queryPublished(site,{sort,pageSize:100}).items));
  expect(ids(collectionEntries(release,{sort}))).toEqual(ids(queryEntries(release.entries,{sort,kind:'content'},release.types).items));
});

it('joins isolated children on shutdown, interrupts overdue work and retains successful commits',async()=>{
  const site=fixture(),worker=join(site.root,'slow-worker.mjs');
  writeFileSync(worker,'setInterval(()=>{},1000);');
  const runner=new JobRunner(site,{framework:resolve('.'),worker,startPaused:false});
  const job=runner.enqueue('test',{}),child=(runner as any).processes.children.get(job.id);
  await runner.stop(50);expect(child.exitCode!==null||child.signalCode!==null).toBe(true);
  expect(site.job(job.id).status).toBe('failed');expect(site.job(job.id).workerPid).toBeUndefined();
  await runner.stop();
  const finished=new JobRunner(site,{framework:resolve('.'),worker,startPaused:false}),committed=finished.enqueue('test',{});
  site.updateJob(committed.id,{status:'complete',result:{saved:true}});
  await finished.stop(50);expect(site.job(committed.id)).toMatchObject({status:'complete',result:{saved:true}});
});

it.each(['recent','historical'] as const)('allows %s analytics writes during archive preparation and checks their relevance at commit',scope=>{
  const site=fixture(),stats=new Analytics(site.root),writer=new Analytics(site.root);
  try{
    stats.raw.prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('old','view','2026-11-01T00:00:00Z','/one/','visitor','session','','','','','');
    const plan=stats.previewArchive('2026-11-04'),digest=fileIO.digestFile;
    vi.spyOn(fileIO,'digestFile').mockImplementation(path=>{
      expect(stats.raw.inTransaction).toBe(false);
      if(scope==='recent')writer.raw.prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('new','view','2026-11-25T00:00:00Z','/new/','new','new','','','','','');
      else writer.raw.prepare("UPDATE events SET path='/changed/' WHERE id='old'").run();
      return digest(path);
    });
    if(scope==='historical'){
      expect(()=>stats.archive(plan.before,plan.review)).toThrow(/重新预检/);
      expect(stats.raw.prepare("SELECT path FROM events WHERE id='old'").get()).toEqual({path:'/changed/'});
      expect(stats.archives()).toHaveLength(0);
    }else{
      expect(stats.archive(plan.before,plan.review).events).toBe(1);
      expect(stats.raw.prepare('SELECT id FROM events').all()).toEqual([{id:'new'}]);
    }
  }finally{writer.close();stats.close();}
});

it('returns a retryable collection response without blocking HTTP work on an analytics writer lock',()=>{
  const site=fixture(),stats=new Analytics(site.root,{busyTimeoutMs:0}),writer=new Analytics(site.root);
  const value={id:'retryable-visit',kind:'view',path:'/one/',ts:new Date().toISOString()};
  try{
    writer.raw.exec('BEGIN IMMEDIATE');const start=Date.now();
    expect(()=>stats.collect(value,'Mozilla/5.0',new Set(['/one/']))).toThrow(expect.objectContaining({status:503,details:{retryAfter:1}}));
    expect(Date.now()-start).toBeLessThan(1000);writer.raw.exec('ROLLBACK');
    expect(stats.collect(value,'Mozilla/5.0',new Set(['/one/']))).toEqual({accepted:1});
  }finally{if(writer.raw.inTransaction)writer.raw.exec('ROLLBACK');writer.close();stats.close();}
});

it('prepares media history outside the content writer and rejects a concurrently introduced reference',()=>{
  const site=fixture(),writer=new Site(site.root);sites.push(writer);
  const row=site.store.put('media','unused',{id:'unused',name:'unused',url:'/media/unused.png',mime:'image/png',bytes:1},null);
  const pragma=site.store.raw.pragma.bind(site.store.raw);let checks=0;
  vi.spyOn(site.store.raw,'pragma').mockImplementation((source:any,options:any)=>{
    const result=pragma(source,options);
    if(source==='data_version'&&++checks===1){
      expect(site.store.raw.inTransaction).toBe(false);
      writer.saveEntry({...entry('referencing'),cover:row.value.url},null);
    }
    return result;
  });
  expect(()=>deleteMedia(site,row.id,row.revision)).toThrow(/已变化/);expect(site.media.get(row.id)).not.toBeNull();
});

it('dispatches media deletion through a worker while preserving the HTTP response contract',async()=>{
  const site=fixture(),query=vi.fn(async()=>({id:'media',cleanupPending:false}));
  const dispatch=createAdminDispatcher({site,jobs:{query}} as any),url=new URL('http://localhost/api/admin/v1/media/delete');
  const response=await dispatch('deleteMedia',{}, {id:'media',revision:1,confirmation:'永久删除'},{url,request:new Request(url)} as any);
  expect(query).toHaveBeenCalledWith('media-delete',{id:'media',revision:1,confirmation:'永久删除'});expect(response.status).toBe(200);
  expect(await response.json()).toEqual({id:'media',cleanupPending:false});
});
