import { afterEach, expect, it, vi } from 'vitest';
import { sourceRefresher } from '../packages/crypto-extension/src/refresh.ts';
import { cryptoRoutes } from '../packages/crypto-extension/src/routes.ts';

afterEach(() => vi.unstubAllGlobals());

const okxRow = (section = 'latest-events') => ({
  slug: 'okx-zeta-trade-to-earn',
  title: 'OKX × ZETA 交易赢奖励：瓜分 3,000,000 ZETA',
  publishTime: Date.parse('2026-12-10T02:00:00Z'),
  sectionSlug: section,
});

function markup(rows: any[], format: 'legacy' | 'current' = 'current') {
  const data = JSON.stringify({
    appContext: { initialProps: { sectionData: { articleList: { list: rows } } } },
  });
  return format === 'legacy'
    ? `<script id="appState" type="application/json">${data}</script>`
    : `<script>(function () {window.__INIT_STATE__ = window.__INIT_STATE__ || {};window.__INIT_STATE__.appContext = parseData(${JSON.stringify(data)}, 'appState', 'appContext');window._okxGlobal = parseData("", 'okGlobal');})();</script>`;
}

function snapshot() {
  const previous = '2026-11-26T03:36:56.989Z';
  const feeds = ['binance-news', 'binance-events', 'okx-events', 'okx-others'].map(id => ({
    id,
    platform: id.startsWith('binance') ? 'binance' : 'okx',
    url: id.startsWith('binance')
      ? 'https://www.binance.com/zh-CN/support/announcement/list/' + (id === 'binance-news' ? 49 : 93)
      : 'https://www.okx.com/zh-hans/help/section/' + (id === 'okx-events' ? 'latest-events' : 'announcements-others'),
    updatedAt: previous,
    checkedAt: previous,
    error: 'Unexpected end of JSON input',
    items: [{ id: 'old', title: '旧公告', publishedAt: previous, date: previous.slice(0, 10), url: 'https://www.okx.com/zh-hans/help/old' }],
  }));
  const write = vi.fn();
  const state = { feeds: { version: 1, feeds }, stocks: { sources: [] }, write } as any;
  return { state, write, previous, feeds };
}

it.each(['legacy', 'current'] as const)('refreshes both OKX sections from %s data and requests both Binance feeds in Chinese', async format => {
  const { state, feeds, write, previous } = snapshot();
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'www.binance.com') {
      // Accept-Language alone is insufficient; Binance requires its lang header.
      const chinese = new Headers(init.headers).get('lang') === 'zh-CN';
      const catalogId = Number(url.searchParams.get('catalogId'));
      return Response.json({ data: { catalogs: [{ catalogId, articles: [{
        code: String(catalogId),
        title: chinese ? '币安最新中文公告' : 'English announcement',
        releaseDate: Date.parse('2026-12-10T02:00:00Z'),
      }] }] } });
    }
    const section = url.pathname.split('/').at(-1)!;
    const row = { ...okxRow(section), title: '欧易活动："交易奖励" \\ 活动' };
    return new Response(markup([row], format));
  }));
  await sourceRefresher(state)();
  expect(feeds.map(feed => feed.items[0].title)).toEqual([
    '币安最新中文公告', '币安最新中文公告', '欧易活动："交易奖励" \\ 活动', '欧易活动："交易奖励" \\ 活动',
  ]);
  for (const feed of feeds) {
    expect(feed.error).toBeNull();
    expect(feed.updatedAt).not.toBe(previous);
    expect(feed.checkedAt).not.toBe(previous);
    expect(feed.items[0].date).toBe('2026-12-10');
  }
  expect(write).toHaveBeenCalledWith('announcements.json', state.feeds);
  const route = cryptoRoutes(state);
  const response = await route(new Request('https://example.com/api/announcements'), { settings: { extensions: {} } });
  const data = await response!.json() as any;
  expect(data.feeds.every((feed: any) => feed.status === 'current' && !feed.stale)).toBe(true);
});

it.each([
  { name: 'HTTP failure', status: 503, html: markup([okxRow()]), error: 'OKX HTTP 503' },
  { name: 'missing state', status: 200, html: '<html>访问验证</html>', error: 'OKX 页面没有可识别的公告列表' },
  { name: 'empty list', status: 200, html: markup([]), error: 'OKX 页面没有可识别的公告列表' },
  { name: 'wrong section', status: 200, html: markup([okxRow('announcements-new-listings')]), error: 'OKX 返回的公告栏目不匹配' },
  { name: 'malformed state', status: 200, html: '<script>window.__INIT_STATE__.appContext = parseData("{", \'appState\', \'appContext\');</script>', error: /JSON/ },
])('retains the saved items and timestamp on $name', async ({ status, html, error }) => {
  const { state, feeds, previous } = snapshot();
  state.feeds.feeds = [feeds[2]];
  const feed = feeds[2];
  const saved = structuredClone(feed.items);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(html, { status })));
  await sourceRefresher(state)();
  expect(feed.items).toEqual(saved);
  expect(feed.updatedAt).toBe(previous);
  expect(feed.checkedAt).not.toBe(previous);
  expect(feed.error).toEqual(typeof error === 'string' ? error : expect.stringMatching(error));
  const route = cryptoRoutes(state);
  const response = await route(new Request('https://example.com/api/announcements'), { settings: { extensions: {} } });
  const data = await response!.json() as any;
  expect(data.feeds[0]).toMatchObject({ status: 'cached', stale: true, items: saved });
  expect(data.feeds[0]).not.toHaveProperty('error');
});
