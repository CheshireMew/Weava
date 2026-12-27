(() => {
  if (window.WeavaUI) return;
  if (document.querySelector('iframe.weava-player[data-provider="x"]')) {
    window.addEventListener('message', event => {
      if (event.origin !== 'https://platform.twitter.com') return;
      const message = event.data?.['twttr.embed'], height = Number(message?.params?.[0]?.height);
      if (message?.method !== 'twttr.private.resize' || !(height > 0 && height <= 4000)) return;
      for (const frame of document.querySelectorAll('iframe.weava-player[data-provider="x"]'))
        if (frame.contentWindow === event.source) frame.style.height = Math.ceil(height) + 'px';
    });
  }
  let messages = {};
  try { messages = JSON.parse(document.getElementById('weava-i18n')?.textContent || '{}'); } catch {}
  const t = (text, values = {}) => (messages[text] || text).replace(/\{(\w+)\}/g, (match, key) => values[key] === undefined ? match : String(values[key]));
  let toastTimer;
  const notify = text => {
    let toast = document.querySelector('[data-weava-toast]');
    if (!toast) {
      toast = document.createElement('div'); toast.className = 'nl-article-toast'; toast.dataset.weavaToast = '';
      toast.setAttribute('role', 'status'); toast.setAttribute('aria-live', 'polite'); document.body.append(toast);
    }
    toast.textContent = text; toast.hidden = false; clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 4500);
  };
  const copyText = async text => {
    try { await navigator.clipboard.writeText(text); return; } catch {}
    const active = document.activeElement, selection = document.getSelection();
    const ranges = selection ? Array.from({length: selection.rangeCount}, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
    const start = active?.selectionStart, end = active?.selectionEnd;
    const input = document.createElement('textarea'); input.value = text; input.readOnly = true;
    input.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'; document.body.append(input); input.focus(); input.select();
    try { if (!document.execCommand?.('copy')) throw new Error(t('复制失败，请手动选择内容复制。')); }
    finally {
      input.remove(); active?.focus?.({preventScroll:true});
      if (typeof start === 'number') active.setSelectionRange?.(start, end);
      if (selection) { selection.removeAllRanges(); ranges.forEach(range => selection.addRange(range)); }
    }
  };
  const errorMessage = error => {
    const message = error?.message || '';
    if (/failed to fetch|networkerror|network request failed|load failed/i.test(message))
      return t('网络连接失败，请检查网络后重试。');
    if (error?.name === 'AbortError') return t('请求超时，请稍后重试。');
    if (error?.name === 'SyntaxError') return t('服务器返回异常，请稍后重试。');
    return message || t('操作失败，请稍后重试。');
  };
  window.WeavaUI = {t, notify, copyText, errorMessage};
  if (document.body.dataset.weavaPreview === 'true') return;

  const menu = document.querySelector('.menu-button,.mobile-menu,[data-weava-menu]');
  const navigation = document.getElementById(menu?.getAttribute('aria-controls'));
  const setMenu = (open, restore = false) => {
    menu?.setAttribute('aria-expanded', String(open));
    if (menu?.hasAttribute('aria-label')) menu.setAttribute('aria-label', t(open ? '关闭导航菜单' : '打开导航菜单'));
    navigation?.classList.toggle('open', open);
    if (restore) menu?.focus();
  };
  const submenuButtons = [...document.querySelectorAll('[data-weava-nav-toggle]')];
  const setSubmenu = (button, open) => {
    const panel = document.getElementById(button.getAttribute('aria-controls'));
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', t(open ? '收起子导航：{name}' : '展开子导航：{name}', {name:button.dataset.weavaNavLabel || ''}));
    if (panel) panel.hidden = !open;
  };
  const closeSubmenus = except => submenuButtons.forEach(button => {
    const panel = document.getElementById(button.getAttribute('aria-controls'));
    if (button !== except && !panel?.contains(except)) setSubmenu(button, false);
  });
  submenuButtons.forEach(button => button.addEventListener('click', () => {
    const open = button.getAttribute('aria-expanded') !== 'true'; closeSubmenus(button); setSubmenu(button, open);
  }));
  menu?.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : event.target?.parentElement;
    if (!target?.closest('[data-weava-nav-branch]')) closeSubmenus();
    if (!menu?.contains(target) && !navigation?.contains(target)) setMenu(false);
    if (navigation?.contains(target) && target?.closest('a')) { setMenu(false); closeSubmenus(); }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const open = submenuButtons.filter(button => button.getAttribute('aria-expanded') === 'true');
    if (open.length) { const button = open.at(-1); setSubmenu(button, false); button.focus(); event.preventDefault(); return; }
    if (menu?.getAttribute('aria-expanded') === 'true') setMenu(false, true);
  });
  window.addEventListener('resize', () => { if (menu && getComputedStyle(menu).display === 'none') setMenu(false); }, {passive:true});

  const openImage = (source, alt, trigger) => {
    const dialog = document.createElement('dialog'); dialog.dataset.weavaLightbox = ''; dialog.setAttribute('aria-label', alt || t('图片预览'));
    const toolbar = document.createElement('div'); toolbar.className = 'weava-lightbox-toolbar';
    const scale = document.createElement('button'); scale.type = 'button'; scale.textContent = t('原始大小'); scale.setAttribute('aria-pressed', 'false');
    const close = document.createElement('button'); close.type = 'button'; close.textContent = '×'; close.setAttribute('aria-label', t('关闭大图'));
    const stage = document.createElement('div'); stage.className = 'weava-lightbox-stage'; stage.tabIndex = 0;
    const full = document.createElement('img'); full.src = source; full.alt = alt || '';
    const toggle = () => {
      const expanded = dialog.classList.toggle('weava-original-size'); scale.textContent = t(expanded ? '适应窗口' : '原始大小');
      scale.setAttribute('aria-pressed', String(expanded)); stage.scrollTo?.(0, 0);
    };
    full.addEventListener('error', () => { const error = document.createElement('p'); error.setAttribute('role','status'); error.textContent = t('图片暂时无法加载，请稍后重试。'); stage.replaceChildren(error); }, {once:true});
    scale.addEventListener('click', toggle); full.addEventListener('click', toggle); close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
    dialog.addEventListener('close', () => { dialog.remove(); if (trigger.isConnected) trigger.focus({preventScroll:true}); });
    toolbar.append(scale, close); stage.append(full); dialog.append(toolbar, stage); document.body.append(dialog); dialog.showModal(); close.focus();
  };
  document.querySelectorAll('.prose img,.article-body img,[data-article-body] img,.article-heading img.cover').forEach(image => {
    if (image.closest('a,button,[hidden]') || getComputedStyle(image).display === 'none') return;
    const trigger = document.createElement('button'); trigger.type = 'button'; trigger.className = 'lightbox-trigger'; trigger.dataset.weavaZoom = '';
    trigger.setAttribute('aria-label', image.alt ? t('放大图片：{name}', {name:image.alt}) : t('放大图片')); trigger.setAttribute('aria-haspopup','dialog');
    image.replaceWith(trigger); trigger.append(image);
  });
  document.querySelectorAll('[data-weava-zoom],[data-zoom]').forEach(trigger => {
    if (trigger.tagName === 'BUTTON') trigger.type = 'button';
    trigger.addEventListener('click', () => {
      const image = trigger.querySelector('img'); const source = trigger.dataset.zoom || image?.dataset.weavaOriginal || image?.src;
      if (source) openImage(source, image?.alt, trigger);
    });
  });
})();
