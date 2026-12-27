import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installCryptoSource } from './crypto-source.ts';
export async function installCryptoExtension(target: string, stage: string) {
  const framework = process.env.WEAVA_FRAMEWORK ?? resolve(import.meta.dirname, '../../..');
  const source = join(framework, 'packages/crypto-extension/src');
  const extensionSource = existsSync(join(source, 'legacy.ts'))
    ? source
    : join(framework, 'runtime/crypto-assets');
  const existing = join(target, 'extensions/index.ts');
  const extensionTarget = existsSync(existing) ? existing : join(stage, 'extensions/index.ts');
  if (!existsSync(existing) && existsSync(join(target, 'extensions/index.mjs')))
    throw new Error('目标已有独立扩展，请先确认可编辑的扩展入口。');
  if (!existsSync(extensionTarget))
    installCryptoSource(extensionSource, join(stage, 'extensions'), 'legacy');
  await build({
    entryPoints: [extensionTarget],
    outfile: join(stage, 'extensions/index.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    nodePaths: [join(framework, 'node_modules')],
    banner: {
      js: 'import { createRequire as _createRequire } from "node:module"; const require = _createRequire(import.meta.url);',
    },
  });
}
