import {closeSync,createReadStream,fstatSync,linkSync,lstatSync,mkdirSync,openSync,rmSync} from 'node:fs';
import {createWriteStream} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import {dirname,join,relative,resolve} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {inside,pathWithin} from '../../runtime-common/src/paths.ts';
import {siteFiles} from './site-files.ts';
import {WeavaError} from '@weava/contracts';

interface PinnedFile {source:string;path:string;bytes:number;mtime:number;mode:number;appendOnly:boolean;fd?:number}
/** Pin file identities, not file bytes, while database writers are fenced.
 * Hard links survive concurrent media renames/deletes and atomic replacements.
 * Cross-volume/filesystem fallbacks pin read handles to the same file identity. */
export function pinBackupFiles(root:string,destination:string){
 const staging=inside(destination,'.snapshot'),files:PinnedFile[]=[];
 mkdirSync(staging,{recursive:true});
 const close=()=>{
  for(const file of files)if(file.fd!==undefined){closeSync(file.fd);file.fd=undefined;}
  if(!pathWithin(destination,staging)||resolve(staging)===resolve(destination))throw new WeavaError('备份暂存目录无效。');
  rmSync(staging,{recursive:true,force:true});
 };
 try{
  for(const source of siteFiles(root).sort()){
   const key=relative(root,source),path=inside(staging,key);mkdirSync(dirname(path),{recursive:true});
   let fd:number|undefined;
   try{linkSync(source,path);}catch(error:any){
    if(!['EXDEV','EPERM','ENOTSUP','EOPNOTSUPP','EMLINK'].includes(error.code))throw error;
    fd=openSync(source,'r');
   }
   const info=fd===undefined?lstatSync(path):fstatSync(fd);
   files.push({source,path,fd,bytes:info.size,mtime:info.mtimeMs,mode:info.mode,appendOnly:key.replaceAll('\\','/').startsWith('logs/')});
  }
 }catch(error){close();throw error;}
 return {async copy(){
  for(const file of files){
   const info=()=>file.fd===undefined?lstatSync(file.path):fstatSync(file.fd);
   const unchanged=()=>{const stat=info();return stat.isFile()&&(file.appendOnly?stat.size>=file.bytes:stat.size===file.bytes&&stat.mtimeMs===file.mtime);};
   if(!unchanged())throw new WeavaError('备份期间网站文件发生变化，请重试：'+relative(root,file.source),409);
   const target=inside(destination,relative(root,file.source));mkdirSync(dirname(target),{recursive:true});
   if(!file.bytes)await writeFile(target,'',{flag:'wx',mode:file.mode});
   else await pipeline(createReadStream(file.fd===undefined?file.path:file.source,{...(file.fd===undefined?{}:{fd:file.fd,autoClose:false}),start:0,end:file.bytes-1}),createWriteStream(target,{flags:'wx',mode:file.mode}));
   if(!unchanged())throw new WeavaError('备份期间网站文件发生变化，请重试：'+relative(root,file.source),409);
  }
 },close};
}
