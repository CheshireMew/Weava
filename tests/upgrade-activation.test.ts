import {afterEach,expect,it,vi} from 'vitest';
import {mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Site} from '@weava/core';
import {atomic,json,updateInstallation} from '../packages/manager/src/state.ts';
import {fixtureBuild,fixtureProgram} from './fixtures/managed-program.ts';
import {needsOnlineRecovery} from '../packages/manager/src/upgrade-recovery.ts';
import {protectedUpgrade,recoverProtected} from '../packages/manager/src/upgrade.ts';
import {requestHost} from '../packages/manager/src/host.ts';
import {restoreCheckpoint} from '../packages/manager/src/operations.ts';
import {captureSeo} from '../packages/manager/src/seo-check.ts';
import {refreshExtensions} from '../packages/manager/src/extension-update.ts';

const state=vi.hoisted(()=>({program:null as any,site:null as any,root:'',failure:'',activated:false,recovering:false}));
const seoFixture=vi.hoisted(()=>({
  version:1 as const,domain:'https://fixture.example',createdAt:'2026-01-01T00:00:00Z',
  pages:{'/':{status:200,type:'text/html'}},robots:{status:200,text:'User-agent: *'},
  sitemaps:{},resources:{},
}));
vi.mock('../packages/manager/src/state.ts',async original=>({...await original<any>(),programFor:()=>state.program}));
vi.mock('../packages/manager/src/extension-update.ts',()=>({refreshExtensions:vi.fn()}));
vi.mock('../packages/manager/src/operations.ts',()=>({
  onlineWorkspace:vi.fn(async(home:string)=>{const root=join(home,'backups/blog/preflight-unit');mkdirSync(root,{recursive:true});return {root,stamp:'stable'};}),checkWorkspace:async()=>({}),
  adoptSite:async(_home:string,root:string,_id:string,_program:string,_build:string,options:any)=>{const point=join(root,'checkpoint');atomic(join(root,'.weava-update.json'),{status:'switched',point,programId:'old',online:{operation:options.operation}});return {point};},
  restoreCheckpoint:vi.fn(()=>{const row=state.site.settings();state.site.saveSettings({...row.value,name:'Restored old data'},row.revision);}),
  withLease:async(_home:any,_root:any,_program:any,action:()=>unknown)=>action(),
}));
vi.mock('../packages/manager/src/public-inventory.ts',()=>({siteStamp:()=> 'stable',publicInventory:()=>({paths:['/'],domain:'https://fixture.example',redirects:[],dynamicRedirects:[]})}));
vi.mock('../packages/manager/src/seo-check.ts',async original=>({...await original<any>(),upgradeProbePath:()=>'/probe',captureSeo:vi.fn(async(_options:any)=>seoFixture),compareSeo:()=>({passed:true,differences:[]})}));
vi.mock('../packages/manager/src/probe-server.ts',()=>({probeServer:async()=>({origin:'http://probe',headers:{},stop:async()=>{}})}));
vi.mock('../packages/manager/src/host.ts',()=>({requestHost:vi.fn(async(_home:string,action:string)=>{
  if(action==='status')return {protocol:2,sites:[{id:'blog',status:'running'}]};
  if(action==='activate'){
    expect(json(join(state.root,'.weava-update.json')).writesEnabled).toBe(true);
    state.activated=true;const row=state.site.settings();state.site.saveSettings({...row.value,name:'Saved after activation'},row.revision);
    if(state.failure==='lost-reply'&&!state.recovering)throw new Error('activation reply lost');
  }
  return {};
})}));
afterEach(()=>{state.site?.close();vi.unstubAllGlobals();vi.clearAllMocks();});

