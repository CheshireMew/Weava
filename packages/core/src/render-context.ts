import { textFor, validateBlockProps, type Block, type Entry, type Release } from '@weava/contracts';
import { escapeHtml as e } from '../../runtime-common/src/html.ts';
export interface RenderOptions {
  blockRenderer?: (block: Block, release: Release, entry?: Entry) => string | undefined;
  url?: URL;
  strict?: boolean;
  editable?: boolean;
  editBody?: boolean;
  editTemplate?: boolean;
  bodyDepth?: number;
  layoutStack?: string[];
  bodyStack?: string[];
  validation?: boolean;
}
export type BlockRenderers = Record<string, (block: Block, release: Release, entry?: Entry) => string>;
export interface BlockRenderContext {
  b: Block; p: Block['props']; release: Release; entry?: Entry; options: RenderOptions; t: ReturnType<typeof textFor>;
  child: () => string; text: () => string;
  renderNested: (blocks: Block[], options: RenderOptions) => string;
  renderBody: (entry: Entry, options: RenderOptions) => string;
}
export type BlockRenderer = (context: BlockRenderContext) => string;
export function boundProps(block: Block, entry: Entry | undefined, release: Release, strict = false) {
  const props = { ...block.props };
  for (const [key, binding] of Object.entries(block.bindings ?? {})) {
    const source =
      binding.source === 'site'
        ? release.settings
        : binding.source === 'field'
          ? entry?.fields
          : entry;
    if (
      binding.source !== 'field' &&
      ![
        'title',
        'description',
        'cover',
        'author',
        'path',
        'type',
        'name',
        'logo',
        'footer',
      ].includes(binding.key)
    )
      throw new Error('无法绑定这个字段：' + binding.key);
    props[key] = source && Object.hasOwn(source, binding.key) ? (source as any)[binding.key] : '';
  }
  validateBlockProps(block.type, props, strict);
  return props;
}
export function decorateBlock(b: Block, html: string, options: RenderOptions) {
  if (b.style) {
    const style = b.style;
    const css = [
      style.align ? `text-align:${style.align}` : '',
      style.padding !== undefined ? `padding:${style.padding}px` : '',
      style.gap !== undefined ? `--space:${style.gap}px` : '',
      style.background ? `background:${style.background}` : '',
      style.textColor ? `color:${style.textColor};--site-muted:${style.textColor}` : '',
      style.fontSize ? `--block-font-size:${style.fontSize}px` : '',
      style.headingSize ? `--block-heading-size:${style.headingSize}px` : '',
      style.columns
        ? `--cols-desktop:${style.columns.desktop};--cols-tablet:${style.columns.tablet};--cols-mobile:${style.columns.mobile}`
        : '',
    ]
      .filter(Boolean)
      .join(';');
    html = `<div class="layout-block width-${style.width ?? 'normal'}${style.columns ? ' responsive-columns' : ''}" style="${e(css)}">${html}</div>`;
  }
  return options.editable ? `<div data-weava-block="${e(b.id)}">${html}</div>` : html;
}
