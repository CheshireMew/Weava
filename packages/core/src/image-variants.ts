import {directWrite,type CommitWrite} from './job-receipts.ts';
import { imagePresetSchema, imageSpecSchema, WeavaError } from '@weava/contracts';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { digest, now } from '../../runtime-common/src/identity.ts';
import { inside } from '../../runtime-common/src/paths.ts';
import type { Site } from './site.ts';
import { digestFileAsync } from './file-io.ts';

type VariantMedia = Pick<Site, 'media'>;

export const imagePresets = (site: VariantMedia) => site.media.presets();
export function saveImagePreset(site: VariantMedia, value: unknown, revision: number | null) {
  const preset = imagePresetSchema.parse(value);
  return site.media.savePreset(preset.id, preset, revision);
}
export async function imageVariant(
  site: Pick<Site, 'media' | 'root'>,
  input: { id: string; revision: number; presetId?: string; spec?: unknown },
  commit:CommitWrite=directWrite,
) {
  const media = site.media.get(input.id);
  if (!media || media.revision !== input.revision)
    throw new WeavaError('媒体已变化，请重新载入。', 409);
  const preset = input.presetId ? site.media.preset(input.presetId)?.value : null;
  if (input.presetId && (!preset || preset.archived))
    throw new WeavaError('图片规格不存在或已归档。');
  const spec = imageSpecSchema.parse(input.presetId ? preset.spec : input.spec);
  const source = inside(site.root, media.value.url.slice(1));
  const key = digest({
    source: media.value.hash ?? (await digestFileAsync(source)),
    spec,
    focalPoint: media.value.focalPoint ?? { x: 50, y: 50 },
    version: 1,
  });
  const url = '/media/optimized/variant-' + key + '.' + spec.format,
    path = inside(site.root, url.slice(1));
  const current = site.media.variant(key);
  if (current && existsSync(path)) return commit(()=>current);
  const rawMetadata = await sharp(source, { limitInputPixels: 32000000 }).metadata();
  const metadata = rawMetadata.autoOrient ?? rawMetadata;
  if (!metadata.width || !metadata.height) throw new WeavaError('只能为图片生成规格。');
  let image = sharp(source, { limitInputPixels: 32000000 }).rotate();
  if (spec.fit === 'cover' && spec.height) {
    const ratio = spec.width / spec.height;
    const width = Math.min(metadata.width, Math.max(1, Math.round(metadata.height * ratio)));
    const height = Math.min(metadata.height, Math.max(1, Math.round(metadata.width / ratio)));
    const focal = media.value.focalPoint ?? { x: 50, y: 50 };
    const left = Math.max(
      0,
      Math.min(metadata.width - width, Math.round((metadata.width * focal.x) / 100 - width / 2)),
    );
    const top = Math.max(
      0,
      Math.min(
        metadata.height - height,
        Math.round((metadata.height * focal.y) / 100 - height / 2),
      ),
    );
    image = image.extract({ left, top, width, height });
  }
  mkdirSync(join(site.root, 'media', 'optimized'), { recursive: true });
  const info = await image
    .resize({ width: spec.width, height: spec.height, fit: spec.fit, withoutEnlargement: true })
    .toFormat(spec.format, { quality: spec.quality })
    .toFile(path);
  return commit(()=>{
  if (site.media.get(input.id)?.revision !== input.revision)
    throw new WeavaError('生成期间媒体已变化，请重新生成。', 409);
  return site.media.saveVariant(key, {
    id: key,
    parentId: input.id,
    url,
    width: info.width,
    height: info.height,
    bytes: statSync(path).size,
    spec,
    focalPoint: media.value.focalPoint ?? { x: 50, y: 50 },
    createdAt: now(),
  });
  });
}

export const mediaVariants = (site: VariantMedia, id: string | null) =>
  site.media.variants(id);
