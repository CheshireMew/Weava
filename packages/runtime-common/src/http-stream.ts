/** Read a byte-limited stream and cancel it as soon as the caller's budget is exceeded. */
export async function readBoundedBytes(body: ReadableStream<Uint8Array> | null, maximum: number, tooLarge: () => Error): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, size);
}
export async function readBoundedText(response: Response, maximum: number, tooLarge: () => Error): Promise<string> {
  return (await readBoundedBytes(response.body, maximum, tooLarge)).toString('utf8');
}
