import {describe,it,expect,vi} from 'vitest';
import {createServer} from 'node:http';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {activationSnapshot,analyzePage,captureSeo,compareSeo,upgradeProbePath,type SeoSnapshot} from '../packages/manager/src/seo-check.ts';
import {Site} from '../packages/core/src/site.ts';
import {siteStamp,publicInventory} from '../packages/manager/src/public-inventory.ts';
import {onlineWorkspace} from '../packages/manager/src/operations.ts';
import {saveInstallation,hash} from '../packages/manager/src/state.ts';
import {publicProgramFingerprint} from '../packages/manager/src/upgrade.ts';
import {listenHttp} from './fixtures/http-listener.ts';
const base=process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tasks/seo-upgrade-20261105';
const domain='https://blog.example';
const html=(extra='')=>`<!doctype html><html><head><title>文章</title><meta name="description" content="摘要"><link rel="canonical" href="${domain}/post/"><meta name="robots" content="index,follow"><script type="application/ld+json">{"@type":"Article","headline":"文章"}</script>${extra}</head><body><main><h1>文章</h1><article>原始正文</article><a href="?page=2">下一页</a><img src="/media/cover.png"></main><section id="comments">会变化的评论</section></body></html>`;
function snapshot(value:string){return {version:1,domain,createdAt:'now',pages:{'/post/':analyzePage(value,200,new Headers({'content-type':'text/html'}),domain,'/post/').page},sitemaps:{'/sitemap.xml':{status:200,urls:[domain+'/post/']}},robots:{status:200,text:'User-agent: *\nDisallow: /admin/'},resources:{'/media/cover.png':200}} as SeoSnapshot;}
describe('SEO protection during upgrades',()=>{
 it.each(['append','replace'] as const)('rehearses %s proxy robots headers while detecting changed page indexing',async mode=>{
  let noindex=false;
  const body=()=>'<html><head><title>Page</title><meta name="robots" content="'+(noindex?'noindex':'index')+',follow"></head><main><h1>Page</h1></main></html>';
  const handler=(proxy:boolean)=>(req:any,res:any)=>{
   if(req.url!=='/'){res.writeHead(404);return res.end();}
   res.setHeader('content-type','text/html');
   if(proxy)res.setHeader('x-robots-tag','max-image-preview:large');
   else if(mode==='replace')res.setHeader('x-robots-tag','nosnippet');
   res.end(body());
  };
  const front=createServer(handler(true)),backend=createServer(handler(false));await listenHttp(front);await listenHttp(backend);
  const origin='http://127.0.0.1:'+(front.address() as any).port,backendOrigin='http://127.0.0.1:'+(backend.address() as any).port;
  try{
   const before=await captureSeo({origin,backendOrigin,domain,paths:['/']});
   expect(before.proxyRobots?.['/']).toEqual({mode,value:'max-image-preview:large'});
   const options={origin:backendOrigin,domain,paths:['/'],proxyRobots:before.proxyRobots};
   expect(compareSeo(before,await captureSeo(options)).passed).toBe(true);
   noindex=true;expect(compareSeo(before,await captureSeo(options)).differences).toContainEqual(expect.objectContaining({path:'/',field:'robots'}));
  }finally{await new Promise<void>(r=>front.close(()=>r()));await new Promise<void>(r=>backend.close(()=>r()));}
 });
 it('rejects a stylesheet served as a successful HTML fallback',async()=>{
  const server=createServer((req,res)=>{if(req.url==='/robots.txt'||req.url==='/sitemap.xml'){res.writeHead(404);return res.end();}res.setHeader('Content-Type','text/html');res.end(req.url==='/'?'<html><link rel="stylesheet" href="/missing.css"><main>Home</main></html>':'<html>Not found</html>');});await listenHttp(server);try{const after=await captureSeo({origin:'http://127.0.0.1:'+(server.address() as any).port,domain,paths:[]});expect(after.resources['/missing.css']).toBe(200);expect(compareSeo({...after,resourceErrors:{}},after).differences).toEqual([expect.objectContaining({field:'resource-type',path:'/missing.css'})]);}finally{await new Promise<void>(r=>server.close(()=>r()));}
 });
 it('checks scripts, styles, videos and captions, falls back from rejected HEAD, and rejects newly broken dependencies',async()=>{
  const seen:string[]=[],server=createServer((req,res)=>{seen.push(req.method+' '+req.url);if(req.url==='/robots.txt')return res.end('User-agent: *');if(req.url==='/sitemap.xml'){res.writeHead(404);return res.end();}if(req.url==='/'||req.url==='/post/'){res.setHeader('Content-Type','text/html');return res.end('<html><head><script src="/assets/app.js"></script><link rel="stylesheet" href="/assets/theme.css"></head><main><video src="/stream/clip"><source src="/stream/alternate"><track src="/captions/clip.vtt"></video></main></html>');}if(req.url==='/assets/app.js'&&req.method==='HEAD'){res.writeHead(404);return res.end();}if(req.url==='/assets/theme.css'){res.writeHead(404);return res.end();}if(req.method==='GET')expect(req.headers.range).toBe('bytes=0-0');res.setHeader('Content-Type',req.url?.startsWith('/stream/')?'video/mp4':'text/javascript');res.end('x');});
  await listenHttp(server);try{const result=await captureSeo({origin:'http://127.0.0.1:'+(server.address() as any).port,domain,paths:['/post/']});expect(result.resources).toMatchObject({'/assets/app.js':200,'/assets/theme.css':404,'/stream/clip':200,'/stream/alternate':200,'/captions/clip.vtt':200});expect(seen).toContain('GET /assets/app.js');expect(compareSeo({...result,resources:{}},result).differences).toEqual([expect.objectContaining({path:'/assets/theme.css',field:'resource-status'})]);}finally{await new Promise<void>(r=>server.close(()=>r()));}
 });
 it('distinguishes public render and schema changes from admin or manager changes',()=>{
  const p={manifest:{schemaVersion:15,files:[{path:'web/server/page.mjs',hash:'page'},{path:'runtime/manager.mjs',hash:'manager'},{path:'admin/index.html',hash:'admin'}]}};
  const before=publicProgramFingerprint(p);p.manifest.files[1].hash='new manager';p.manifest.files[2].hash='new admin';expect(publicProgramFingerprint(p)).toBe(before);
  p.manifest.files[0].hash='new renderer';expect(publicProgramFingerprint(p)).not.toBe(before);
  p.manifest.files[0].hash='page';p.manifest.schemaVersion++;expect(publicProgramFingerprint(p)).not.toBe(before);
 });
 it('includes archive, paginated, author and feed route families in the activation gate',()=>{
  const value=snapshot(html());value.pages=Object.fromEntries(['/','/category/a/','/category/b/','/category/a/page/2/','/author/a/','/rss.xml'].map(path=>[path,{status:200,type:path.endsWith('.xml')?'application/rss+xml':'text/html'}]));
  const selected=activationSnapshot(value,[],[]);expect(Object.keys(selected.pages)).toEqual(expect.arrayContaining(['/category/a/','/category/a/page/2/','/author/a/','/rss.xml']));expect(selected.pages['/category/b/']).toBeUndefined();
 });
 it('checks selected activation routes without crawling sitemap articles, and still detects missing images and redirects',async()=>{
  const visited:string[]=[];let broken=false;
  const server=createServer((req,res)=>{
   const path=req.url!;visited.push(path);
   if(path==='/robots.txt')return res.end('User-agent: *');
   if(path==='/sitemap.xml'){res.setHeader('content-type','application/xml');return res.end('<urlset><url><loc>'+domain+'/unselected/</loc></url></urlset>');}
   if(path==='/old/'||path===encodeURI('/旧地址/')){res.writeHead(broken?302:301,{Location:'/'});return res.end();}
   if(path===encodeURI('/static/中文图片.png')){res.writeHead(200,{'content-type':'image/png'});return res.end();}
   if(path==='/media/cover.png'){res.writeHead(broken?404:200,{'content-type':'image/png'});return res.end();}
   if(path==='/static/missing.png'){res.writeHead(404);return res.end();}
   res.setHeader('content-type','text/html');res.end('<html><title>Home</title><main><a href="/unselected/">Article</a><img src="/media/cover.png"></main></html>');
  });await listenHttp(server);
  try{
   const options={origin:'http://127.0.0.1:'+(server.address() as any).port,domain,paths:['/','/old/','/旧地址/','/static/中文图片.png','/static/missing.png'],discovery:'selected' as const};
   const expected=activationSnapshot(await captureSeo(options),options.paths,[]);visited.length=0;
   expect(expected.pages[encodeURI('/旧地址/')].status).toBe(301);expect(expected.pages[encodeURI('/static/中文图片.png')].status).toBe(200);
   expect(compareSeo(expected,await captureSeo({...options,seed:expected})).passed).toBe(true);
   expect(visited).not.toContain('/unselected/');expect(visited).toContain('/sitemap.xml');expect(visited).toContain('/static/missing.png');
   broken=true;const differences=compareSeo(expected,await captureSeo({...options,seed:expected})).differences;
   expect(differences).toEqual(expect.arrayContaining([expect.objectContaining({path:'/old/',field:'status'}),expect.objectContaining({path:'/media/cover.png',field:'resource-status'})]));
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
 });
 it('ARC-R06 probes real versioned image URLs and compares their stable identity across builds',async()=>{
  let build='one',missing=false;const requested:string[]=[];
  const server=createServer((request,response)=>{
   if(request.method==='HEAD'){requested.push(request.url!);response.writeHead(request.url==='/_site/'+build+'/logo.png'&&!missing?200:404);return response.end();}
   if(['/robots.txt','/sitemap.xml'].includes(request.url!)){response.writeHead(404);return response.end();}
   response.setHeader('content-type','text/html');response.end('<html><main><h1>Page</h1><img src="/_site/'+build+'/logo.png"></main></html>');
  });await listenHttp(server);
  try{
   const options={origin:'http://127.0.0.1:'+(server.address() as any).port,domain,paths:['/']},before=await captureSeo(options);
   build='two';const changedBuild=await captureSeo({...options,seed:before});expect(compareSeo(before,changedBuild).passed).toBe(true);
   missing=true;const broken=await captureSeo({...options,seed:before});expect(compareSeo(before,broken).differences).toContainEqual({path:'/_site/%7Bbuild%7D/logo.png',field:'resource-status',before:200,after:404});
   expect(requested).toEqual(['/_site/one/logo.png','/_site/two/logo.png','/_site/two/logo.png']);
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
 });
 it('ARC-R16 keeps the missing-page comparison identity stable for the same exact upgrade',()=>{
  const attempt=(operation:string)=>{
    const path=upgradeProbePath('same-data','same-program','same-build'),before=snapshot(html()),after=snapshot(html());
    before.pages[path]={status:404,type:'text/html',title:['Old']};after.pages[path]={status:404,type:'text/html',title:['New']};
    const differences=compareSeo(before,after).differences;
    return {operation,differences,approval:hash(JSON.stringify({stamp:'same-data',target:'same-program',buildHash:'same-build',domain,differences}))};
  };
  const first=attempt(randomUUID()),second=attempt(randomUUID());expect(first.operation).not.toBe(second.operation);expect(first.differences.length).toBeGreaterThan(0);expect(second.approval).toBe(first.approval);
  expect(upgradeProbePath('changed-data','same-program','same-build')).not.toBe(upgradeProbePath('same-data','same-program','same-build'));
 });
 it('retries transient resource errors but still reports persistent failures',async()=>{
  const calls=new Map<string,number>();
  const server=createServer((request,response)=>{
   const path=request.url!;
   if(['/robots.txt','/sitemap.xml'].includes(path)){response.writeHead(404);return response.end();}
   if(request.method==='HEAD'){
    const count=(calls.get(path)??0)+1;calls.set(path,count);
    response.writeHead(path==='/persistent.png'||count===1?502:200);return response.end();
   }
   response.setHeader('content-type','text/html');response.end('<html><main><h1>Page</h1><img src="/transient.png"><img src="/persistent.png"></main></html>');
  });await listenHttp(server);
  try{
   const result=await captureSeo({origin:'http://127.0.0.1:'+(server.address() as any).port,domain,paths:['/']});
   expect(result.resources['/transient.png']).toBe(200);expect(calls.get('/transient.png')).toBe(2);
   expect(result.resources['/persistent.png']).toBe(502);expect(calls.get('/persistent.png')).toBe(3);
   const baseline=structuredClone(result);baseline.resources['/persistent.png']=200;
   expect(compareSeo(baseline,result).differences).toContainEqual({path:'/persistent.png',field:'resource-status',before:200,after:502});
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
 });
 for(const [field,replacement]of [
  ['content',(h:string)=>h.replace('原始正文','错误的正文')],
  ['title',(h:string)=>h.replace('<title>文章</title>','<title>错误标题</title>')],
  ['description',(h:string)=>h.replace('content="摘要"','content="错误摘要"')],
  ['canonical',(h:string)=>h.replace('href="'+domain+'/post/"','href="https://wrong.example/post/"')],
  ['robots',(h:string)=>h.replace('index,follow','noindex,nofollow')],
  ['schema',(h:string)=>h.replace('"@type":"Article"','"@type":"Product"')],
  ['links',(h:string)=>h.replace('?page=2','?page=3')],
  ['images',(h:string)=>h.replace('/media/cover.png','/media/missing.png')],
 ] as const)it('blocks an unintended change in '+field,()=>{const report=compareSeo(snapshot(html()),snapshot(replacement(html())));expect(report.passed).toBe(false);expect(report.differences.some(item=>item.field===field)).toBe(true);});
 it('ignores script, CSS, whitespace, schema key order and live comments while retaining content',()=>{
  const updated=html('<style>body{color:red}</style><script>changed()</script>').replace('原始正文',' 原始正文  ').replace('会变化的评论','另一条新评论').replace('{"@type":"Article","headline":"文章"}','{"headline":"文章","@type":"Article"}');expect(compareSeo(snapshot(html()),snapshot(updated)).passed).toBe(true);
 });
 it('checks real headers, redirects, missing pages, sitemap membership, robots rules and media',()=>{
  const a=snapshot(html()),b=structuredClone(a);b.pages['/post/'].status=404;b.robots.text+='\nDisallow: /';b.sitemaps['/sitemap.xml'].urls=[];b.resources['/media/cover.png']=404;
  const fields=compareSeo(a,b).differences.map(item=>item.field);expect(fields).toEqual(expect.arrayContaining(['status','policy','sitemap','resource-status']));
  expect(analyzePage('',301,new Headers({location:'/post/'}),domain,'/old/').page.location).toBe(domain+'/post/');
  expect(analyzePage(html(),200,new Headers({'content-type':'text/html','x-robots-tag':'noindex'}),domain,'/post/').page.robots).toContain('noindex');
 });
 it('crawls every public page, relative pagination, sitemap and redirect anonymously',async()=>{
  const visited=new Set<string>(),server=createServer((request,response)=>{
   expect(request.headers.authorization).toBeUndefined();expect(request.headers.cookie).toBeUndefined();visited.add(request.url!);
   if(request.url==='/robots.txt'){response.setHeader('content-type','text/plain');return response.end('User-agent: *\nDisallow: /admin/');}
   if(request.url==='/sitemap.xml'){response.setHeader('content-type','application/xml');return response.end('<urlset><url><loc>'+domain+'/post/</loc></url></urlset>');}
   if(request.url==='/old/'){response.writeHead(301,{Location:'/post/'});return response.end();}
   if(request.url?.startsWith('/media/'))return response.end('image');
   response.setHeader('content-type','text/html');response.end(html());
  });await listenHttp(server);
  const original=globalThis.fetch;let attempts=0;
  const requests=vi.spyOn(globalThis,'fetch').mockImplementation((input,init)=>{
   if(new URL(String(input)).pathname==='/post/'&&++attempts===1)return Promise.reject(new DOMException('Transient network timeout','TimeoutError'));
   return original(input,init);
  });
  try{const origin='http://127.0.0.1:'+(server.address() as any).port,result=await captureSeo({origin,domain,paths:['/post/'],redirects:['/old/']});expect(attempts).toBeGreaterThanOrEqual(2);expect(result.pages['/post/?page=2'].status).toBe(200);expect(result.pages['/old/'].status).toBe(301);expect(visited.has('/media/cover.png')).toBe(true);await expect(captureSeo({origin,domain,paths:[],headers:{Cookie:'owner'}})).rejects.toThrow(/匿名/);}
  finally{requests.mockRestore();await new Promise<void>(r=>server.close(()=>r()));}
 });
 it('prepares an online database snapshot and rejects changed authored or extension state without tracking ordinary visits',async()=>{
  const root=join(base,'snapshot-'+randomUUID()),site=new Site(join(root,'site')),home=join(root,'installation');mkdirSync(home,{recursive:true});
  saveInstallation(home,{version:1,id:randomUUID(),node:process.execPath,sitesRoot:root,backupRoot:join(root,'work'),programs:{},sites:{}});
  writeFileSync(join(site.root,'site.json'),JSON.stringify({version:2,id:'example',port:4900,features:[],template:'blank'}));writeFileSync(join(site.root,'program.json'),'{}');
  mkdirSync(join(site.root,'public'),{recursive:true});writeFileSync(join(site.root,'public/hero.svg'),'<svg/>');
  const before=siteStamp(site.root),workspace=await onlineWorkspace(home,site.root,{root:'program',manifest:{id:'target'},manifestHash:hash('target')});expect(workspace.stamp).toBe(before);
  expect(readFileSync(join(workspace.root,'public/hero.svg'),'utf8')).toBe('<svg/>');
  writeFileSync(join(site.root,'public/hero.svg'),'<svg>changed</svg>');expect(siteStamp(site.root)).not.toBe(before);
  writeFileSync(join(site.root,'public/hero.svg'),'<svg/>');expect(siteStamp(site.root)).toBe(before);
  site.store.setState('last-visit','now');expect(siteStamp(site.root)).toBe(before);
  mkdirSync(join(site.root,'extensions/state'),{recursive:true});writeFileSync(join(site.root,'extensions/state/quotes.json'),'{"price":1}');expect(siteStamp(site.root)).toBe(before);
  writeFileSync(join(site.root,'extensions/state/quotes.json'),'{"price":2}');expect(siteStamp(site.root)).toBe(before);
  const settings=site.settings();site.saveSettings({...settings.value,name:'新名字'},settings.revision);expect(siteStamp(site.root)).not.toBe(before);
  const after=siteStamp(site.root);writeFileSync(join(site.root,'extensions/index.mjs'),'export default()=>({});');expect(siteStamp(site.root)).not.toBe(after);
  expect(publicInventory(site.root).paths).toEqual([]);site.close();
 });
 it('allows only declared temporary random redirects to existing public targets',async()=>{
  let destination='/one/',status=302;
  const server=createServer((request,response)=>{if(request.url==='/random/'){response.writeHead(status,{Location:destination});return response.end();}if(['/robots.txt','/sitemap.xml'].includes(request.url!)){response.writeHead(404);return response.end();}response.setHeader('content-type','text/html');response.end('<html><h1>文章</h1></html>');});await listenHttp(server);
  try{const options={origin:'http://127.0.0.1:'+(server.address() as any).port,domain,paths:['/one/','/two/'],dynamicRedirects:{'/random/':{status:302,targets:[domain+'/one/',domain+'/two/']}}};
   const before=await captureSeo(options);destination='/two/';const after=await captureSeo(options);expect(compareSeo(before,after).passed).toBe(true);
   destination='https://unapproved.example/';expect(compareSeo(before,await captureSeo(options)).passed).toBe(false);
   destination='/one/';status=301;expect(compareSeo(before,await captureSeo(options)).passed).toBe(false);
  }finally{await new Promise<void>(r=>server.close(()=>r()));}
 });
});
