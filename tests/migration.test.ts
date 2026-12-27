import { it, expect, vi } from 'vitest';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Site, Analytics } from '@weava/core';
import Database from 'better-sqlite3';
import { atomicJson } from '../packages/runtime-common/src/files.ts';
import { digest } from '../packages/runtime-common/src/identity.ts';
import { pendingImport } from '../packages/core/src/import-files.ts';
import { migrateCrypto } from '../packages/crypto-migration/src/migrate.ts';
import { convertCryptoSite } from '../packages/crypto-migration/src/convert.ts';
import { SiteReleases } from '../packages/core/src/site-releases.ts';
it('reuses imported identities and reports target edits without overwriting them', async () => {
  const base =
      (process.env.WEAVA_TEST_OUTPUT ?? 'D:/Tools/cache/weava/tests') + '/migration-' + Date.now(),
    source = join(base, 'source'),
    target = join(base, 'target'),
    capture = join(base, 'capture');
  for (const path of ['source/content/posts', 'capture/site/guides/test'])
    mkdirSync(join(base, path), { recursive: true });
  writeFileSync(
    join(source, 'site.config.json'),
    JSON.stringify({ name: '参考站', domain: 'https://example.com', language: 'zh-CN' }),
  );
  writeFileSync(
    join(source, 'content/posts/test.md'),
    '---\nid: test\nslug: test\ntitle: 原始标题\ndescription: 说明\nauthor: 作者\ncategory: 测试\nstatus: published\n---\n\n原始正文',
  );
  const html =
    '<html><head><title>参考站</title></head><body><nav id="main-nav"><a href="/">首页</a></nav><main><h1>参考页面</h1><article class="article-body"><p>原始正文</p></article></main></body></html>';
  writeFileSync(join(capture, 'site/index.html'), html);
  writeFileSync(join(capture, 'site/guides/test/index.html'), html);
  writeFileSync(join(capture, 'site/equity-catalog.json'), '{}');
  writeFileSync(
    join(capture, 'catalog.json'),
    JSON.stringify({
      pages: [{ id: 'test', url: '/guides/test/', title: '原始标题', category: '测试' }],
      categories: [],
      hidden: [],
    }),
  );
  await migrateCrypto(source, target, capture);
  expect(readFileSync(join(target, 'extensions/index.ts'), 'utf8')).toContain(
    './crypto-src/legacy.ts',
  );
  expect(existsSync(join(target, 'extensions/crypto-src/refresh.ts'))).toBe(true);
  expect(existsSync(join(target, 'extensions/crypto-src/routes.ts'))).toBe(true);
  const initial = new Site(target),
    release = initial.release()!.id;
  initial.close();
  const second = await migrateCrypto(source, target, capture);
  expect('historyCount' in second ? second.historyCount : -1).toBe(0);
  const site = new Site(target);
  expect(site.release()!.id).toBe(release);
  const row = site.store.get('entry', 'test')!;
  const edited = site.saveEntry({ ...row.value, title: '保留站主修改' }, row.revision);
  site.close();
  await expect(migrateCrypto(source, target, capture)).rejects.toThrow(/目标存在修改/);
  const after = new Site(target);
  expect(after.store.get('entry', 'test')!.revision).toBe(edited.revision);
  expect(after.store.get('entry', 'test')!.value.title).toBe('保留站主修改');
  expect(after.release()!.id).toBe(release);
  after.close();

  const wrapper = readFileSync(join(target, 'extensions/index.ts'), 'utf8');
  const sourceFile = join(target, 'extensions/crypto-src/refresh.ts');
  const editableSource =
    readFileSync(sourceFile, 'utf8') + '\n// Instance customization retained on rollback.\n';
  writeFileSync(sourceFile, editableSource);
  const publish = vi.spyOn(SiteReleases.prototype, 'publish').mockImplementationOnce(() => {
    throw new Error('conversion publication failed');
  });
  try {
    await expect(convertCryptoSite(target, target, { apply: true })).rejects.toThrow(
      'conversion publication failed',
    );
  } finally {
    publish.mockRestore();
  }
  expect(readFileSync(join(target, 'extensions/index.ts'), 'utf8')).toBe(wrapper);
  expect(readFileSync(sourceFile, 'utf8')).toBe(editableSource);
  const converted = await convertCryptoSite(target, target, { apply: true });
  expect(converted.release).toBeTruthy();
  expect(readFileSync(join(target, 'extensions/index.ts'), 'utf8')).toContain(
    './crypto-src/index.ts',
  );
  expect(existsSync(join(target, 'extensions/crypto-src/blocks.ts'))).toBe(true);
});

