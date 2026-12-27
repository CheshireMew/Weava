import { Command } from 'commander';
import { managerContext } from './commands/context.ts';
import { registerInstallationCommands } from './commands/installation.ts';
import { registerProgramCommands } from './commands/program.ts';
import { registerSiteCommands } from './commands/site.ts';
import { registerHostCommands } from './commands/host.ts';
import { delegateSiteCommand } from './cli-delegation.ts';

const cli = new Command()
  .name('weava')
  .version('0.2.0')
  .option('--installation <path>')
  .option('--site <id-or-path>')
  .option('--url <origin>')
  .option('--human');
const context = managerContext(cli);
registerInstallationCommands(context);
registerProgramCommands(context);
registerSiteCommands(context);
registerHostCommands(context);
async function main() {
  if (!delegateSiteCommand(process.argv.slice(2))) await cli.parseAsync();
}
main().catch((error) => {
  console.error(
    cli.opts().human
      ? '操作失败：' + error.message
      : JSON.stringify({
          error: error.message,
          ...(error.details ? { details: error.details } : {}),
        }),
  );
  process.exitCode = 1;
});
