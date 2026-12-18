import { afterEach, expect, it } from 'vitest';
import { load } from 'cheerio';
import { defaultSettings, entrySchema, referralLinksSchema, referralUrl, type ReferralLink } from '@weava/contracts';
import { adminApi } from '@weava/contracts/api';
import { Site } from '@weava/core';
import { applyReferralLinks } from '../packages/core/src/referral-links.ts';
import { configFor, normalize } from '../packages/crypto-extension/src/referrals.ts';
import { publicDocumentResponse } from '../apps/web/src/public-documents.ts';

const rules: ReferralLink[] = [
  { id: 'exchange', url: 'https://exchange.example/', parameter: 'ref', code: 'OWNER', enabled: true },
  { id: 'wallet', url: 'https://wallet.exchange.example/', parameter: 'invite', code: 'WALLET', enabled: true },
];
const sites: Site[] = [];
afterEach(() => sites.splice(0).forEach(site => site.close()));

it('adds configured codes to existing and future links without changing content or unrelated parameters', () => {
  const input = 'https://www.exchange.example/help/article?lang=zh&ref=OLD#steps';
  const result = referralUrl(input, rules, 'https://my-site.example/');
  expect(result).toBe('https://www.exchange.example/help/article?lang=zh&ref=OWNER#steps');
  expect(referralUrl(result, rules)).toBe(result);
  expect(referralUrl('https://exchange.example/new-page/', rules)).toBe('https://exchange.example/new-page/?ref=OWNER');
  expect(referralUrl('//exchange.example/download', rules, 'https://my-site.example/')).toBe('https://exchange.example/download?ref=OWNER');
  expect(referralUrl('https://accounts.exchange.example/signup', rules)).toContain('ref=OWNER');
});

it('qualifies incomplete external links before matching invitation rules', () => {
  for(const input of ['www.exchange.example/register?lang=zh#steps','exchange.example/register?lang=zh#steps','https:/exchange.example/register?lang=zh#steps']) {
    const result=referralUrl(input,rules,'https://my-site.example/');
    const url=new URL(result);expect(url.hostname.replace(/^www\./,'')).toBe('exchange.example');
    expect(url.searchParams.get('ref')).toBe('OWNER');expect(url.searchParams.get('lang')).toBe('zh');expect(url.hash).toBe('#steps');
    const $=load(applyReferralLinks('<a href="'+input+'">注册链接</a>',rules,'https://my-site.example/'));
    expect($('a').attr('href')).toBe(result);expect($('a').attr('rel')).toContain('sponsored');
  }
});

it('uses the most specific website and leaves unrelated, local, data and download URLs unchanged', () => {
  expect(referralUrl('https://wallet.exchange.example/help', rules)).toBe('https://wallet.exchange.example/help?invite=WALLET');
  for (const input of ['https://exchange.example.evil.test/', 'https://other.example/', '/page/', '#section', 'mailto:owner@exchange.example', 'https://exchange.example/api/orders', 'https://exchange.example/bapi/market', 'https://fapi.exchange.example/fapi/v1/exchangeInfo', 'https://api.exchange.example/', 'https://exchange.example/sapi/v1/account', 'https://exchange.example/app.apk', 'https://exchange.example/file.pdf', 'https://exchange.example/download?X-Amz-Signature=secret'])
    expect(referralUrl(input, rules, 'https://my-site.example/')).toBe(input);
  expect(referralUrl('https://exchange.example/page/', rules, 'https://exchange.example/')).toBe('https://exchange.example/page/');
  expect(referralUrl('https://exchange.example/page/', rules.map(rule => ({ ...rule, enabled: false })))).toBe('https://exchange.example/page/');
});

