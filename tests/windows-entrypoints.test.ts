import { expect,it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join,resolve } from 'node:path';

const host=join(process.env.SystemRoot??'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
const output=process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests';
function powershell(code:string,env:NodeJS.ProcessEnv=process.env){
  return spawnSync(host,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from("[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);"+code,'utf16le').toString('base64')],{env,encoding:'utf8',windowsHide:true,timeout:20000});
}
const literal=(value:string)=>"'"+value.replaceAll("'","''")+"'";
it.skipIf(process.platform!=='win32')('parses every Windows entrypoint as UTF-8 in Windows PowerShell 5.1',()=>{
  const paths=readdirSync('scripts').filter(name=>name.endsWith('.ps1')).map(name=>resolve('scripts',name));
  expect(paths.length).toBeGreaterThan(0);
  const result=powershell(`$rows=foreach($path in @(${paths.map(literal).join(',')})){$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($path,[ref]$t,[ref]$e);[pscustomobject]@{path=$path;errors=$e.Count;unicode=($ast.Extent.Text -ceq [IO.File]::ReadAllText($path,[Text.Encoding]::UTF8))}};$rows|ConvertTo-Json -Compress`);
  expect(result.status,result.stderr).toBe(0);
  for(const row of JSON.parse(result.stdout)){expect(row.errors,row.path).toBe(0);expect(row.unicode,row.path).toBe(true);}
});
it.skipIf(process.platform!=='win32')('executes the documented CLI and preserves setup/server controlled failures',()=>{
  const run=powershell(`& ${literal(resolve('scripts/run.ps1'))} --site ${literal(join(output,'windows-cli'))} --version;exit $LASTEXITCODE`,{...process.env,WEAVA_NODE:process.execPath,WEAVA_INSTALLATION:''});
  expect(run.status,run.stderr).toBe(0);expect(run.stdout).toContain('0.2.0');
  const setup=powershell(`& ${literal(resolve('scripts/setup.ps1'))}`,{...process.env,WEAVA_NODE:join(output,'missing-node.exe')});
  expect(setup.status).not.toBe(0);expect(setup.stderr).toContain('请先准备 Node 24');
  const server=powershell(`& ${literal(resolve('scripts/server.ps1'))} -Site unused -BackupRoot unused -PublicOrigin http://example.com/`);
  expect(server.status).not.toBe(0);expect(server.stderr).toContain('PublicOrigin');expect(server.stderr).toContain('HTTPS');
},30000);
