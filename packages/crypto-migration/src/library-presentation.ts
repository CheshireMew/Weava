import type {Entry} from '@weava/contracts';

export const cryptoBrandAssets: Record<string,string> = {
  'brand-binance.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#f0bd39" d="M12 0 4.6 7.4l2.77 2.77L12 5.55l4.63 4.63 2.77-2.78L12 0ZM2.77 9.23 0 12l2.77 2.77L5.55 12 2.77 9.23ZM12 9.23 9.23 12 12 14.77 14.77 12 12 9.23Zm9.23 0L18.45 12l2.78 2.77L24 12l-2.77-2.77ZM7.37 13.82 4.6 16.6 12 24l7.4-7.4-2.77-2.78L12 18.45l-4.63-4.63Z"/></svg>',
  'brand-okx.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#fff" d="M0 0h8v8H0zM16 0h8v8h-8zM8 8h8v8H8zM0 16h8v8H0zM16 16h8v8h-8z"/></svg>',
};

/** Correct only known conversion artifacts; authored documents and SEO stay intact. */
export function repairCryptoPresentation(value: Entry): Entry {
  const entry = structuredClone(value);
  const visit = (blocks: Entry['blocks']) => {
    for (const block of blocks) {
      const p = block.props;
      if (entry.path === '/' && block.type === 'collection' && p.featured &&
          p.fields?.kind === 'video' && Array.isArray(p.ids) && !p.ids.length) delete p.ids;
      if (block.type === 'link-list') for (const item of p.items ?? []) {
        if (item.icon === 'B' && item.url === '/platforms/binance/') item.icon = '/site-assets/brand-binance.svg';
        if (item.icon === '▦' && item.url === '/platforms/okx/') item.icon = '/site-assets/brand-okx.svg';
      }
      if (block.children) visit(block.children);
    }
  };
  visit(entry.blocks);
  if (entry.path === '/about/' && entry.fields.libraryDescription === true) entry.fields.libraryDescription = false;
  return entry;
}
