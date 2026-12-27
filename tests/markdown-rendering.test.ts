import {enhancePublicHtml} from '../packages/core/src/public-enhancements.ts';
import {expect, it, vi} from 'vitest';
import {bilibiliPlayer} from '../apps/web/src/api/bilibili-player.ts';
import {responseHeaders} from '../apps/web/src/response-policy.ts';
import {load} from 'cheerio';
import {renderDocument, articleOutline} from '../packages/core/src/documents.ts';
import {composeMetadata, type PageMetadata} from '../packages/core/src/seo.ts';
import MarkdownIt from 'markdown-it';
import {createMarkdownParser} from '../packages/runtime-common/src/markdown.ts';
import {normalizeContentUrl, safeContentUrl} from '@weava/contracts';

const render = (source: string) => load(renderDocument({version: 1, format: 'markdown', source}), null, false);

it.each([
  ['https://www.youtube.com/watch?v=M7lc1UVf-VE&t=1m9s', 'https://www.youtube.com/embed/M7lc1UVf-VE?start=69'],
  ['https://youtu.be/M7lc1UVf-VE?si=share#t=17', 'https://www.youtube.com/embed/M7lc1UVf-VE?start=17'],
  ['https://youtube.com/shorts/M7lc1UVf-VE', 'https://www.youtube.com/embed/M7lc1UVf-VE'],
  ['https://www.bilibili.com/video/BV1nzUYzvEFN/?p=2&t=31.8&spm_id_from=abc', 'https://player.bilibili.com/player.html?bvid=BV1nzUYzvEFN&autoplay=0&p=2&t=31'],
  ['https://m.bilibili.com/video/av101/', 'https://player.bilibili.com/player.html?aid=101&autoplay=0'],
  ['https://b23.tv/someCode?t=9', '/api/v1/bilibili-player?code=someCode&t=9'],
  ['https://x.com/test/status/1891234567890123456/video/1?s=20', 'https://platform.twitter.com/embed/Tweet.html?id=1891234567890123456&dnt=true&lang=zh-cn&hideThread=true'],
  ['https://twitter.com/i/web/status/1234', 'https://platform.twitter.com/embed/Tweet.html?id=1234&dnt=true&lang=zh-cn&hideThread=true'],
])('publishes the same player and source link for Markdown and rich video %s', (url, player) => {
  const rich = renderDocument({version: 1, format: 'lexical', source: {root: {type: 'root', children: [
    {type:'image', kind:'video', src:url, caption:'示例文字'},
  ]}}} as any);
  expect(load(rich)('figcaption').text()).toBe('示例文字');
  for (const $ of [load(rich), render('前文\n\n' + url + '\n\n后文')]) {
    expect($('iframe')).toHaveLength(1);
    expect($('iframe').attr('src')).toEqual(player);
    expect($('iframe').attr('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    expect($('iframe').attr('sandbox')).toContain('allow-same-origin');
    expect($('a.weava-video-source').attr('href')).toBe(url);
    expect($('video')).toHaveLength(0);
  }
});

it('leaves inline URLs, explicit links, code, lookalike domains and authored iframe permissions alone', () => {
  const url = 'https://youtu.be/M7lc1UVf-VE';
  const $ = render(['正文 ' + url, '[' + url + '](' + url + ')', '<' + url + '>', '~~~\n' + url + '\n~~~',
    '    ' + url, '> ' + url, 'https://www.youtube.com.example.org/watch?v=M7lc1UVf-VE',
    'https://youtube.com@unrelated.test/watch?v=M7lc1UVf-VE', 'https://cdn.example.org/file.mp4?source=1&x=2',
    '<iframe src="https://unrelated.test/" sandbox="allow-same-origin"></iframe>'].join('\n\n'));
  expect($('iframe')).toHaveLength(1);
  expect($('iframe').attr('sandbox')).toBe('allow-scripts');
  expect($('video').attr('src')).toBe('https://cdn.example.org/file.mp4?source=1&x=2');
  expect($('a[href="' + url + '"]')).toHaveLength(2);
  const response = new Response();
  responseHeaders({url:new URL('https://example.org/admin/')} as any, response, true);
  const policy = response.headers.get('content-security-policy')!;
  expect(policy).toContain("frame-src 'self' https://www.youtube.com https://player.bilibili.com https://platform.twitter.com;");
  expect(policy).toContain("media-src 'self' blob: https:");
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
});

it('expands b23 short links only to the Bilibili player without fetching an arbitrary destination', async () => {
  const remote = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.redirect('https://www.bilibili.com/video/BV1nzUYzvEFN?p=2'))
    .mockResolvedValueOnce(Response.redirect('https://unrelated.test/video/BV1nzUYzvEFN'));
  try {
    const result = await bilibiliPlayer(new URLSearchParams('code=ExampleA&t=14'));
    expect(result.headers.get('location')).toBe('https://player.bilibili.com/player.html?bvid=BV1nzUYzvEFN&autoplay=0&p=2&t=14');
    expect(remote).toHaveBeenCalledWith('https://b23.tv/ExampleA', expect.objectContaining({redirect:'manual'}));
    expect((await bilibiliPlayer(new URLSearchParams('code=ExampleB'))).status).toBe(502);
    expect((await bilibiliPlayer(new URLSearchParams('code=../bad'))).status).toBe(400);
    expect(remote).toHaveBeenCalledTimes(2);
  } finally {remote.mockRestore();}
});

it.each([
  ['www.bilibili.com/video/BV1nzUYzvEFN', 'https://www.bilibili.com/video/BV1nzUYzvEFN'],
  ['bilibili.com/video/BV1nzUYzvEFN?p=1&start=20#reply', 'https://bilibili.com/video/BV1nzUYzvEFN?p=1&start=20#reply'],
  ['  www.example.com/a%20b  ', 'https://www.example.com/a%20b'],
  ['//example.com/video', 'https://example.com/video'],
  ['https:/example.com/video', 'https://example.com/video'],
  ['http:example.com/video', 'http://example.com/video'],
  ['https//example.com/video', 'https://example.com/video'],
  ['http://example.com:8080/a?b=1#c', 'http://example.com:8080/a?b=1#c'],
  ['HTTPS://example.com/a%20b', 'HTTPS://example.com/a%20b'],
  ['example.com:8443/a b', 'https://example.com:8443/a%20b'],
  ['例子.中国/文章', 'https://例子.中国/文章'],
  ['name+tag@example.com', 'mailto:name+tag@example.com'],
  ['mailto:name@example.com?subject=Hello', 'mailto:name@example.com?subject=Hello'],
  ['tel:+861234567890', 'tel:+861234567890'],
  ['entry:target#section', 'entry:target#section'],
  ['/guide/lesson/?p=2#part', '/guide/lesson/?p=2#part'],
  ['./example.com/lesson', './example.com/lesson'],
  ['../lesson/', '../lesson/'],
  ['guide/lesson/', 'guide/lesson/'],
  ['chapter.html#part', 'chapter.html#part'],
  ['notes.md', 'notes.md'],
  ['download.pdf', 'download.pdf'],
  ['photo.avif', 'photo.avif'],
  ['video.webm', 'video.webm'],
  ['main.ts', 'main.ts'],
  ['component.tsx', 'component.tsx'],
  ['script.cjs', 'script.cjs'],
  ['helper.py', 'helper.py'],
  ['config.yaml', 'config.yaml'],
  ['#section', '#section'],
  ['?page=2', '?page=2'],
])('completes the link %s without changing its intended destination', (source, expected) => {
  expect(normalizeContentUrl(source)).toBe(expected);
  expect(normalizeContentUrl(expected)).toBe(expected);
  expect(safeContentUrl(expected)).toBe(true);
});

it.each(['markdown', 'html', 'lexical'] as const)('completes external links in %s documents while retaining labels and local links', format => {
  const href = 'www.bilibili.com/video/BV1nzUYzvEFN?start=20#reply';
  const source = format === 'markdown' ? `[**原视频**](${href}) [站内](../guide/#part)`
    : format === 'html' ? `<p><a href="${href}"><strong>原视频</strong></a> <a href="../guide/#part">站内</a></p>`
    : {root:{type:'root',children:[{type:'paragraph',children:[{type:'link',url:href,children:[{type:'text',text:'原视频',format:1}]},{type:'link',url:'../guide/#part',children:[{type:'text',text:'站内'}]}]}]}};
  const $ = load(renderDocument({version:1, format, source} as any),null,false);
  expect($('a').first().attr('href')).toBe('https://' + href);
  expect($('a strong').text()).toBe('原视频');
  expect($('a').last().attr('href')).toBe('../guide/#part');
});

it('keeps literal links in code and rejects unsupported link protocols after completion', () => {
  const $ = render('`www.example.com/a`\n\n```text\n[原视频](www.example.com/a)\n```\n\n[网页](https:/example.com/a)');
  expect($('code').first().text()).toBe('www.example.com/a');
  expect($('pre code').text()).toBe('[原视频](www.example.com/a)\n');
  expect($('a').attr('href')).toBe('https://example.com/a');
  for (const url of ['javascript:alert(1)', 'data:text/html,hi', 'https://', 'https://example.com\\wrong'])
    expect(safeContentUrl(normalizeContentUrl(url))).toBe(false);
});

it('preserves relative media filenames when the shared Markdown parser normalizes destinations',()=>{
  const $=render('![本地图片](photo.avif) ![外部图片](www.images.example/photo.avif) [源码](main.ts)');
  expect($('img').map((_i,node)=>$(node).attr('src')).get()).toEqual(['photo.avif','https://www.images.example/photo.avif']);
  expect($('a').attr('href')).toBe('main.ts');
});

it('renders headings, emphasis, escapes, hard breaks, reference links and nested lists', () => {
  const $ = render('# 一级\n\n## 二级\n\n### 三级\n\n#### 四级\n\n##### 五级\n\n###### 六级\n\n**加粗** *斜体* ~~删除~~ `行内 <tag>` \\*星号\\*\n\n第一行  \n第二行\n\n[参考][ref] <https://example.com/auto>\n\n[ref]: https://example.com/a_(b) "参考标题"\n\n3. 第三项\n   - 子项\n4. 第四项');
  expect($('h1,h2,h3,h4,h5,h6')).toHaveLength(6);
  expect($('strong').text()).toBe('加粗'); expect($('em').text()).toBe('斜体'); expect($('s').text()).toBe('删除');
  expect($('code').text()).toBe('行内 <tag>'); expect($.text()).toContain('*星号*'); expect($('br')).toHaveLength(1);
  expect($('a').first().attr('href')).toBe('https://example.com/a_(b)'); expect($('a').first().attr('title')).toBe('参考标题');
  expect($('ol').attr('start')).toBe('3'); expect($('ol ul li').text()).toBe('子项');
});

it.each([
  ['- **观察名单。**挑出优质企业。', '观察名单。', '观察名单。挑出优质企业。'],
  ['**当时状态：**11 月 20 日。', '当时状态：', '当时状态：11 月 20 日。'],
  ['正文**“中文引号”**继续。', '“中文引号”', '正文“中文引号”继续。'],
  ['正文**（补充说明）**继续。', '（补充说明）', '正文（补充说明）继续。'],
  ['正文**「重点」**继续。', '「重点」', '正文「重点」继续。'],
  ['**重要！**请留意。', '重要！', '重要！请留意。'],
  ['**结论……**继续观察。', '结论……', '结论……继续观察。'],
])('renders bold with Chinese punctuation in %s without inserting spaces', (source, bold, text) => {
  const $ = render(source);
  expect($('strong').text()).toBe(bold);
  expect($.text().trim()).toBe(text);
});

it('keeps nested emphasis, links and table cells inside Chinese-punctuation bold', () => {
  const $ = render('***重点。***正文\n\n**结论：*继续观察*。**正文\n\n[**“来源”**](https://example.com/source)\n\n| 项目 |\n| --- |\n| **状态：**有效 |');
  expect($('strong').map((_, el) => $(el).text()).get()).toEqual(['重点。', '结论：继续观察。', '“来源”', '状态：']);
  expect($('strong em,em strong').map((_, el) => $(el).text()).get()).toEqual(['重点。', '继续观察']);
  expect($('a strong').text()).toBe('“来源”');
  expect($('td').text()).toBe('状态：有效');
  expect($.text()).not.toContain('**');
});

it('leaves literal stars, code, destinations, attributes and ordinary delimiter rules intact', () => {
  const literal = '**状态：**正文';
  const $ = render('`' + literal + '`\n\n```md\n' + literal + '\n```\n\n\\*\\*状态：\\*\\*正文\n\n[来源](https://example.com/**状态：**正文 "**标题。**正文")\n\n<span title="**属性。**正文">普通文字</span>\n\n*单星号。*正文\n\n__下划线。__正文\n\n**Note.**next\n\n** 未紧贴文字。**正文\n\n**未闭合。正文');
  expect($('strong,em')).toHaveLength(0);
  expect($('code').first().text()).toBe(literal);
  expect($('pre code').text()).toBe(literal + '\n');
  expect($.text()).toContain(literal);
  expect(decodeURI($('a').attr('href')!)).toBe('https://example.com/**状态：**正文');
  expect($('a').attr('title')).toBe('**标题。**正文');
  const raw = load(createMarkdownParser().render('<span title="**属性。**正文">普通文字</span>'), null, false);
  expect(raw('span').attr('title')).toBe('**属性。**正文');
  expect(raw('strong')).toHaveLength(0);
});

it('keeps the Chinese bold extension local to each Weava parser', () => {
  const source = '**状态：**正文', strict = new MarkdownIt(), before = strict.render(source);
  const first = createMarkdownParser(), second = createMarkdownParser();
  expect(first.render(source)).toContain('<strong>状态：</strong>正文');
  expect(second.render(source)).toBe(first.render(source));
  expect(strict.render(source)).toBe(before);
  expect(new MarkdownIt().render(source)).toBe(before);
  expect(before).toContain('**状态：**正文');
});

it('retains table alignment, escaped pipes and inline formatting', () => {
  const $ = render('| 左列 | 中列 | 右列 |\n| :--- | :---: | ---: |\n| **粗体** | a\\|b | `代码` |');
  expect($('th').map((_i, cell) => $(cell).attr('align')).get()).toEqual(['left','center','right']);
  expect($('td').map((_i, cell) => $(cell).attr('align')).get()).toEqual(['left','center','right']);
  expect($('td').eq(1).text()).toBe('a|b'); expect($('td strong').text()).toBe('粗体'); expect($('td code').text()).toBe('代码');
});

it('renders checked and unchecked tasks as read-only checkboxes', () => {
  const $ = render('- [x] 已完成\n- [ ] 待完成\n  - [x] 嵌套任务');
  expect($('input[type="checkbox"]')).toHaveLength(3);
  expect($('input[checked]')).toHaveLength(2); expect($('input[disabled]')).toHaveLength(3);
  expect($.text()).not.toContain('[x]');
});

it.each([
  ['backticks', '```js\nconst x = "<tag>";\n\n\tcall();\n```', 'const x = "<tag>";\n\n\tcall();\n'],
  ['tildes', '~~~python\nprint("你好")\n~~~', 'print("你好")\n'],
  ['indentation', '    first()\n\n      next()\n', 'first()\n\n  next()\n'],
  ['nested fence', '````markdown\n```js\nrun()\n```\n````', '```js\nrun()\n```\n'],
])('renders %s code with an exact copy source', (_name, markdown, expected) => {
  const $ = render(markdown);
  expect($('[data-copy-code]')).toHaveLength(1);
  expect(decodeURIComponent($('pre').attr('data-code-source')!)).toBe(expected);
  expect($('pre code').text()).toBe(expected);
  expect($('.code-line')).toHaveLength(expected.split('\n').length - 1);
});

it('keeps image links, image titles and HTML detail content readable', () => {
  const $ = render('[![图片](https://example.com/a_(b).png "图片标题")](https://example.com/full)\n\n<details><summary>展开说明</summary><p>完整内容</p></details>');
  expect($('img').attr('src')).toBe('https://example.com/a_(b).png'); expect($('img').attr('title')).toBe('图片标题');
  expect($('img').parent().attr('href')).toBe('https://example.com/full'); expect($('details summary').text()).toBe('展开说明'); expect($('details p').text()).toBe('完整内容');
});

it('keeps duplicate headings and fourth-level outline links unique without indexing code headings', () => {
  const result = articleOutline(renderDocument({version:1,format:'markdown',source:'## 同名\n\n### 同名\n\n#### 四级\n\n```md\n## 代码里的标题\n```'}));
  expect(result.items).toHaveLength(3); expect(new Set(result.items.map(item => item.id)).size).toBe(3);
  const $ = load(result.html); for (const item of result.items) expect($('[id="'+item.id+'"]').text()).toBe(item.title);
});

it('provides code copying for direct extension previews and lets embedded previews use the parent handler', () => {
  const meta = {title:'预览',socialTitle:'预览',description:'',canonical:'https://example.com/post/',robots:'noindex',language:'zh-CN',siteName:'站点',ogType:'article',schema:{'@context':'https://schema.org','@graph':[]}} as unknown as PageMetadata;
  const html = '<html><head></head><body>' + renderDocument({version:1,format:'markdown',source:'```txt\ncopy\n```'}) + '<script>unrelated()</script></body></html>';
  const direct = load(composeMetadata(html, meta, {preview:true}));
  expect(direct('script:not([type="application/ld+json"])').map((_i,node)=>direct(node).attr('src')).get()).toEqual(['/weava-code.js']);
  const embedded = load(composeMetadata(html, meta, {preview:true,embedded:true}));
  expect(embedded('script:not([type="application/ld+json"])')).toHaveLength(0);
});

it.each([['en-US','en','X post','Open original'],['ja','ja','X のポスト','元のリンクを開く'],['zh-TW','zh-tw','X 貼文','開啟原始連結']])('localizes stored visitor players and short-link failures for %s',async(language,code,title,label)=>{
 const html=renderDocument({version:1,format:'markdown',source:'https://x.com/test/status/1234\n\nhttps://b23.tv/test'+code.replace('-','')});
 const $=load(enhancePublicHtml(html,{language}));
 expect($('iframe').first().attr('title')).toBe(title);
 expect($('iframe').first().attr('src')).toContain('lang='+code);
 expect($('.weava-video-source').first().text()).toContain(label);
 const params=new URL($('iframe').last().attr('src')!,'https://example.com').searchParams;
 expect(params.get('lang')).toBe(code);
 const request=vi.spyOn(globalThis,'fetch').mockRejectedValueOnce(new Error('offline'));
 try {expect(await (await bilibiliPlayer(params)).text()).not.toContain('无法加载视频');}
 finally {request.mockRestore();}
});
