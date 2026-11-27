import { join, extname } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { WeavaError } from '@weava/contracts';
import { inside } from '../../runtime-common/src/paths.ts';
import { digest } from '../../runtime-common/src/identity.ts';
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8').replace(/^\ufeff/, ''));

export function readWordPressSource(source: string) {
  const raw = read(join(source, 'wordpress-source.json'));
  if (raw.schema !== 'wordpress-source-export-v1')
    throw new WeavaError('不支持这个 WordPress 导出格式。');
  const articles = read(join(source, 'articles.json')) as any[];
  const assets = read(join(source, 'media-url-map.json')) as any[];
  const home = new URL(raw.options.home);
  const invalid: any[] = [];
  const media = new Map<string, { file: string; name: string; url: string; asset: any }>();
  const replacements = new Map<string, string>();
  for (const asset of assets) {
    const file = inside(source, asset.local_path);
    if (
      !['verified', 'downloaded'].includes(asset.status) ||
      !existsSync(file) ||
      digest(readFileSync(file)) !== asset.sha256
    ) {
      invalid.push({ file: asset.local_path, reason: '图片缺失或校验失败' });
      continue;
    }
    const name = asset.sha256.slice(0, 24) + extname(file).toLowerCase();
    const url = '/media/' + name;
    media.set(asset.sha256, { file, name, url, asset });
    for (const original of [asset.source_url, ...(asset.original_urls ?? [])]) {
      replacements.set(original, url);
      replacements.set(original.replaceAll('&', '&amp;'), url);
      try {
        const parsed = new URL(original);
        if (parsed.hostname === home.hostname) {
          for (const path of [parsed.pathname, decodeURI(parsed.pathname)]) {
            replacements.set(path, url);
            replacements.set('https://' + parsed.host + path, url);
            replacements.set('http://' + parsed.host + path, url);
          }
        }
      } catch {}
    }
  }
  for (const article of articles) {
    const file = inside(source, article.body_file);
    if (!existsSync(file) || digest(readFileSync(file)) !== article.body_sha256)
      invalid.push({ id: article.id, reason: '文章正文缺失或校验失败' });
  }
  if (invalid.length) throw new WeavaError('WordPress 来源资料校验失败。', 400, invalid);
  return { source, raw, articles, assets, home, media, replacements };
}
export type WordPressSource = ReturnType<typeof readWordPressSource>;
