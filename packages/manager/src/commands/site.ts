import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateFeatures } from '../../../contracts/src/installation.ts';
import { createSite, run } from '../operations.ts';
import { requestHost } from '../host.ts';
import {
  deployment,
  descriptor,
  inspect,
  loadInstallation,
  programFor,
  updateInstallation,
} from '../state.ts';
import { extensionProgramStatus } from '../extension-update.ts';
import { changeSiteFeatures, recoverSite } from '../site-service.ts';
import { configureDeployment } from '../deployment-service.ts';
import type { ManagerContext } from './context.ts';
export function registerSiteCommands({
  cli,
  home,
  output,
  pick,
  start,
  transition,
  host,
}: ManagerContext) {
  const sites = cli.command('site');
  sites
    .command('create <id>')
    .option('--path <path>')
    .option('--port <number>', '端口', '4322')
    .option('--template <name>', 'blog/company/portfolio/documentation/resource/blank/demo', 'blog')
    .option('--theme <name>', 'weava/newsletter/library', 'weava')
    .option('--program <id>')
    .option('--domain <url>')
    .action(async (id, opts) =>
      output(await createSite(home(), id, { ...opts, port: Number(opts.port) })),
    );
  sites
    .command('adopt [id]')
    .requiredOption('--path <path>')
    .option('--program <id>')
    .action(async (id, opts) => output(await transition(id, opts.program, opts.path)));
  sites
    .command('update [id]')
    .requiredOption('--to <program-id>')
    .option('--build <id>')
    .option('--sites <ids>')
    .option('--check', '只演练和比较 SEO，保留网站原运行状态')
    .option('--accept-seo <fingerprint>', '接受已核对的精确 SEO 差异')
    .option('--refresh-crypto', '同时更新站点的 Crypto 业务扩展及其可编辑源码')
    .option(
      '--refresh-extension <ids>',
      '同时更新指定扩展代码，多个编号用逗号分隔',
      (value: string) => {
        const ids = value.split(',').map((id) => id.trim());
        if (ids.some((id) => !/^[a-z][a-z0-9-]*$/.test(id))) throw Error('扩展编号无效。');
        return ids;
      },
    )
    .action(async (id, opts) => {
      if (id && opts.sites) throw new Error('网站编号和 --sites 不能同时使用。');
      if (opts.sites && opts.acceptSeo) throw new Error('SEO 差异确认必须逐站执行。');
      const ids = opts.sites ? opts.sites.split(',') : [id ?? cli.opts().site ?? 'demo'];
      const results = [];
      for (const name of ids)
        results.push(
          await transition(name, opts.to, undefined, opts.build, {
            check: opts.check,
            acceptSeo: opts.acceptSeo,
            refreshExtensions: [
              ...new Set([
                ...(opts.refreshExtension ?? []),
                ...(opts.refreshCrypto ? ['crypto-blacknico'] : []),
              ]),
            ],
          }),
        );
      output(results.length === 1 ? results[0] : results);
    });
  sites.command('list').action(() => output(loadInstallation(home()).sites));
  for (const action of ['status', 'inspect'])
    sites.command(action + ' [id]').action(async (id) => {
      const s = pick(id, false),
        d = deployment(s.root);
      let runtime: any = null;
      try {
        runtime =
          (await requestHost(home(), 'status')).sites.find((r: any) => r.id === s.id) ?? null;
      } catch {}
      output({
        id: s.id,
        root: s.root,
        configuration: descriptor(s.root),
        deployment: d,
        database: inspect(s.root),
        extensions: extensionProgramStatus(s.p, s.root),
        runtime,
      });
    });
  sites
    .command('start [id]')
    .option('--foreground')
    .option('--port <number>')
    .option('--autostart')
    .action(async (id, opts) => {
      if (opts.autostart) {
        const s = pick(id, false);
        updateInstallation(home(), (i) => {
          i.sites[s.id].autostart = true;
        });
      }
      await start(id, !!opts.foreground, opts.port ? Number(opts.port) : undefined);
    });
  sites
    .command('stop [id]')
    .option('--timeout <seconds>', '等待任务完成的时间', '300')
    .action(async (id, opts) => {
      const s = pick(id, false);
      output(
        await requestHost(home(), 'stop', {
          id: s.id,
          timeoutMs: Number(opts.timeout) * 1000,
        }),
      );
    });
  sites.command('restart [id]').action(async (id) => {
    const s = pick(id, false);
    await host();
    output(await requestHost(home(), 'restart', { id: s.id }));
  });
  sites
    .command('recover [id]')
    .option('--restore-data')
    .action(async (id, opts) => {
      output(await recoverSite(home(), id ?? cli.opts().site, !!opts.restoreData));
    });
  sites
    .command('build [id]')
    .option('--program <id>')
    .option('--apply')
    .action(async (id, opts) => {
      const s = pick(id),
        p = opts.program ? programFor(s.install, opts.program) : s.p;
      const result = await run(p, s.install.node, 'site-build.mjs', [s.root, p.root]);
      if (opts.apply)
        output({
          ...result,
          applied: await transition(s.id, p.manifest.id, undefined, result.id),
        });
      else output({ ...result, applied: false, programId: p.manifest.id });
    });
  sites
    .command('features [id]')
    .option('--set <list>')
    .action(async (id, opts) => {
      const s = pick(id, opts.set !== undefined);
      if (opts.set === undefined) return output({ features: descriptor(s.root).features });
      const features = validateFeatures(opts.set ? opts.set.split(',') : []);
      output(await changeSiteFeatures(home(), s, features));
    });
  sites.command('logs [id]').action((id) => {
    const s = pick(id, false),
      file = join(home(), 'logs', s.id + '.log');
    process.stdout.write(existsSync(file) ? readFileSync(file).subarray(-20000) : '');
  });
  sites
    .command('deployment-info [id]')
    .option('--proxy-origin <url>', '登记现有代理入口，升级时实际验证维护响应')
    .option('--static-route <prefix=directory...>', '登记由反向代理提供的静态目录映射')
    .option('--clear-static-routes', '清空静态目录映射')
    .action((id, opts) => {
      output(configureDeployment(home(), pick(id, false), opts));
    });
  cli
    .command('start')
    .option('--port <port>')
    .action((opts) => start(cli.opts().site, true, opts.port ? Number(opts.port) : undefined));
}
