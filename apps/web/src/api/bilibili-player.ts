import { siteText } from '@weava/contracts';
import {playerOrigins, videoLink} from '../../../../packages/runtime-common/src/video-links.ts';

// b23.tv hides the video ID behind a redirect. Read only its Location header,
// never follow arbitrary targets or proxy the page/video through the site.
const destinations = new Map<string, {expires: number; result: Promise<string | undefined>}>();
async function lookup(code: string) {
  const response = await fetch('https://b23.tv/' + code, {
    redirect: 'manual', signal: AbortSignal.timeout(5000),
  });
  await response.body?.cancel();
  if (response.status < 300 || response.status >= 400) return;
  const target = videoLink(response.headers.get('location') ?? '');
  if (target?.provider === 'bilibili' && target.player.startsWith(playerOrigins.bilibili + '/'))
    return target.player;
}

export async function bilibiliPlayer(params: URLSearchParams) {
  const code = params.get('code');
  if (!code || !/^[a-zA-Z0-9_-]{1,32}$/.test(code)) return new Response(null, {status: 400});
  let item = destinations.get(code);
  if (!item || item.expires < Date.now()) {
    if (destinations.size >= 512) destinations.delete(destinations.keys().next().value!);
    item = {expires: Date.now() + 3600000, result: lookup(code).catch(() => undefined)};
    destinations.set(code, item);
  }
  const destination = await item.result;
  if (!destination) {
    item.expires = Math.min(item.expires, Date.now() + 30000);
    return new Response(siteText(params.get('lang') || 'zh-cn','无法加载视频，请打开原链接观看。'), {
      status: 502, headers: {'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store'},
    });
  }
  const player = new URL(destination);
  for (const key of ['p', 't']) {
    const value = params.get(key);
    if (value && /^[1-9]\d{0,9}$/.test(value)) player.searchParams.set(key, value);
  }
  return new Response(null, {status: 302, headers: {Location: player.href, 'Cache-Control': 'public, max-age=3600'}});
}
