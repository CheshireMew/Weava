import { expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {build} from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { fixtureProgram } from './fixtures/managed-program.ts';
import { atomic, hash, json } from '../packages/manager/src/state.ts';
import { checkpoint, restoreCheckpoint } from '../packages/manager/src/operations.ts';
import { cryptoExtensionTargets, refreshCryptoExtension } from '../packages/manager/src/crypto-extension.ts';
import {cryptoProgramPackage} from '../packages/crypto-extension/program-package.ts';
import {extensionPackagesPath} from '../packages/runtime-common/src/extension-packages.ts';
import {installCryptoSource} from '../packages/crypto-migration/src/crypto-source.ts';

it('keeps shared HTML escaping available in editable installed extension sources',async()=>{
  const destination=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','crypto-source-'+randomUUID());
  installCryptoSource(resolve('packages/crypto-extension/src'),destination,'index');
  expect(readFileSync(join(destination,'crypto-src/html.ts'),'utf8')).toContain("from './shared-html.ts'");
  expect(readFileSync(join(destination,'crypto-src/shared-html.ts'),'utf8')).toBe(readFileSync('packages/runtime-common/src/html.ts','utf8'));
  const result=await build({entryPoints:[join(destination,'index.ts')],bundle:true,platform:'node',format:'esm',packages:'external',write:false});
  expect(result.outputFiles[0].text).toContain('function escapeHtml');
});

function fixture() {
  const home = join(process.env.WEAVA_TEST_OUTPUT ?? 'D:/Tools/cache/weava/tests', 'crypto-update-' + randomUUID());
  const program = fixtureProgram(home), root = join(home, 'site');
  const files = {
    'runtime/crypto-extension.mjs': 'export default async()=>({id:"crypto-blacknico",version:"1.0.1"});',
    'runtime/crypto-assets/index.ts': 'export default async()=>({id:"crypto-blacknico"});',
    'runtime/crypto-assets/video.ts': 'export const endpoint="https://app.notion.com";',
    'runtime/crypto-assets/browser.js': '// video retry',
    'runtime/crypto-assets/announcements.js': '// announcements',
    'runtime/crypto-assets/equities.css': '.eq-list-header {font-size:13px}',
  };
  for (const [path, source] of Object.entries(files)) {
    mkdirSync(dirname(join(program.root, path)), { recursive: true });
    writeFileSync(join(program.root, path), source);
    program.manifest.files.push({ path, hash: hash(source) });
  }
  const packageSource=JSON.stringify({version:1,packages:[cryptoProgramPackage(program.root)]});writeFileSync(join(program.root,extensionPackagesPath),packageSource);program.manifest.files.push({path:extensionPackagesPath,hash:hash(packageSource)});
  mkdirSync(join(root, 'extensions/state'), { recursive: true });
  mkdirSync(join(root, 'extensions/templates'), { recursive: true });
  writeFileSync(join(root, 'extensions/index.mjs'), '// old entry');
  writeFileSync(join(root, 'extensions/index.ts'), '// customized old source');
  writeFileSync(join(root, 'extensions/state/stocks.json'), '{"owned":"cache"}');
  writeFileSync(join(root, 'extensions/templates/stocks.html'), '<p>site template</p>');
  atomic(join(root, 'site.json'), { version: 2, id: 'crypto', port: 4500, features: ['content'], template: 'blank' });
  atomic(join(root, 'program.json'), { version: 2, programId: program.manifest.id });
  const db = new DatabaseSync(join(root, 'weava.sqlite'));
  db.exec('CREATE TABLE records(scope TEXT,id TEXT,data TEXT,PRIMARY KEY(scope,id))');
  db.prepare('INSERT INTO records VALUES(?,?,?)').run('settings', 'site', '{"theme":"library","extensions":{"crypto":{"config":{"owned":"settings"}}}}');
  db.prepare('INSERT INTO records VALUES(?,?,?)').run('extension-installed', 'crypto-blacknico', '{"version":"1.0.0"}');
  db.close();
  return { home, root, program };
}

it('updates compiled and editable business code while preserving site data and rolling all new files back', async () => {
  const { home, root, program } = fixture();
  const before = hash(readFileSync(join(root, 'weava.sqlite')));
  const point = await checkpoint(home, root), recovery = json(join(point, 'recovery.json'));
  recovery.absent.push(...cryptoExtensionTargets(program).filter(path => !existsSync(join(root, path))));
  atomic(join(point, 'recovery.json'), recovery);
  refreshCryptoExtension(program, root);
  expect(readFileSync(join(root, 'extensions/index.ts'), 'utf8')).toContain('./crypto-src/index.ts');
  expect(readFileSync(join(root, 'extensions/crypto-src/video.ts'), 'utf8')).toContain('app.notion.com');
  expect(readFileSync(join(root, 'extensions/templates/stocks.html'), 'utf8')).toBe('<p>site template</p>');
  expect(readFileSync(join(root, 'extensions/templates/equities.css'), 'utf8')).toContain('font-size:13px');
  expect(readFileSync(join(root, 'extensions/state/stocks.json'), 'utf8')).toBe('{"owned":"cache"}');
  expect(hash(readFileSync(join(root, 'weava.sqlite')))).toBe(before);
  expect(json(join(root, 'extensions/program-packages.json')).packages['crypto-blacknico']).toMatchObject({ programId: program.manifest.id, manifestHash: program.manifestHash });
  const restored = restoreCheckpoint(point, root);
  expect(readFileSync(join(root, 'extensions/index.mjs'), 'utf8')).toBe('// old entry');
  expect(readFileSync(join(root, 'extensions/index.ts'), 'utf8')).toBe('// customized old source');
  expect(existsSync(join(root, 'extensions/program-packages.json'))).toBe(false);
  expect(existsSync(join(restored.retained!, 'extensions/program-packages.json'))).toBe(true);
});

it('rejects a custom extension mapping before replacing its entry point', () => {
  const { root, program } = fixture();
  atomic(join(root, 'extensions/manifest.json'), { version: 1, extensions: [] });
  expect(() => refreshCryptoExtension(program, root)).toThrow(/自定义清单/);
  expect(readFileSync(join(root, 'extensions/index.mjs'), 'utf8')).toBe('// old entry');
});
