import { randomBytes, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installationSchema } from '../../contracts/src/installation.ts';
import { loadInstallation, saveInstallation, updateInstallation, verify } from './state.ts';

export function installManager(
  home: string,
  opts: {
    program: string;
    sitesRoot?: string;
    backupRoot?: string;
    node?: string;
  },
) {
  const root = home,
    p = verify(opts.program);
  mkdirSync(join(root, 'manager'), { recursive: true });
  const existing = existsSync(join(root, 'installation.json'))
    ? loadInstallation(root)
    : installationSchema.parse({
        version: 1,
        id: randomUUID(),
        node: resolve(opts.node ?? process.execPath),
        sitesRoot: resolve(opts.sitesRoot ?? join(root, 'sites')),
        backupRoot: resolve(opts.backupRoot ?? join(root, 'backups')),
        programs: {},
        sites: {},
      });
  if (!existsSync(join(root, 'installation.json'))) saveInstallation(root, existing);
  updateInstallation(root, (value) => {
    value.programs[p.manifest.id] = {
      root: p.root,
      manifestHash: p.manifestHash,
      dependencyStamp: p.dependencyStamp,
    };
    value.defaultProgramId = p.manifest.id;
  });
  const destination = join(root, 'manager/manager.mjs');
  if (resolve(process.argv[1]) !== resolve(destination))
    copyFileSync(
      process.argv[1].endsWith('.mjs') ? process.argv[1] : join(p.root, 'runtime/manager.mjs'),
      destination,
    );
  if (!existsSync(join(root, 'control-token')))
    writeFileSync(join(root, 'control-token'), randomBytes(32).toString('hex'), {
      flag: 'wx',
      mode: 0o600,
    });
  writeFileSync(
    join(root, 'weava.cmd'),
    '@echo off\r\nsetlocal\r\n"' +
      existing.node.replaceAll('%', '%%') +
      '" "%~dp0manager\\manager.mjs" --installation "%~dp0." %*\r\nexit /b %ERRORLEVEL%\r\n',
  );
  return { installed: true, root, programId: p.manifest.id };
}
