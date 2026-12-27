import { Suspense } from 'react';
import {retryableLazy as lazy} from './ErrorBoundary.tsx';
import type { Block } from '@weava/contracts';
import { BlockProperties, type BlockCatalog } from './Blocks.tsx';
import { patchBlock } from './block-tree.ts';
import { useSelectors } from './Selectors.tsx';
import { LoadingState } from './LoadingState.tsx';
import { HtmlPageText } from './HtmlPageText.tsx';
export { HtmlPageText };

const Editor = lazy(() => import('./Editor.tsx').then(module => ({ default: module.Editor })));

export function ImportedContentEditor({ value, onChange, catalog, onError }: {
  value: Block[]; onChange: (blocks: Block[]) => void; catalog: BlockCatalog;
  onError: (message: string) => void;
}) {
  const selectors = useSelectors();
  const render = (blocks: Block[]): React.ReactNode => blocks.map(block => {
    if (['entry-heading', 'divider', 'spacer'].includes(block.type)) return null;
    if (['container', 'columns'].includes(block.type)) return <div key={block.id}>{render(block.children ?? [])}</div>;
    const update = (next: Block) => onChange(patchBlock(value, block.id, next));
    if (['text', 'richtext'].includes(block.type) && !block.bindings?.text) {
      const text = String(block.props.text ?? '');
      const change = (text: string) => update({ ...block, props: { ...block.props, text } });
      return <div className="page-content-section" key={block.id}>{/<\/?[a-z][^>]*>/i.test(text)
        ? <HtmlPageText value={text} onChange={change} />
        : <Suspense fallback={<LoadingState label="打开正文" />}><Editor value={{ version: 1, format: 'markdown', source: text }} outputFormat="markdown" onChange={document => change(String(document.source))} onMedia={() => selectors.media()} onError={onError} /></Suspense>}</div>;
    }
    if (['entry-body', 'entry-fields', 'entry-toc', 'site-brand', 'navigation'].includes(block.type)) return null;
    if (['content-list', 'cards', 'taxonomy', 'shared', 'content-detail', 'compatibility', 'code'].includes(block.type) || !['hero', 'image-text', 'image', 'gallery', 'video', 'attachment', 'button', 'faq', 'callout'].includes(block.type))
      return <div className="page-content-section page-automatic-content" key={block.id}><span>{['content-list', 'cards', 'taxonomy'].includes(block.type) ? '自动更新的内容列表' : '自定义内容'}</span></div>;
    return <div className="page-content-section" key={block.id}><BlockProperties value={block} onChange={update} catalog={catalog} contentOnly />{block.children && render(block.children)}</div>;
  });
  return <div className="page-content-editor">{render(value)}</div>;
}
