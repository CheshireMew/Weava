import { installManager } from '../installation-service.ts';
import type { ManagerContext } from './context.ts';
export function registerInstallationCommands({ cli, home, output }: ManagerContext) {
  cli
    .command('install')
    .requiredOption('--program <path>')
    .option('--sites-root <path>')
    .option('--backup-root <path>')
    .option('--node <path>')
    .action((opts) => output(installManager(home(), opts)));
}
