import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {inside} from './paths.ts';
import {digest} from './identity.ts';

export const extensionPackagesPath='runtime/extension-packages.json';
export interface ExtensionPackage {
 id:string;
 version?:string;
 entry:string;
 files:({source:string;target:string}|{content:string;target:string})[];
}
/** Package authors declare code; the manager has no provider-specific file map. */
export function readExtensionPackages(program:{root:string;manifest:{files:{path:string;hash:string}[]}}):ExtensionPackage[]{
 const file=program.manifest.files.find(f=>f.path===extensionPackagesPath);
 if(!file)return [];
 const bytes=readFileSync(inside(program.root,extensionPackagesPath));
 if(digest(bytes)!==file.hash)throw Error('扩展程序清单校验失败。');
 const value=JSON.parse(bytes.toString('utf8'));
 if(value.version!==1||!Array.isArray(value.packages))throw Error('扩展程序清单格式无效。');
 const ids=new Set<string>(),targets=new Set<string>();
 for(const item of value.packages){
  if(typeof item.id!=='string'||!/^[a-z][a-z0-9-]*$/.test(item.id)||ids.has(item.id)||!Array.isArray(item.files)||!item.files.length||item.version!==undefined&&!/^\d+\.\d+\.\d+$/.test(item.version))throw Error('扩展程序编号、版本或文件清单无效。');
  ids.add(item.id);
  for(const row of item.files){
   if(typeof row.target!=='string'||!row.target.startsWith('extensions/')||row.target.includes('\\')||row.target.split('/').some((p:string)=>!p||p==='.'||p==='..')||row.target==='extensions/manifest.json'||row.target==='extensions/program-packages.json'||/^extensions\/state(?:\/|$)/.test(row.target)||targets.has(row.target.toLowerCase()))throw Error('扩展程序目标重复或不是代码文件。');
   inside(program.root,row.target);targets.add(row.target.toLowerCase());
   if(('source' in row)===('content' in row))throw Error('扩展程序文件必须声明来源或生成内容。');
   if('source' in row){
    const source=program.manifest.files.find(f=>f.path===row.source);
    if(!source||!row.source.startsWith('runtime/')||!existsSync(inside(program.root,row.source))||digest(readFileSync(inside(program.root,row.source)))!==source.hash)throw Error('扩展程序文件校验失败：'+row.source);
   }else if(typeof row.content!=='string')throw Error('扩展程序生成内容无效。');
  }
  if(typeof item.entry!=='string'||!item.files.some((f:any)=>f.target===item.entry)||!item.entry.endsWith('.mjs'))throw Error('扩展程序缺少编译入口：'+item.id);
 }
 return value.packages;
}
