import { WeavaError } from '@weava/contracts';
import { readBoundedBytes } from '../../runtime-common/src/http-stream.ts';
export async function readJsonBody(request: Request, maximum: number) {
  const length = Number(request.headers.get('content-length'));
  if(Number.isFinite(length)&&length>maximum)throw new WeavaError('请求内容超过此操作的大小限制。',413);
  if(!request.body)throw new WeavaError('请求内容为空。');
  const bytes=await readBoundedBytes(request.body,maximum,()=>new WeavaError('请求内容超过此操作的大小限制。',413));
  try{return JSON.parse(bytes.toString('utf8'));}catch{throw new WeavaError('请求需要有效的 JSON 内容。');}
}
