import { load } from 'cheerio';
import { normalizeContentUrl, safeContentUrl, siteDictionary } from '@weava/contracts';

/** Attach the shared reader controls to built-in themes, extensions and custom pages. */
export function enhancePublicHtml(html: string, options: { language: string; preview?: boolean; embedded?: boolean }) {
  if (options.embedded) return html;
  const $ = load(html);
  const article = $('[data-article-body]').length > 0;
  const library = $('[data-library-search],[data-library-toc],[data-library-catalog]').length > 0;
  const articleControls = $('[data-article-action],[data-toc],[data-comment-form],[data-recommend-sort]').length > 0;
  const controls = $('[data-article-actions],.nl-comments,[data-copy-code],[data-weava-nav-toggle],[data-weava-edit-entry],[data-weava-menu],[data-weava-zoom],[data-zoom]').length > 0;
  const reader = article || library || articleControls || controls || $('.prose,.article-body,[data-note-body],.menu-button,.mobile-menu').length > 0;
  // Published entries can contain HTML cached before URL completion was added.
  let linksChanged = false;
  $('a[href]').each((_index, element) => {
    const link = $(element), original = link.attr('href')!, href = normalizeContentUrl(original);
    if (href !== original && safeContentUrl(href)) {link.attr('href', href); linksChanged = true;}
  });
  if (!reader) return linksChanged ? $.html() : html;
  const scripts = new Set<string>();
  if (!options.preview) scripts.add('/weava-ui.js');
  if ($('[data-copy-code]').length) scripts.add('/weava-code.js');
  if (!options.preview) {
    if (article) scripts.add('/weava-article-copy.js');
    if (library) scripts.add('/weava-library.js');
    if (articleControls) scripts.add('/weava-article.js');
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
  $('script[src]').each((_index, element) => {
    if (managed.includes($(element).attr('src')!.split(/[?#]/, 1)[0])) $(element).remove();
  });
  for (const src of scripts) $('body').append($('<script defer></script>').attr('src', src));
  return $.html();
}