it('resumes a partial checkpoint restore from registration while the descriptor is missing',async()=>{
  const home=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','upgrade-interrupted-'+randomUUID()),root=join(home,'site');
  state.program=fixtureProgram(home);state.root=root;state.site=new Site(root);
  updateInstallation(home,value=>{value.sites.blog={root,autostart:false};});
  const operation=randomUUID(),point=join(root,'point'),file=join(root,'.weava-update.json');
  atomic(join(root,'.weava-preparation.json'),{operation,status:'recovery-required',wasRunning:false});
  atomic(file,{id:'blog',status:'restoring',writesEnabled:true,point,programId:'old',online:{operation}});
  expect(existsSync(join(root,'site.json'))).toBe(false);
  await expect(recoverProtected(home,root)).resolves.toMatchObject({recovered:true,point});
  expect(restoreCheckpoint).toHaveBeenCalledWith(point,root);
  expect(json(file).status).toBe('rolled-back');
  expect(requestHost).not.toHaveBeenCalledWith(home,'activate',expect.anything());
});
it('does not borrow the completed upgrade of a prior operation after a new stop',async()=>{
  const home=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','upgrade-superseded-'+randomUUID()),root=join(home,'site');
  state.program=fixtureProgram(home);state.root=root;state.site=new Site(root);
  updateInstallation(home,value=>{value.sites.blog={root,autostart:false};});
  atomic(join(root,'.weava-preparation.json'),{operation:'B',status:'stopped',wasRunning:false});
  expect(needsOnlineRecovery(root,{adoption:true,status:'complete'})).toBe(true);
  atomic(join(root,'.weava-update.json'),{id:'blog',status:'complete',writesEnabled:true,point:'old',online:{operation:'A'}});
  await expect(recoverProtected(home,root)).resolves.toMatchObject({recovered:true,point:null});
  expect(restoreCheckpoint).not.toHaveBeenCalled();
  expect(requestHost).not.toHaveBeenCalledWith(home,'activate',expect.anything());
});
it('skips workspace, maintenance and checkpoint creation for the running selected program',async()=>{
 const home=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','upgrade-unchanged-'+randomUUID()),root=join(home,'site');
 state.program=fixtureProgram(home);state.program.manifest.upgradeProtocol=2;state.root=root;state.site=new Site(root);
 atomic(join(root,'site.json'),{version:2,id:'blog',port:4500,features:[],template:'blank'});
 atomic(join(root,'program.json'),{version:2,programId:state.program.manifest.id,manifestHash:state.program.manifestHash,selectedAt:new Date().toISOString(),installationRoot:home});
 writeFileSync(join(root,'cli-token'),'fixture-token');updateInstallation(home,value=>{value.sites.blog={root,autostart:false};});
 vi.mocked(requestHost).mockResolvedValueOnce({protocol:2,sites:[{id:'blog',status:'running',programId:state.program.manifest.id}]} as any);
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('ok')));
 expect(await protectedUpgrade(home,root,'blog',state.program.manifest.id,undefined)).toMatchObject({unchanged:true,oldSiteStopped:false,timings:{maintenanceMs:0}});
 fixtureBuild(root,home,state.program);
  const file=join(root,'site-builds','one','site-build.json');
  atomic(file,{...json<Record<string,unknown>>(file),routes:[]});
  await expect(protectedUpgrade(home,root,'blog',state.program.manifest.id,'one')).rejects.toThrow(/构建.*变化/);
  expect(captureSeo).not.toHaveBeenCalled();expect(existsSync(join(root,'work'))).toBe(false);expect(existsSync(join(root,'.weava-update.json'))).toBe(false);
 expect(vi.mocked(requestHost).mock.calls.map(call=>call[1])).toEqual(['status']);
});

