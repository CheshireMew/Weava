(() => {
  const {t} = window.WeavaUI;
  const search = document.getElementById('library-search'), trigger = document.querySelector('[data-library-search]');
  const open = () => { if (!search?.open) search?.showModal(); search?.querySelector('input')?.focus(); };
  trigger?.addEventListener('click', open);
  document.querySelector('[data-library-close]')?.addEventListener('click', () => search?.close());
  search?.addEventListener('close', () => trigger?.focus({preventScroll:true}));
  search?.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); search.close(); }
  });
  search?.addEventListener('click', event => {
    if (event.target !== search) return;
    const rect = search.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) search.close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName) && !document.activeElement?.isContentEditable) { event.preventDefault(); open(); }
  });
  const toc = document.querySelector('[data-library-toc]'), panel = toc?.querySelector('details'), desktop = matchMedia('(min-width:981px)');
  const updateToc = () => { if (panel) panel.open = desktop.matches; }; desktop.addEventListener('change', updateToc);
  toc?.querySelectorAll('a').forEach(link => link.addEventListener('click', () => { if (!desktop.matches) panel.open = false; }));
  const catalogue = document.querySelector('[data-library-catalog]'), wideCatalogue = matchMedia('(min-width:761px)');
  const updateCatalogue = () => { if (catalogue) catalogue.open = wideCatalogue.matches; }; wideCatalogue.addEventListener('change', updateCatalogue);
})();
