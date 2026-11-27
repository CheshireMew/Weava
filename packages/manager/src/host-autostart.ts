import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadInstallation } from './state.ts';

export function configureHostAutostart(
  home: string,
  opts: { account: string; output?: string; configure?: boolean },
) {
  const install = loadInstallation(home),
    name = 'Weava-' + install.id;
  const script =
    "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $ErrorActionPreference=\'Stop\'; $action=New-ScheduledTaskAction -Execute " +
    ps(install.node) +
    ' -Argument ' +
    ps('"' + join(home, 'manager/manager.mjs') + '" --installation "' + home + '" host run') +
    '; $trigger=New-ScheduledTaskTrigger -AtStartup; $principal=New-ScheduledTaskPrincipal -UserId ' +
    ps(opts.account) +
    ' -LogonType S4U -RunLevel Limited; $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew; Register-ScheduledTask -TaskName ' +
    ps(name) +
    ' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null; Get-ScheduledTask -TaskName ' +
    ps(name) +
    ' | Select-Object TaskName,State | ConvertTo-Json -Compress';
  if (opts.output) writeFileSync(resolve(opts.output), script + '\n');
  if (!opts.configure)
    return {
      name,
      account: opts.account,
      script,
      message: '使用 --configure 创建开机任务；需要有权为该普通账户登记任务。',
    };
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    encoding: 'utf8',
  });
  if (r.status) throw new Error(r.stderr);
  return { configured: true, task: JSON.parse(r.stdout) };
}
function ps(s: string) {
  return "'" + s.replaceAll("'", "''") + "'";
}
