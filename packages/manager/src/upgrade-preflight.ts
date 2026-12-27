import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { refreshExtensions } from './extension-update.ts';
import { checkWorkspace, onlineWorkspace } from './operations.ts';
import { probeServer } from './probe-server.ts';
import { publicInventory, siteStamp } from './public-inventory.ts';
import { captureSeo, compareSeo, upgradeProbePath, type SeoSnapshot } from './seo-check.ts';
import { atomic, hash, inside, json, programFor } from './state.ts';
import { publicProgramFingerprint, type UpgradeAttempt, type UpgradeContext } from './upgrade-state.ts';
function readCachedPreflight(context: UpgradeContext, originalStamp: string) {
  const { root, options, candidate, buildHash, routingHash, extensionIds, installation, config } = context;
  const preflightFile = join(root, '.weava-preflight.json');
  let cached: any;
  if (options.acceptSeo && existsSync(preflightFile)) {
    try {
      const saved = json<any>(preflightFile);
      if (saved.approval === options.acceptSeo && saved.stamp === originalStamp && saved.target === candidate.manifestHash &&
        saved.buildHash === (buildHash ?? null) && saved.routingHash === routingHash &&
        JSON.stringify(saved.refreshExtensions ?? []) === JSON.stringify(extensionIds)) {
        const work = inside(join(installation.backupRoot, config.id), saved.work), before = json(join(work, 'seo-before.json')), after = json(join(work, 'seo-preflight.json'));
        if (siteStamp(work) === saved.workStamp && hash([before, after, saved.rehearsal]) === saved.outputHash) cached = { ...saved, before, after };
      }
    } catch {/* An unavailable or changed rehearsal is recomputed while the old site stays online. */ }
  }
  return cached;
}
async function captureCandidate(context: UpgradeContext, work: string, input: { inventory: ReturnType<typeof publicInventory>; paths: string[]; discovery?: 'selected'; origin: string; baseline: SeoSnapshot }) {
  const { installation, candidate, config, home, root, id, routes } = context; const { inventory, paths, discovery, origin, baseline } = input;
  const probe = await probeServer(installation.node, candidate, work, config.environment, { WEAVA_INSTALLATION: home, WEAVA_SITE_ID: id, WEAVA_RESOURCE_ROOT: root, WEAVA_SITE_BUILDS_ROOT: join(root, 'site-builds') });
  try { return await captureSeo({ origin: probe.origin, domain: inventory.domain, paths, discovery, redirects: inventory.redirects, dynamicRedirects: inventory.dynamicRedirects, headers: probe.headers, routes: routes.map(route => ({ prefix: route.prefix, origin })), seed: baseline, proxyRobots: baseline.proxyRobots }); }
  finally { await probe.stop(); }
}
function recordPreflight(attempt: UpgradeAttempt, input: { work: string; originalStamp: string; inventory: ReturnType<typeof publicInventory>; after: SeoSnapshot; baseline: SeoSnapshot; rehearsal: any }) {
  const { root, options, candidate, routingHash, buildHash, extensionIds } = attempt.context;
  const { operation } = attempt; const { work, originalStamp, inventory, after, baseline, rehearsal } = input; const preflightFile = join(root, '.weava-preflight.json');
  atomic(join(work, 'seo-preflight.json'), after);
  const report = compareSeo(baseline, after),
    approval = hash(
      JSON.stringify({
        stamp: originalStamp,
        target: candidate.manifestHash,
        buildHash,
        domain: inventory.domain,
        routingHash,
        refreshExtensions: extensionIds,
        differences: report.differences,
      }),
    );
  const reportFile = join(work, 'seo-report.json');
  atomic(reportFile, { ...report, approval, operation, stage: 'preflight' });
  atomic(preflightFile, {
version: 1, work, stamp: originalStamp, target: candidate.manifestHash, buildHash: buildHash ?? null, routingHash, refreshExtensions: extensionIds,
    approval, rehearsal, workStamp: siteStamp(work), outputHash: hash([baseline, after, rehearsal])
});
  if (!report.passed && options.acceptSeo !== approval)
    throw Object.assign(new Error('SEO 对比未通过，尚未停止旧站。报告：' + reportFile), {
      details: { report: reportFile, approval, differences: report.differences.length },
    });
  if (siteStamp(root) !== originalStamp)
    throw new Error('演练期间网站资料发生变化，旧站继续运行，请重新执行检查。');
  return { report, approval, reportFile };
}
export async function prepareUpgrade(attempt: UpgradeAttempt) {
  const { home, root, id, options, installation, config, candidate, prior, routing, routes, buildId, buildHash, extensionIds } = attempt.context;

  const originalStamp = siteStamp(root), preflightFile = join(root, '.weava-preflight.json');
  const cached = readCachedPreflight(attempt.context, originalStamp);
  const prepared: { root: string; stamp: string } = cached ? { root: cached.work, stamp: originalStamp } : await onlineWorkspace(home, root, candidate, buildId, buildHash);
  const work = prepared.root; attempt.work = work;
  if (!cached && extensionIds.length) refreshExtensions(candidate, work, extensionIds);
  if (prepared.stamp !== originalStamp || siteStamp(root) !== originalStamp)
    throw new Error('准备网站副本时资料发生变化，旧站继续运行，请重试。');
  const inventory = publicInventory(root),
    backend = 'http://127.0.0.1:' + config.port,
    origin = installation.sites[id]?.proxyOrigin ?? backend;
  const paths = [
    ...inventory.paths,
    upgradeProbePath(originalStamp, candidate.manifestHash, buildHash),
  ];
  const missingStatic = routes.map(route => route.prefix + upgradeProbePath(originalStamp, candidate.manifestHash, buildHash).slice(1) + '.png');
  paths.push(...missingStatic);
  const priorProgram = programFor(installation, prior.programId, false);
  const unchangedRendering = !options.check && !extensionIds.length && attempt.context.sameBuild &&
    publicProgramFingerprint(priorProgram) === publicProgramFingerprint(candidate);
  const criticalPaths = [...(inventory.criticalPaths ?? inventory.paths), ...inventory.redirects,
  ...Object.keys(inventory.dynamicRedirects), ...paths.filter(path => path.includes('__weava_upgrade_missing_'))];
  const discovery = unchangedRendering ? 'selected' as const : undefined;
  const captureBaseline = async () => {
    if (options.check && !attempt.context.wasRunning) {
      if (routing?.proxyOrigin) throw new Error('网站已停止，无法验证代理。请手动启动网站后再检查代理。');
      const copy = await onlineWorkspace(home, root, priorProgram, prior.siteBuildId, prior.siteBuildHash);
      if (copy.stamp !== originalStamp) throw new Error('准备旧站副本期间资料发生变化。');
      const probe = await probeServer(installation.node, priorProgram, copy.root, config.environment, {
        WEAVA_INSTALLATION: home, WEAVA_SITE_ID: id, WEAVA_RESOURCE_ROOT: root, WEAVA_SITE_BUILDS_ROOT: join(root, 'site-builds'),
      });
      try {
        return await captureSeo({ origin: probe.origin, headers: probe.headers, domain: inventory.domain, paths,
          redirects: inventory.redirects, dynamicRedirects: inventory.dynamicRedirects });
      } finally { await probe.stop(); }
    }
    return captureSeo({
    origin,
    freshRobots: !!routing?.proxyOrigin,
    backendOrigin: installation.sites[id]?.proxyOrigin ? backend : undefined,
    routes: routes.map(route => ({ prefix: route.prefix, origin })),
    domain: inventory.domain,
    paths: unchangedRendering ? criticalPaths : paths,
    discovery,
    redirects: inventory.redirects,
    dynamicRedirects: inventory.dynamicRedirects,
  });
  };
  const baseline: SeoSnapshot = cached?.before ?? await captureBaseline();
  atomic(join(work, 'seo-before.json'), baseline);
  if (siteStamp(root) !== originalStamp)
    throw new Error('采集公开页面时网站资料发生变化，旧站继续运行，请重试。');
  const rehearsal = cached?.rehearsal ?? await checkWorkspace(home, root, work, candidate);
  const after: SeoSnapshot = cached?.after ?? await captureCandidate(attempt.context, work, { inventory, paths: unchangedRendering ? criticalPaths : paths, discovery, origin, baseline });
  attempt.context.assertRouting();
  const { report, approval, reportFile } = recordPreflight(attempt, { work, originalStamp, inventory, after, baseline, rehearsal });

  return { work, originalStamp, inventory, origin, criticalPaths, baseline, after, rehearsal, report, approval, reportFile, cached: !!cached, unchangedRendering };
}
export type UpgradePreparation = Awaited<ReturnType<typeof prepareUpgrade>>;
