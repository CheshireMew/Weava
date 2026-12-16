import {load} from 'cheerio';
import {createHash,randomUUID} from 'node:crypto';
import {readBoundedText} from '../../runtime-common/src/http-stream.ts';

const digest=(value:unknown)=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
const clean=(value:string)=>value.replace(/\s+/g,' ').trim();
const sorted=(values:string[])=>[...new Set(values)].sort();
const reserved=/^\/(?:api|admin|__preview|__health|_admin|_site|_astro|media)(?:\/|$)/;
const stable=(value:any):any=>Array.isArray(value)?value.map(stable).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
export interface SeoPage{
 status:number;type:string;location?:string;title?:string[];description?:string[];canonical?:string[];robots?:string[];hreflang?:string[];
 schema?:string;headings?:string[];content?:string;textSample?:string;links?:string[];images?:string[];
}
export interface DynamicRedirect{status:number;targets:string[]}
export interface ProxyRobots { mode: 'append' | 'replace'; value: string }
export interface SeoSnapshot{version:1;domain:string;createdAt:string;pages:Record<string,SeoPage>;sitemaps:Record<string,{status:number;urls:string[]}>;robots:{status:number;text:string};resources:Record<string,number>;resourcePaths?:Record<string,string[]>;resourceErrors?:Record<string,string>;dynamicRedirects?:Record<string,DynamicRedirect>;proxyRobots?:Record<string,ProxyRobots>}
export interface SeoDifference{path:string;field:string;before:unknown;after:unknown}
export interface ProbeOptions{origin:string;domain:string;headers?:Record<string,string>;routes?:{prefix:string;origin:string}[];paths:string[];redirects?:string[];dynamicRedirects?:Record<string,DynamicRedirect>;maxUrls?:number;concurrency?:number;seed?:SeoSnapshot;discovery?:'full'|'selected';signal?:AbortSignal;freshRobots?:boolean;backendOrigin?:string;proxyRobots?:Record<string,ProxyRobots>}
function localPath(value:string,domain:string){try{const url=new URL(value,domain);if(url.origin!==new URL(domain).origin)return null;url.hash='';url.searchParams.sort();return url.pathname+url.search;}catch{return null;}}
function logicalUrl(value:string,domain:string){try{return new URL(value,domain).href.replace(/\/_site\/[\w-]+\//g,'/_site/{build}/');}catch{return value;}}
export function upgradeProbePath(stamp:string,target:string,build?:string){return '/__weava_upgrade_missing_'+digest([stamp,target,build??null]).slice(0,32);}
// The public proxy still serves this request. A fresh cache key prevents an edge
// copy of the old robots document from standing in for the active program.
export function freshRobotsPath() { return '/robots.txt?__weava_robots_check=' + randomUUID(); }
export function analyzePage(html:string,status:number,headers:Headers,domain:string,path:string):{page:SeoPage;discover:string[];resources:string[];resourceKinds?:Record<string,string>}{
 const base=new URL(path,domain).href;
 const type=(headers.get('content-type')??'').split(';')[0].toLowerCase(),page:SeoPage={status,type};
 if(status>=300&&status<400){page.location=logicalUrl(headers.get('location')??'',domain);const target=localPath(page.location,domain);return{page,discover:target?[target]:[],resources:[]};}
 if(!type.includes('html')||status!==200)return{page,discover:[],resources:[]};
 const $=load(html),meta=(name:string)=>$(`meta[name="${name}"]`).map((_,e)=>clean($(e).attr('content')??'')).get();
 page.title=$('head title').map((_,e)=>clean($(e).text())).get();page.description=meta('description');
 page.canonical=$('link[rel~="canonical"]').map((_,e)=>logicalUrl($(e).attr('href')??'',domain)).get();
 page.robots=sorted([...meta('robots'),...meta('googlebot'),headers.get('x-robots-tag')??''].filter(Boolean).map(v=>v.toLowerCase().split(',').map(clean).sort().join(',')));
 page.hreflang=sorted($('link[hreflang]').map((_,e)=>($(e).attr('hreflang')??'')+':'+logicalUrl($(e).attr('href')??'',domain)).get());
 // Collect dependencies before removing scripts and hidden text from the authored
 // content comparison. A healthy HTML response does not prove its assets work.
 const dependencies=$('script[src],link[rel~="stylesheet"][href],video[src],audio[src],source[src],track[src]').map((_,e)=>$(e).attr('src')??$(e).attr('href')??'').get();
 const resourceKinds:Record<string,string>={};
 $('script[src],link[rel~="stylesheet"][href],video[src],audio[src],source[src],track[src]').each((_,element)=>{const node=$(element),path=localPath(new URL(node.attr('src')??node.attr('href')??'',base).href,domain);if(path)resourceKinds[path]=element.tagName==='link'?'stylesheet':element.tagName==='script'?'script':element.tagName==='track'?'text':'media';});
 const schemas=$('script[type="application/ld+json"]').map((_,e)=>{const text=$(e).text();try{return JSON.stringify(stable(JSON.parse(text)));}catch{throw new Error('结构化数据不是有效 JSON：'+path);}}).get();page.schema=digest(sorted(schemas));
 // Live comments/counters are not authored article text. Keep all other visible
 // text; styling, script bundles and attribute order may change safely.
 $('script,style,noscript,template,#comments,[data-comment-list],[data-like-count],[data-comment-count],[data-weava-live],[hidden],[aria-hidden="true"]').remove();
 page.headings=$('h1').map((_,e)=>clean($(e).text())).get();
 const main=$('main').length?$('main').first():$('body'),copy=main.clone();copy.find('article,p,div,section,h1,h2,h3,h4,h5,h6,li,br').append(' ');const text=clean(copy.text());page.content=digest(text);page.textSample=text.slice(0,500);
 const links=sorted($('a[href]').map((_,e)=>localPath($(e).attr('href')??'',base)).get().filter((v):v is string=>!!v&&!reserved.test(v)&&!v.startsWith('/#')));
 page.links=links;
 const images=sorted($('img[src],video[poster],source[srcset],img[srcset]').map((_,e)=>[$(e).attr('src'),$(e).attr('poster'),...($(e).attr('srcset')??'').split(',').map(v=>v.trim().split(/\s+/)[0])].filter(Boolean).map(v=>new URL(v!,base).href)).get());
 page.images=sorted(images.map(value=>logicalUrl(value,domain)));
 const discover=links.filter(value=>!/[.](?:pdf|zip|png|jpg|jpeg|webp|avif|gif|svg|mp4|mp3|woff2?)(?:\?|$)/i.test(value));
 return {page,discover,resources:sorted([...images,...dependencies].map(value=>localPath(new URL(value,base).href,domain)).filter((v):v is string=>!!v)),resourceKinds};
}
async function readBounded(response:Response,max:number){
 return readBoundedText(response,max,()=>new Error('SEO 检查响应超过大小限制：'+response.url));
}
export async function captureSeo(options:ProbeOptions):Promise<SeoSnapshot>{
 if(Object.keys(options.headers??{}).some(key=>['authorization','cookie'].includes(key.toLowerCase())))throw new Error('SEO 检查必须使用匿名访问，不能携带登录凭据。');
 const {domain}=options,max=options.maxUrls??50000,limit=options.concurrency??4;
 const snapshot:SeoSnapshot={version:1,domain,createdAt:new Date().toISOString(),pages:{},sitemaps:{},robots:{status:404,text:''},resources:{},resourcePaths:{},resourceErrors:{},dynamicRedirects:options.dynamicRedirects??{}};
 const kinds:Record<string,string>={};
 const routes=[...(options.routes??[])].sort((a,b)=>b.prefix.length-a.prefix.length);
 const request=async(path:string,method='GET',extraHeaders:Record<string,string>={},originOverride?:string)=>{
  if(!path.startsWith('/')||path.startsWith('//')||path.includes('\\'))throw new Error('SEO 检查路径无效。');
  const route=routes.find(route=>new URL(path,options.domain).pathname.startsWith(route.prefix));
  for(let attempt=0;;attempt++){
   const url=new URL(path,originOverride??route?.origin??options.origin);
   let response:Response;
   try{response=await fetch(url,{method,redirect:'manual',headers:{Host:new URL(domain).host,'X-Forwarded-Proto':new URL(domain).protocol.slice(0,-1),'User-Agent':'WeavaUpgradeCheck',...(!route||route.origin===options.origin?options.headers:{}),...extraHeaders},signal:AbortSignal.any([AbortSignal.timeout(20000),...(options.signal?[options.signal]:[])])});}
   catch(error){
    if(options.signal?.aborted||attempt>=2)throw new Error('SEO 检查请求失败：'+method+' '+url.href+'；'+(error instanceof Error?error.message:String(error)),{cause:error});
    await new Promise(resolve=>setTimeout(resolve,200*(attempt+1)));continue;
   }
   // A resource may depend on an upstream redirect. Retry transient failures,
   // while still reporting a persistently unavailable resource as a regression.
   if(method!=='HEAD'||response.status<500||attempt>=2)return response;
   await response.body?.cancel();await new Promise(resolve=>setTimeout(resolve,200*(attempt+1)));
  }
 };
 const resourceRequest=async(path:string,allowHtml=false)=>{
  let response=await request(path,'HEAD');
  // Some origins reject HEAD, including with 404. Verify the actual GET route
  // with a byte range and cancel its body instead of downloading large media.
  if(response.status>=400){
   const head=response;await head.body?.cancel();response=await request(path,'GET',{Range:'bytes=0-0'});
   // A catch-all HTML page is not a recovered image/script/video resource.
   if(!allowHtml&&response.headers.get('content-type')?.includes('text/html')){await response.body?.cancel();return head;}
  }
  return response;
 };
 const robots=await request(options.freshRobots ? freshRobotsPath() : '/robots.txt');snapshot.robots={status:robots.status,text:await readBounded(robots,1024*1024)};
 if(robots.status>=500)throw new Error('robots.txt 暂不可用，已取消升级检查。');
 const maps=['/sitemap.xml',...Object.keys(options.seed?.sitemaps??{})],initial=[...options.paths,...(options.redirects??[]),...Object.keys(options.dynamicRedirects??{}),...Object.keys(options.seed?.pages??{})];
 for(let i=0;i<maps.length;i++){
  const path=maps[i];if(snapshot.sitemaps[path])continue;if(Object.keys(snapshot.sitemaps).length>=1000)throw new Error('网站地图索引超过检查限制。');
  const response=await request(path),xml=await readBounded(response,52*1024*1024),$=load(xml,{xmlMode:true}),urls=sorted($('url > loc').map((_,e)=>$(e).text().trim()).get());
  snapshot.sitemaps[path]={status:response.status,urls};
  if(response.status>=500)throw new Error('网站地图暂不可用：'+path);
  if(response.ok){for(const loc of $('sitemap > loc').map((_,e)=>$(e).text().trim()).get()){const path=localPath(loc,domain);if(!path)throw new Error('网站地图索引指向站外地址，请检查：'+loc);maps.push(path);}
   for(const loc of urls){const path=localPath(loc,domain);if(!path)throw new Error('网站地图包含站外地址，请检查：'+loc);if(options.discovery!=='selected')initial.push(path);}}
 }
 const queued=new Set<string>(),resources=new Set<string>();let frontier:string[]=[];
 const enqueue=(path:string)=>{const parsed=localPath(path,domain);if(!parsed||reserved.test(parsed)||queued.has(parsed))return;if(queued.size>=max)throw new Error('公开页面超过 SEO 检查上限，未使用抽样代替完整检查。');queued.add(parsed);frontier.push(parsed);};
 for(const path of initial)enqueue(path);enqueue('/');
 while(frontier.length){const batch=frontier.splice(0,limit);await Promise.all(batch.map(async path=>{
   const staticPath=routes.some(route=>new URL(path,options.domain).pathname.startsWith(route.prefix));
   let response=staticPath?await resourceRequest(path,true):await request(path);
   if(staticPath&&response.status===200&&response.headers.get('content-type')?.includes('html')){await response.body?.cancel();response=await request(path);}
   let text='';if(response.headers.get('content-type')?.includes('html'))text=await readBounded(response,4*1024*1024);else await response.body?.cancel();const pageHeaders=new Headers(response.headers);
   // Separate proxy-added indexing directives from the old application's headers.
   // The candidate rehearses the same proxy policy; activation still checks the public URL.
   if(options.backendOrigin&&!staticPath&&response.status===200&&pageHeaders.get('content-type')?.includes('html')){
    const backend=await request(path,'HEAD',{},options.backendOrigin);
    try{
     if(backend.status!==response.status)throw new Error('公开代理与后端状态不一致：'+path);
     const front=pageHeaders.get('x-robots-tag')??'',direct=backend.headers.get('x-robots-tag')??'';
     const tokens=(value:string)=>sorted(value.toLowerCase().split(',').map(clean).filter(Boolean));
     const frontTokens=tokens(front),directTokens=tokens(direct);
     if(JSON.stringify(frontTokens)!==JSON.stringify(directTokens)){
      const append=directTokens.every(token=>frontTokens.includes(token));
      (snapshot.proxyRobots??={})[path]={mode:append?'append':'replace',value:append?frontTokens.filter(token=>!directTokens.includes(token)).join(','):front};
     }
    }finally{await backend.body?.cancel();}
   }
   const proxy=options.proxyRobots?.[path];
   if(proxy){const value=proxy.mode==='append'?[pageHeaders.get('x-robots-tag'),proxy.value].filter(Boolean).join(','):proxy.value;if(value)pageHeaders.set('x-robots-tag',value);else pageHeaders.delete('x-robots-tag');}
   const result=analyzePage(text,response.status,pageHeaders,domain,path);
   const dynamic=options.dynamicRedirects?.[path];if(dynamic&&result.page.status===dynamic.status&&dynamic.targets.includes(result.page.location??''))result.page.location='dynamic:'+path;
   snapshot.pages[path]=result.page;if(options.discovery!=='selected')result.discover.forEach(enqueue);result.resources.forEach(path=>resources.add(path));Object.assign(kinds,result.resourceKinds);
  }));}
 const identity=(path:string)=>localPath(logicalUrl(path,domain),domain)!;
 const current=new Set([...resources].map(identity));
 for(const key of Object.keys(options.seed?.resources??{}))if(!current.has(key)){
  // Revisit an old resource only by its real URL. A comparison key is never a request URL.
  const paths=options.seed?.resourcePaths?.[key]??(!key.includes('%7Bbuild%7D')&&!key.includes('{build}')?[key]:[]);
  paths.forEach(path=>resources.add(path));
  if(!paths.length)snapshot.resources[key]=404;
 }
 const pending=[...resources];for(let i=0;i<pending.length;i+=limit)await Promise.all(pending.slice(i,i+limit).map(async path=>{
  const response=await resourceRequest(path),key=identity(path),old=snapshot.resources[key];
  snapshot.resources[key]=old===undefined?response.status:old>=400?old:response.status;
  const type=(response.headers.get('content-type')??'').split(';')[0].trim().toLowerCase(),kind=kinds[path];
  if(response.ok&&type&&kind&&(kind==='stylesheet'?type!=='text/css':kind==='script'?!/(?:javascript|ecmascript)$/.test(type):type==='text/html'))snapshot.resourceErrors![key]=kind+' 返回了 '+type;
  (snapshot.resourcePaths![key]??=[]).push(path);await response.body?.cancel();
 }));
 return snapshot;
}
/** Full output comparison already ran while the old site was serving traffic.
 * The maintenance gate verifies each page template, redirects, and resource route. */
export function activationSnapshot(snapshot:SeoSnapshot,paths:string[],prefixes:string[]):SeoSnapshot{
 const selected=new Set(['/',...paths].map(path=>localPath(path,snapshot.domain)).filter((path):path is string=>path!==null)),families=new Set<string>();
 for(const path of Object.keys(snapshot.pages).sort()){
  const page=snapshot.pages[path];if(page.status<200||page.status>=300)continue;
  const url=new URL(path,snapshot.domain),segments=url.pathname.split('/').filter(Boolean);
  const family=JSON.stringify([segments.length<2?'root':segments[0],page.type,/\/page\/\d+(?:\/|$)/.test(url.pathname)||url.searchParams.has('page')]);
  if(!families.has(family)){families.add(family);selected.add(path);}
 }
 const pages=Object.fromEntries(sorted([...selected]).filter(path=>snapshot.pages[path]).map(path=>[path,snapshot.pages[path]]));
 const images=new Set(Object.values(pages).flatMap(page=>page.images??[]).map(value=>localPath(value,snapshot.domain)));
 const groups=new Set<string>(),resources:Record<string,number>={},resourcePaths:Record<string,string[]>={};
 for(const [key,status] of Object.entries(snapshot.resources??{})){
  const pathname=new URL(key,snapshot.domain).pathname;
  const prefix=[...prefixes,'/media/','/_site/'].find(prefix=>pathname.startsWith(prefix))??pathname.split('/').slice(0,2).join('/')+'/';
  const group=prefix+':'+(pathname.match(/\.[a-z0-9]+$/i)?.[0]??'')+':'+status;
  if(!images.has(key)&&groups.has(group))continue;
  groups.add(group);resources[key]=status;resourcePaths[key]=snapshot.resourcePaths?.[key]??[key];
 }
 return {...snapshot,pages,resources,resourcePaths,resourceErrors:Object.fromEntries(Object.entries(snapshot.resourceErrors??{}).filter(([path])=>resources[path]!==undefined))};
}
const robotsPolicy=(text:string)=>text.split(/\r?\n/).map(line=>line.split('#')[0].trim()).filter(Boolean).join('\n');
export function compareSeo(before:SeoSnapshot,after:SeoSnapshot){
 const differences:SeoDifference[]=[],add=(path:string,field:string,a:unknown,b:unknown)=>{if(JSON.stringify(a)!==JSON.stringify(b))differences.push({path,field,before:a,after:b});};
 add('/','domain',before.domain,after.domain);add('/','dynamic-redirect-policy',before.dynamicRedirects??{},after.dynamicRedirects??{});add('/robots.txt','status',before.robots.status,after.robots.status);add('/robots.txt','policy',robotsPolicy(before.robots.text),robotsPolicy(after.robots.text));
 for(const path of sorted([...Object.keys(before.sitemaps),...Object.keys(after.sitemaps)])){add(path,'sitemap',before.sitemaps[path],after.sitemaps[path]);}
 for(const path of sorted([...Object.keys(before.pages),...Object.keys(after.pages)])){
  const a=before.pages[path],b=after.pages[path];if(!a||!b){add(path,'page',a??null,b??null);continue;}
  for(const key of ['status','type','location','title','description','canonical','robots','hreflang','schema','headings','content','links','images'] as const)add(path,key,a[key]??null,b[key]??null);
 }
 for(const path of Object.keys(before.resources))if(before.resources[path]>=200&&before.resources[path]<400&&(!after.resources[path]||after.resources[path]>=400))add(path,'resource-status',before.resources[path],after.resources[path]??null);
 for(const path of Object.keys(after.resources))if(before.resources[path]===undefined&&after.resources[path]>=400)add(path,'resource-status',null,after.resources[path]);
 for(const [path,error]of Object.entries(after.resourceErrors??{}))if(error!==before.resourceErrors?.[path])add(path,'resource-type',before.resourceErrors?.[path]??null,error);
 return {passed:!differences.length,checkedPages:Object.keys(before.pages).length,checkedResources:Object.keys(before.resources).length,differences};
}
export function requireSeo(before:SeoSnapshot,after:SeoSnapshot){const report=compareSeo(before,after);if(!report.passed)throw Object.assign(new Error('SEO 对比未通过：'+report.differences.slice(0,5).map(item=>item.path+' ['+item.field+']').join('；')),{seoReport:report});return report;}
