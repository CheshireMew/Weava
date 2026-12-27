import type { Command } from 'commander';
import { descriptor, installationRoot } from '../state.ts';
import { ensureManager, pickSite, startSite } from '../site-service.ts';
import { transitionSite } from '../site-transition.ts';
import type { UpgradeOptions } from '../upgrade.ts';
import { startMessage } from '../start-message.ts';

export function managerContext(cli: Command) {
  const home = () => installationRoot(cli.opts().installation);
  const output = (value: unknown) =>
    console.log(JSON.stringify(value, null, cli.opts().human ? 2 : 0));
  const pick = (id?: string, verifyFiles = true) =>
    pickSite(home(), id ?? cli.opts().site ?? 'demo', verifyFiles);
  const start = (id?: string, foreground = false, port?: number) => {
    const site = pick(id, false);
    const origin = cli.opts().url;
    const server = origin
      ? {
          origin: new URL(origin).origin,
          backupRoot: process.env.WEAVA_BACKUP_ROOT ?? site.install.backupRoot,
        }
      : undefined;
    return startSite(
      home(),
      site,
      foreground,
      port,
      (result) => {
        if (cli.opts().human)
          console.log(
            startMessage(site.root, site.id, result.port ?? descriptor(site.root).port, foreground),
          );
        else output(result);
      },
      server,
    );
  };
  const transition = (
    id?: string,
    program?: string,
    path?: string,
    build?: string,
    options: UpgradeOptions = {},
  ) => transitionSite(home(), id, program, path, build, options, cli.opts().site);
  return {
    cli,
    home,
    output,
    pick,
    start,
    transition,
    host: () => ensureManager(home()),
  };
}
export type ManagerContext = ReturnType<typeof managerContext>;
