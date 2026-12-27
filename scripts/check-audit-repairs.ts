import type { Page } from 'playwright';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';
import { entrySchema } from '@weava/contracts';

export function seedAuditRepairs(root: string) {
  writeFileSync(join(root, 'extensions', 'manifest.json'), JSON.stringify({ version: 1, extensions: [{ id: 'audit', file: 'audit.mjs' }] }));
  const source = `import {appendFileSync} from 'node:fs';import {join} from 'node:path';export default()=>({id:'audit',apiVersion:1,render:async(entry)=>{
    if(entry.id==='audit-log-failure' && process.env.WEAVA_JOB_ID){
    appendFileSync(join(process.env.WEAVA_JOB_ROOT,'logs',process.env.WEAVA_JOB_ID+'.log'),'AUDIT_LOG_START\\n'+'诊断'.repeat(25000)+'\\n');throw new Error('AUDIT_LOG_TAIL');
    }return null;}});`;
  writeFileSync(join(root, 'extensions', 'audit.mjs'), source);
}

export async function confirmPublication(page:Page,api:(action:string)=>Promise<any>,expected='complete'){
  const submitted=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/admin/v1/publish');
  await page.getByRole('button',{name:'确认发布',exact:true}).click();
  const response=await submitted;
  assert(response.ok(),await response.text());
  let job=await response.json();
  const deadline=Date.now()+30000;
  while(['queued','running'].includes(job.status)&&Date.now()<deadline){
    await new Promise(r=>setTimeout(r,150));
    job=await api('job/'+job.id);
  }
  assert.equal(job.status,expected,JSON.stringify(job));
  return job;
}