it('rewrites links in articles, navigation, buttons and ads, preserving document and image URLs', () => {
  const input = '<!doctype html><html><head><link rel="canonical" href="https://my-site.example/"></head><body><nav><a href="https://exchange.example/help">帮助</a></nav><article><p>原有正文</p><a href="https://wallet.exchange.example/trade" rel="noopener">钱包</a><a href="/next/">站内</a><a download href="https://exchange.example/download">文件</a><img src="https://exchange.example/pic.png"></article><aside><a class="button" href="https://exchange.example/register">注册</a></aside></body></html>';
  const result = applyReferralLinks(input, rules, 'https://my-site.example/'), $ = load(result);
  expect($('p').text()).toBe('原有正文');
  expect($('nav a').attr('href')).toBe('https://exchange.example/help?ref=OWNER');
  expect($('article a').first().attr('href')).toBe('https://wallet.exchange.example/trade?invite=WALLET');
  expect($('article a').first().attr('rel')).toBe('noopener sponsored');
  expect($('a.button').attr('href')).toBe('https://exchange.example/register?ref=OWNER');
  expect($('a[href="/next/"]').length).toBe(1);
  expect($('a[download]').attr('href')).toBe('https://exchange.example/download');
  expect($('img').attr('src')).toBe('https://exchange.example/pic.png');
  expect($('link[rel=canonical]').attr('href')).toBe('https://my-site.example/');
  expect(applyReferralLinks(result, rules, 'https://my-site.example/')).toBe(result);
  expect(applyReferralLinks(input, [])).toBe(input);
});

it('carries rules through settings API and publication, and keeps them editable per site', () => {
  const value = { ...defaultSettings, referralLinks: rules };
  const input = adminApi.saveSettings.body.parse({ value, revision: 1 });
  expect(input.value.referralLinks).toEqual(rules);
  expect(adminApi.settings.response.parse({ id: 'site', revision: 1, value, updatedAt: new Date().toISOString() }).value.referralLinks).toEqual(rules);
  const site = new Site('D:/Tools/cache/weava/tests/referral-links-' + Date.now()); sites.push(site);
  let row = site.settings(); site.saveSettings({ ...row.value, referralLinks: rules }, row.revision);
  expect(site.publish({ scope: 'settings' }).settings.referralLinks).toEqual(rules);
  row = site.settings(); const updated = rules.map(rule => ({ ...rule, code: 'NEW' }));
  site.saveSettings({ ...row.value, referralLinks: updated }, row.revision);
  expect(site.release()!.settings.referralLinks).toEqual(rules);
  expect(site.publish({ scope: 'settings' }).settings.referralLinks).toEqual(updated);
});

it('uses the same rules in full RSS content while retaining the original stored article', async () => {
  const html = '<p>正文 <a href="https://exchange.example/help?lang=zh">说明</a></p>';
  const entry = { ...entrySchema.parse({ id: 'feed', kind: 'content', title: '文章', path: '/article/', status: 'published' }), html };
  const release = { id: 'release', entries: [entry], types: [], terms: [], settings: { ...defaultSettings, domain: 'https://my-site.example/', rssMode: 'full', referralLinks: rules } } as any;
  const xml = await publicDocumentResponse(release, new URL('https://my-site.example/rss.xml'))!.text();
  expect(xml).toContain('https://exchange.example/help?lang=zh&amp;amp;ref=OWNER');
  expect(entry.html).toBe(html);
});

it('validates complete active rules while retaining disabled drafts and old settings', () => {
  expect(referralLinksSchema.safeParse([{ ...rules[0], url: '', code: '' }]).success).toBe(false);
  expect(referralLinksSchema.safeParse([{ ...rules[0], url: '', code: '', enabled: false }]).success).toBe(true);
  expect(referralLinksSchema.safeParse([rules[0], { ...rules[0], id: 'second' }]).success).toBe(false);
  expect(referralLinksSchema.safeParse([rules[0], { ...rules[1], id: rules[0].id }]).success).toBe(false);
  expect(adminApi.saveSettings.body.safeParse({ value: defaultSettings, revision: 1 }).success).toBe(true);
});

it('uses the common settings for dynamic crypto links and refreshes legacy invite cards when the code changes', () => {
  const release = { settings: { domain: 'https://my-site.example/', referralLinks: [{ id: 'okx', url: 'https://okx.com/', parameter: 'channelId', code: 'NEW', enabled: true }], extensions: { crypto: { config: { referrals: { okx: { code: 'OLD', url: 'https://okx.com/join/OLD' } } } } } } };
  const config = configFor(release);
  expect(config.referrals.okx.code).toBe('NEW');
  expect(normalize('https://okx.com/join/OLD', config)).toBe('https://okx.com/join/NEW?channelId=NEW');
  expect(normalize('https://www.okx.com/trade-swap/btc-usdt-swap', config, true)).toBe('https://www.okx.com/trade-swap/btc-usdt-swap?channelId=NEW');
  expect(release.settings.extensions.crypto.config.referrals.okx.code).toBe('OLD');
  expect(normalize('https://www.okx.com/help/page', { ...config, referralLinks: [] })).toBe('https://www.okx.com/help/page');
});
