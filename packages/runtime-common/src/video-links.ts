import {normalizeContentUrl, safeContentUrl} from '@weava/contracts';

export const playerOrigins = {
  youtube: 'https://www.youtube.com',
  bilibili: 'https://player.bilibili.com',
  x: 'https://platform.twitter.com',
};
export const playerSandbox = 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox';
export const playerPermissions = 'encrypted-media; fullscreen; picture-in-picture';

export interface VideoLink {
  url: string;
  provider: keyof typeof playerOrigins | 'file';
  player: string;
  title: string;
  vertical?: boolean;
}

/** A single web address, without surrounding prose or Markdown syntax. */
export function webAddress(text: string) {
  const raw = text.trim();
  if (!raw || /[\s<>"\\]/.test(raw) || !raw.includes('.')) return;
  const address = normalizeContentUrl(raw);
  if (!/^https?:\/\//i.test(address) || !safeContentUrl(address, true)) return;
  const parsed = new URL(address);
  if (!parsed.username && !parsed.password) return address;
}

function startTime(url: URL) {
  const raw = url.searchParams.get('t') ?? url.searchParams.get('start') ??
    new URLSearchParams(url.hash.slice(1)).get('t') ?? '';
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)(?:\.\d+)?s?)?$/i.exec(raw);
  if (!parts) return 0;
  const value = Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? 0) * 60 + Number(parts[3] ?? 0);
  return Number.isSafeInteger(value) ? value : 0;
}

/** Only these known URL forms can become frames. Keep the authored URL for editing and fallback. */
export function videoLink(text: string): VideoLink | undefined {
  const url = webAddress(text);
  if (!url) return;
  const parsed = new URL(url), {pathname, searchParams} = parsed;
  const host = parsed.host.toLowerCase().replace(/^www\./, '');
  const time = startTime(parsed);
  if (['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'youtu.be'].includes(host)) {
    const id = host === 'youtu.be' ? /^\/([^/]+)\/?$/.exec(pathname)?.[1]
      : /^\/watch\/?$/.test(pathname) ? searchParams.get('v')
      : /^\/(?:shorts|embed|live|v)\/([^/]+)\/?$/.exec(pathname)?.[1];
    if (!id || !/^[\w-]{11}$/.test(id)) return;
    const player = playerOrigins.youtube + '/embed/' + id + (time ? '?start=' + time : '');
    return {url, provider: 'youtube', player, title: 'YouTube 视频', vertical: pathname.startsWith('/shorts/')};
  }
  if (['bilibili.com', 'm.bilibili.com', 'player.bilibili.com', 'b23.tv'].includes(host)) {
    const params = new URLSearchParams();
    const short = host === 'b23.tv';
    if (short) {
      const code = /^\/([a-zA-Z0-9_-]{1,32})\/?$/.exec(pathname)?.[1];
      if (!code) return;
      params.set('code', code);
    } else {
      const id = /^\/video\/(BV[a-zA-Z0-9]{10}|av\d+)\/?$/i.exec(pathname)?.[1];
      const episode = /^\/bangumi\/play\/ep(\d+)\/?$/.exec(pathname)?.[1];
      const embedded = host === 'player.bilibili.com' && pathname === '/player.html';
      const bv = id ?? (embedded ? searchParams.get('bvid') : null);
      const aid = id?.toLowerCase().startsWith('av') ? id.slice(2) : embedded ? searchParams.get('aid') : null;
      if (bv && /^BV[a-zA-Z0-9]{10}$/i.test(bv)) params.set('bvid', 'BV' + bv.slice(2));
      else if (aid && /^\d+$/.test(aid)) params.set('aid', aid);
      else if (episode) params.set('episodeId', episode);
      else return;
      params.set('autoplay', '0');
    }
    const part = searchParams.get('p');
    if (part && /^[1-9]\d*$/.test(part)) params.set('p', part);
    if (time) params.set('t', String(time));
    const base = short ? '/api/v1/bilibili-player' : playerOrigins.bilibili + '/player.html';
    return {url, provider: 'bilibili', player: base + '?' + params, title: '哔哩哔哩视频'};
  }
  if (/^(?:mobile\.)?(?:x|twitter)\.com$/.test(host)) {
    const id = /^\/(?:\w+|i\/web)\/status(?:es)?\/(\d{1,20})(?:\/video\/\d+)?\/?$/.exec(pathname)?.[1];
    if (!id) return;
    const player = playerOrigins.x + '/embed/Tweet.html?id=' + id + '&dnt=true&lang=zh-cn&hideThread=true';
    return {url, provider: 'x', player, title: 'X 帖子'};
  }
  if (/\.(?:mp4|webm|m4v|ogv)$/i.test(pathname))
    return {url, provider: 'file', player: url, title: '视频'};
}
