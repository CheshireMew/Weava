// @vitest-environment happy-dom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import {CodeCopyPlugin} from '../apps/admin/src/editor/CodeCopyPlugin.tsx';

const context=vi.hoisted(()=>({editor:null as any}));
vi.mock('@lexical/react/LexicalComposerContext',()=>({useLexicalComposerContext:()=>[context.editor]}));

it('handles large code-node batches with direct lookups and releases replaced or deleted observers',async()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
  const NativeMap=globalThis.Map,elements=new NativeMap<string,HTMLElement>();let visits=0,mutations!:(rows:Map<string,string>)=>void;
  for(let i=0;i<1500;i++)elements.set('code-'+i,document.createElement('pre'));
  class TrackedMap<K,V> extends NativeMap<K,V>{
    *[Symbol.iterator]():MapIterator<[K,V]>{for(const pair of super[Symbol.iterator]()){if(pair[0] instanceof Element&&typeof pair[1]==='string'&&pair[1].startsWith('code-'))visits++;yield pair;}}
  }
  const observe=vi.fn(),unobserve=vi.fn(),disconnect=vi.fn();
  class Intersection {observe=observe;unobserve=unobserve;disconnect=disconnect;}
  class Resize {observe(){}disconnect(){}}
  vi.stubGlobal('Map',TrackedMap);vi.stubGlobal('IntersectionObserver',Intersection);vi.stubGlobal('ResizeObserver',Resize);
  context.editor={getRootElement:()=>({children:{length:1500},closest:()=>null}),getElementByKey:(key:string)=>elements.get(key),registerRootListener:()=>()=>{},registerMutationListener:(_type:any,listener:typeof mutations)=>{mutations=listener;return()=>{};},registerUpdateListener:()=>()=>{}};
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>root.render(<CodeCopyPlugin onError={()=>{}}/>));
    await act(async()=>mutations(new NativeMap([...elements.keys()].map(key=>[key,'created']))));
    expect(observe).toHaveBeenCalledTimes(1500);expect(visits).toBe(0);
    const previous=elements.get('code-0')!,replacement=document.createElement('pre');elements.set('code-0',replacement);
    await act(async()=>mutations(new NativeMap([['code-0','updated'],['code-1','destroyed']])));
    expect(unobserve).toHaveBeenCalledWith(previous);expect(unobserve).toHaveBeenCalledWith(elements.get('code-1'));expect(observe).toHaveBeenLastCalledWith(replacement);expect(visits).toBe(0);
  }finally{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();}
  expect(disconnect).toHaveBeenCalledOnce();
});
