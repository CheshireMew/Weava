import { afterEach, expect, it, vi } from 'vitest';
import {videoRoute as sourceVideoRoute} from '../packages/crypto-extension/src/video.ts';
import {remoteMediaResponse} from '../packages/core/src/remote-media-response.ts';
const videoRoute=(sources:Record<string,any>)=>sourceVideoRoute(sources,remoteMediaResponse);
afterEach(() => vi.unstubAllGlobals());
const sources=(platform='binance')=>({clip:{platform,fileLocator:'attachment:file',blockId:'block'}});
const signed=()=>Response.json({signedUrls:['https://file.notion.com/f/file.mp4?expirationTimestamp='+(Date.now()+3600000)]});
const chunk=()=>new Response(new Uint8Array([1,2,3,4]),{status:206,headers:{'Content-Type':'video/mp4','Content-Length':'4','Content-Range':'bytes 4-7/100',ETag:'"clip"'}});
it.each(['binance','okx'])('streams %s byte ranges at the original URL and reuses the signed source',async platform=>{
 const fetcher=vi.fn(async (url:any,_options?:RequestInit)=>String(url).includes('/api/v3/')?signed():chunk());vi.stubGlobal('fetch',fetcher);
 const handler=videoRoute(sources(platform));
 const get=()=>new Request('https://example.com/video/clip',{headers:{Range:'bytes=4-7'}});
 const response=await handler(get());expect(response!.status).toBe(206);expect(response!.headers.has('location')).toBe(false);
 expect(response!.headers.get('content-range')).toBe('bytes 4-7/100');expect([...new Uint8Array(await response!.arrayBuffer())]).toEqual([1,2,3,4]);
 expect(fetcher.mock.calls[0][0]).toBe('https://app.notion.com/api/v3/getSignedFileUrls');
 expect((fetcher.mock.calls[1][1] as any).headers.get('range')).toBe('bytes=4-7');
 await (await handler(get()))!.body!.cancel();
 expect(fetcher.mock.calls.filter(([url])=>String(url).includes('/api/v3/'))).toHaveLength(1);
 await (await handler(new URL('https://example.com/video/clip?refresh=1')))!.body!.cancel();
 expect(fetcher.mock.calls.filter(([url])=>String(url).includes('/api/v3/'))).toHaveLength(2);
});
it('answers HEAD using a one-byte source request and reports the complete file size',async()=>{
 const cancel=vi.fn();vi.stubGlobal('fetch',vi.fn(async(url:any)=>String(url).includes('/api/v3/')?signed():new Response(new ReadableStream({cancel}),{status:206,headers:{'Content-Type':'video/mp4','Content-Length':'1','Content-Range':'bytes 0-0/12345'}})));
 const response=await videoRoute(sources())(new Request('https://example.com/video/clip',{method:'HEAD'}));
 expect(response!.status).toBe(200);expect(response!.headers.get('content-length')).toBe('12345');expect(response!.headers.has('content-range')).toBe(false);expect(response!.body).toBeNull();expect(cancel).toHaveBeenCalled();
});
it('renews an expired source once and returns source range errors without a redirect',async()=>{
 let signatures=0,media=0;
 vi.stubGlobal('fetch',vi.fn(async(url:any)=>String(url).includes('/api/v3/')?(signatures++,signed()):(++media===1?new Response(null,{status:403}):new Response(null,{status:416,headers:{'Content-Range':'bytes */12345'}}))));
 const response=await videoRoute(sources())(new URL('https://example.com/video/clip'));
 expect(response!.status).toBe(416);expect(response!.headers.get('content-range')).toBe('bytes */12345');expect(signatures).toBe(2);
});
it('cancels the upstream stream when the viewer stops downloading',async()=>{
 const cancel=vi.fn();vi.stubGlobal('fetch',vi.fn(async(url:any)=>String(url).includes('/api/v3/')?signed():new Response(new ReadableStream({pull(c){c.enqueue(new Uint8Array([1]));},cancel}),{headers:{'Content-Type':'video/mp4'}})));
 const response=await videoRoute(sources())(new URL('https://example.com/video/clip'));
 await response!.body!.cancel();expect(cancel).toHaveBeenCalled();
});
it('keeps unknown files, unsupported methods and malformed ranges out of the source API',async()=>{
 const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);const handler=videoRoute(sources());
 expect((await handler(new URL('https://example.com/video/missing')))!.status).toBe(404);
 expect((await handler(new Request('https://example.com/video/clip',{method:'POST'})))!.status).toBe(405);
 expect((await handler(new Request('https://example.com/video/clip',{headers:{Range:'bytes=1-2,4-5'}})))!.status).toBe(416);expect(fetcher).not.toHaveBeenCalled();
});
