import { requestHost, serveHost } from '../host.ts';
import { configureHostAutostart } from '../host-autostart.ts';
import type { ManagerContext } from './context.ts';
export function registerHostCommands({ cli, home, output, host }: ManagerContext) {
  const hosts = cli.command('host');
  hosts.command('run').option('--no-autostart').action(opts => serveHost(home(), opts.autostart));
  hosts.command('start').action(async () => output(await host()));
  hosts.command('status').action(async () => output(await requestHost(home(), 'status')));
  hosts.command('stop').action(async () => output(await requestHost(home(), 'shutdown')));
  hosts
    .command('autostart')
    .requiredOption('--account <name>')
    .option('--configure')
    .option('--output <file>')
    .action((opts) => output(configureHostAutostart(home(), opts)));
}
