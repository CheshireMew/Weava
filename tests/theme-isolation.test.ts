import {expect,it} from 'vitest';
import {Window} from 'happy-dom';
import {readFileSync} from 'node:fs';
import {renderArticleBody} from '../apps/web/src/themes/article-body.ts';
import {addOwnerNavigation} from '../packages/core/src/owner-navigation.ts';

it('keeps newsletter author, date and owner edit link inline without changing list dates',()=>{
 const window=new Window(),document=window.document;
 const html='<html><head></head><body class="newsletter" data-theme="newsletter"><main>'+renderArticleBody('<header class="article-heading"><h1>文章</h1><div class="meta">柴郡 · <time>2026年12月18日</time></div></header>')+'</main><article class="nl-card"><time>列表日期</time></article></body></html>';
 document.write(addOwnerNavigation(html,{owner:true,adminPath:'/admin',label:'管理',entry:{id:'article',label:'编辑'}}));
 document.head.innerHTML+='<style>'+readFileSync('apps/web/src/styles/site.css','utf8').replace(/^@import.*$/gm,'')+'\n'+readFileSync('apps/web/src/styles/newsletter.css','utf8')+'</style>';
 try {
  expect(window.getComputedStyle(document.querySelector('.meta time')!).display).toBe('inline');
  expect(window.getComputedStyle(document.querySelector('.meta [data-weava-edit-entry]')!).display).toBe('inline-flex');
  expect(window.getComputedStyle(document.querySelector('.nl-card time')!).display).toBe('block');
 } finally {window.happyDOM.abort();}
});

it('keeps the default shell out of other themes without relying on a site-specific override',()=>{
 const window=new Window(),document=window.document;
 document.head.innerHTML='<style>'+readFileSync('apps/web/src/styles/site.css','utf8').replace(/^@import.*$/gm,'')+'</style>';
 document.body.innerHTML='<header class="site-header wrap"><a class="brand">A different site</a></header>';
 document.body.dataset.theme='default';expect(window.getComputedStyle(document.querySelector('header')!).height).toBe('64px');expect(window.getComputedStyle(document.body).lineHeight).toBe('1.7');
 document.body.dataset.theme='independent';expect(window.getComputedStyle(document.querySelector('header')!).height).not.toBe('64px');expect(window.getComputedStyle(document.querySelector('header')!).paddingLeft).not.toBe('32px');expect(window.getComputedStyle(document.body).lineHeight).not.toBe('1.7');
 window.happyDOM.abort();
});

it('uses one reading column for the default article heading and body without narrowing other templates',()=>{
 const window=new Window(),document=window.document;
 document.head.innerHTML='<style>'+readFileSync('apps/web/src/styles/site.css','utf8').replace(/^@import.*$/gm,'')+'</style>';
 document.body.dataset.theme='default';document.body.innerHTML='<main class="reading"><div class="template-article"><header class="article-heading"><h1>标题</h1></header><article class="prose"><p>正文</p></article></div></main>';
 expect(window.getComputedStyle(document.querySelector('.prose')!).maxWidth).toBe('none');expect(parseFloat(window.getComputedStyle(document.querySelector('.prose')!).marginInline)).toBe(0);
 document.body.dataset.theme='newsletter';document.body.innerHTML='<div class="template-article"><article class="prose">另一主题的正文</article></div>';expect(window.getComputedStyle(document.querySelector('.prose')!).maxWidth).toBe('72ch');
 window.happyDOM.abort();
});
it('keeps library component padding and typography stable while the shared shell is loaded',()=>{
 const window=new Window(),document=window.document;
 document.head.innerHTML='<style>'+readFileSync('apps/web/src/styles/site.css','utf8').replace(/^@import.*$/gm,'')+'\n'+readFileSync('apps/web/src/styles/library.css','utf8')+'</style>';
 document.body.className='library-theme';document.body.dataset.theme='library';document.body.innerHTML='<header class="site-header"><div class="header-inner"></div></header><section class="start-strip wrap"><div class="start-intro"><h2>First steps</h2></div></section><section class="reading-start wrap"><h2>Questions</h2></section>';
 expect(window.getComputedStyle(document.querySelector('.reading-start')!).paddingLeft).toBe('30px');expect(window.getComputedStyle(document.querySelector('.start-strip')!).paddingLeft).toBe('28px');expect(window.getComputedStyle(document.querySelector('h2')!).fontSize).toBe('17px');expect(window.getComputedStyle(document.querySelector('.site-header')!).height).not.toBe('64px');
 window.happyDOM.abort();
});

it('keeps both library article containers at the column width instead of centering nested 72ch bodies',()=>{
 const window=new Window(),document=window.document;
 document.head.innerHTML='<style>'+readFileSync('apps/web/src/styles/site.css','utf8').replace(/^@import.*$/gm,'')+'\n'+readFileSync('apps/web/src/styles/library.css','utf8')+'</style>';
 document.body.className='library-theme';document.body.innerHTML='<div class="article-layout"><div class="article-main"><header class="article-heading"><h1>标题</h1></header><article class="article-body prose"><article class="prose"><p>正文</p></article></article></div><aside class="article-toc"></aside></div>';
 try {
  for(const body of document.querySelectorAll('.article-body,.article-body > .prose')) {
   const style=window.getComputedStyle(body);expect(style.maxWidth).toBe('none');expect(style.marginInline).not.toBe('auto');
  }
 }finally{window.happyDOM.abort();}
});
it('preserves newsletter page edges, skip links and nested navigation after default styles are isolated',()=>{
 const window=new Window(),document=window.document;
 document.head.innerHTML='<style>'+readFileSync('apps/web/src/styles/site.css','utf8').replace(/^@import.*$/gm,'')+'\n'+readFileSync('apps/web/src/styles/newsletter.css','utf8')+'</style>';
 document.body.className='newsletter';document.body.dataset.theme='newsletter';
 document.body.innerHTML='<a class="skip" href="#main">Skip to content</a><nav class="nl-navigation"><div class="nav-branch"><a href="/">Home</a><div class="nav-children"><a href="/guide/">Guide</a></div></div></nav><main id="main"></main>';
 try{
  expect(window.getComputedStyle(document.body).margin).toBe('0px');
  const skip=window.getComputedStyle(document.querySelector('.skip')!);
  expect(skip.position).toBe('absolute');expect(parseFloat(skip.left)).toBeLessThan(0);
  expect(window.getComputedStyle(document.querySelector('.nav-branch')!).position).toBe('relative');
  const menu=window.getComputedStyle(document.querySelector('.nav-children')!);
  expect(menu.position).toBe('absolute');expect(menu.display).toBe('none');
 }finally{window.happyDOM.abort();}
});
