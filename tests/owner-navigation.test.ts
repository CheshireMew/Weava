import { expect, it } from 'vitest';
import { load } from 'cheerio';
import { addOwnerNavigation } from '../packages/core/src/owner-navigation.ts';
import { PublicResponseCache } from '../packages/core/src/public-response-cache.ts';

const options = { owner: true, adminPath: '/admin', label: '后台' };
const page = (header: string) => '<!doctype html><html><head><title>网页</title></head><body>' + header + '<main><h1>原来的内容</h1><p>正文</p></main></body></html>';

it('keeps anonymous pages unchanged and adds no owner-only markup', () => {
  const input = page('<header data-weava-admin-actions><a href="/search/">搜索</a></header>');
  expect(addOwnerNavigation(input, { ...options, owner: false })).toBe(input);
});

it.each(['header-actions', 'nl-header-actions', 'site-header wrap'])('uses the shared owner entry in the %s header', className => {
  const input = page(`<header class="${className}" data-weava-admin-actions><a href="/search/">搜索</a></header>`);
  const html = addOwnerNavigation(input, options), $ = load(html);
  expect($('[data-weava-admin-actions] > [data-weava-admin-entry]').length).toBe(1);
  expect($('[data-weava-admin-entry]').attr('href')).toBe('/admin/');
  expect($('[data-weava-admin-entry]').text()).toBe('后台');
  expect($('[data-weava-admin-floating]').length).toBe(0);
  expect($('main').html()).toBe(load(input)('main').html());
  expect(addOwnerNavigation(html, options)).toBe(html);
});

it('provides the same entry in custom HTML and uses the configured admin address and language', () => {
  const $ = load(addOwnerNavigation(page('<header>自己的页头</header>'), { ...options, adminPath: '/my-dashboard/', label: 'Dashboard' }));
  expect($('[data-weava-admin-floating]').attr('href')).toBe('/my-dashboard/');
  expect($('[data-weava-admin-entry]').text()).toBe('Dashboard');
  expect($('style[data-weava-owner-navigation]').length).toBe(1);
  expect($('header').text()).toBe('自己的页头');
});

it('keeps owner entries out of shared anonymous response caches', async () => {
  const cache = new PublicResponseCache(), request = new Request('https://example.com/');
  const input = page('<header data-weava-admin-actions></header>');
  const key = cache.key(request, 'release-1', 60);
  await cache.remember(key, new Response(addOwnerNavigation(input, { ...options, owner: false }), { headers: { 'Content-Type': 'text/html', Vary: 'Cookie' } }));
  const ownerRequest = new Request(request, { headers: { Cookie: 'weava-session=valid-session' } });
  expect(cache.key(ownerRequest, 'release-1', 60)).toBeNull();
  await cache.remember(key, new Response(addOwnerNavigation(input, options), { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'private, no-store' } }));
  expect(await cache.get(key)!.text()).toBe(input);
});
