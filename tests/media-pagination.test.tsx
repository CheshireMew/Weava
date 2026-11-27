// @vitest-environment happy-dom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {useMediaLibrary} from '../apps/admin/src/useMediaLibrary.ts';
import {adminQueries} from '../apps/admin/src/query-cache.ts';
import {MediaLibrary} from '../apps/admin/src/MediaLibrary.tsx';
import {SelectorsProvider,useSelectors} from '../apps/admin/src/Selectors.tsx';

it('returns the media picker to an existing page after its last page disappears',async()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
  adminQueries.resume();
  let total=19;const requested:number[]=[];
  vi.stubGlobal('fetch',async(input:any)=>{
    const url=new URL(String(input),'http://localhost');
    if(url.pathname.endsWith('/media/groups'))return Response.json([]);
    const page=Number(url.searchParams.get('page'));requested.push(page);
    return Response.json({items:[],total,page,pageSize:18,pages:Math.ceil(total/18)});
  });
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  function Open(){const selectors=useSelectors();return <button onClick={()=>void selectors.media()}>打开选择器</button>;}
  const button=(text:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent===text)!;
  async function until(check:()=>boolean){const deadline=Date.now()+3000;while(!check()&&Date.now()<deadline)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});expect(check()).toBe(true);}
  try{
    await act(async()=>root.render(<SelectorsProvider><Open/></SelectorsProvider>));
    await act(async()=>button('打开选择器').click());
    await until(()=>host.querySelector('.library-pagination')?.textContent?.includes('1 / 2')??false);
    await act(async()=>button('下一页').click());
    await until(()=>host.querySelector('.library-pagination')?.textContent?.includes('2 / 2')??false);
    total=18;await act(async()=>adminQueries.invalidate(false,key=>key.startsWith('media/query?')));
    await until(()=>requested.length>=4&&requested.at(-1)===1);
    expect(requested.slice(-2)).toEqual([2,1]);
    expect(host.querySelector('.library-pagination')).toBeNull();
  }finally{await act(async()=>root.unmount());host.remove();adminQueries.suspend();vi.unstubAllGlobals();}
});

it('waits for an invalidated cached page, then clamps after the last item is removed',async()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
  adminQueries.resume();
  let library!:ReturnType<typeof useMediaLibrary>,total=25,finish!:(value:Response)=>void,requested=false;
  const result=(page:number,count:number)=>({items:[],total:count,page,pageSize:24,pages:Math.ceil(count/24)});
  let delay=true;
  vi.stubGlobal('fetch',async(input:any)=>{
    const url=new URL(String(input),'http://localhost');
    if(url.pathname.endsWith('/media/groups'))return Response.json([]);
    const page=Number(url.searchParams.get('page'));
    if(page===2&&delay){requested=true;return new Promise<Response>(resolve=>finish=resolve);}
    return Response.json(result(page,total));
  });
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host),errors:string[]=[];
  function View(){library=useMediaLibrary();return <p>{library.page}</p>;}
  const settle=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
  const until=async(check:()=>boolean)=>{const deadline=Date.now()+3000;while(!check()&&Date.now()<deadline)await settle();expect(check(),errors.join(', ')).toBe(true);};
  try{
    await act(async()=>root.render(<View/>));await until(()=>!library.loading&&library.result.total===25);
    const path='media/query?'+new URLSearchParams({q:'',kind:'',page:'2',pageSize:'24',archived:'false',group:''});
    await adminQueries.read(path,async()=>result(2,24));adminQueries.invalidate(false,key=>key===path);
    await act(async()=>library.setPage(2));await until(()=>requested);
    expect(requested).toBe(true);expect(library.page).toBe(2);
    await act(async()=>{delay=false;finish(Response.json(result(2,25)));});await until(()=>!library.loading&&library.result.total===25);
    expect(library.page).toBe(2);
    total=24;await act(async()=>library.refresh());await until(()=>library.page===1&&!library.loading&&library.result.total===24);
    expect(library.page).toBe(1);expect(library.result.total).toBe(24);expect(errors).toEqual([]);
  }finally{finish?.(Response.json(result(2,total)));await act(async()=>root.unmount());host.remove();adminQueries.suspend();vi.unstubAllGlobals();}
});

it('distinguishes a failed media query from an empty library and clears the error after retry',async()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
  adminQueries.resume();
  let fail=true;
  vi.stubGlobal('fetch',async(input:any)=>String(input).includes('media/groups')?Response.json([]):fail
    ?Response.json({error:'暂时无法连接。'},{status:503})
    :Response.json({items:[],total:0,pages:0,page:1,pageSize:24}));
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  function View(){const library=useMediaLibrary();return <MediaLibrary library={library} editor={{mutateSelection:vi.fn(),choose:vi.fn(),remove:vi.fn()}} busy={false} onError={vi.fn()}>{null}</MediaLibrary>;}
  async function until(check:()=>boolean){const until=Date.now()+3000;while(!check()&&Date.now()<until)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});expect(check()).toBe(true);}
  try{
    await act(async()=>root.render(<View/>));await until(()=>!!host.querySelector('[role=alert]'));
    expect(host.textContent).toContain('未能读取媒体列表');expect(host.textContent).not.toContain('暂无媒体');
    fail=false;await act(async()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent==='重试')!.click());
    await until(()=>host.textContent!.includes('暂无媒体'));
    expect(host.querySelector('[role=alert]')).toBeNull();
  }finally{await act(async()=>root.unmount());host.remove();adminQueries.suspend();vi.unstubAllGlobals();}
});
