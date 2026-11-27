import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The shared runner owns compilation, isolated sites, ports and retained evidence.
const result=spawnSync(process.execPath,['--import','tsx',fileURLToPath(new URL('./check-http.ts',import.meta.url)),'--backup',...process.argv.slice(2)],{windowsHide:true,stdio:'inherit'});
if(result.error)throw result.error;
process.exitCode=result.status??1;