function cryptoFixture() {
  const base = join(
    process.env.WEAVA_TEST_OUTPUT ?? 'D:/Tools/cache/weava/tests',
    'crypto-scope-' + Date.now(),
  );
  const source = join(base, 'source'),
    target = join(base, 'target'),
    capture = join(base, 'capture');
  for (const path of [
    'source/content/posts',
    'source/content/published',
    'source/.cms/versions',
    'capture/site/guides/a',
    'capture/site/guides/b',
    'target',
  ])
    mkdirSync(join(base, path), { recursive: true });
  const descriptor = JSON.stringify({
    version: 2,
    id: 'existing',
    port: 4567,
    features: ['content', 'media', 'analytics'],
    template: 'blog',
    environment: { APP_ENV: 'local' },
    custom: 'retain',
  });
  writeFileSync(join(target, 'site.json'), descriptor);
  writeFileSync(
    join(source, 'site.config.json'),
    JSON.stringify({ name: '原站', domain: 'https://example.com', language: 'zh-CN' }),
  );
  const article = (id: string, body: string, dir = 'posts') =>
    writeFileSync(
      join(source, 'content', dir, id + '.md'),
      '---\nid: ' +
        id +
        '\nslug: ' +
        id +
        '\ntitle: 标题' +
        id +
        '\ndescription: 说明\nauthor: 编辑\ncategory: 指南\nstatus: draft\n---\n\n' +
        body,
    );
  const page = (path: string, body: string) =>
    writeFileSync(
      join(capture, 'site', path, 'index.html'),
      '<html><head></head><body><main><h1>内容</h1><article class="article-body">' +
        body +
        '</article></main></body></html>',
    );
  article('a', '私密稿');
  article('a', '已公开', 'published');
  article('draft', '未发表');
  page('', '首页');
  page('guides/a', '已公开');
  page('guides/b', '初版');
  writeFileSync(join(capture, 'site/equity-catalog.json'), '{}');
  writeFileSync(
    join(capture, 'catalog.json'),
    JSON.stringify({
      pages: ['a', 'b'].map((id) => ({
        id,
        url: '/guides/' + id + '/',
        title: '标题' + id,
        category: '指南',
      })),
      categories: [],
      hidden: [],
    }),
  );
  return {
    source,
    target,
    capture,
    article,
    page,
    descriptor,
    run: (dry = false) => migrateCrypto(source, target, capture, dry),
  };
}
it('retains managed descriptors, never republishes a skipped working copy and detects draft-only edits before writes', async () => {
  const { target, article, page, run, descriptor } = cryptoFixture();
  await run();
  expect.soft(readFileSync(join(target, 'site.json'), 'utf8')).toBe(descriptor);
  page('guides/b', '第二版');
  await run();
  const site = new Site(target);
  try {
    expect.soft(site.release()!.entries.find((row) => row.id === 'a')!.html).toContain('已公开');
    expect(site.store.get('entry', 'a')!.value.document.source).toContain('私密稿');
    expect(site.release()!.entries.find((row) => row.id === 'b')!.html).toContain('第二版');
    const draft = site.store.get('entry', 'draft')!;
    site.saveEntry(
      { ...draft.value, document: { version: 1, format: 'markdown', source: '站主输入' } },
      draft.revision,
    );
  } finally {
    site.close();
  }
  article('draft', '新的来源稿');
  page('guides/b', '第三版');
  for (const dry of [true, false]) await expect(run(dry)).rejects.toMatchObject({ status: 409 });
  const after = new Site(target);
  try {
    expect(after.store.get('entry', 'draft')!.value.document.source).toBe('站主输入');
    expect(after.store.get('entry', 'b')!.value.document.source).toContain('第二版');
  } finally {
    after.close();
  }
});
it('rolls back a late history error across the public release, settings, assets and the stored migration receipt', async () => {
  const { target, source, capture, page, run } = cryptoFixture();
  await run();
  const stats = new Analytics(target);
  stats.collect(
    { id: 'existing-visitor', path: '/', ts: new Date().toISOString(), kind: 'view' },
    'Mozilla/5.0',
    new Set(['/']),
  );
  stats.close();
  mkdirSync(join(source, '.cms/analytics'), { recursive: true });
  const legacy = new Database(join(source, '.cms/analytics/legacy.sqlite'));
  legacy.exec(`CREATE TABLE views(id,ts,path,visitor,session,referrer);
    INSERT INTO views VALUES(1,'2026-01-01T12:00:00Z','/legacy/','visitor','session','');
    CREATE TABLE clicks(id,view_id,ts,path,session,url,label,zone);`);
  legacy.close();
  const site = new Site(target),
    release = site.release()!.id,
    revision = site.settings().revision;
  site.close();
  const report = join(target, 'imports/migration-report.json'),
    previous = readFileSync(report, 'utf8');
  page('guides/b', '不得遗留');
  writeFileSync(join(capture, 'site/equity-catalog.json'), '{"updated":true}');
  writeFileSync(join(source, '.cms/versions/error.json'), '{bad');
  await expect(run()).rejects.toThrow(/JSON/);
  const after = new Site(target);
  try {
    expect.soft(after.settings().revision).toBe(revision);
    expect.soft(after.release()!.id).toBe(release);
    expect.soft(after.store.get('entry', 'b')!.value.document.source).toContain('初版');
    expect
      .soft(readFileSync(join(target, 'imports/public-stock-snapshot.json'), 'utf8'))
      .toBe('{}');
    expect(readFileSync(report, 'utf8')).toBe(previous);
  } finally {
    after.close();
  }

  const beforeRetry = new Analytics(target);
  try {
    expect(beforeRetry.raw.prepare('SELECT id FROM events').all()).toEqual([
      { id: 'existing-visitor' },
    ]);
  } finally {
    beforeRetry.close();
  }
  writeFileSync(join(source, '.cms/versions/error.json'), '{}');
  await run();
  const merged = new Analytics(target);
  try {
    expect(merged.raw.prepare('SELECT path FROM events ORDER BY path').all()).toEqual([
      { path: '/' },
      { path: '/legacy/' },
    ]);
    const row = merged.raw.prepare('SELECT path FROM legacy_sources').get() as { path: string };
    expect(row.path.startsWith(join(target, 'imports')) && existsSync(row.path)).toBe(true);
  } finally {
    merged.close();
  }
}, 30000);
it.each([false, true])(
  'recovers a file switch after interruption using the transaction commit marker (%s)',
  async (committed) => {
    const { target, run } = cryptoFixture();
    await run();
    const id = crypto.randomUUID(),
      journal = pendingImport(target),
      stage = journal.slice(0, -'.import.json'.length) + '.import-' + id;
    const path = 'imports/version.txt';
    mkdirSync(join(stage, 'previous/imports'), { recursive: true });
    writeFileSync(join(stage, 'previous', path), 'old');
    writeFileSync(join(target, path), 'new');
    const site = new Site(target);
    if (committed) site.store.setState('import-attempt', id);
    site.close();
    atomicJson(journal, {
      id,
      files: [{ path, previous: true, hash: digest(Buffer.from('new')) }],
    });
    expect(() => new Site(target)).toThrow(/迁移/);
    await expect(run(true)).rejects.toThrow(/中断/);
    await run();
    expect(readFileSync(join(target, path), 'utf8')).toBe(committed ? 'new' : 'old');
    expect(existsSync(journal)).toBe(false);
  },
  30000,
);
