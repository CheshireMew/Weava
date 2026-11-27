import {expect,it,vi} from 'vitest';
import {remoteMediaResponse} from '../packages/core/src/remote-media-response.ts';
import {remoteMediaResponse as sdkMediaResponse} from '../packages/core/src/site-public.ts';
it('exposes the same transport through the custom-site SDK',()=>{expect(sdkMediaResponse).toBe(remoteMediaResponse);});
it('streams a non-Crypto PDF range without buffering the whole source and closes it when the reader leaves',async()=>{
 const cancel=vi.fn(),load=vi.fn(async(headers:Headers)=>{expect(headers.get('Range')).toBe('bytes=10-19');expect(headers.get('If-Range')).toBe('"revision"');return new Response(new ReadableStream({pull(c){c.enqueue(new Uint8Array(10));},cancel}),{status:206,headers:{'Content-Type':'application/pdf','Content-Range':'bytes 10-19/1000000','Content-Length':'10'}});});
 const result=await remoteMediaResponse(new Request('https://docs.example/downloads/manual',{headers:{Range:'bytes=10-19','If-Range':'"revision"'}}),load,{contentType:/^application\/pdf/});
 expect(result.status).toBe(206);expect(result.headers.get('X-Accel-Buffering')).toBe('no');expect(result.headers.get('content-range')).toBe('bytes 10-19/1000000');await result.body!.cancel();expect(cancel).toHaveBeenCalledTimes(1);
});
it('answers HEAD for an empty file using bounded source metadata',async()=>{
 const result=await remoteMediaResponse(new Request('https://docs.example/empty',{method:'HEAD'}),async headers=>{expect(headers.get('Range')).toBe('bytes=0-0');return new Response(null,{status:416,headers:{'Content-Range':'bytes */0'}});});expect(result.status).toBe(200);expect(result.headers.get('Content-Length')).toBe('0');expect(result.body).toBeNull();
});
it('keeps upstream HTML errors and cancelled clients out of successful media responses',async()=>{
 const cancel=vi.fn();const response=await remoteMediaResponse(new Request('https://audio.example/clip'),async()=>new Response(new ReadableStream({cancel}),{headers:{'Content-Type':'text/html'}}),{contentType:/^audio\//});expect(response.status).toBe(502);expect(cancel).toHaveBeenCalled();
 const controller=new AbortController();controller.abort();const aborted=await remoteMediaResponse(new Request('https://audio.example/clip',{signal:controller.signal}),async(_headers,signal)=>{signal.throwIfAborted();return new Response();});expect(aborted.status).toBe(502);
});
