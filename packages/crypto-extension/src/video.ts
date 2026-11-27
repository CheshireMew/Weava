import { response } from './http.ts';
import type {RemoteMediaTransport} from '@weava/contracts';

const fileHosts = new Set(['file.notion.com', 'file.notion.so',
  'prod-files-secure.s3.us-west-2.amazonaws.com', 's3.us-west-2.amazonaws.com']);

export function videoRoute(videoSources: Record<string, any>,remoteMediaResponse?:RemoteMediaTransport) {
  const cache = new Map<string, { url: string; until: number }>();
  const resolving = new Map<string, Promise<string>>();
  async function resolve(key: string, refresh = false): Promise<string> {
    const saved = cache.get(key);
    if (!refresh && saved && saved.until > Date.now()) return saved.url;
    if (resolving.has(key)) return resolving.get(key)!;
    const pending = (async () => {
      const item = videoSources[key];
      const result = await fetch('https://app.notion.com/api/v3/getSignedFileUrls', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: [{ url: item.fileLocator,
          permissionRecord: { table: 'block', id: item.blockId } }] }),
        signal: AbortSignal.timeout(25000),
      });
      if (!result.ok) throw new Error('来源请求失败');
      const data: any = await result.json(), destination = new URL(data.signedUrls?.[0]);
      if (destination.protocol !== 'https:' || !fileHosts.has(destination.hostname) ||
          destination.username || destination.password) throw new Error('来源地址无效');
      const expiration = Number(destination.searchParams.get('expirationTimestamp'));
      const until = Math.min(Date.now() + 600000, expiration
        ? (expiration > 1e11 ? expiration : expiration * 1000) - 120000 : Infinity);
      if (until <= Date.now()) throw new Error('来源地址已过期');
      cache.set(key, { url: destination.href, until });
      return destination.href;
    })();
    resolving.set(key, pending);
    try { return await pending; } finally { resolving.delete(key); }
  }
  return async (input: Request | URL) => {
    const request = input instanceof URL ? new Request(input) : input, url = new URL(request.url);
    if (!url.pathname.startsWith('/video/')) return null;
    let key: string;
    try { key = decodeURIComponent(url.pathname.slice(7)); } catch { return response({ error: '视频不存在。' }, 404); }
    if (!Object.hasOwn(videoSources, key)) return response({ error: '视频不存在。' }, 404);
    if(!remoteMediaResponse)return response({error:'当前框架不支持媒体流，请更新 Weava 程序。'},502);
    return remoteMediaResponse(request,async(headers,signal)=>{
      let upstream!: Response;
      for (let attempt = 0; attempt < 2; attempt++) {
        const destination = await resolve(key, attempt > 0 || url.searchParams.has('refresh'));
        upstream = await fetch(destination, { headers, signal });
        if (![401, 403].includes(upstream.status) || attempt) break;
        await upstream.body?.cancel(); cache.delete(key);
      }
      return upstream;
    },{headers:{'Cache-Control':url.searchParams.has('refresh')?'no-store':'public, max-age=300'},
      contentType:/^(video\/|application\/octet-stream)/i,
      onError:()=>response({error:'原站视频暂时无法加载，请重试或打开原页面。'},502)});
  };
}
