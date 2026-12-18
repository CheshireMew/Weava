import * as z from 'zod';
import {normalizeContentUrl} from './urls.ts';

export const referralLinkSchema = z.object({
  id: z.string().min(1).max(100),
  url: z.string().trim().max(2048),
  parameter: z.string().trim().max(100),
  code: z.string().trim().max(512),
  enabled: z.boolean().default(true),
}).superRefine((rule, context) => {
  if (!rule.enabled) return;
  try {
    const url = new URL(rule.url);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) throw new Error();
  } catch {
    context.addIssue({ code: 'custom', path: ['url'], message: '请填写完整的网站网址。' });
  }
  if (!rule.parameter || /[\s&=#?]/.test(rule.parameter))
    context.addIssue({ code: 'custom', path: ['parameter'], message: '请填写网址使用的邀请码参数名，例如 ref。' });
  if (!rule.code)
    context.addIssue({ code: 'custom', path: ['code'], message: '请填写邀请码。' });
});
export const referralLinksSchema = z.array(referralLinkSchema).max(100).superRefine((rules, context) => {
  const hosts = new Set<string>(), ids = new Set<string>();
  for (const [index, rule] of rules.entries()) {
    if (ids.has(rule.id)) context.addIssue({ code: 'custom', path: [index, 'id'], message: '邀请链接条目标识重复。' });
    ids.add(rule.id);
    if (!rule.enabled) continue;
    try {
      const host = new URL(rule.url).hostname.replace(/^www\./, '');
      if (hosts.has(host)) context.addIssue({ code: 'custom', path: [index, 'url'], message: '这个网站已有启用的邀请链接，请编辑已有条目。' });
      hosts.add(host);
    } catch { /* The individual field reports the URL error. */ }
  }
});
export type ReferralLink = z.infer<typeof referralLinkSchema>;

function targetUrl(input: string, siteUrl?: string) {
  try {
    const url = new URL(normalizeContentUrl(input), siteUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (siteUrl && url.origin === new URL(siteUrl).origin) return null;
    return url;
  } catch { return null; }
}

function eligible(url: URL) {
  return !/^(?:api\d*|fapi|dapi|sapi|eapi|vapi|bapi|stream|fstream|dstream)\./i.test(url.hostname) &&
    !/^\/(?:api|bapi|fapi|dapi|sapi|eapi|vapi|priapi)(?:\/|$)/i.test(url.pathname) &&
    !/\.(?:css|js|mjs|json|xml|txt|md|pdf|png|jpe?g|webp|gif|svg|ico|mp4|mp3|woff2?|apk|ipa|exe|msi|dmg|zip|7z|tar|gz|csv|mpd|m3u8|wasm|map)$/i.test(url.pathname) &&
    ![...url.searchParams.keys()].some(key => /^(?:x-amz-signature|signature|sig)$/i.test(key));
}

export function matchReferralLink(input: string, rules: readonly ReferralLink[] = [], siteUrl?: string) {
  const url = targetUrl(input, siteUrl);
  if (!url || !eligible(url)) return null;
  const host = url.hostname.replace(/^www\./, '');
  let matched: ReferralLink | null = null, length = -1;
  for (const rule of rules) {
    if (!rule.enabled || !rule.code || !rule.parameter) continue;
    try {
      const candidate = new URL(rule.url).hostname.replace(/^www\./, '');
      if ((host === candidate || host.endsWith('.' + candidate)) && candidate.length > length) {
        matched = rule; length = candidate.length;
      }
    } catch { /* Incomplete drafts have no effect on public URLs. */ }
  }
  return matched;
}

/** One setting controls existing pages and future links without rewriting content. */
export function referralUrl(input: string, rules: readonly ReferralLink[] = [], siteUrl?: string) {
  const rule = matchReferralLink(input, rules, siteUrl);
  if (!rule) return input;
  const url = targetUrl(input, siteUrl)!;
  url.searchParams.set(rule.parameter, rule.code);
  return url.href;
}
