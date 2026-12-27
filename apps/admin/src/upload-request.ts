import { ApiClientError } from '@weava/contracts/api-error';

type UploadOptions<T> = {
  endpoint: string;
  response: { parse(value: unknown): T };
  query?: Record<string, string>;
  signal?: AbortSignal;
  timeout?: number;
  retry?: boolean;
  onProgress: (percent: number, saving: boolean) => void;
};

/** Stream the original File without encoding it or retaining a second copy. */
export function uploadRequest<T>(file: File, options: UploadOptions<T>): Promise<T> {
  const { signal, response, endpoint, onProgress } = options;
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const cancelled = () => reject(new Error('上传已取消，请重新选择或重试。'));
    if (signal?.aborted) return cancelled();
    const abort = () => {
      request.abort();
      cancelled();
    };
    const cleanup = () => signal?.removeEventListener('abort', abort);
    const failure = (text: string) =>
      reject(new ApiClientError(text + (options.retry ? '，等待重试。' : '，请重新选择文件。'), 0));
    const query = new URLSearchParams({ name: file.name, ...options.query });
    request.open('POST', '/api/admin/v1/' + endpoint + '?' + query);
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    request.timeout =
      options.timeout ?? Math.min(3600000, Math.max(120000, Math.ceil(file.size / 131072) * 1000));
    request.upload.onprogress = (event) =>
      onProgress(Math.round((event.loaded / file.size) * 100), event.loaded >= file.size);
    request.onerror = () => failure('上传连接中断');
    request.ontimeout = () => failure('上传超时');
    request.onabort = cancelled;
    request.onloadend = cleanup;
    request.onload = () => {
      if (request.status === 401) window.dispatchEvent(new Event('weava-session-expired'));
      try {
        const value = JSON.parse(request.responseText);
        if (request.status >= 400)
          reject(new ApiClientError(value?.error ?? '上传失败。', request.status, value?.details));
        else resolve(response.parse(value));
      } catch {
        reject(
          new ApiClientError('上传响应无效，请重试。', request.status >= 400 ? request.status : 502),
        );
      }
    };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      request.send(file);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
