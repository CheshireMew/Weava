import {expect,it} from 'vitest';
import {mkdirSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {fixtureProgram} from './fixtures/managed-program.ts';
import {atomic,hash,json} from '../packages/manager/src/state.ts';
import {checkpoint,restoreCheckpoint} from '../packages/manager/src/operations.ts';
import {refreshExtensions,extensionUpdateTargets,extensionProgramStatus} from '../packages/manager/src/extension-update.ts';
import {extensionPackagesPath} from '../packages/runtime-common/src/extension-packages.ts';

function fixture(){
 const home=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','extension-update-'+randomUUID()),program=fixtureProgram(home),root=join(home,'site');
 const packages=['catalog','weather'].map(id=>({id,entry:'extensions/'+id+'/index.mjs',files:[{source:'runtime/'+id+'.mjs',target:'extensions/'+id+'/index.mjs'},{source:'runtime/'+id+'.js',target:'extensions/'+id+'/browser.js'},{content:'// editable '+id,target:'extensions/'+id+'/index.ts'}]}));
 for(const id of ['catalog','weather'])for(const ext of ['mjs','js']){const path='runtime/'+id+'.'+ext,content='// new '+id+'.'+ext;writeFileSync(join(program.root,path),content);program.manifest.files.push({path,hash:hash(content)});}
 const descriptor=JSON.stringify({version:1,packages});writeFileSync(join(program.root,extensionPackagesPath),descriptor);program.manifest.files.push({path:extensionPackagesPath,hash:hash(descriptor)});
 mkdirSync(join(root,'extensions/state'),{recursive:true});writeFileSync(join(root,'extensions/state/quotes.json'),'{"owned":"cache"}');atomic(join(root,'extensions/manifest.json'),{version:1,extensions:packages.map(p=>({id:p.id,file:p.entry.slice('extensions/'.length),enabled:true}))});
 for(const item of packages){mkdirSync(dirname(join(root,item.entry)),{recursive:true});writeFileSync(join(root,item.entry),'// old '+item.id);}
 atomic(join(root,'site.json'),{version:2,id:'generic',port:4500,features:['content'],template:'blank'});atomic(join(root,'program.json'),{version:2,programId:program.manifest.id});
 const db=new DatabaseSync(join(root,'weava.sqlite'));db.exec('CREATE TABLE records(scope TEXT,id TEXT,data TEXT,PRIMARY KEY(scope,id))');for(const id of ['catalog','weather'])db.prepare('INSERT INTO records VALUES(?,?,?)').run('extension-installed',id,'{"version":"1.0.0"}');db.prepare('INSERT INTO records VALUES(?,?,?)').run('settings','site','{"name":"A different website","theme":"default"}');db.close();
 return{home,root,program};
}
it('updates an independently named extension on a non-library site and restores all its code without altering site data',async()=>{
 const {home,root,program}=fixture(),before=hash(readFileSync(join(root,'weava.sqlite'))),point=await checkpoint(home,root),recovery=json(join(point,'recovery.json'));
 recovery.absent.push(...extensionUpdateTargets(program,['catalog']).filter(p=>!existsSync(join(root,p))));atomic(join(point,'recovery.json'),recovery);
 refreshExtensions(program,root,['catalog']);
 expect(readFileSync(join(root,'extensions/catalog/index.mjs'),'utf8')).toBe('// new catalog.mjs');expect(readFileSync(join(root,'extensions/weather/index.mjs'),'utf8')).toBe('// old weather');expect(readFileSync(join(root,'extensions/catalog/index.ts'),'utf8')).toBe('// editable catalog');
 expect(readFileSync(join(root,'extensions/state/quotes.json'),'utf8')).toBe('{"owned":"cache"}');expect(hash(readFileSync(join(root,'weava.sqlite')))).toBe(before);expect(json(join(root,'extensions/program-packages.json')).packages.catalog.programId).toBe(program.manifest.id);
 restoreCheckpoint(point,root);expect(readFileSync(join(root,'extensions/catalog/index.mjs'),'utf8')).toBe('// old catalog');expect(existsSync(join(root,'extensions/catalog/browser.js'))).toBe(false);expect(existsSync(join(root,'extensions/program-packages.json'))).toBe(false);
});
it('prevalidates every requested package and its custom entry before replacing any code',()=>{
 const {root,program}=fixture();expect(()=>refreshExtensions(program,root,['catalog','missing'])).toThrow(/未提供/);expect(readFileSync(join(root,'extensions/catalog/index.mjs'),'utf8')).toBe('// old catalog');
 atomic(join(root,'extensions/manifest.json'),{version:1,extensions:[{id:'catalog',file:'custom.mjs'}]});expect(()=>refreshExtensions(program,root,['catalog'])).toThrow(/自定义清单/);expect(readFileSync(join(root,'extensions/catalog/index.mjs'),'utf8')).toBe('// old catalog');
});
it('reports stale extension code separately from the selected framework and detects local code edits',()=>{
 const {root,program}=fixture();expect(extensionProgramStatus(program,root).find(e=>e.id==='catalog')).toMatchObject({installedVersion:'1.0.0',codeUpdateAvailable:true,locallyModified:null});
 refreshExtensions(program,root,['catalog']);expect(extensionProgramStatus(program,root).find(e=>e.id==='catalog')).toMatchObject({codeUpdateAvailable:false,locallyModified:false,sourceProgramId:program.manifest.id});
 writeFileSync(join(root,'extensions/catalog/browser.js'),'// owner edit');expect(extensionProgramStatus(program,root).find(e=>e.id==='catalog')).toMatchObject({codeUpdateAvailable:true,locallyModified:true});
});
it('still reports installed extensions when an older selected program has no update descriptor',()=>{
 const {root,program}=fixture();program.manifest.files=program.manifest.files.filter((r:any)=>r.path!==extensionPackagesPath);
 expect(extensionProgramStatus(program,root)).toEqual(expect.arrayContaining([expect.objectContaining({id:'catalog',installedVersion:'1.0.0',updateSourceAvailable:false,codeUpdateAvailable:null})]));
});
it('refuses changed program artifacts and data targets before overwriting code',()=>{
 const {root,program}=fixture();writeFileSync(join(program.root,'runtime/catalog.mjs'),'changed outside build');expect(()=>refreshExtensions(program,root,['catalog'])).toThrow(/校验失败/);
 const row=program.manifest.files.find((f:any)=>f.path===extensionPackagesPath)!,value=json(join(program.root,extensionPackagesPath));value.packages[0].files[0].target='extensions/catalog/../state/quotes.json';const text=JSON.stringify(value);writeFileSync(join(program.root,extensionPackagesPath),text);row.hash=hash(text);expect(()=>refreshExtensions(program,root,['catalog'])).toThrow(/目标/);
 expect(readFileSync(join(root,'extensions/state/quotes.json'),'utf8')).toBe('{"owned":"cache"}');
});
