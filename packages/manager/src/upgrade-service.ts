import { requestHost } from './host.ts';
import { restoreCheckpoint, withLease } from './operations.ts';
import { freshRobotsPath, type SeoSnapshot } from './seo-check.ts';
import { checkService } from './service-check.ts';
import { atomic, json, type Program } from './state.ts';
export async function verifyMaintenance(origin: string, domain: string, baseline: SeoSnapshot, probe: Record<string, string>) {
  const headers = { Host: new URL(domain).host, 'User-Agent': 'WeavaUpgradeCheck' };
  const r = await fetch(origin + '/', { headers, signal: AbortSignal.timeout(10000) });
  await r.body?.cancel();
  if (
    r.status !== 503 ||
    !/^\d+$/.test(r.headers.get('retry-after') ?? '') ||
    !r.headers.get('cache-control')?.includes('no-store') ||
    r.headers.get('x-robots-tag')?.includes('noindex')
  )
    throw new Error(
      '反向代理未正确接入维护配置，旧站仍保持运行；请先应用 site deployment-info 输出的 include。',
    );
  const robots = await fetch(origin + freshRobotsPath(), {
    headers,
    signal: AbortSignal.timeout(10000),
  }),
    text = await robots.text();
  if (
    robots.status !== baseline.robots.status ||
    (robots.status === 200 && text !== baseline.robots.text)
  )
    throw new Error('维护期间 robots.txt 未保留原规则，已取消切换。');
  const accessible = await fetch(origin + '/', { headers: { ...headers, ...probe }, signal: AbortSignal.timeout(10000) });
  await accessible.body?.cancel();
  if (accessible.status !== baseline.pages['/']?.status) throw new Error('反向代理未加载预检通道，请应用新版 site deployment-info 配置并重载代理；旧站未停止。');
}
export async function verifyActivatedProxy(origin: string | undefined, probe: { domain?: string; status?: number }) {
  if (!origin) return;
  const response = await fetch(origin + '/', { headers: probe.domain ? { Host: new URL(probe.domain).host } : undefined, signal: AbortSignal.timeout(15000) });
  await response.body?.cancel();
  if (response.status !== (probe.status ?? 200)) throw new Error('反向代理恢复访问后检查失败。');
}
export async function restoreUpgradeData(home: string, root: string, program: Program, point: string, journalFile: string, error?: unknown) {
  await withLease(home, root, program, async () => {
    // Persist the decision before moving the first file. A restarted recovery
    // must never activate partially replaced data, even after --restore-data.
    atomic(journalFile, {...json<any>(journalFile),status:'restoring'});
    restoreCheckpoint(point, root);
    atomic(journalFile, { ...json<any>(journalFile), status: 'rolled-back', ...(error !== undefined ? { error: String(error) } : {}) });
  });
}
export async function startCheckedSite(home: string, root: string, id: string, validation = false, launch?: {port:number; server?: import('./host.ts').ServerOptions}) {
  await requestHost(home, 'start', { id, ...launch, ...(validation ? { validation: true } : {}) });
  await checkService(root, { agent: 'WeavaUpgradeCheck' });
}
