import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
export const architectureTests=[
  'query-rules','runtime-common','cli-commands','manager-commands','api-contracts','managed-jobs','windows-entrypoints',
  'architecture-boundaries','architecture-repairs','architecture-audit-fixes','admin-cache-invalidation','admin-query-cache','admin-error-recovery','admin-navigation-performance',
  'notes-ui','draft-repository','local-drafts','entry-autosave','edit-session','settings-application','seo-upgrade','job-runner','core','shared-runtime','revisions','managed-recovery','comments-edit-session','publication-scheduler','media-manager',
  'temporary-lifecycle','upgrade-activation','upload-identity','functional-completion','functional-storage','public-locale',
  'module-boundaries','backup-consistency','public-runtime','task-service','media-groups','extension-lifecycle','drag-upload-ui','media-picker-workflow','publication-dialog','entry-options-ui',
  'start-message','theme-isolation','site-theme-workflow','library','library-repair','imported-seo','video-sitemap','remote-media-response','extension-update','program-assets','reader-experience','owner-navigation','article-interactions',
].map(name=>'tests/'+name+'.test.'+(['admin-query-cache','admin-error-recovery','admin-navigation-performance','notes-ui','entry-autosave','comments-edit-session','media-manager','drag-upload-ui','media-picker-workflow','publication-dialog','entry-options-ui'].includes(name)?'tsx':'ts'));
async function run(args:string[]){await new Promise<void>((resolve,reject)=>{const child=spawn(process.execPath,args,{cwd:process.cwd(),windowsHide:true,stdio:'inherit',env:{...process.env,ASTRO_TELEMETRY_DISABLED:'1'}});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(new Error('验证失败，退出码：'+code)));});}
if(!process.argv.includes('--unit'))await run(['--import','tsx',resolve('scripts/check.ts')]);
await run([resolve('node_modules/vitest/vitest.mjs'),'run',...(process.argv.includes('--unit')?architectureTests:['--exclude','tests/http-lifecycle.test.ts','--exclude','tests/recovery-boundaries.test.ts'])]);
if(!process.argv.includes('--unit'))await run(['--import','tsx',resolve('scripts/check-http.ts')]);
