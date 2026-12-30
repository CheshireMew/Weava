import { resolve, join } from 'node:path';
import { repairProgramLinks } from '../relink.ts';
import { loadInstallation, programFor, rememberVerification, updateInstallation, verify } from '../state.ts';
import type { ManagerContext } from './context.ts';
export function registerProgramCommands({ cli, home, output }: ManagerContext) {
  const programs = cli.command('program');
  programs
    .command('add')
    .requiredOption('--from <path>')
    .option('--default')
    .option('--repair-links')
    .action((opts) => {
      if (opts.repairLinks)
        repairProgramLinks(resolve(opts.from), join(home(), 'checks/link-repairs'));
      const p = verify(opts.from, true);
      updateInstallation(home(), (i) => {
        i.programs[p.manifest.id] = {
          root: p.root,
          manifestHash: p.manifestHash,
          dependencyStamp: p.dependencyStamp,
        };
        if (opts.default) i.defaultProgramId = p.manifest.id;
      });
      output({ id: p.manifest.id, root: p.root, reused: true });
    });
  programs.command('list').action(() => output(loadInstallation(home()).programs));
  programs.command('verify [id]').action((id) => {
    const p = programFor(loadInstallation(home()), id, 'full');
    rememberVerification(home(), p);
    output({ id: p.manifest.id, verified: true });
  });
}