it('reuses an approved unchanged rehearsal without repeating the two full crawls',async()=>{
 const home=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','upgrade-reuse-'+randomUUID()),root=join(home,'site');
 state.program=fixtureProgram(home);state.program.manifest.upgradeProtocol=2;state.root=root;state.site=new Site(root);state.failure='';state.activated=false;
 atomic(join(root,'site.json'),{version:2,id:'blog',port:4500,features:[],template:'blank'});
 atomic(join(root,'program.json'),{version:2,programId:'old',manifestHash:'a'.repeat(64),selectedAt:new Date().toISOString(),installationRoot:home});
 writeFileSync(join(root,'cli-token'),'fixture-token');updateInstallation(home,value=>{value.sites.blog={root,autostart:false};});vi.stubGlobal('fetch',vi.fn(async()=>new Response('ok')));
 const check=await protectedUpgrade(home,root,'blog',state.program.manifest.id,undefined,{check:true});
 expect(captureSeo).toHaveBeenCalledTimes(2);
 const updated=await protectedUpgrade(home,root,'blog',state.program.manifest.id,undefined,{acceptSeo:(check as any).approval});
 expect(updated).toMatchObject({verified:true,reusedPreflight:true});expect(captureSeo).toHaveBeenCalledTimes(3);
 expect(vi.mocked(captureSeo).mock.calls[2][0].discovery).toBe('selected');
});
it('binds approved rehearsals to the requested Crypto extension update',async()=>{
 const home=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','upgrade-crypto-'+randomUUID()),root=join(home,'site');
 state.program=fixtureProgram(home);state.program.manifest.upgradeProtocol=2;state.root=root;state.site=new Site(root);state.failure='';state.activated=false;
 atomic(join(root,'site.json'),{version:2,id:'blog',port:4500,features:[],template:'blank'});
 atomic(join(root,'program.json'),{version:2,programId:'old',manifestHash:'a'.repeat(64),selectedAt:new Date().toISOString(),installationRoot:home});
 writeFileSync(join(root,'cli-token'),'fixture-token');updateInstallation(home,value=>{value.sites.blog={root,autostart:false};});vi.stubGlobal('fetch',vi.fn(async()=>new Response('ok')));
 const check=await protectedUpgrade(home,root,'blog',state.program.manifest.id,undefined,{check:true,refreshExtensions:['catalog']});
 expect(refreshExtensions).toHaveBeenCalledTimes(1);
 expect(json(join(root,'.weava-preflight.json')).refreshExtensions).toEqual(['catalog']);
 const updated=await protectedUpgrade(home,root,'blog',state.program.manifest.id,undefined,{acceptSeo:(check as any).approval,refreshExtensions:['catalog']});
 expect(updated).toMatchObject({verified:true,reusedPreflight:true});expect(refreshExtensions).toHaveBeenCalledTimes(1);
 const before=vi.mocked(captureSeo).mock.calls.length;
 await protectedUpgrade(home,root,'blog',state.program.manifest.id,undefined,{check:true,acceptSeo:(check as any).approval});
 expect(vi.mocked(captureSeo).mock.calls.length).toBe(before+2);
 expect(json(join(root,'.weava-preflight.json')).refreshExtensions).toEqual([]);
});
it.each(['lost-reply','proxy-check'])('preserves writes after activation during %s and resumes without restoring a checkpoint',async failure=>{
  const base=process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests',home=join(base,'upgrade-activation-'+randomUUID()),root=join(home,'site');
  state.program=fixtureProgram(home);state.program.manifest.upgradeProtocol=2;state.root=root;state.site=new Site(root);state.failure=failure;state.activated=false;state.recovering=false;
  atomic(join(root,'site.json'),{version:2,id:'blog',port:4500,features:[],template:'blank'});atomic(join(root,'program.json'),{version:2,programId:'old',manifestHash:'a'.repeat(64),selectedAt:new Date().toISOString(),installationRoot:home});writeFileSync(join(root,'cli-token'),'fixture-token');
  updateInstallation(home,value=>{value.sites.blog={root,autostart:false,...(failure==='proxy-check'?{proxyOrigin:'http://proxy'}:{})};});
  const runningPort = 5378;
  atomic(join(root,'runtime.json'),{pid:process.pid,status:'running',port:runningPort});
  vi.mocked(requestHost).mockResolvedValueOnce({protocol:2,sites:[{id:'blog',status:'running',port:runningPort}]} as any);
  vi.stubGlobal('fetch',vi.fn(async(input:string,init:RequestInit={})=>{
    const url=new URL(input);
    if(url.hostname==='proxy'){
      if(url.pathname==='/robots.txt')return new Response('User-agent: *');
      if(state.recovering)return new Response('ok');
      if(new Headers(init.headers).has('x-weava-maintenance-probe')&&!state.activated)return new Response('ok');
      return new Response('maintenance',{status:state.activated?502:503,headers:{'Retry-After':'60','Cache-Control':'no-store'}});
    }
    return new Response('ok');
  }));
  await expect(protectedUpgrade(home,root,'blog',state.program.manifest.id,undefined)).rejects.toThrow(/当前数据已保留/);
  const final=vi.mocked(captureSeo).mock.calls[2][0];
  expect(final.origin).toBe(failure==='proxy-check'?'http://proxy':'http://127.0.0.1:'+runningPort);
  expect(json(join(root,'.weava-update.json'))).toMatchObject({launch:{port:runningPort}});
  expect(final.freshRobots).toBe(failure==='proxy-check');
  if(failure==='proxy-check')expect(final.headers).toHaveProperty('x-weava-maintenance-probe');
  expect(state.site.settings().value.name).toBe('Saved after activation');expect(restoreCheckpoint).not.toHaveBeenCalled();
  expect(json(join(root,'.weava-update.json'))).toMatchObject({status:'activation-failed',writesEnabled:true});expect(existsSync(join(home,'proxy/blog/active.json'))).toBe(true);
  expect(vi.mocked(requestHost).mock.calls.filter(call=>call[1]==='stop')).toHaveLength(1);
  state.recovering=true;expect(await recoverProtected(home,root)).toMatchObject({recovered:true,dataPreserved:true});
  expect(state.site.settings().value.name).toBe('Saved after activation');expect(restoreCheckpoint).not.toHaveBeenCalled();expect(existsSync(join(home,'proxy/blog/active.json'))).toBe(false);
  const starts=vi.mocked(requestHost).mock.calls.filter(call=>call[1]==='start');
  expect(starts).toHaveLength(2);
  for(const call of starts)expect(call[2]).toMatchObject({id:'blog',port:runningPort,validation:true});
  expect(json(join(root,'site.json'))).toMatchObject({port:4500});
  await expect(recoverProtected(home,root)).rejects.toThrow(/restore-data/);
  expect(await recoverProtected(home,root,true)).toMatchObject({recovered:true});expect(state.site.settings().value.name).toBe('Restored old data');expect(restoreCheckpoint).toHaveBeenCalledTimes(1);
  expect(await recoverProtected(home,root)).toEqual({recovered:false,point:null});expect(state.site.settings().value.name).toBe('Restored old data');
});

