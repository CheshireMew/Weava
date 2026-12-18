// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SelectorsProvider, useSelectors } from '../apps/admin/src/Selectors.tsx';
import { MediaReplacement } from '../apps/admin/src/MediaReplacement.tsx';
import { adminQueries } from '../apps/admin/src/query-cache.ts';
import { mediaUploadSnapshot, dismissMediaUpload } from '../apps/admin/src/media-uploads.tsx';
import { entryDownload } from '../apps/admin/src/content-download.ts';
import { entrySchema } from '@weava/contracts';
import type { SelectedMedia } from '../apps/admin/src/Selectors.tsx';

const mocks=vi.hoisted(()=>({api:vi.fn(),upload:vi.fn()}));
vi.mock('../apps/admin/src/api.ts',()=>({api:mocks.api,waitJob:vi.fn()}));
vi.mock('../apps/admin/src/upload-file.ts',()=>({uploadFile:mocks.upload}));
let host:HTMLDivElement,root:Root;
const media=(id:string)=>({id,revision:1,updatedAt:'2026-12-16',value:{name:id+'.png',url:'/media/'+id+'.png',bytes:100}});
beforeEach(()=>{
 (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;adminQueries.resume();adminQueries.invalidate(true);
 mediaUploadSnapshot().forEach(item=>dismissMediaUpload(item.id));
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
 mocks.api.mockReset().mockImplementation(async(path:string)=>path.startsWith('media/query?')?{items:[media('source'),media('replacement')],total:2,pages:1}:path==='media/groups'?[]:path==='media/replace/preview'?{review:'checked',items:[],from:'/media/source.png',to:'/media/replacement.png'}:[]);
 mocks.upload.mockReset().mockResolvedValue(media('uploaded'));
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
const click=async(label:string)=>act(async()=>{const button=[...host.querySelectorAll<HTMLButtonElement>('button')].find(node=>node.textContent===label);expect(button,label).toBeDefined();button!.click();});
function Picker(){const selectors=useSelectors(),[selected,setSelected]=useState<SelectedMedia|null>(null);return <><button onClick={async()=>setSelected(await selectors.media('image'))}>选择图片</button><output data-url={selected?.url}>{selected?.id}</output></>;}

it('returns the same media identity for an existing file as for a newly uploaded file',async()=>{
 await act(async()=>root.render(<SelectorsProvider><Picker/></SelectorsProvider>));await click('选择图片');await click('replacement.png');
 expect(host.querySelector('output')?.textContent).toBe('replacement');
});

it('completes a pasted media domain and retains its query instead of rejecting a recognizable address',async()=>{
 await act(async()=>root.render(<SelectorsProvider><Picker/></SelectorsProvider>));await click('选择图片');await click('粘贴网址');
 const input=host.querySelector<HTMLInputElement>('[aria-label="媒体网址"]')!;
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'  www.images.example/photo.png?size=full  ');input.dispatchEvent(new Event('input',{bubbles:true}));});
 await act(async()=>input.closest('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
 expect(host.querySelector('[aria-label="粘贴媒体网址"]')).toBeNull();
 expect(host.querySelector('output')?.getAttribute('data-url')).toBe('https://www.images.example/photo.png?size=full');
 expect(host.querySelector('.asset-dialog')).toBeNull();
});
it('replaces references using a stored media ID and excludes the original file and arbitrary URLs',async()=>{
 await act(async()=>root.render(<SelectorsProvider><MediaReplacement id="source" url="/media/source.png" onError={vi.fn()}/></SelectorsProvider>));
 await click('替换工作稿引用');await click('选择替换媒体');
 expect(host.querySelector('.asset-dialog')?.textContent).not.toContain('粘贴网址');
 expect([...host.querySelectorAll('.selector-item')].map(node=>node.textContent)).toEqual(['replacement.png']);
 await click('replacement.png');await click('检查影响');
 expect(mocks.api).toHaveBeenCalledWith('media/replace/preview',{fromId:'source',toId:'replacement'});
});
it('handles dropping files inside the picker through the shared upload queue',async()=>{
 await act(async()=>root.render(<SelectorsProvider><Picker/></SelectorsProvider>));await click('选择图片');
 const event=new Event('drop',{bubbles:true,cancelable:true});Object.defineProperty(event,'dataTransfer',{value:{types:['Files'],files:[new File(['image'],'new.png',{type:'image/png'})]}});
 await act(async()=>host.querySelector('.asset-dialog')!.dispatchEvent(event));expect(event.defaultPrevented).toBe(true);expect(mocks.upload).toHaveBeenCalledTimes(1);
 await click('new.png');expect(host.querySelector('output')?.textContent).toBe('uploaded');
});
it('rejects incompatible dropped files before starting an upload',async()=>{
 await act(async()=>root.render(<SelectorsProvider><Picker/></SelectorsProvider>));await click('选择图片');
 const event=new Event('drop',{bubbles:true,cancelable:true});Object.defineProperty(event,'dataTransfer',{value:{types:['Files'],files:[new File(['pdf'],'file.pdf',{type:'application/pdf'})]}});
 await act(async()=>host.querySelector('.asset-dialog')!.dispatchEvent(event));expect(event.defaultPrevented).toBe(true);expect(mocks.upload).not.toHaveBeenCalled();expect(host.querySelector('[role="alert"]')?.textContent).toContain('请选择图片');
});
it('exports structured content completely instead of exporting its empty Markdown placeholder',()=>{
 const entry=entrySchema.parse({id:'wordpress:12',kind:'content',title:'有区块的文章',path:'/article/',blocks:[{id:'text',type:'richtext',props:{text:'实际正文'}}]});
 const result=entryDownload(entry);expect(result.name).toBe('wordpress-12.json');expect(JSON.parse(result.text).blocks).toEqual(entry.blocks);
 const markdown=entryDownload({...entry,blocks:[],document:{version:1,format:'markdown',source:'完整正文\n\n```js\nconst a=1;\n```'}});expect(markdown.name).toBe('wordpress-12.md');expect(markdown.text).toContain('const a=1;');
});
