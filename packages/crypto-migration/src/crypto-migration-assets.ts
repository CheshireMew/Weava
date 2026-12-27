import { digestFile } from '@weava/core/runtime';
import { type Site } from '@weava/core/site';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { walk } from '../../runtime-common/src/files.ts';
import { digest } from '../../runtime-common/src/identity.ts';
import { read, type CryptoMigrationSource } from './crypto-migration-source.ts';
export function stageCryptoAssets(input: CryptoMigrationSource, stage: string) {
  const { source, target, publicRoot, capture } = input;
  const files = new Map<string, string>();
  const media = join(source, 'public/media');
  const video = /\.(mp4|m4v|mov|webm)$/i;
  for (const file of walk(media)) {
    const path = join('media', relative(media, file));
    if (!video.test(file) && !existsSync(join(target, path))) files.set(path, file);
  }
  for (const file of walk(publicRoot)) {
    if (file.endsWith('index.html') || video.test(file)) continue;
    const path = relative(publicRoot, file);
    files.set(
      path.startsWith('media/') || path.startsWith('media\\') ? path : join('themes/crypto', path),
      file,
    );
  }
  const archiveFiles = [
    ...walk(join(source, 'content')),
    ...walk(join(source, '.cms/versions')),
    ...walk(join(source, '.cms/management')),
  ].filter((f) => !f.endsWith('.pyc'));
  for (const file of archiveFiles) {
    const path = join('imports/legacy', relative(source, file));
    if (!existsSync(join(target, path))) files.set(path, file);
  }
  for (const name of [
    'video-sources.json',
    'exchange-announcements.json',
    'equity-catalog.json',
    'link-overrides.json',
  ]) {
    const file = join(source, 'content', name);
    if (existsSync(file)) files.set(join('imports', name), file);
  }
  if (existsSync(join(capture, 'equity-rules.json')))
    files.set('imports/equity-rules.json', join(capture, 'equity-rules.json'));
  files.set('imports/public-stock-snapshot.json', join(publicRoot, 'equity-catalog.json'));
  for (const [path, file] of files) {
    const existing = join(target, path);
    if (existsSync(existing) && digestFile(existing) === digestFile(file)) continue;
    const destination = join(stage, path);
    mkdirSync(resolve(destination, '..'), { recursive: true });
    copyFileSync(file, destination);
  }
}
export function registerCryptoMedia(site: Site, input: CryptoMigrationSource) {
  const { source, target } = input;
  // Register migrated attachments without regenerating already prepared derivatives.
  const mediaMetadata = read(join(source, 'content/media-metadata.json'), { images: {} });
  for (const file of walk(join(target, 'media')).filter(
    (f) => relative(join(target, 'media'), f).split(/[\\/]/).length === 1,
  )) {
    const id = digest(relative(join(target, 'media'), file)).slice(0, 24);
    if (site.store.get('media', id)) continue;
    const data = readFileSync(file),
      name = relative(join(target, 'media'), file),
      metadata = mediaMetadata.images?.[name] ?? {};
    site.store.put(
      'media',
      id,
      {
        id,
        name,
        url: '/media/' + encodeURIComponent(name),
        bytes: data.length,
        hash: digest(data),
        ...metadata,
        imported: true,
      },
      null,
      '迁移媒体',
    );
  }
}