it('stops before enabling writes and restores the checkpoint when the real public proxy fails validation',async()=>{
 const home=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','upgrade-public-'+randomUUID()),root=join(home,'site');
 state.program=fixtureProgram(home);state.program.manifest.upgradeProtocol=2;state.root=root;state.site=new Site(root);state.failure='';state.activated=false;state.recovering=false;
 atomic(join(root,'site.json'),{version:2,id:'blog',port:4500,features:[],template:'blank'});atomic(join(root,'program.json'),{version:2,programId:'old',manifestHash:'a'.repeat(64),selectedAt:new Date().toISOString(),installationRoot:home});writeFileSync(join(root,'cli-token'),'fixture-token');
 updateInstallation(home,value=>{value.sites.blog={root,autostart:false,proxyOrigin:'http://proxy'};});
 vi.stubGlobal('fetch',vi.fn(async(input:string,init:RequestInit={})=>{
  if(new URL(input).hostname==='proxy'&&new URL(input).pathname!=='/robots.txt'&&!new Headers(init.headers).has('x-weava-maintenance-probe'))return new Response('maintenance',{status:503,headers:{'Retry-After':'60','Cache-Control':'no-store'}});
  return new Response(new URL(input).pathname==='/robots.txt'?'User-agent: *':'ok');
 }));
 vi.mocked(captureSeo).mockResolvedValueOnce(seoFixture).mockResolvedValueOnce(seoFixture).mockImplementationOnce(async options=>{expect(options.origin).toBe('http://proxy');throw new Error('public proxy failed');});
 await expect(protectedUpgrade(home,root,'blog',state.program.manifest.id,undefined)).rejects.toThrow(/public proxy failed/);
 expect(state.activated).toBe(false);expect(restoreCheckpoint).toHaveBeenCalledTimes(1);
 expect(json(join(root,'.weava-update.json')).status).toBe('rolled-back');expect(existsSync(join(home,'proxy/blog/active.json'))).toBe(false);
});

it.each([false,true])('compares two isolated copies while the site stays stopped, failure=%s',async failure=>{
 const home=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','upgrade-offline-'+randomUUID()),root=join(home,'site');
 state.program=fixtureProgram(home);state.program.manifest.upgradeProtocol=2;state.root=root;state.site=new Site(root);state.failure='';
 atomic(join(root,'site.json'),{version:2,id:'blog',port:4500,features:[],template:'blank'});
 const selected={version:2,programId:state.program.manifest.id,manifestHash:state.program.manifestHash,selectedAt:new Date().toISOString(),installationRoot:home};
 atomic(join(root,'program.json'),selected);
 updateInstallation(home,value=>{value.sites.blog={root,autostart:false};});
 vi.mocked(requestHost).mockResolvedValueOnce({protocol:2,sites:[]} as any);
 if(failure)vi.mocked(captureSeo).mockResolvedValueOnce(seoFixture as any).mockRejectedValueOnce(new Error('probe failed'));
 const pending=protectedUpgrade(home,root,'blog',state.program.manifest.id,undefined,{check:true});
 if(failure)await expect(pending).rejects.toThrow('probe failed');
 else await expect(pending).resolves.toMatchObject({checked:true});
 expect(vi.mocked(requestHost).mock.calls.map(call=>call[1])).toEqual(['status']);
 expect(vi.mocked(captureSeo).mock.calls.map(call=>call[0].origin)).toEqual(['http://probe','http://probe']);
 expect(json(join(root,'program.json'))).toEqual(selected);
 expect(existsSync(join(root,'.weava-update.json'))).toBe(false);
});