export async function checkAuditRepairs({ page, api, origin, output }: {
  page: Page; api(action: string, value?: any): Promise<any>; origin: string; output: string;
}) {
  const until = async (condition: () => Promise<boolean>, label: string) => {
    for (let i = 0; i < 80; i++) { if (await condition()) return; await new Promise((resolve) => setTimeout(resolve, 150)); }
    throw new Error(label);
  };
  const select = async (title: string) => {
    await page.goto(origin + '/admin/');
    await page.getByLabel('搜索内容').fill(title);
    await page.locator('.publication-open').filter({has: page.locator('.publication-title').and(page.getByText(title,{exact:true}))}).click();
    await page.getByLabel('内容标题').waitFor();
  };
  const original = await api('entry', { value: entrySchema.parse({ id: 'audit-repair', kind: 'content', type: 'post', title: '修复验收初稿', path: '/audit-repair/', categories: ['写作'], document: { version: 1, format: 'markdown', source: '浏览器修复验收正文。' } }), revision: null });
  await select('修复验收初稿');
  const layouts: any[] = [];
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.getByRole('button',{name:'设置分类',exact:true}).click();
    const checkbox=page.getByRole('dialog',{name:'分类',exact:true}).getByRole('checkbox',{name:'验收分类',exact:true});
    // Toggle a secondary category without changing the canonical article path.
    const label = checkbox.locator('..');
    await label.scrollIntoViewIfNeeded();
    const dimensions = await label.evaluate((element) => {
      const input = element.querySelector('input')!, box = element.getBoundingClientRect(), control = input.getBoundingClientRect();
      return { rowHeight: box.height, checkboxHeight: control.height, direction: getComputedStyle(element).flexDirection, overflow: document.documentElement.scrollWidth > innerWidth };
    });
    assert.equal(dimensions.direction, 'row'); assert.equal(dimensions.checkboxHeight, 16); assert(dimensions.rowHeight <= 48); assert.equal(dimensions.overflow, false);
    const before = await checkbox.isChecked(); await label.click({ position: { x: Math.min(80, (await label.boundingBox())!.width - 3), y: 12 } });
    assert.equal(await checkbox.isChecked(), !before);
    await checkbox.focus(); await checkbox.press('Space'); assert.equal(await checkbox.isChecked(), before);
    const titleHeight = (await page.getByLabel('内容标题').boundingBox())!.height;
    if (width === 390) assert(titleHeight >= 44);
    layouts.push({ width, ...dimensions, titleHeight, wholeRowClick: true, keyboardSpace: true });
    await page.screenshot({ path: join(output, `audit-terms-${width}.png`), fullPage: true });
    await page.getByRole('button',{name:'关闭分类',exact:true}).click();
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByLabel('内容标题').fill('修复验收已保存');
  await until(async () => (await api('entry/audit-repair')).value.title === '修复验收已保存', 'edited title did not save');
  await page.getByRole('button', { name: '预览', exact: true }).click();
  await page.frameLocator('iframe[title="实际页面预览"]').getByRole('heading', { name: '修复验收已保存', exact: true }).waitFor();
  await page.getByRole('dialog', { name: '实际页面预览', exact: true }).getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '发布', exact: true }).click();
  await page.getByRole('dialog', { name: '发布变更', exact: true }).waitFor();
  await confirmPublication(page,api);
  await until(async()=>{const response=await fetch(origin+'/audit-repair/');return response.ok&&(await response.text()).includes('修复验收已保存');},'公开版本未更新');
  const published = await api('entry/audit-repair');
  const comparison = await api(`revision/compare?id=audit-repair&from=${published.revision}&to=${original.revision}`);
  assert(comparison.changes.some((change: { path: string }) => change.path === '/title'));
  await api('restore', { id: 'audit-repair', revision: published.revision, version: original.revision });
  assert.equal((await api('entry/audit-repair')).value.title, '修复验收初稿');
  assert((await fetch(origin + '/audit-repair/').then((response) => response.text())).includes('修复验收已保存'));
  await select('修复验收初稿');
  await page.getByRole('button',{name:'更多设置',exact:true}).click();
  await page.getByRole('tab',{name:'更多操作',exact:true}).click();
  await page.getByRole('button',{name:'撤下为草稿',exact:true}).click();
  await until(async()=> (await api('entry/audit-repair')).value.status==='draft' && (await fetch(origin+'/audit-repair/')).status===404,'公开页面未撤下');
  for (const [path, text] of [['/rss.xml', '<rss'], ['/sitemap.xml', '<urlset'], ['/robots.txt', 'Sitemap:']]) {
    const response = await fetch(origin + path); assert.equal(response.status, 200); assert((await response.text()).includes(text));
  }

  await api('entry', { value: entrySchema.parse({ id: 'audit-log-failure', kind: 'content', type: 'post', title: '日志末尾验收', path: '/audit-log-failure/' }), revision: null });
  await select('日志末尾验收');
  await page.getByRole('button', { name: '发布', exact: true }).click();
  const job=await confirmPublication(page,api,'failed');
  await page.getByRole('alert').filter({hasText:'AUDIT_LOG_TAIL'}).waitFor();
  const log=(offset:number)=>api('logs?id='+job.id+'&offset='+offset);
  const first=await log(0);
  assert(first.text.includes('AUDIT_LOG_START')&&first.truncated);
  const second=await log(first.end),last=await log(first.total-1);
  assert.equal(second.start,first.end);
  assert(second.truncated && !second.text.includes('AUDIT_LOG_START'));
  assert(last.text.includes('AUDIT_LOG_TAIL')&&!last.truncated);
  assert.equal(last.end,last.total);
  assert.equal((await fetch(origin+'/audit-log-failure/')).status,404);
  return {layouts,saved:true,previewed:true,confirmationPublished:true,publicPageVisited:true,historicalDraftRestored:true,withdrawnToDraft:true,
    systemEndpoints:true,longRealWorkerLog:true,logApiPagination:true,failedPublicationVisible:true};
}

