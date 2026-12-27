import { isUploadFormat,mediaUploadLimit } from '@weava/contracts';
import {api} from './api.ts';
import { uploadRequest } from './upload-request.ts';
import { adminApi } from '@weava/contracts/api';
import { adminQueries } from './query-cache.ts';
import { affectedQueries } from './query-effects.ts';
/** A File is sent directly; no whole-file browser hash, base64 copy or processing-job wait. */
export async function uploadFile(
  file: File,
  onProgress: (message: string) => void,
  options: { groupId?: string; signal?:AbortSignal } = {},
) {
  options.signal?.throwIfAborted();
  if (file.size < 1) throw new Error('附件为空，请选择有内容的文件。');
  if (!isUploadFormat(file.name)) throw new Error('不支持这个文件格式。');
  const maximum=mediaUploadLimit(file.name,await api('media/limits'));
  options.signal?.throwIfAborted();
  if(file.size>maximum)throw new Error('附件大小需要在 '+maximum/1048576+' MB 以内。');
  onProgress('上传 0%');
  const row = await uploadRequest(file, {
    endpoint: adminApi.uploadMediaFile.path, response: adminApi.uploadMediaFile.response,
    query: options.groupId ? {groupId: options.groupId} : undefined,
    signal: options.signal, retry: true,
    onProgress: (percent, saving) => onProgress(saving ? '正在保存原文件…' : '上传 ' + percent + '%'),
  });
  adminQueries.invalidate(false, affectedQueries(['media', 'operations']));
  return row;
}
