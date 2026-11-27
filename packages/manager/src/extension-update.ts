import {existsSync,mkdirSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {pathWithin} from '../../runtime-common/src/paths.ts';
import {readExtensionPackages} from '../../runtime-common/src/extension-packages.ts';
import {atomic,hash,inside,type Program} from './state.ts';

export function extensionUpdatePackages(program:Program,ids:string[]){
 const available=readExtensionPackages(program);
 return [...new Set(ids)].sort().map(id=>{const item=available.find(p=>p.id===id);if(!item)throw Error('候选程序未提供此扩展的更新清单：'+id);return item;});
}
export function extensionUpdateTargets(program:Program,ids:string[]){
 return ids.length?[...extensionUpdatePackages(program,ids).flatMap(p=>p.files.map(f=>f.target)),'extensions/program-packages.json']:[];
}
/** Explicit code updates participate in the same rehearsal/checkpoint as the program. */
export function refreshExtensions(program:Program,root:string,ids:string[]){
 if(!ids.length)return;
 const packages=extensionUpdatePackages(program,ids),pointer=JSON.parse(readFileSync(join(root,'program.json'),'utf8'));
 if(pointer.siteBuildId)throw Error('站点使用专用构建，请通过站点构建更新其扩展代码。');
 const manifest=join(root,'extensions/manifest.json');
 const descriptors=existsSync(manifest)?JSON.parse(readFileSync(manifest,'utf8')).extensions:null;
 if(existsSync(manifest)&&!Array.isArray(descriptors))throw Error('扩展自定义清单格式无效。');
 const db=new DatabaseSync(join(root,'weava.sqlite'),{readOnly:true});
 try{for(const item of packages){
  if(!db.prepare("SELECT 1 FROM records WHERE scope='extension-installed' AND id=?").get(item.id))throw Error('站点尚未安装此扩展：'+item.id);
  if(descriptors&&!descriptors.some((d:any)=>d.id===item.id&&'extensions/'+d.file===item.entry))throw Error('扩展使用自定义清单，入口与候选更新不一致：'+item.id);
  for(const row of item.files)if(!pathWithin(root,inside(root,row.target)))throw Error('扩展代码目标超出站点目录：'+row.target);
 }}finally{db.close();}
 const record=join(root,'extensions/program-packages.json'),registration=existsSync(record)?JSON.parse(readFileSync(record,'utf8')):{version:1,packages:{}};
 if(registration.version!==1||!registration.packages||typeof registration.packages!=='object'||Array.isArray(registration.packages))throw Error('已安装扩展程序记录无效。');
 for(const item of packages){
  for(const row of item.files){const destination=inside(root,row.target);mkdirSync(dirname(destination),{recursive:true});if('source' in row)copyFileSync(inside(program.root,row.source),destination);else writeFileSync(destination,row.content);}
  registration.packages[item.id]={programId:program.manifest.id,manifestHash:program.manifestHash,version:item.version,entry:item.entry,files:item.files.map(row=>({path:row.target,hash:hash(readFileSync(inside(root,row.target)))}))};
 }
 atomic(record,registration);
}
/** Status distinguishes framework selection from independently installed extension code. */
export function extensionProgramStatus(program:Program,root:string){
 const packages=readExtensionPackages(program),file=join(root,'extensions/program-packages.json'),registration=existsSync(file)?JSON.parse(readFileSync(file,'utf8')).packages??{}:{};
 const db=new DatabaseSync(join(root,'weava.sqlite'),{readOnly:true});
 try{return db.prepare("SELECT id,data FROM records WHERE scope='extension-installed' ORDER BY id").all().map(row=>{
  const id=String(row.id),item=packages.find(p=>p.id===id),installed=JSON.parse(String(row.data)),current=registration[id];
  const actualHash=(path:string)=>existsSync(inside(root,path))?hash(readFileSync(inside(root,path))):null;
  return {id,installedVersion:installed.version,suppliedVersion:item?.version??null,sourceProgramId:current?.programId??null,updateSourceAvailable:!!item,
   codeUpdateAvailable:item?item.files.some(row=>actualHash(row.target)!==('source' in row?hash(readFileSync(inside(program.root,row.source))):hash(row.content))):null,
   locallyModified:current?current.files.some((row:any)=>actualHash(row.path)!==row.hash):null};
 });}finally{db.close();}
}
