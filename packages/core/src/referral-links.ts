import { load } from 'cheerio';
import { matchReferralLink, referralUrl, type ReferralLink } from '@weava/contracts';

export function applyReferralLinks(html: string, rules: readonly ReferralLink[] = [], siteUrl?: string) {
  if (!rules.some(rule => rule.enabled && rule.code && rule.parameter)) return html;
  const $ = load(html, null, /<html(?:\s|>)/i.test(html) || /<!doctype/i.test(html));
  let changed = false;
  $('a[href],area[href]').each((_index, element) => {
    const link = $(element), original = link.attr('href')!;
    if (link.attr('download') !== undefined || !matchReferralLink(original, rules, siteUrl)) return;
    const url = referralUrl(original, rules, siteUrl);
    if (url !== original) { link.attr('href', url); changed = true; }
    const rel = new Set((link.attr('rel') ?? '').split(/\s+/).filter(Boolean));
    if (!rel.has('sponsored')) { rel.add('sponsored'); link.attr('rel', [...rel].join(' ')); changed = true; }
  });
  return changed ? $.html() : html;
}
