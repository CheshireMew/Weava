import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { strict as assert } from 'node:assert';
import { Site, Analytics, verifyProgram } from '@weava/core';
import { entrySchema } from '@weava/contracts';
import { seedDemo } from '../packages/core/src/demo.ts';

const program = process.env.WEAVA_TEST_PROGRAM
  ? verifyProgram(resolve(process.env.WEAVA_TEST_PROGRAM)).root : null;
const output = resolve(process.env.WEAVA_TEST_OUTPUT || 'D:/Tools/cache/weava', 'analytics-browser-' + Date.now()),
  root = join(output, 'site');
mkdirSync(root, { recursive: true });
const password = crypto.randomUUID();
const server = createServer();
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const port = (server.address() as any).port;
await new Promise<void>((r) => server.close(() => r()));
const url = 'http://127.0.0.1:' + port;
const site = new Site(root);
site.setOwner(password);
const settings = site.settings();
site.saveSettings({ ...settings.value, domain: url }, settings.revision);
mkdirSync(join(root, 'media'), { recursive: true });
writeFileSync(
  join(root, 'media', 'demo-landscape.svg'),
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 700"><path fill="#e7eee1" d="M0 0h1200v700H0z"/></svg>',
);
seedDemo(site);
site.saveEntry(
  entrySchema.parse({
    id: 'private-check',
    kind: 'page',
    title: '私密验证',
    path: '/private-check/',
    visibility: 'private',
    status: 'published',
  }),
  null,
);
site.publish();
const release = site.visibleRelease()!,
  paths = release.entries.filter((e) => e.visibility !== 'private').map((e) => e.path),
  token = site.cliToken();
