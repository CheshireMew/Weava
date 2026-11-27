import { archiveMedia, queryMedia, saveMediaMetadata, stageMedia } from '@weava/core/media';
import { mediaVariants } from '@weava/core/media';
import { mediaRecords, queueMediaOptimization } from '@weava/core/media';

import { mediaGroups, moveMedia, saveMediaGroup } from '@weava/core/media';

import { imagePresets, saveImagePreset } from '@weava/core/media';

import { beginMediaUpload, finishMediaUpload, mediaUploadStatus, receiveMediaChunk, receiveMediaFile } from '@weava/core/media';
import { cancelUpload } from '@weava/core/operations';
import type { AdminHandlers, ApiServices } from './types.ts';
import { previewMediaReplacement, applyMediaReplacement } from '@weava/core/media';
import { uploadLimits } from '@weava/core/media';
export function mediaHandlers(services: Pick<ApiServices, 'site' | 'jobs'>) {
  const { site, jobs } = services;
  const execute = (operation: string, payload: any, key?: string) =>
    jobs.enqueue(operation, payload, key);
  return {
    mediaLimits:async()=>uploadLimits(site),
    previewMediaReplacement:async({body})=>previewMediaReplacement(site,body),
    applyMediaReplacement:async({body})=>applyMediaReplacement(site,body),
    uploadMediaFile: async ({ query }, context) => receiveMediaFile(site, context.request, query),
    optimizeMedia: async ({ body }) => queueMediaOptimization(site, body.id),
    cancelUpload: async ({ body }) => cancelUpload(site, body.id),
    media: async () => {
      return mediaRecords(site);
    },
    uploadMedia: async ({ body: data }, context) => {
      const { request } = context;
      if ('uploadId' in data) return finishMediaUpload(site, jobs, data.uploadId);
      return await execute(
        'media',
        stageMedia(site, Buffer.from(data.base64, 'base64'), String(data.name ?? '')),
        request.headers.get('Idempotency-Key') ?? undefined,
      );
    },
    beginUpload: async ({ body }, context) =>
      beginMediaUpload(
        site,
        body.name,
        body.size,
        context.request.headers.get('Idempotency-Key') ?? undefined,
        body.sha256,
      ),
    uploadStatus: async ({ params }) => mediaUploadStatus(site, params.id),
    uploadChunk: async ({ params, query }, context) =>
      receiveMediaChunk(site, params.id, query.offset, context.request),
    mediaQuery: async ({}, context) => {
      const { url } = context;
      return queryMedia(site, url.searchParams);
    },
    mediaInfo: async ({ body: data }) => {
      return saveMediaMetadata(site, data.id, data.value, data.revision);
    },
    mediaReferences: async ({}, context) => {
      const { url } = context;
      return jobs.query('media-references', { id: url.searchParams.get('id') ?? '' });
    },
    archiveMedia: async ({ body: data }) => {
      return archiveMedia(site, data.items, !!data.archived);
    },
    previewMediaDeletion: async ({query}) => jobs.query('media-delete-preview', {id: query.id}),
    deleteMedia: async ({body}) => jobs.query('media-delete', body),
    cropMedia: async ({ body: data }, context) => {
      const { request } = context;
      return await execute('media-edit', data, request.headers.get('Idempotency-Key') ?? undefined);
    },
    groups: async () => {
      return mediaGroups(site);
    },
    saveGroup: async ({ body: data }) => {
      return saveMediaGroup(site, data.value, data.revision ?? null);
    },
    moveMedia: async ({ body: data }) => {
      return moveMedia(site, data.items, data.groupId ?? null);
    },
    imagePresets: async () => {
      return imagePresets(site);
    },
    saveImagePreset: async ({ body: data }) => {
      return saveImagePreset(site, data.value, data.revision ?? null);
    },
    variants: async ({}, context) => {
      const { url } = context;
      return mediaVariants(site, url.searchParams.get('id'));
    },
    imageVariant: async ({ body: data }, context) => {
      const { request } = context;
      return await execute(
        'media-variant',
        data,
        request.headers.get('Idempotency-Key') ?? undefined,
      );
    },
  } satisfies Pick<
    AdminHandlers,
    | 'media'
    | 'uploadMediaFile'
    | 'optimizeMedia'
    | 'cancelUpload'
    | 'uploadMedia'
    | 'beginUpload'
    | 'uploadStatus'
    | 'uploadChunk'
    | 'mediaQuery'
    | 'mediaInfo'
    | 'mediaReferences'
    | 'mediaLimits'
    | 'previewMediaReplacement'
    | 'applyMediaReplacement'
    | 'archiveMedia'
    | 'previewMediaDeletion'
    | 'deleteMedia'
    | 'cropMedia'
    | 'groups'
    | 'saveGroup'
    | 'moveMedia'
    | 'imagePresets'
    | 'saveImagePreset'
    | 'variants'
    | 'imageVariant'
  >;
}
