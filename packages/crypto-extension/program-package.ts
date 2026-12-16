import {readdirSync,cpSync,copyFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import type {ExtensionPackage} from '../runtime-common/src/extension-packages.ts';
import {CRYPTO_VERSION} from './src/version.ts';
/** Installed editable sources retain their shared helper without depending on the framework tree. */
export function copyCryptoSource(source:string,destination:string){
 cpSync(source,destination,{recursive:true});
 const shared=join(source,'shared-html.ts');
 copyFileSync(existsSync(shared)?shared:new URL('../runtime-common/src/html.ts',import.meta.url),join(destination,'shared-html.ts'));
 writeFileSync(join(destination,'html.ts'),"export { escapeHtml as escape } from './shared-html.ts';\n");
}
/** Provider-owned installation map; account data and source snapshots stay in the site. */
export function cryptoProgramPackage(program:string):ExtensionPackage{
 const base='runtime/crypto-assets';
 return {id:'crypto-blacknico',version:CRYPTO_VERSION,entry:'extensions/index.mjs',files:[
  ...readdirSync(join(program,base)).filter(n=>/\.(ts|js)$/.test(n)).map(n=>({source:base+'/'+n,target:'extensions/crypto-src/'+n})),
  {source:'runtime/crypto-extension.mjs',target:'extensions/index.mjs'},
  {source:base+'/browser.js',target:'extensions/templates/crypto-business.js'},
  {source:base+'/announcements.js',target:'extensions/templates/announcements.js'},
  {source:base+'/equities.css',target:'extensions/templates/equities.css'},
  {content:"export { default } from './crypto-src/index.ts';\n",target:'extensions/index.ts'},
 ]};
}
