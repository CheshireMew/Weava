import { load } from 'cheerio';
import { siteDictionary } from '@weava/contracts';

/** Attach the shared reader controls to built-in themes, extensions and custom pages. */
export function enhancePublicHtml(html: string, options: { language: string; preview?: boolean; embedded?: boolean }) {
  if (options.embedded) return html;
  const $ = load(html);
  const article = $('[data-article-body]').length > 0;
  const controls = $('[data-article-actions],.nl-comments,[data-copy-code],[data-weava-nav-toggle],[data-weava-edit-entry]').length > 0;
  const reader = article || controls || $('.prose,.article-body,[data-note-body],.menu-button,.mobile-menu,[data-library-search]').length > 0;
  if (!reader) return html;
  const scripts = new Set<string>();
  if (!options.preview) scripts.add('/weava-ui.js');
  if ($('[data-copy-code]').length) scripts.add('/weava-code.js');
  if (!options.preview) {
    if (article) scripts.add('/weava-article-copy.js');
    if ($('[data-library-search],[data-library-toc],[data-library-catalog]').length) scripts.add('/weava-library.js');
    if ($('[data-article-action],[data-toc],[data-comment-form],[data-recommend-sort]').length) scripts.add('/weava-article.js');
  }
  // Code controls in standalone previews use the same clipboard helper.
  if (scripts.size && !scripts.has('/weava-ui.js')) {
    scripts.clear();
    scripts.add('/weava-ui.js');
    scripts.add('/weava-code.js');
  }
  if (!$('link[href="/weava-ui.css"]').length) $('head').append('<link rel="stylesheet" href="/weava-ui.css">');
  if (!$('#weava-i18n').length)
    $('head').append($('<script id="weava-i18n" type="application/json"></script>').text(JSON.stringify(siteDictionary(options.language)).replaceAll('<', '\\u003c')));
  $('body').attr('data-language', options.language);
  if (options.preview) $('body').attr('data-weava-preview', 'true');
  const canonical = $('link[rel="canonical"]').attr('href');
  if (canonical && !$('body').attr('data-canonical')) $('body').attr('data-canonical', canonical);
  // Own this order, even when a legacy template already included one of these files.
  const managed = ['/weava-ui.js', '/weava-code.js', '/weava-article-copy.js', '/weava-library.js', '/weava-article.js'];
  for (const src of managed) $(`script[src="${src}"]`).remove();
  for (const src of scripts) $('body').append($('<script defer></script>').attr('src', src));
  return $.html();
}
