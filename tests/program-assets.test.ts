import {expect,it,vi} from 'vitest';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {assetResponse} from '../packages/core/src/asset-response.ts';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fixtureProgram} from './fixtures/managed-program.ts';
import {atomic,hash,updateInstallation} from '../packages/manager/src/state.ts';
import {selection} from '../packages/manager/src/operations.ts';
import {programAssetFile} from '../packages/runtime-common/src/program-assets.ts';
function fixture(){const home=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','program-assets-'+randomUUID()),old=fixtureProgram(home),root=join(home,'site');mkdirSync(root);for(const [path,bytes]of [['web/client/_astro/_..old.css','body{color:green}'],['admin/assets/old.js','// prior admin'],['web/server/private.mjs','// server code']]){mkdirSync(dirname(join(old.root,path)),{recursive:true});writeFileSync(join(old.root,path),bytes);old.manifest.files.push({path,hash:hash(bytes)});}atomic(join(old.root,'program.json'),old.manifest);old.manifestHash=hash(readFileSync(join(old.root,'program.json')));updateInstallation(home,i=>{i.programs[old.manifest.id].manifestHash=old.manifestHash;});atomic(join(root,'program.json'),{version:2,programId:'current',installationRoot:home,assetProgramIds:[old.manifest.id]});return{home,root,old};}
it('does not synchronously reread a verified program or asset when serving repeated conditional requests',async()=>{
 const {root,old}=fixture(),file=programAssetFile(root,'/_astro/_..old.css')!;
 const initial=await assetResponse(file,new Request('https://site.test/_astro/_..old.css'),'text/css');await initial.text();
 const reads=vi.spyOn(fs,'readFileSync');syncBuiltinESMExports();
 try{
  for(let i=0;i<8;i++){
   expect(programAssetFile(root,'/_astro/_..old.css')).toBe(file);
   const response=await assetResponse(file,new Request('https://site.test/_astro/_..old.css',{headers:{'if-none-match':initial.headers.get('etag')!}}),'text/css');expect(response.status).toBe(304);
  }
  expect(reads.mock.calls.filter(([path])=>String(path).startsWith(root)||String(path).startsWith(old.root))).toEqual([]);
 }finally{reads.mockRestore();syncBuiltinESMExports();}
});
it('serves a cached page’s old CSS and admin JS only from a retained verified program',()=>{const {root,old}=fixture();expect(programAssetFile(root,'/_astro/_..old.css')).toBe(join(old.root,'web/client/_astro/_..old.css'));expect(programAssetFile(root,'/_admin/assets/old.js')).toBe(join(old.root,'admin/assets/old.js'));expect(programAssetFile(root,'/_astro/missing.css')).toBeNull();expect(programAssetFile(root,'/_astro/%2e%2e/server/private.mjs')).toBeNull();writeFileSync(join(old.root,'web/client/_astro/_..old.css'),'changed');expect(programAssetFile(root,'/_astro/_..old.css')).toBeNull();});
it('does not serve another installed program unless the site retained it',()=>{const {root}=fixture();const value=JSON.parse(readFileSync(join(root,'program.json'),'utf8'));value.assetProgramIds=[];atomic(join(root,'program.json'),value);expect(programAssetFile(root,'/_astro/_..old.css')).toBeNull();});
it('carries prior public asset versions through rehearsal and repeated selections without changing existing pointers',()=>{const {home,root,old}=fixture();atomic(join(root,'program.json'),{version:2,programId:old.manifest.id,installationRoot:home,assetProgramIds:['older']});const before=readFileSync(join(root,'program.json'),'utf8'),next=selection(home,{root:'candidate',manifest:{id:'next'},manifestHash:hash('next')},undefined,undefined,root);expect(next.assetProgramIds).toEqual([old.manifest.id,'older']);expect(readFileSync(join(root,'program.json'),'utf8')).toBe(before);});

it('answers cold HEAD requests without reading files and streams large assets and byte ranges',async()=>{
  const {root}=fixture(),large=join(root,'large.pdf'),small=join(root,'small.css');
  writeFileSync(large,Buffer.alloc(2*1024*1024,97));writeFileSync(small,'a'.repeat(16384));
  const reads=vi.spyOn(fs.promises,'readFile');syncBuiltinESMExports();
  try{
    const head=await assetResponse(large,new Request('https://site.test/large.pdf',{method:'HEAD'}),'application/pdf');
    expect(head.status).toBe(200);expect(head.headers.get('content-length')).toBe(String(2*1024*1024));expect(await head.text()).toBe('');
    const compressedHead=await assetResponse(small,new Request('https://site.test/small.css',{method:'HEAD',headers:{'accept-encoding':'gzip'}}),'text/css');
    expect(compressedHead.headers.get('content-encoding')).toBe('gzip');expect(await compressedHead.text()).toBe('');
    const partial=await assetResponse(large,new Request('https://site.test/large.pdf',{headers:{range:'bytes=12-16'}}),'application/pdf');
    expect(partial.status).toBe(206);expect(partial.headers.get('content-range')).toBe(`bytes 12-16/${2*1024*1024}`);expect(await partial.text()).toBe('aaaaa');
    const invalid=await assetResponse(large,new Request('https://site.test/large.pdf',{headers:{range:'bytes=99999999-'}}),'application/pdf');expect(invalid.status).toBe(416);
    const whole=await assetResponse(large,new Request('https://site.test/large.pdf'),'application/pdf'),reader=whole.body!.getReader();
    const chunk=await reader.read();expect(chunk.value!.length).toBeLessThanOrEqual(65536);await reader.cancel();
    expect(reads).not.toHaveBeenCalled();
  }finally{reads.mockRestore();syncBuiltinESMExports();}
});
