import type {RemoteMediaOptions,RemoteMediaLoader} from '@weava/contracts';
export type {RemoteMediaOptions} from '@weava/contracts';
/** Transport only. The extension owns source authentication, URL renewal and caching. */
export async function remoteMediaResponse(request:Request,load:RemoteMediaLoader,options:RemoteMediaOptions={}){
 if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
 const range=request.headers.get('range');
 if(range&&!/^bytes=(?:\d+-\d*|-\d+)$/.test(range))return new Response(null,{status:416});
 const controller=new AbortController(),abort=()=>controller.abort(request.signal.reason),cleanup=()=>request.signal.removeEventListener('abort',abort);
 if(request.signal.aborted)abort();else request.signal.addEventListener('abort',abort,{once:true});
 try{
  const headers=new Headers({'Accept-Encoding':'identity'});
  // A one-byte GET works with origins that reject HEAD and never downloads the file.
  if(request.method==='HEAD')headers.set('Range','bytes=0-0');else if(range)headers.set('Range',range);
  for(const key of ['if-range','if-none-match','if-modified-since'])if(request.headers.has(key))headers.set(key,request.headers.get(key)!);
  const timer=setTimeout(()=>controller.abort(new Error('媒体来源响应超时')),options.timeoutMs??25000);
  let upstream:Response;try{upstream=await load(headers,controller.signal);}finally{clearTimeout(timer);}
  const outgoing=new Headers(options.headers);outgoing.set('Accept-Ranges','bytes');outgoing.set('X-Weava-Stream','1');outgoing.set('X-Accel-Buffering','no');
  for(const key of ['content-type','content-length','content-range','etag','last-modified'])if(upstream.headers.has(key))outgoing.set(key,upstream.headers.get(key)!);
  if(request.method==='HEAD'&&upstream.status===416&&upstream.headers.get('content-range')==='bytes */0'){
   await upstream.body?.cancel();cleanup();outgoing.set('Content-Length','0');outgoing.delete('content-range');return new Response(null,{headers:outgoing});
  }
  if([304,416].includes(upstream.status)){
   await upstream.body?.cancel();cleanup();outgoing.delete('content-length');return new Response(null,{status:upstream.status,headers:outgoing});
  }
  if(![200,206].includes(upstream.status)||(options.contentType&&!options.contentType.test(upstream.headers.get('content-type')??''))){await upstream.body?.cancel();throw new Error('媒体来源不可用');}
  if(request.method==='HEAD'){
   const size=/\/(\d+)$/.exec(upstream.headers.get('content-range')??'')?.[1];
   if(size)outgoing.set('content-length',size);else if(upstream.status===206)outgoing.delete('content-length');
   outgoing.delete('content-range');await upstream.body?.cancel();cleanup();return new Response(null,{headers:outgoing});
  }
  if(!upstream.body){cleanup();return new Response(null,{status:upstream.status,headers:outgoing});}
  const reader=upstream.body.getReader();
  const body=new ReadableStream<Uint8Array>({
   async pull(stream){try{const next=await reader.read();if(next.done){cleanup();stream.close();}else stream.enqueue(next.value);}catch(error){cleanup();stream.error(error);}},
   async cancel(reason){cleanup();try{await reader.cancel(reason);}finally{controller.abort(reason);}},
  });
  return new Response(body,{status:upstream.status,headers:outgoing});
 }catch(error){cleanup();controller.abort();return options.onError?.(error)??new Response('媒体来源暂不可用。',{status:502});}
}