/** Opt-in only. Use a fresh guest context without any owner credentials. */
export async function checkVisitorPlayers(page: Page, origin: string) {
  page.setDefaultTimeout(12000);
  const responses = new Map<string, number>();
  const requests = new Set<string>();
  const provider = (address: string) => {
    const { hostname, pathname } = new URL(address);
    if (hostname.endsWith('googlevideo.com')) return 'YouTube media';
    if (hostname.endsWith('youtube.com') && pathname.endsWith('/player')) return 'YouTube player';
    if (hostname.endsWith('youtube.com') && pathname.endsWith('.js')) return 'YouTube script';
    if (hostname.endsWith('bilibili.com') && pathname.includes('playurl')) return 'Bilibili player';
    if (hostname.endsWith('bilivideo.com') || hostname.endsWith('bilivideo.cn'))
      return 'Bilibili media';
    if (hostname.endsWith('syndication.twimg.com')) return 'X post';
    return '';
  };
  page.on('requestfailed', (r) => {
    const key = provider(r.url());
    if (key) requests.add(key + ' ' + r.failure()?.errorText);
  });
  page.on('response', (r) => {
    if (r.request().resourceType() === 'document')
      responses.set(new URL(r.url()).hostname, r.status());
    const key = provider(r.url());
    if (key) requests.add(key + ' ' + r.status());
  });
  const response = await page.goto(origin + '/network-video/', { waitUntil: 'domcontentloaded' });
  assert.equal(response?.status(), 200);
  const links = page.locator('a.weava-video-source');
  assert.equal(await links.count(), 4);
  assert((await links.allTextContents()).every((text) => text.includes('Open original')));
  const providers = {
    youtube: 'www.youtube.com',
    bilibili: 'player.bilibili.com',
    x: 'platform.twitter.com',
  };
  for (const key of Object.keys(providers)) {
    const player = page.locator('iframe[data-provider="' + key + '"]');
    await player.scrollIntoViewIfNeeded({ timeout: 5000 });
    if (key === 'x') {
      assert.equal(await player.getAttribute('title'), 'X post');
      assert.equal(new URL((await player.getAttribute('src'))!).searchParams.get('lang'), 'en');
    }
  }
  const video = page.locator('video[src*="cc0-videos/flower.mp4"]');
  await video.scrollIntoViewIfNeeded({ timeout: 5000 });
  const playback = async (media: import('playwright').Locator) => {
    await media.first().evaluate(
      (node: HTMLVideoElement) => {
        node.muted = true;
        void node.play().catch(() => {});
      },
      undefined,
      { timeout: 10000 },
    );
    const end = Date.now() + 15000;
    do {
      const position = await media.first().evaluate(
        (v: HTMLVideoElement) => ({
          seconds: v.currentTime,
          width: v.videoWidth,
          error: v.error?.code,
          frames: v.getVideoPlaybackQuality().totalVideoFrames,
        }),
        undefined,
        { timeout: 2500 },
      );
      if (position.error || (position.seconds >= 0.5 && position.width && position.frames > 1)) {
        await media.first().evaluate((node: HTMLVideoElement) => node.pause());
        return position;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    } while (Date.now() < end);
    return { seconds: 0, width: 0, frames: 0 };
  };
  const frame = page.frameLocator('iframe[data-provider="youtube"]');
  await page.locator('iframe[data-provider="youtube"]').scrollIntoViewIfNeeded();
  // Click the visible overlay or its play button. The video itself sits below the controls.
  await frame
    .locator('video')
    .first()
    .evaluate(
      (node: HTMLVideoElement) => {
        node.muted = true;
      },
      undefined,
      { timeout: 12000 },
    );
  const button = frame
    .getByRole('button', { name: /^(播放(?:视频)?|Play(?: video)?)(?:\s*\(.+\))?$/i })
    .first();
  const control = (await button.isVisible()) ? button : frame.locator('#player-controls');
  await control.click({ timeout: 8000 });
  const [direct, youtube] = await Promise.all([
    playback(video),
    playback(page.frameLocator('iframe[data-provider="youtube"]').locator('video')).catch(
      () => null,
    ),
  ]);
  const bili = page.frameLocator('iframe[data-provider="bilibili"]');
  await page.locator('iframe[data-provider="bilibili"]').scrollIntoViewIfNeeded();
  const bilibili = await playback(bili.locator('video')).catch(() => null);
  const x = page.frameLocator('iframe[data-provider="x"]');
  await page.locator('iframe[data-provider="x"]').scrollIntoViewIfNeeded();
  const post = await x
    .getByText(/just setting up my twttr/i)
    .first()
    .waitFor({ timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  const loaded = Object.fromEntries(
    Object.entries(providers).map(([key, host]) => [key, responses.get(host) ?? 0]),
  );
  const result = { loaded, direct, youtube, bilibili, post, requests: [...requests] };
  const positions = [direct, youtube, bilibili];
  if (!bilibili?.frames) {
    const status = await bili
      .locator('body')
      .evaluate((body: HTMLBodyElement) => ({
        message: body.innerText.replace(/\s+/g, ' ').slice(0, 110),
        videos: [...body.querySelectorAll('video')].map((v) => [
          v.readyState,
          v.networkState,
          v.currentTime,
          v.paused,
        ]),
      }))
      .catch(() => null);
    console.log('哔哩哔哩播放器状态', JSON.stringify(status));
  }
  assert(
    Object.values(loaded).every((code) => code === 200),
    JSON.stringify(result),
  );
  assert(
    positions.every((p) => p && p.seconds >= 0.5 && p.frames > 1 && p.width > 0),
    JSON.stringify(result),
  );
  assert(post, JSON.stringify(result));
  return result;
}
