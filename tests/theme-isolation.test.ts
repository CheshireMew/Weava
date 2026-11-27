import {expect,it} from 'vitest';
import {Window} from 'happy-dom';
import {readFileSync} from 'node:fs';

it('keeps the default shell out of other themes without relying on a site-specific override',()=>{
 const window=new Window(),document=window.document;
 document.head.innerHTML='<style>'+readFileSync('apps/web/src/styles/site.css','utf8').replace(/^@import.*$/gm,'')+'</style>';
 document.body.innerHTML='<header class="site-header wrap"><a class="brand">A different site</a></header>';
 document.body.dataset.theme='default';expect(window.getComputedStyle(document.querySelector('header')!).height).toBe('64px');expect(window.getComputedStyle(document.body).lineHeight).toBe('1.7');
 document.body.dataset.theme='independent';expect(window.getComputedStyle(document.querySelector('header')!).height).not.toBe('64px');expect(window.getComputedStyle(document.querySelector('header')!).paddingLeft).not.toBe('32px');expect(window.getComputedStyle(document.body).lineHeight).not.toBe('1.7');
 window.happyDOM.abort();
});
it('keeps library component padding and typography stable while the shared shell is loaded',()=>{
 const window=new Window(),document=window.document;
 document.head.innerHTML='<style>'+readFileSync('apps/web/src/styles/site.css','utf8').replace(/^@import.*$/gm,'')+'\n'+readFileSync('apps/web/src/styles/library.css','utf8')+'</style>';
 document.body.className='library-theme';document.body.dataset.theme='library';document.body.innerHTML='<header class="site-header"><div class="header-inner"></div></header><section class="start-strip wrap"><div class="start-intro"><h2>First steps</h2></div></section><section class="reading-start wrap"><h2>Questions</h2></section>';
 expect(window.getComputedStyle(document.querySelector('.reading-start')!).paddingLeft).toBe('30px');expect(window.getComputedStyle(document.querySelector('.start-strip')!).paddingLeft).toBe('28px');expect(window.getComputedStyle(document.querySelector('h2')!).fontSize).toBe('17px');expect(window.getComputedStyle(document.querySelector('.site-header')!).height).not.toBe('64px');
 window.happyDOM.abort();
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
