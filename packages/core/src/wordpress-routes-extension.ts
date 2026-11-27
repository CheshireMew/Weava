import { existsSync, readFileSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { WeavaError } from '@weava/contracts';
import { digest } from '../../runtime-common/src/identity.ts';
import { atomicJson } from '../../runtime-common/src/files.ts';
import { wordpressCompatibilityExtension } from './wordpress-compat.ts';
import type { RouteConflict } from './wordpress-routes-schema.ts';

export function inspectWordPressCompatibility(target: string, conflicts: RouteConflict[]) {
  const folder = join(target, 'extensions'),
    extensionPath = join(folder, 'wordpress-compat.mjs');
  const managedPreviousExtensions = [
    '4ca9de38f071b4bd069cd6eabd0d556a6bda7c650c5dc8ccef62d0fd0fec2af8',
    '6d31745b06e0dff1b1df2c376b5313b672d0d4a939ef95bea27d31ec8de026cf',
  ];
  if (
    existsSync(extensionPath) &&
    readFileSync(extensionPath, 'utf8') !== wordpressCompatibilityExtension &&
    !managedPreviousExtensions.includes(digest(readFileSync(extensionPath)))
  )
    conflicts.push({
      path: 'extensions/wordpress-compat.mjs',
      reason: '兼容扩展已经被修改',
    });
  const manifestPath = join(folder, 'manifest.json');
  if (!existsSync(manifestPath) && existsSync(join(folder, 'index.mjs')))
    throw new WeavaError('请先将现有单文件扩展登记到扩展清单，再安装 WordPress 兼容扩展。');
  const manifest = existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, 'utf8'))
    : { version: 1, extensions: [] };
  const installed = manifest.extensions.find((item: any) => item.id === 'wordpress-compat');
  if (installed && (installed.file !== 'wordpress-compat.mjs' || !installed.enabled))
    conflicts.push({
      path: 'extensions/manifest.json',
      reason: '现有兼容扩展的设置需要人工核对',
    });
  if (!installed)
    manifest.extensions.push({
      id: 'wordpress-compat',
      file: 'wordpress-compat.mjs',
      enabled: true,
    });
  return { folder, extensionPath, manifestPath, manifest, installed };
}

export function writeWordPressCompatibility(
  plan: ReturnType<typeof inspectWordPressCompatibility>,
  archive: string,
) {
  const { folder, extensionPath, manifestPath, manifest, installed } = plan;
  mkdirSync(folder, { recursive: true });
  if (!existsSync(extensionPath))
    writeFileSync(extensionPath, wordpressCompatibilityExtension, {
      flag: 'wx',
    });
  else if (readFileSync(extensionPath, 'utf8') !== wordpressCompatibilityExtension) {
    const previous = join(
      archive,
      'wordpress-compat-' + digest(readFileSync(extensionPath)) + '.mjs',
    );
    if (!existsSync(previous)) copyFileSync(extensionPath, previous);
    writeFileSync(extensionPath, wordpressCompatibilityExtension);
  }
  if (!installed) atomicJson(manifestPath, manifest);
}
