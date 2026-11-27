import {existsSync,readFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {inside,pathWithin} from './paths.ts';
import {digest} from './identity.ts';

const manifests=new Map<string,Map<string,string>>();
const documents=new Map<string,{stamp:string;value:any}>();
const verified=new Map<string,{stamp:string;hash:string}>();
function stamp(file:string){
 const info=lstatSync(file,{throwIfNoEntry:false});
 return info?.isFile()?[info.dev,info.ino,info.size,info.mtimeMs,info.ctimeMs].join(':'):null;
}
function retain<T>(cache:Map<string,T>,key:string,value:T,maximum:number){
 cache.delete(key);cache.set(key,value);
 if(cache.size>maximum)cache.delete(cache.keys().next().value!);
 return value;
}
function document(file:string){
 const version=stamp(file);if(!version)return null;
 const old=documents.get(file);if(old?.stamp===version)return old.value;
 return retain(documents,file,{stamp:version,value:JSON.parse(readFileSync(file,'utf8'))},32).value;
}
/** Cached pages may reference a previous version's immutable CSS/JS. Only this
 * site's selected/retained programs and their declared public assets are eligible. */
export function programAssetFile(siteRoot:string,pathname:string):string|null{
 const prefix=pathname.startsWith('/_astro/')?'/_astro/':pathname.startsWith('/_admin/assets/')?'/_admin/assets/':null;if(!prefix)return null;
 let suffix:string;try{suffix=decodeURIComponent(pathname.slice(prefix.length));}catch{return null;}
 if(!suffix||suffix.includes('\\')||suffix.includes('\0')||suffix.split('/').some(p=>!p||p==='.'||p==='..'))return null;
 const selectionFile=join(siteRoot,'program.json');if(!existsSync(selectionFile))return null;
 const selected=document(selectionFile);if(selected?.version!==2||typeof selected.installationRoot!=='string')return null;
 const install=document(join(selected.installationRoot,'installation.json'));if(!install)return null;
 const relative=prefix==='/_astro/'?'web/client/_astro/'+suffix:'admin/assets/'+suffix;
 for(const id of [selected.programId,...(selected.assetProgramIds??[])]){
  const record=install.programs?.[id];if(typeof record?.root!=='string'||typeof record.manifestHash!=='string')continue;
  const file=inside(record.root,relative);if(!existsSync(file))continue;
  const manifestFile=join(record.root,'program.json'),manifestStamp=stamp(manifestFile);
  const key=record.root+':'+record.manifestHash+':'+manifestStamp;let files=manifests.get(key);
  if(!files){
   const bytes=readFileSync(manifestFile);if(digest(bytes)!==record.manifestHash)continue;
   const manifest=JSON.parse(bytes.toString('utf8'));if(manifest.id!==id)continue;
   files=new Map(manifest.files.filter((row:{path:string})=>row.path.startsWith('web/client/_astro/')||row.path.startsWith('admin/assets/')).map((row:{path:string;hash:string})=>[row.path,row.hash]));
   if(manifests.size>=8)manifests.delete(manifests.keys().next().value!);manifests.set(key,files);
  }
  const expected=files.get(relative);if(!expected||!pathWithin(record.root,file))continue;
  const version=stamp(file);if(!version)continue;
  const old=verified.get(file);
  if(old?.stamp===version&&old.hash===expected)return file;
  if(digest(readFileSync(file))===expected&&stamp(file)===version){retain(verified,file,{stamp:version,hash:expected},2048);return file;}
 }
 return null;
}