site.close();
const analytics = new Analytics(root);
const checks: Record<string, any> = {};
const chrome =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const iphone =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const android =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36';
try {
  const cachedGeo = 'D:/Tools/cache/weava/analytics-assets/geoip-country.mmdb';
  if (existsSync(cachedGeo)) {
    mkdirSync(join(root, 'analytics'), { recursive: true });
    copyFileSync(cachedGeo, analytics.geo.file);
  }
  await analytics.geo.update(false);
  mkdirSync(join(cachedGeo, '..'), { recursive: true });
  copyFileSync(analytics.geo.file, cachedGeo);
  checks.geo = analytics.geo.status();
  assert(checks.geo.available);
  checks.geoIpCountry = analytics.geo.country('8.8.8.8');
  assert.match(checks.geoIpCountry, /^[A-Z]{2}$/);
  assert.match(analytics.geo.country('2001:4860:4860::8888'), /^[A-Z]{2}$/);
  assert.equal(analytics.geo.country('127.0.0.1'), '');
  const originalGeo = readFileSync(analytics.geo.file),
    originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('temporary unavailable', { status: 503 });
    // A current monthly database intentionally skips an ordinary update.
    await assert.rejects(analytics.geo.update(true), /503/);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(readFileSync(analytics.geo.file), originalGeo);
  assert.equal(analytics.geo.country('8.8.8.8'), checks.geoIpCountry);
  assert(analytics.geo.status().available);
  assert.match(analytics.geo.status().error || '', /503/);
  checks.geoFailureKeepsCurrent = true;
  const ips = ['8.8.8.8', '1.1.1.1', '114.114.114.114', '77.88.8.8', '168.95.1.1', '80.80.80.80'];
  const refs = [
    'https://www.google.com/',
    'https://cn.bing.com/',
    'https://chatgpt.com/',
    'https://t.co/link',
    '',
    'https://claude.ai/',
  ];
  for (let day = 0; day < 30; day++)
    for (let index = 0; index < 6 + (day % 5); index++) {
      const visitor = 'sample-visitor-' + index,
        session = 'sample-session-' + day + '-' + index;
      const actualTs = new Date(Date.now() - day * 86400000 - index * 60000 - 600000).toISOString();
      // One request per visit, as in the browser. Keep the normal collection limits enabled.
      const events = Array.from({ length: 1 + (index % 3) }, (_, p) => ({
        id: crypto.randomUUID(),
        kind: 'view',
        ts: new Date().toISOString(),
        visitor,
        session,
        path: paths[(index + p) % paths.length],
        referrer: p ? url + paths[index % paths.length] : refs[index % refs.length],
        campaign: index % 5 === 0 ? { source: 'weekly', medium: 'email', campaign: 'autumn' } : {},
      }));
      const result = analytics.collect(events, [chrome, iphone, android][index % 3],
        new Set(paths), { ip: ips[index % ips.length], origin: url });
      assert.equal(result.accepted, events.length);
      for (const [p, {id}] of events.entries()) {
        analytics.raw
          .prepare('UPDATE events SET ts=? WHERE id=?')
          .run(new Date(Date.parse(actualTs) + p * 45000).toISOString(), id);
        analytics.raw
          .prepare(
            'UPDATE page_activity SET last_seen=?,active_ms=?,scroll=?,closed=1 WHERE view_id=?',
          )
          .run(actualTs, (index + 1) * 7000, (index * 13) % 101, id);
      }
    }
  analytics.importViewTotals({
    sourceId: 'test-historical',
    capturedAt: new Date().toISOString(),
    entries: [{ entryId: 'home', path: '/', views: 1200 }],
  });
  checks.sampleViews = analytics.report(new URLSearchParams()).views;
} finally {
  analytics.close();
}
const child = spawn(process.execPath, [program ? join(program, 'web/server/entry.mjs') : resolve('apps/web/dist/server/entry.mjs')], {
  cwd: resolve('.'),
  env: {
    ...process.env,
    ...(program ? {
      WEAVA_ADMIN_DIST: join(program, 'admin'),
      WEAVA_WORKER: join(program, 'runtime/worker.mjs'),
      WEAVA_SOURCE_WORKER: '0',
    } : {}),
    WEAVA_SITE: root,
    WEAVA_FRAMEWORK: resolve('.'),
    WEAVA_TRUST_PROXY: '1',
    HOST: '127.0.0.1',
    PORT: String(port),
    ASTRO_TELEMETRY_DISABLED: '1',
  },
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
const tracking: any[] = [];
child.stdout.on('data', (c) => (log += c));
child.stderr.on('data', (c) => (log += c));
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
const request = async (path: string, data?: any, headers: Record<string, string> = {}) => {
  const response = await fetch(url + '/api/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  assert(response.ok, `${response.status} ${await response.clone().text()}`);
  return response;
};
// The report service coalesces identical queries for ten seconds. Request a new
// snapshot when comparing the result immediately before and after a write.
let sample = 0;
const snapshot = async (route: string) =>
  (await (await request('admin/v1/analytics' + route + '?sample=' + ++sample)).json()) as any;
const report = () => snapshot('');
try {
  const deadline = Date.now() + 20000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      ready = (await fetch(url + '/__health')).ok;
      if (ready) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  assert(ready, log);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const reader = await browser.newContext({
      userAgent: chrome,
      viewport: { width: 1280, height: 900 },
    }),
    page = await reader.newPage();
  page.setDefaultTimeout(12000);
  await page.clock.install();

  const errors: string[] = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    tracking.push({ error: e.message });
  });
  page.on('request', (req) => {
    if (req.url().endsWith('/api/v1/analytics')) tracking.push({ sent: req.postData() });
  });
  page.on('requestfailed', (req) => {
    if (req.url().endsWith('/api/v1/analytics'))
      tracking.push({ failed: req.failure(), data: req.postData() });
  });
  page.on('requestfinished', async (req) => {
    if (req.url().endsWith('/api/v1/analytics')) {
      const res = await req.response();
      tracking.push({ payload: req.postData(), status: res?.status(), body: await res?.text() });
    }
  });
  const viewSent = (from: import('playwright').Page, path: string) =>
    from.waitForResponse(r => r.url().endsWith('/api/v1/analytics') && r.ok() &&
      r.request().postDataJSON().some((event: any) => event.kind === 'view' && event.path === path),
      {timeout: 12000});
  const before = await report();
  const initialView = viewSent(page, '/');
  await page.goto(url + '/?utm_source=reader&utm_medium=email&utm_campaign=browser-check', {
    referer: 'https://chatgpt.com/',
  });
  await initialView;
  const first = await report();
  assert.equal(first.views, before.views + 1);
  assert.equal(first.sources.find((s: any) => s.name === 'reader')?.sessions, 1);
  const visitor = await page.evaluate(() => localStorage.getItem('weava-visitor'));
  await page.waitForTimeout(1200);
  await page.evaluate(() =>
    document.dispatchEvent(
      new CustomEvent('weava:analytics', { detail: { name: 'test:success' } }),
    ),
  );
  await page.waitForTimeout(300);
  await Promise.all([
    viewSent(page, '/blog/'),
    page.getByRole('link', { name: '开始阅读', exact: true }).click(),
  ]);
  let after = await report();
  assert.equal(after.views, before.views + 2);
  assert.equal(after.visitors, before.visitors + 1);
  assert.equal(after.actions.find((r: any) => r.name === 'test:success')?.count, 1);
  await page.clock.fastForward(31000);
  await page.waitForTimeout(300);
  const history = (await (await request('admin/v1/analytics/visitor?id=' + visitor)).json()) as any;
  assert(
    history.events.some((e: any) => e.kind === 'view' && e.path === '/' && e.activeMs >= 1000),
  );
  assert(history.events.some((e: any) => e.kind === 'click'));
  assert.equal((await snapshot('/realtime')).count, 1);
  await page.clock.fastForward(31000);
  await page.waitForTimeout(200);
  after = await report();
  assert.equal(after.views, before.views + 2);
  checks.browserTracking = {
    viewIncrement: 2,
    sameVisitor: true,
    click: true,
    action: true,
    visibleDwell: true,
    heartbeatDoesNotAddView: true,
  };
  const other = await reader.newPage();
  await other.bringToFront();
  await page.waitForTimeout(300);
  await page.close();
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await snapshot('/realtime')).count, 0);
  checks.onlineHiddenPage = true;
  const prohibited = await request(
    'v1/analytics',
    {
      id: crypto.randomUUID(),
      kind: 'view',
      ts: new Date().toISOString(),
      visitor: 'private-test',
      session: 'private-test',
      path: '/private-check/',
    },
    { 'user-agent': chrome },
  );
  assert.equal(((await prohibited.json()) as any).accepted, 0);
  const bot = await request(
    'v1/analytics',
    {
      id: crypto.randomUUID(),
      kind: 'view',
      ts: new Date().toISOString(),
      visitor: 'bot-test',
      session: 'bot-test',
      path: '/',
    },
    { 'user-agent': 'Googlebot' },
  );
  assert.equal(((await bot.json()) as any).accepted, 0);
  const spoof = await request(
    'v1/analytics',
    {
      id: crypto.randomUUID(),
      kind: 'view',
      ts: new Date().toISOString(),
      visitor: 'geo-test',
      session: 'geo-test',
      path: '/',
    },
    { 'user-agent': chrome, 'x-forwarded-for': '8.8.8.8' },
  );
  assert.equal(((await spoof.json()) as any).accepted, 1);
  const geoDetail = (await (await request('admin/v1/analytics/visitor?id=geo-test')).json()) as any;
  assert.equal(geoDetail.events[0].country, checks.geoIpCountry);
  checks.apiGeo = true;
  const noStorage = await browser.newContext({ userAgent: chrome });
  await noStorage.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('blocked');
      },
    });
    Object.defineProperty(window, 'sessionStorage', {
      get() {
        throw new Error('blocked');
      },
    });
  });
  const isolated = await noStorage.newPage();
  isolated.on('pageerror', (e) => errors.push(e.message));
  const noStorageBefore = (await report()).views;
  await Promise.all([viewSent(isolated, '/'), isolated.goto(url + '/')]);
  assert.equal((await report()).views, noStorageBefore + 1);
  await noStorage.close();
  checks.storageBlocked = true;
  const retryContext = await browser.newContext({ userAgent: chrome });
  const retryPage = await retryContext.newPage();
  const retryBefore = (await report()).views;
  await retryPage.route('**/api/v1/analytics', (route) => route.abort());
  await Promise.all([
    retryPage.waitForEvent('requestfailed', { predicate: r => r.url().endsWith('/api/v1/analytics'), timeout: 12000 }),
    retryPage.goto(url + '/'),
  ]);
  assert.equal((await report()).views, retryBefore);
  await retryPage.unroute('**/api/v1/analytics');
  await Promise.all([viewSent(retryPage, '/blog/'), retryPage.goto(url + '/blog/')]);
  assert.equal((await report()).views, retryBefore + 2);
  await retryContext.close();
  checks.offlineRetry = true;
  const privacy = await browser.newContext({ userAgent: chrome });
  await privacy.addInitScript(() => Object.defineProperty(navigator, 'doNotTrack', { value: '1' }));
  const privacyPage = await privacy.newPage();
  const privacyBefore = (await report()).views;
  await privacyPage.goto(url + '/');
  assert.equal(await privacyPage.evaluate(() => Boolean((window as any).__weavaAnalytics)), false);
  assert.equal((await report()).views, privacyBefore);
  await privacy.close();
  checks.dnt = true;
  const admin = await browser.newContext({
    userAgent: chrome,
    viewport: { width: 1600, height: 1200 },
  });
  const dashboard = await admin.newPage();
  dashboard.setDefaultTimeout(12000);
  await dashboard.clock.install();
  dashboard.on('pageerror', (e) => errors.push(e.message));
  dashboard.on('console', (message) => {
    if (message.type() === 'error' && /same key|unique.*key/i.test(message.text()))
      errors.push(message.text());
  });
  await dashboard.goto(url + '/admin/');
  await dashboard.getByLabel('站主密码', {exact:true}).fill(password);
  await dashboard.getByRole('button', { name: '进入网站', exact: true }).click();
  await dashboard
    .getByRole('navigation', { name: '网站管理' })
    .getByRole('button', { name: '访问统计', exact: true })
    .click();
  const heading = (name: string) => dashboard.getByRole('heading', { name, exact: true }).waitFor();
  const tab = async (name: string, ...titles: string[]) => {
    await dashboard.getByRole('tab', { name, exact: true }).click();
    for (const title of titles) await heading(title);
  };
  const period = dashboard.getByRole('button', { name: '统计日期范围', exact: true });
  const choose = async (name: string) => {
    await period.click();
    await dashboard
      .locator('.analytics-date-choices')
      .getByRole('button', { name, exact: true })
      .click();
  };
  await heading('流量趋势');
  const trafficCard = dashboard
    .locator('.analytics-card')
    .filter({ has: dashboard.getByRole('heading', { name: '流量趋势', exact: true }) });
  await dashboard.mouse.move(0, 0);
  const displayedReport = await report();
  assert.equal(
    await trafficCard
      .locator('.analytics-legend button')
      .filter({ hasText: /^访客/ })
      .locator('strong')
      .innerText(),
    String(displayedReport.visitors),
    '图例访客必须是区间去重人数',
  );
  const todayResponse = dashboard.waitForResponse(
    (r) => r.url().includes('/api/admin/v1/analytics?') && r.ok(),
  );
  await choose('今天');
  await todayResponse;
  await trafficCard.locator('svg circle[data-series]').nth(1).waitFor();
  await dashboard.mouse.move(0, 0);
  assert(
    (await trafficCard.locator('svg circle[data-series]').count()) >= 2,
    '单日趋势应显示数据点',
  );
  await trafficCard.screenshot({ path: join(output, 'single-day.png') });
  const monthResponse = dashboard.waitForResponse(
    (r) => r.url().includes('/api/admin/v1/analytics?') && r.ok(),
  );
  await choose('近 30 天');
  await monthResponse;
  checks.trendTotalsAndSingleDay = true;
  for (const name of ['流量概览', '流量趋势', '搜索与 AI 来源趋势', '页面排行'])
    await heading(name);
  await trafficCard.locator('svg polyline[data-series]').first().waitFor();
  await dashboard.screenshot({ path: join(output, 'desktop.png'), fullPage: true });
  await dashboard.screenshot({ path: join(output, 'desktop-top.png') });
  await tab('设备', '浏览器', '操作系统', '设备类型', '设备型号');
  await tab('行为', '链接点击', '关键动作', '累计浏览');
  // The current dashboard only exposes dates. Verify dimension filters at their public API boundary.
  const code = checks.geoIpCountry;
  const byCountry = (await (
    await request('admin/v1/analytics?country=' + encodeURIComponent(code))
  ).json()) as any;
  assert(
    byCountry.countries.length && byCountry.countries.every((item: any) => item.name === code),
  );
  const statusOfGeo = (await (await request('admin/v1/analytics/geo')).json()) as any;
  await dashboard.route(
    '**/api/admin/v1/analytics?*',
    async (route) => {
      const response = await route.fetch(),
        data = await response.json();
      await route.fulfill({
        response,
        json: { ...data, geo: { ...statusOfGeo, updating: false, error: '模拟地区库更新失败' } },
      });
    },
    { times: 1 },
  );
  await tab('来源', '全球访客分布', '访问来源', '国家 / 地区');
  await dashboard.route('**/api/admin/v1/analytics/geo', async (route) => {
    if (route.request().method() === 'POST')
      await route.fulfill({
        json: { ...statusOfGeo, error: '模拟地区库更新失败', updating: true },
      });
    else await route.fallback();
  });
  let geoPolls = 0;
  let resolvePoll!: (route: import('playwright').Route) => void;
  const nextPoll = new Promise<import('playwright').Route>((resolve) => {
    resolvePoll = resolve;
  });
  await dashboard.route('**/api/admin/v1/analytics/geo', async (route) => {
    if (route.request().method() === 'GET') {
      geoPolls++;
      resolvePoll(route);
    } else await route.fallback();
  });
  const geoCard = dashboard
    .locator('.analytics-card')
    .filter({ has: dashboard.getByRole('heading', { name: '全球访客分布' }) });
  const geoUpdate = dashboard.waitForResponse(
    (r) => r.url().endsWith('/analytics/geo') && r.request().method() === 'POST',
  );
  await geoCard.getByRole('button', { name: '重试', exact: true }).click();
  await geoUpdate;
  await geoCard.getByRole('button', { name: '正在重试…' }).waitFor();
  await dashboard.clock.runFor(2100);
  const pendingGeo = await Promise.race([
    nextPoll,
    new Promise<never>((_, reject) => {
      const timer = setTimeout(() => reject(new Error('没有轮询地区库状态')), 6000);
      timer.unref();
    }),
  ]);
  await dashboard.clock.fastForward(8000);
  assert.equal(geoPolls, 1, '地区库状态请求未结束时不能重叠轮询');
  await pendingGeo.fulfill({ json: { ...statusOfGeo, error: null, updating: false } });
  await geoCard.getByRole('button', { name: /重试/ }).waitFor({ state: 'hidden' });
  await dashboard.unroute('**/api/admin/v1/analytics/geo');
  await tab('访客', '当前在线', '最新访客');
  await dashboard.getByLabel('访客排序').selectOption('active');
  await heading('最活跃访客');
  await dashboard
    .locator('.analytics-card')
    .filter({ has: dashboard.getByRole('heading', { name: '最活跃访客' }) })
    .locator('.analytics-visitor-identity')
    .first()
    .click();
  const visitorDialog = dashboard.getByRole('dialog', { name: '访客访问记录' });
  await visitorDialog.locator('tbody tr').first().waitFor();
  await dashboard.screenshot({ path: join(output, 'visitor.png'), fullPage: true });
  await dashboard.getByLabel('关闭访客记录').click();
  await dashboard.route('**/api/admin/v1/analytics/realtime**', (route) =>
    route.fulfill({ status: 503, json: { error: '模拟实时统计连接中断' } }),
  );
  await dashboard.clock.runFor(15100);
  await dashboard.getByRole('button', { name: '重试实时统计' }).waitFor();
  await dashboard.unroute('**/api/admin/v1/analytics/realtime**');
  await dashboard.getByRole('button', { name: '重试实时统计', exact: true }).click();
  await dashboard.getByRole('button', { name: '重试实时统计' }).waitFor({ state: 'hidden' });
  checks.pollingFailureAndRecovery = true;
  await tab('概览', '流量趋势', '页面排行');
  await dashboard.getByRole('link', { name: '查看页面排行' }).click();
  const exportLink = dashboard.getByRole('link', { name: '导出页面排行', exact: true });
  await exportLink.waitFor();
  await dashboard.route('**/api/admin/v1/analytics?*', (route) =>
    route.fulfill({ status: 503, json: { error: '模拟报表查询失败' } }),
  );
  await choose('近 7 天');
  await dashboard.getByRole('alert').filter({ hasText: '模拟报表查询失败' }).waitFor();
  await heading('页面排行');
  assert.equal(await exportLink.count(), 0, '显示上次结果时不能导出已失效的筛选条件');
  await dashboard.unroute('**/api/admin/v1/analytics?*');
  await dashboard
    .getByRole('alert')
    .filter({ hasText: '模拟报表查询失败' })
    .getByRole('button', { name: '重试' })
    .click();
  await exportLink.waitFor();
  await choose('近 30 天');
  await dashboard
    .locator('.analytics-date-menu[aria-busy="false"] button')
    .filter({ hasText: '近 30 天' })
    .waitFor();
  await exportLink.waitFor();
  checks.failedQueryRecovery = true;
  for (const dataset of [
    'pages',
    'daily',
    'sources',
    'countries',
    'browsers',
    'os',
    'devices',
    'models',
    'visitors',
    'links',
    'actions',
    'campaigns',
    'crawlers',
    'lifetime',
  ]) {
    const exported = await request('admin/v1/analytics/export?dataset=' + dataset);
    assert(exported.headers.get('content-type')?.includes('csv'));
  }
  const downloadPromise = dashboard.waitForEvent('download');
  await exportLink.click();
  const download = await downloadPromise;
  await download.saveAs(join(output, 'pages.csv'));
  assert(readFileSync(join(output, 'pages.csv'), 'utf8').includes('views'));
  assert.equal(await dashboard.getByLabel('排除本机后续访问').count(), 0);
  assert(
    (await admin.cookies()).some(
      (cookie) => cookie.name === 'weava-exclude' && cookie.value === '1',
    ),
  );
  const excludedBefore = (await report()).views,
    excludedPage = await admin.newPage();
  await excludedPage.goto(url + '/');
  assert.equal(await excludedPage.evaluate(() => Boolean((window as any).__weavaAnalytics)), false);
  assert.equal((await report()).views, excludedBefore);
  await excludedPage.close();
  checks.localExclusion = true;
  const cli = (args: string[]) => {
    const result = spawnSync(
      process.execPath,
      [program ? join(program, 'runtime/weava.mjs') : resolve('dist/weava.mjs'), '--site', root, '--url', url, 'analytics', ...args],
      { encoding: 'utf8', windowsHide: true },
    );
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  assert(
    cli(['report', '--channel', 'ai-referral']).sources.every(
      (s: any) => s.channel === 'ai-referral',
    ),
  );
  assert.equal(cli(['visitor', '--id', String(visitor)]).id, visitor);
  assert(cli(['geo-status']).available);
  assert.equal(
    cli(['export', '--dataset', 'countries', '--output', join(output, 'cli-countries.csv')])
      .dataset,
    'countries',
  );
  checks.cli = true;
  const byChannel = (await (await request('admin/v1/analytics?channel=ai-referral')).json()) as any;
  assert(
    byChannel.sources.length > 0 &&
      byChannel.sources.every((s: any) => s.channel === 'ai-referral'),
  );
  await dashboard.getByRole('link', { name: '返回概览' }).click();
  await heading('流量趋势');
  await dashboard.setViewportSize({ width: 390, height: 844 });
  await dashboard.screenshot({ path: join(output, 'mobile.png'), fullPage: true });
  await dashboard.screenshot({ path: join(output, 'mobile-top.png') });
  assert(await dashboard.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  checks.dashboard = {
    cards: true,
    apiFilters: true,
    visitorDetails: true,
    exports: 14,
    mobileNoOverflow: true,
  };
  await period.click();
  await dashboard.getByRole('button', { name: /自定义日期/ }).click();
  await dashboard.getByLabel('开始日期').fill('2020-01-01');
  await dashboard.getByLabel('结束日期').fill('2020-01-01');
  await dashboard.getByRole('button', { name: '应用日期' }).click();
  await trafficCard.getByText('所选日期范围内暂无记录。').waitFor();
  await dashboard.screenshot({ path: join(output, 'empty.png'), fullPage: true });
  checks.emptyState = true;
  assert.deepEqual(errors, []);
  checks.browserErrors = errors;
  writeFileSync(
    join(output, 'results.json'),
    JSON.stringify({ ok: true, url, output, program, checks }, null, 2),
  );
  console.log(JSON.stringify({ ok: true, output, checks }));
} finally {
  await browser?.close();
  child.kill();
  writeFileSync(join(output, 'server.log'), log);
  writeFileSync(join(output, 'tracking.json'), JSON.stringify(tracking, null, 2));
}
