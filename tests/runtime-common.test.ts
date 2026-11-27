import {equalJson,stableJson} from '../packages/runtime-common/src/json.ts';
import {mediaKind,isUploadFormat,mediaUploadMaxBytes} from '@weava/contracts';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { API_VERSION } from '@weava/contracts';
import { digest } from '../packages/runtime-common/src/identity.ts';
import { atomicJson } from '../packages/runtime-common/src/files.ts';
import { inside } from '../packages/core/src/paths-io.ts';
import {
  inside as managedInside,
  within as managedWithin,
  verify as verifyManaged,
} from '../packages/manager/src/state.ts';
import { verifyProgram } from '../packages/core/src/programs.ts';
import { programEntries } from '../packages/runtime-common/src/program-manifest.ts';
import { fixtureProgram } from './fixtures/managed-program.ts';
import {escapeHtml} from '../packages/runtime-common/src/html.ts';
import {escapeWritingHtml} from '../packages/runtime-common/src/writing-format.ts';
import {escape as escapeDocument} from '../packages/core/src/documents.ts';
import {escape as escapeExtension} from '../packages/crypto-extension/src/html.ts';
import { loadInstallation, programFor } from '../packages/manager/src/state.ts';

it('shares HTML escaping across writing, public documents and optional extensions',()=>{
  for(const value of [null,undefined,42,'<&>"\'']){
    const expected=escapeHtml(value);
    expect(escapeDocument(value)).toBe(expected);expect(escapeExtension(value)).toBe(expected);
    expect(escapeWritingHtml(value)).toBe(expected);
  }
  expect(escapeHtml('<&>"\'')).toBe('&lt;&amp;&gt;&quot;&#39;');
});

it.each(['admin/assets/extra.js','web/client/extra.css','runtime/extra.mjs'])('rejects unlisted %s through verification and program selection', path => {
  const home=join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests','unlisted-'+crypto.randomUUID());
  const program=fixtureProgram(home);
  expect(()=>verifyProgram(program.root)).not.toThrow();
  expect(()=>programFor(loadInstallation(home))).not.toThrow();
  mkdirSync(resolve(program.root,path,'..'),{recursive:true});writeFileSync(join(program.root,path),'unlisted');
  expect(()=>verifyProgram(program.root)).toThrow(/程序文件.*校验失败/);
  expect(()=>verifyManaged(program.root)).toThrow(/程序文件.*校验失败/);
  expect(()=>programFor(loadInstallation(home))).toThrow(/程序文件.*校验失败/);
});

it('shares lexical path containment, accepting dot-prefixed names while rejecting parent and sibling escapes', () => {
  const root = resolve((process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests')+'/runtime-common-paths');
  for (const input of ['..notes/file.txt', './file.txt', 'nested/../file.txt', '']) {
    expect(inside(root, input)).toBe(managedInside(root, input));
    expect(inside(root, input)).toBe(resolve(root, input));
  }
  for (const input of ['../file.txt', join(root, '../sibling/file.txt'), 'E:/outside/file.txt']) {
    expect(() => inside(root, input)).toThrow();
    expect(() => managedInside(root, input)).toThrow();
    expect(managedWithin(root, resolve(root, input))).toBe(false);
  }
});
it('uses the same manifest, platform, file and dependency checks for legacy and managed programs', () => {
  const root = join(process.env.WEAVA_TEST_OUTPUT??'D:/Tools/cache/weava/tests', 'runtime-common-' + Date.now()),
    dependency = 'node_modules/test-runtime/index.js';
  mkdirSync(join(root, 'node_modules/test-runtime'), { recursive: true });
  writeFileSync(join(root, dependency), 'export const value=1;');
  const files = [...programEntries, 'runtime/manager.mjs'].map((path) => {
    mkdirSync(resolve(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), 'placeholder');
    return { path, hash: digest('placeholder') };
  });
  const manifest = {
    version: 1,
    id: 'common-test',
    apiVersion: API_VERSION,
    schemaVersion: 14,
    nodeMajor: Number(process.versions.node.split('.')[0]),
    platform: process.platform as string,
    files,
    dependencyFiles: [{ path: dependency, hash: digest('export const value=1;') }],
    dependencyLinks: [],
  };
  const save = (value = manifest) => atomicJson(join(root, 'program.json'), value);
  save();
  expect(verifyProgram(root)).toEqual(verifyManaged(root));
  expect(JSON.parse(readFileSync(join(root, 'program.json'), 'utf8'))).toEqual(manifest);
  save({ ...manifest, platform: 'incompatible-platform' });
  expect(() => verifyProgram(root)).toThrow(/平台/);
  expect(() => verifyManaged(root)).toThrow(/平台/);
  save({ ...manifest, files: files.filter((file) => file.path !== 'runtime/manager.mjs') });
  expect(() => verifyProgram(root)).toThrow(/程序文件.*校验失败/);
  expect(() => verifyManaged(root)).toThrow(/manager.mjs/);
  save();
  writeFileSync(join(root, dependency), 'changed dependency');
  expect(() => verifyProgram(root)).toThrow(/依赖/);
  expect(() => verifyManaged(root)).toThrow(/依赖/);
});

it('compares JSON objects independently of key order while retaining ordered content',()=>{
 expect(equalJson({b:{y:2,x:1},a:undefined},{b:{x:1,y:2}})).toBe(true);
 expect(equalJson({blocks:['first','second']},{blocks:['second','first']})).toBe(false);
 expect(stableJson([undefined,{z:undefined,a:1}])).toBe('[null,{"a":1}]');
});
it('shares media classification without treating every displayed image as an allowed upload',()=>{
 expect(mediaKind('PHOTO.JPG')).toBe('image');expect(mediaKind('drawing.svg')).toBe('image');
 expect(isUploadFormat('drawing.svg')).toBe(false);expect(isUploadFormat('clip.mp4')).toBe(true);
 expect(isUploadFormat('clip.mp4',true)).toBe(false);expect(isUploadFormat('document.pdf')).toBe(true);
 expect(isUploadFormat('picture.jpg.exe')).toBe(false);expect(mediaUploadMaxBytes).toBe(32*1024*1024);
});
