(() => {
  const {t, copyText} = window.WeavaUI;
  const timers = new WeakMap();
  document.querySelectorAll('[data-copy-code]').forEach(button => { button.textContent = t('复制代码'); button.setAttribute('aria-label', t('复制代码')); });
  document.addEventListener('click', async event => {
    const button = event.target.closest?.('[data-copy-code]');
    if (!button || button.disabled) return;
    const source = button.closest('.code-block')?.querySelector('pre[data-code-source]');
    if (!source) return;
    clearTimeout(timers.get(button)); button.disabled = true;
    try { await copyText(decodeURIComponent(source.dataset.codeSource)); button.textContent = t('已复制'); }
    catch { button.textContent = t('无法复制，请选中代码复制'); }
    finally {
      button.disabled = false;
      timers.set(button, setTimeout(() => { button.textContent = t('复制代码'); }, 2500));
    }
  });
})();
