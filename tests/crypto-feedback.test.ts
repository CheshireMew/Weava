import { expect, it } from 'vitest';
import { feedbackTarget } from '../packages/crypto-extension/src/feedback.ts';
import { cryptoRoutes } from '../packages/crypto-extension/src/routes.ts';
import { cryptoBlocks } from '../packages/crypto-extension/src/blocks.ts';
import { CRYPTO_VERSION } from '../packages/crypto-extension/src/version.ts';

it('consolidates feedback query links and retains the source page after a permanent redirect', async () => {
  const domain='https://crypto.blacknico.com', href='/feedback/?page=%2Flearn%2Fhello%2F';
  const target='/feedback/#page=%2Flearn%2Fhello%2F';
  expect(feedbackTarget(href,domain)).toBe(target);
  expect(feedbackTarget('https://other.example'+href,domain)).toBeNull();
  expect(feedbackTarget('/learn/?page=2',domain)).toBeNull();
  expect(feedbackTarget('/feedback/#page=x',domain)).toBeNull();
  const state={videoSources:{}} as any;
  const redirect=await cryptoRoutes(state)(new Request(domain+href),{});
  expect(redirect?.status).toBe(301);
  expect(redirect?.headers.get('location')).toBe(target);
  const html=cryptoBlocks(state).transformHtml('<a href="'+href+'">反馈</a><textarea id="feedback-text"></textarea>',{settings:{domain,extensions:{}}});
  expect(html).toContain('href="'+target+'"');
  expect(html).not.toContain('/feedback/?page=');
  expect(html).toContain('src="/crypto-business.js?v='+CRYPTO_VERSION+'"');
});

it('restores the feedback field removed by rich-text sanitization',()=>{
  const html=cryptoBlocks({videoSources:{}} as any).transformHtml('<div class="feedback-record">问题记录<button id="copy-feedback">复制问题记录</button></div>',{settings:{domain:'https://crypto.blacknico.com',extensions:{}}});
  expect(html).toContain('<textarea id="feedback-text"');
  expect(html).toContain('aria-label="问题记录"');
  expect(html).toContain('src="/crypto-business.js?v='+CRYPTO_VERSION+'"');
  expect(cryptoBlocks({videoSources:{}} as any).transformHtml(html,{settings:{domain:'https://crypto.blacknico.com',extensions:{}}}).match(/<textarea/g)).toHaveLength(1);
});

it('versions the site business assets while retaining unrelated script URLs',()=>{
  const html=cryptoBlocks({videoSources:{}} as any).transformHtml('<script src="/announcements.js?v=old"></script><link rel="stylesheet" href="/equities.css"><script src="https://other.example/crypto-business.js"></script>',{settings:{domain:'https://crypto.blacknico.com',extensions:{}}});
  expect(html).toContain('/announcements.js?v='+CRYPTO_VERSION);
  expect(html).toContain('/equities.css?v='+CRYPTO_VERSION);
  expect(html).toContain('src="https://other.example/crypto-business.js"');
  expect(html).not.toContain('v=old');
});
