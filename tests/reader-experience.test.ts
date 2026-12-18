import { afterEach, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { readFileSync } from 'node:fs';
import { load } from 'cheerio';
import { enhancePublicHtml } from '../packages/core/src/public-enhancements.ts';
import { renderNavigation, resolveContentLinks } from '../packages/core/src/render-links.ts';
import { siteDictionary } from '@weava/contracts';
import { responsiveImages } from '../packages/core/src/media-display.ts';

const ui = readFileSync('apps/web/public/weava-ui.js', 'utf8');
const styles = readFileSync('apps/web/public/weava-ui.css', 'utf8');
const windows: Window[] = [];
afterEach(async () => { for (const window of windows.splice(0)) await window.happyDOM.close(); });
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
function reader(html: string, theme = 'default') {
  const window = new Window({ url: 'https://site.test/article/' }); windows.push(window);
  window.document.head.innerHTML = '<style>' + styles + '</style>';
  window.document.body.className = theme; window.document.body.innerHTML = html;
  window.eval(ui);
  return window;
}

it.each(['<article data-article-body>', '<nav>'])('completes cached public links inside %s without requiring an article to be republished', open => {
  const close = open.startsWith('<article') ? '</article>' : '</nav>';
  const html = '<html><body>' + open + '<a href="www.bilibili.com/video/BV1nzUYzvEFN">原视频</a><a href="http://example.com/a">HTTP</a><a href="/guide/#part">站内</a>' + close + '</body></html>';
  const $ = load(enhancePublicHtml(html,{language:'zh-CN'}));
  expect($('a').map((_i,node)=>$(node).attr('href')).get()).toEqual(['https://www.bilibili.com/video/BV1nzUYzvEFN','http://example.com/a','/guide/#part']);
});

it('provides shared assets once and in dependency order to custom HTML without a theme-owned script list', () => {
  const input = '<html><head><link rel="canonical" href="https://site.test/article/"></head><body><main><article data-article-body><div class="code-block"><button data-copy-code></button><pre></pre></div><button data-article-action="share">Share</button></article></main><script src="/weava-article.js" defer></script></body></html>';
  const html = enhancePublicHtml(input, {language:'en'}), $ = load(html);
  expect($('script[src]').map((_i, el) => $(el).attr('src')).get()).toEqual(['/weava-ui.js','/weava-code.js','/weava-article-copy.js','/weava-article.js']);
  expect($('body').attr('data-canonical')).toBe('https://site.test/article/');
  expect(JSON.parse($('#weava-i18n').text())['编辑']).toBe('Edit');
  expect(enhancePublicHtml(html, {language:'en'})).toBe(html);
  expect($('link[href="/weava-ui.css"]')).toHaveLength(1);
});

it.each([
  ['<button data-weava-menu aria-controls="nav">菜单</button><nav id="nav"></nav>', '/weava-ui.js'],
  ['<details data-library-catalog><summary>主题</summary></details>', '/weava-library.js'],
  ['<details data-library-toc><summary>目录</summary></details>', '/weava-library.js'],
  ['<aside data-toc><button data-toc-toggle>目录</button></aside>', '/weava-article.js'],
  ['<button data-zoom="/image.png"><img src="/image.png"></button>', '/weava-ui.js'],
])('loads standalone reader controls for %s without requiring unrelated article markup', (body, script) => {
  const $ = load(enhancePublicHtml('<html><body>' + body + '</body></html>',{language:'zh-CN'}));
  const scripts = $('script[src]').map((_i,node)=>$(node).attr('src')).get();
  expect(scripts).toContain(script);expect(scripts.filter(src=>src==='/weava-ui.js')).toHaveLength(1);
});

it('replaces versioned shared scripts once while preserving third-party scripts', () => {
  const html='<html><body><article data-article-body><button data-article-action="share">分享</button></article><script src="/weava-ui.js?v=old"></script><script src="/weava-article.js?v=old#cache"></script><script src="https://cdn.test/weava-article.js?v=other"></script></body></html>';
  const $=load(enhancePublicHtml(html,{language:'zh-CN'}));
  expect($('script[src]').map((_i,node)=>$(node).attr('src')).get()).toEqual(['https://cdn.test/weava-article.js?v=other','/weava-ui.js','/weava-article-copy.js','/weava-article.js']);
});

it('retains link text for a malformed content reference and reports a useful publication error', () => {
  const html='<p><a href="entry:bad%"><strong>关联文字</strong></a></p>',release={entries:[]} as any;
  expect(resolveContentLinks(html,release)).toBe('<p><strong>关联文字</strong></p>');
  expect(()=>resolveContentLinks(html,release,true)).toThrow('关联内容地址编码无效');
});

it('keeps embedded previews unchanged and standalone previews limited to local code copying', () => {
  const input = '<html><body><article data-article-body><button data-copy-code></button><button data-article-action="share"></button></article></body></html>';
  expect(enhancePublicHtml(input, {language:'zh-CN',preview:true,embedded:true})).toBe(input);
  const $ = load(enhancePublicHtml(input, {language:'zh-CN',preview:true}));
  expect($('script[src]').map((_i, el) => $(el).attr('src')).get()).toEqual(['/weava-ui.js','/weava-code.js']);
  expect($('body').attr('data-weava-preview')).toBe('true');
});

it.each(['library-theme','newsletter','default'])('provides visible feedback and respects hidden comment controls in %s', theme => {
  const window = reader('<section class="nl-comments"><div class="nl-captcha" hidden>验证码</div></section>',theme);
  window.document.head.innerHTML += '<style>' + readFileSync('apps/web/src/styles/' + (theme==='library-theme'?'library':theme==='newsletter'?'newsletter':'site') + '.css','utf8').replace(/^@import.*$/gm,'') + '</style>';
  window.eval('window.WeavaUI.notify("已复制")');
  const toast = window.document.querySelector('[data-weava-toast]')!;
  expect(window.getComputedStyle(toast).position).toBe('fixed');
  expect(toast.textContent).toBe('已复制');
  expect(window.getComputedStyle(window.document.querySelector('[hidden]')!).display).toBe('none');
});

it('makes nested navigation usable by click and Escape while preserving parent links', () => {
  const html = renderNavigation([{label:'资料',url:'/resources/',children:[{label:'课程',url:'/course/',children:[{label:'第一课',url:'/lesson/'}]}]}]);
  const window = reader('<header><nav>' + html + '</nav></header>');
  const [parent,child] = [...window.document.querySelectorAll('[data-weava-nav-toggle]')] as any[];
  const panel = window.document.getElementById(parent.getAttribute('aria-controls')) as any;
  parent.click(); expect(panel.hidden).toBe(false); expect(parent.getAttribute('aria-expanded')).toBe('true');
  child.click(); expect(panel.hidden).toBe(false); expect(child.getAttribute('aria-expanded')).toBe('true');
  window.document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  expect(child.getAttribute('aria-expanded')).toBe('false'); expect(window.document.activeElement).toBe(child);
  expect(window.document.querySelector('a')!.getAttribute('href')).toBe('/resources/');
  window.document.body.click(); expect(panel.hidden).toBe(true);
});

it('uses one mobile menu behavior for the default and library controls', () => {
  for (const className of ['menu-button','mobile-menu']) {
    const window = reader(`<header><button class="${className}" aria-expanded="false" aria-controls="nav">菜单</button><nav id="nav"><a href="/">首页</a></nav></header>`);
    const button = window.document.querySelector('button')!;
    button.click(); expect(button.getAttribute('aria-expanded')).toBe('true'); expect(window.document.getElementById('nav')!.classList.contains('open')).toBe(true);
    window.document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    expect(button.getAttribute('aria-expanded')).toBe('false'); expect(window.document.activeElement).toBe(button);
  }
});

it('falls back from the clipboard API and restores the reader selection and focus', async () => {
  const window = reader('<input value="正在输入"><p>文章正文</p>');
  const input = window.document.querySelector('input')!; input.focus(); input.setSelectionRange(1,3);
  let copied = '';
  Object.defineProperty(window.navigator,'clipboard',{value:{writeText:async()=>{throw new Error('unavailable');}}});
  (window.document as any).execCommand = () => {copied=window.document.querySelector('textarea')!.value;return true;};
  await window.eval('window.WeavaUI.copyText("完整代码和中文")');
  expect(copied).toBe('完整代码和中文'); expect(window.document.activeElement).toBe(input);expect(input.selectionStart).toBe(1);expect(input.selectionEnd).toBe(3);
  expect(window.document.querySelector('textarea')).toBeNull();
});

it('opens the original image, supports scaling and returns focus on close without hijacking links', () => {
  const window = reader('<article class="prose"><img src="/small.webp" data-weava-original="/original.png" alt="示意图"><a href="/source/"><img src="/linked.png"></a></article>');
  const trigger = window.document.querySelector('[data-weava-zoom]') as any; trigger.click();
  const dialog = window.document.querySelector('[data-weava-lightbox]') as any;
  expect(dialog.querySelector('img').getAttribute('src')).toBe('/original.png');
  dialog.querySelector('button').click(); expect(dialog.classList.contains('weava-original-size')).toBe(true);
  dialog.close(); expect(window.document.querySelector('[data-weava-lightbox]')).toBeNull(); expect(window.document.activeElement).toBe(trigger);
  expect(window.document.querySelector('a [data-weava-zoom]')).toBeNull();
});

it('keeps the original media address when responsive output selects a smaller derivative', () => {
  const original='/media/aaaaaaaaaaaaaaaaaaaaaaaa.png';
  const html=responsiveImages({media:{version:()=>'1',get:()=>({value:{width:2000,height:1000,derivatives:[{url:'/media/small.webp',width:960}]}}) as any}},'<img src="'+original+'">');
  const $=load(html);expect($('img').attr('src')).toBe('/media/small.webp');expect($('img').attr('data-weava-original')).toBe(original);
});

it('copies code through the same fallback without leaving the button disabled', async () => {
  const window=reader('<div class="code-block"><button data-copy-code></button><pre data-code-source="'+encodeURIComponent('const 中文 = 1;')+'"></pre></div>');
  let copied='';Object.defineProperty(window.navigator,'clipboard',{value:{writeText:async(value:string)=>{copied=value;}}});
  window.eval(readFileSync('apps/web/public/weava-code.js','utf8'));
  const button=window.document.querySelector('button')!;button.click();await tick();
  expect(copied).toBe('const 中文 = 1;');expect(button.disabled).toBe(false);expect(button.textContent).toBe('已复制');
});

it('shares an article without requiring comments or a reader session', async () => {
  const window=reader('<script id="weava-i18n" type="application/json">'+JSON.stringify(siteDictionary('en'))+'</script><h1>文章</h1><button data-article-action="share">Share</button>');
  let copied='';Object.defineProperty(window.navigator,'clipboard',{value:{writeText:async(value:string)=>{copied=value;}}});
  window.eval(readFileSync('apps/web/public/weava-article.js','utf8'));window.document.querySelector('button')!.click();await tick();
  expect(copied).toBe('https://site.test/article/');expect(window.document.querySelector('[role="status"]')!.textContent).toBe('Link copied');
});

it('copies readable article content without edit/share controls or the image preview button', () => {
  const window=reader('<article data-article-body class="prose"><h1>标题</h1><a data-weava-edit-entry>编辑</a><p>第一段</p><p>第二段</p><img src="/small.webp" data-weava-original="/original.png"><div data-article-actions><button>分享</button></div></article>');
  window.eval(readFileSync('apps/web/public/weava-article-copy.js','utf8'));
  const range=window.document.createRange();range.selectNodeContents(window.document.querySelector('article')!);window.document.getSelection()!.addRange(range);
  const copied:Record<string,string>={},event=new window.Event('copy',{bubbles:true,cancelable:true});
  Object.defineProperty(event,'clipboardData',{value:{setData:(type:string,value:string)=>{copied[type]=value;}}});
  window.document.dispatchEvent(event);
  expect(copied['text/html']).not.toContain('button');expect(copied['text/html']).not.toContain('编辑');expect(copied['text/html']).toContain('src="https://site.test/original.png"');
  expect(copied['text/plain']).toBe('标题\n\n第一段\n\n第二段');
});

it.each([false,true])('copies a legacy original image without its button, including an image-only selection (%s)', imageOnly => {
  const window=reader('<article data-article-body class="prose"><p>第一段</p><figure><button data-zoom="/original.png"><img src="/optimized/1280.webp" data-weava-original="/optimized/1280.webp"></button></figure></article>');
  window.eval(readFileSync('apps/web/public/weava-article-copy.js','utf8'));
  const range=window.document.createRange();
  if(imageOnly)range.selectNode(window.document.querySelector('img')!);else range.selectNodeContents(window.document.querySelector('article')!);
  window.document.getSelection()!.addRange(range);
  const copied:Record<string,string>={},event=new window.Event('copy',{bubbles:true,cancelable:true});
  Object.defineProperty(event,'clipboardData',{value:{setData:(type:string,value:string)=>{copied[type]=value;}}});window.document.dispatchEvent(event);
  expect(copied['text/html']).toContain('src="https://site.test/original.png"');
  expect(copied['text/html']).not.toContain('button');expect(copied['text/html']).not.toContain('data-zoom');
});

it('marks only the closest same-site navigation ancestor as the current location', () => {
  const nav=[{label:'首页',url:'/'},{label:'资料',url:'/resources/'},{label:'课程',url:'/resources/course/'},{label:'别站',url:'https://other.test/resources/course/'}];
  const $=load(renderNavigation(nav,'/resources/course/lesson/'));
  expect($('a[aria-current="location"]').attr('href')).toBe('/resources/course/');
  expect($('a[aria-current]')).toHaveLength(1);
  const exact=load(renderNavigation(nav,'/resources/'));expect(exact('a[aria-current="page"]').attr('href')).toBe('/resources/');
});
