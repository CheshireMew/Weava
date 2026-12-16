import { load } from 'cheerio';
import type { CryptoState } from './state.ts';
import { json } from './http.ts';
import { getStocks } from './equity-sources.ts';

function okxArticles(html: string, section: string) {
  const $ = load(html);
  const legacy = $('#appState').text().trim();
  let appState: any;
  if (legacy) {
    appState = JSON.parse(legacy);
  } else {
    // OKX now puts the same data in a JSON string argument instead of #appState.
    for (const script of $('script').toArray()) {
      const match = $(script).text().match(
        /window\.__INIT_STATE__\.appContext\s*=\s*parseData\(\s*("(?:\\.|[^"\\])*")\s*,\s*['"]appState['"]\s*,\s*['"]appContext['"]\s*\)/,
      );
      if (match) {
        appState = JSON.parse(JSON.parse(match[1]));
        break;
      }
    }
  }
  const rows = appState?.appContext?.initialProps?.sectionData?.articleList?.list;
  if (!Array.isArray(rows) || !rows.length)
    throw new Error('OKX 页面没有可识别的公告列表');
  if (rows.some((row: any) => row.sectionSlug !== section))
    throw new Error('OKX 返回的公告栏目不匹配');
  return rows;
}

export function sourceRefresher(state: CryptoState) {
  const { feeds, stocks, write } = state;
  let refreshing = false;
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      await Promise.allSettled(
        (feeds.feeds ?? []).map(async (feed: any) => {
          try {
            let items: any[] = [];
            if (feed.platform === 'binance') {
              const id = feed.id === 'binance-news' ? 49 : 93;
              const d = await json(
                `https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=20&catalogId=${id}`,
                { lang: 'zh-CN' },
              );
              const rows = d.data?.catalogs?.find((c: any) => c.catalogId === id)?.articles;
              if (!rows?.length) throw new Error('栏目为空');
              items = rows.map((r: any) => ({
                id: r.code,
                title: r.title,
                url: 'https://www.binance.com/zh-CN/support/announcement/detail/' + r.code,
                publishedAt: new Date(r.releaseDate).toISOString(),
                date: new Date(r.releaseDate).toISOString().slice(0, 10),
              }));
            } else {
              const result = await fetch(feed.url, {
                headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'zh-CN,zh;q=0.9' },
                signal: AbortSignal.timeout(25000),
              });
              if (!result.ok) throw new Error('OKX HTTP ' + result.status);
              const section = new URL(feed.url).pathname.split('/').filter(Boolean).at(-1)!;
              const rows = okxArticles(await result.text(), section);
              items = rows.map((r: any) => ({
                id: r.slug,
                title: r.title,
                url: 'https://www.okx.com/zh-hans/help/' + r.slug,
                publishedAt: new Date(r.publishTime).toISOString(),
                date: new Date(r.publishTime).toISOString().slice(0, 10),
              }));
            }
            Object.assign(feed, {
              items,
              updatedAt: new Date().toISOString(),
              checkedAt: new Date().toISOString(),
              error: null,
            });
          } catch (error: any) {
            feed.checkedAt = new Date().toISOString();
            feed.error = error.message;
          }
        }),
      );
      write('announcements.json', feeds);
      const ids = Array.isArray(stocks.sources)
        ? stocks.sources.map((s: any) => s.id)
        : Object.keys(stocks.sources ?? {});
      if (!Array.isArray(stocks.sources)) {
        await Promise.allSettled(
          ids.map(async (id: string) => {
            const item = stocks.sources[id];
            try {
              const rows = await getStocks(id);
              item.result = {
                ...(item.result ?? {}),
                listings: rows,
                updated_at: new Date().toISOString(),
              };
              item.error = null;
              item.checked_at = new Date().toISOString();
            } catch (error: any) {
              item.error = error.message;
              item.checked_at = new Date().toISOString();
            }
          }),
        );
        stocks.checked_at = new Date().toISOString();
        write('stocks.json', stocks);
      }
    } finally {
      refreshing = false;
    }
  }
  return refresh;
}
