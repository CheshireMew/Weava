import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { requestHost } from './host.ts';
import { adoptSite } from './operations.ts';
import { maintenance, maintenanceProbeHeaders, prepareProxy, saveRobots } from './proxy.ts';
import { siteStamp } from './public-inventory.ts';
import { activationSnapshot, captureSeo, compareSeo } from './seo-check.ts';
import { checkService } from './service-check.ts';
import { atomic, json } from './state.ts';
import type { UpgradePreparation } from './upgrade-preflight.ts';
import { verifyActivatedProxy, verifyMaintenance } from './upgrade-service.ts';
import type { UpgradeAttempt } from './upgrade-state.ts';
export async function enterUpgradeMaintenance(attempt: UpgradeAttempt, preparation: UpgradePreparation) {
  const { home, id, installation, config, prior, routes, assertRouting, preparationFile, wasRunning } = attempt.context;
  const { operation } = attempt;
  const { work, originalStamp, inventory, origin, baseline, reportFile } = preparation;
  assertRouting();
  prepareProxy(home, id, config.port, routes);
  const proxyProbe = maintenanceProbeHeaders(home, id);
  saveRobots(home, id, baseline.robots.status, baseline.robots.text);
  atomic(preparationFile, {
    version: 1,
    operation,
    id, status: 'maintenance',
    work,
    stamp: originalStamp,
    prior,
    wasRunning, launch: attempt.context.launch,
    report: reportFile,
  });
  attempt.phase = 'maintenance';
  maintenance(home, id, true, operation);
  attempt.marked = true;
  attempt.maintenanceStarted = Date.now();
  if (installation.sites[id]?.proxyOrigin)
    await verifyMaintenance(origin, inventory.domain, baseline, proxyProbe);
  await requestHost(home, 'stop', { id });
  attempt.phase = 'stopped';
  atomic(preparationFile, {
    version: 1,
    operation,
    id, status: 'stopped',
    work,
    stamp: originalStamp,
    prior,
    wasRunning, launch: attempt.context.launch,
  });
  return proxyProbe;
}
export async function migrateUpgrade(attempt: UpgradeAttempt, preparation: UpgradePreparation) {
  const { home, root, id, candidate, buildId, extensionIds } = attempt.context;
  const { operation } = attempt;
  const { work, originalStamp, rehearsal } = preparation;
  attempt.result = await adoptSite(home, root, id, candidate.manifest.id, buildId, {
    stamp: originalStamp,
    rehearsal,
    work,
    operation,
    refreshExtensions: extensionIds,
  });
  attempt.phase = 'migrated';
}
export async function validateUpgrade(attempt: UpgradeAttempt, preparation: UpgradePreparation, proxyProbe: Record<string, string>) {
  const { home, root, id, routing, routes, assertRouting } = attempt.context;
  const { operation } = attempt;
  const { work, inventory, origin, criticalPaths, after } = preparation;
  const token = randomBytes(32).toString('hex');
  await requestHost(home, 'start', { id, ...attempt.context.launch, validation: true, probeToken: token });
  await requestHost(home, 'initialize', { id });
  const expected = activationSnapshot(after, criticalPaths, routes.map(route => route.prefix));
  const actualStamp = siteStamp(root),
    actual = await captureSeo({
      origin,
      freshRobots: !!routing?.proxyOrigin,
      routes: routes.map(route => ({ prefix: route.prefix, origin })),
      domain: inventory.domain,
      paths: Object.keys(expected.pages),
      redirects: inventory.redirects,
      dynamicRedirects: inventory.dynamicRedirects,
      headers: { 'x-weava-upgrade-probe': token, ...(routing?.proxyOrigin ? proxyProbe : {}) },
      seed: expected,
      discovery: 'selected',
    });
  atomic(join(work, 'seo-after.json'), actual);
  const final = compareSeo(expected, actual);
  atomic(join(work, 'seo-final-report.json'), { ...final, operation, stage: routing?.proxyOrigin ? 'public-proxy' : 'actual-service', origin });
  if (!final.passed)
    throw new Error(
      '实际网站的 SEO 输出与已演练结果不同，正在恢复。报告：' +
      join(work, 'seo-final-report.json'),
    );
  if (siteStamp(root) !== actualStamp)
    throw new Error('升级检查期间出现意外数据写入，正在恢复。');
  assertRouting();
  await checkService(root, { agent: 'WeavaUpgradeCheck' });
  attempt.phase = 'validating'; return { final, actual };
}
export async function activateUpgrade(attempt: UpgradeAttempt, preparation: UpgradePreparation, validation: Awaited<ReturnType<typeof validateUpgrade>>) {
  const { home, id, installation, routing, journalFile, preparationFile } = attempt.context;
  const { operation } = attempt;
  const { work, inventory, origin, baseline, after, report, approval, reportFile, cached, unchangedRendering } = preparation;
  const { final, actual } = validation;
  attempt.context.assertRouting();
  // Persist the irreversible boundary before sending an activation whose reply may be lost.
  atomic(journalFile, {
    ...json<any>(journalFile),
    status: 'activating',
    writesEnabled: true, launch: attempt.context.launch,
    activationProbe: { origin, domain: inventory.domain, status: baseline.pages['/']?.status },
  });
  attempt.phase = 'activating';
  await requestHost(home, 'activate', { id });
  const journal = json(journalFile);
  atomic(journalFile, {
    ...journal,
    status: 'complete',
    seo: {
      report: join(work, 'seo-final-report.json'),
      approval: report.passed ? null : approval,
    },
    completedAt: new Date().toISOString(),
  });
  maintenance(home, id, false, operation);
  attempt.marked = false;
  await verifyActivatedProxy(routing?.proxyOrigin ? origin : undefined, { domain: inventory.domain, status: baseline.pages['/']?.status });
  const timings = {
    preparationMs: attempt.maintenanceStarted - attempt.started,
    maintenanceMs: Date.now() - attempt.maintenanceStarted,
  };
  atomic(preparationFile, { version: 1, operation, status: 'complete', work, timings, launch: attempt.context.launch });
  attempt.phase = 'complete';
  return {
    ...attempt.result!,
    verified: true,
    seo: {
      ...final, accepted: !report.passed, preflight: reportFile, report: join(work, 'seo-final-report.json'),
      scope: unchangedRendering ? 'unchanged-rendering' : 'full-output', preflightPages: Object.keys(after.pages).length, activationPages: Object.keys(actual.pages).length
    },
    proxyVerified: !!installation.sites[id]?.proxyOrigin,
    reusedPreflight: !!cached,
    timings,
  };
}
