import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installationRoot, loadInstallation, programFor, selected, siteRoot } from './state.ts';

export function delegateSiteCommand(argv: string[]) {
  const commands = ['install', 'program', 'site', 'host', 'start'];
  let first: string | undefined,
    index = -1;
  for (let i = 0; i < argv.length; i++) {
    if (['--installation', '--site', '--url'].includes(argv[i])) {
      i++;
      continue;
    }
    if (!argv[i].startsWith('-')) {
      first = argv[i];
      index = i;
      break;
    }
  }
  if (first && !commands.includes(first)) {
    const siteIndex = argv.indexOf('--site'),
      installIndex = argv.indexOf('--installation');
    const install = loadInstallation(
        installationRoot(installIndex >= 0 ? argv[installIndex + 1] : undefined),
      ),
      selector = siteIndex >= 0 ? argv[siteIndex + 1] : 'demo',
      offline = first === 'backup' && ['verify', 'restore', 'recover'].includes(argv[index + 1]),
      root = offline
        ? (install.sites[selector]?.root ??
          (siteIndex >= 0 ? resolve(selector) : join(install.sitesRoot, selector)))
        : siteRoot(install, selector),
      p =
        offline && !existsSync(join(root, 'program.json'))
          ? programFor(install)
          : selected(install, root);
    const args = argv.filter(
      (_, i) => (i !== installIndex && i !== installIndex + 1) || installIndex < 0,
    );
    if (first === 'backup') {
      for (const option of ['--path', '--backup-root']) {
        const pos = args.indexOf(option);
        if (pos >= 0 && args[pos + 1]) args[pos + 1] = resolve(args[pos + 1]);
      }
    }
    if (siteIndex >= 0) {
      const i = args.indexOf('--site');
      args[i + 1] = root;
    } else args.unshift('--site', root);
    const child = spawn(install.node, [join(p.root, 'runtime/weava.mjs'), ...args], {
      cwd: p.root,
      windowsHide: true,
      stdio: 'inherit',
      env: {
        ...process.env,
        WEAVA_DELEGATED: '1',
        WEAVA_BACKUP_ROOT: process.env.WEAVA_BACKUP_ROOT || install.backupRoot,
        WEAVA_INSTALLATION: installationRoot(
          installIndex >= 0 ? argv[installIndex + 1] : undefined,
        ),
        WEAVA_PROGRAM_ROOT: p.root,
        WEAVA_FRAMEWORK: p.root,
        WEAVA_DATABASE_MODE: 'open',
      },
    });
    child.once('exit', (code) => (process.exitCode = code ?? 1));
    return true;
  }
  return false;
}
