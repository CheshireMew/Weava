(() => {
  const messages=JSON.parse(document.getElementById('weava-i18n')?.textContent||'{}');
  const t=(text,values={})=>(messages[text]||text).replace(/\{(\w+)\}/g,(match,key)=>values[key]===undefined?match:String(values[key]));

  const menu=document.querySelector('.mobile-menu'),nav=document.getElementById('main-nav'),search=document.getElementById('library-search');
  const setMenu=(open,restore=false)=>{
    menu?.setAttribute('aria-expanded',String(open));
    menu?.setAttribute('aria-label',t(open?'关闭导航菜单':'打开导航菜单'));
    nav?.classList.toggle('open',open);
    if(restore)menu?.focus();
  };
  menu?.addEventListener('click',()=>setMenu(menu.getAttribute('aria-expanded')!=='true'));
  document.addEventListener('click',event=>{if(!event.target.closest('.site-header'))setMenu(false);if(event.target.closest('#main-nav a'))setMenu(false);});
  const open=()=>{setMenu(false);if(!search?.open)search?.showModal();search?.querySelector('input')?.focus();};
  document.querySelector('[data-library-search]')?.addEventListener('click',open);
  document.querySelector('[data-library-close]')?.addEventListener('click',()=>search?.close());
  search?.addEventListener('click',event=>{if(event.target!==search)return;const r=search.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)search.close();});
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&menu?.getAttribute('aria-expanded')==='true')setMenu(false,true);
    if(event.key==='/'&&!event.ctrlKey&&!event.metaKey&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)&&!document.activeElement?.isContentEditable){event.preventDefault();open();}
  });
  matchMedia('(min-width:821px)').addEventListener('change',event=>{if(event.matches)setMenu(false);});
  const openImage=(source,alt,trigger)=>{
    const dialog=document.createElement('dialog');dialog.className='library-lightbox';dialog.setAttribute('aria-label',alt||t('查看大图'));
    const toolbar=document.createElement('div');toolbar.className='lightbox-toolbar';
    const scale=document.createElement('button');scale.type='button';scale.textContent=t('原始大小');scale.setAttribute('aria-pressed','false');
    const close=document.createElement('button');close.type='button';close.textContent='×';close.setAttribute('aria-label',t('关闭大图'));
    const stage=document.createElement('div');stage.className='lightbox-stage';stage.tabIndex=0;
    const full=document.createElement('img');full.src=source;full.alt=alt||'';
    const toggle=()=>{const expanded=dialog.classList.toggle('original-size');scale.textContent=t(expanded?'适应窗口':'原始大小');scale.setAttribute('aria-pressed',String(expanded));stage.scrollTo(0,0);};
    scale.addEventListener('click',toggle);full.addEventListener('click',toggle);
    close.addEventListener('click',()=>dialog.close());dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
    dialog.addEventListener('close',()=>{dialog.remove();trigger.focus({preventScroll:true});});
    toolbar.append(scale,close);stage.append(full);dialog.append(toolbar,stage);document.body.append(dialog);dialog.showModal();close.focus();
  };
  document.querySelectorAll('.article-body [data-zoom]').forEach(button=>{button.type='button';button.addEventListener('click',()=>openImage(button.dataset.zoom,button.querySelector('img')?.alt,button));});
  document.querySelectorAll('.article-body img').forEach(img=>{
    if(img.closest('a,button'))return;
    img.tabIndex=0;img.setAttribute('role','button');img.setAttribute('aria-label',t('查看大图')+(img.alt?'：'+img.alt:''));
    const show=()=>openImage(img.currentSrc||img.src,img.alt,img);
    img.addEventListener('click',show);img.addEventListener('keydown',event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();show();}});
  });
  const toc=document.querySelector('[data-library-toc]'),panel=toc?.querySelector('details'),desktop=matchMedia('(min-width:981px)');
  const updateToc=()=>{if(panel)panel.open=desktop.matches;};updateToc();desktop.addEventListener('change',updateToc);
  toc?.querySelectorAll('a').forEach(link=>link.addEventListener('click',()=>{if(!desktop.matches)panel.open=false;}));
  const catalogue=document.querySelector('[data-library-catalog]'),wideCatalogue=matchMedia('(min-width:761px)');
  const updateCatalogue=()=>{if(catalogue)catalogue.open=wideCatalogue.matches;};updateCatalogue();wideCatalogue.addEventListener('change',updateCatalogue);
})();
