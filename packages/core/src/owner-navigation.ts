import { load } from 'cheerio';

const styles = `[data-weava-admin-entry]{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;min-height:36px;box-sizing:border-box;padding:8px 13px;border:0;border-radius:6px;background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-family:inherit;font-size:13px;font-weight:600;line-height:1.25;text-decoration:none;white-space:nowrap}[data-weava-admin-entry]:focus-visible{outline:2px solid currentColor;outline-offset:3px}[data-weava-admin-entry][data-weava-admin-floating]{position:fixed;right:16px;top:16px;z-index:1000;background:#f1f1f1;color:#171717;box-shadow:0 1px 5px #0002}`;
const editStyles = `[data-weava-edit-entry]{display:inline-flex;align-items:center;min-height:32px;margin-inline-start:12px;color:inherit;font:inherit;text-decoration:none;white-space:nowrap}[data-weava-edit-entry]:hover{text-decoration:underline}[data-weava-edit-entry]:focus-visible{outline:2px solid currentColor;outline-offset:3px}`;

/** Authenticated navigation and current-entry editing for every theme and site renderer. */
export function addOwnerNavigation(html: string, options: {
  owner: boolean; adminPath: string; label: string; entry?: { id: string; label: string; panel?: 'notes' };
}) {
  if (!options.owner) return html;
  const $ = load(html);
  const adminUrl = options.adminPath.replace(/\/+$/, '') + '/';
  let changed = false;
  if (!$('[data-weava-admin-entry]').length) {
    const link = $('<a data-weava-admin-entry></a>').attr('href', adminUrl).text(options.label);
    const actions = $('[data-weava-admin-actions]').first();
    if (actions.length) actions.append(link);
    else $('body').append(link.attr('data-weava-admin-floating', ''));
    changed = true;
  }
  if (options.entry && !$('[data-weava-edit-entry],.nl-article-edit').length) {
    const link = $('<a data-weava-edit-entry></a>')
      .attr('href', adminUrl + '?' + (options.entry.panel ? 'panel=' + options.entry.panel + '&' : '') + 'entry=' + encodeURIComponent(options.entry.id))
      .text(options.entry.label);
    const actions = $('[data-weava-entry-actions],.article-heading .meta').first();
    const heading = $('main h1,h1').first();
    if (actions.length) actions.append(link);
    else if (heading.length) heading.after(link);
    else ($('main').length ? $('main').first() : $('body')).prepend(link);
    changed = true;
  }
  if (changed && !$('style[data-weava-owner-navigation]').length)
    $('head').append($('<style data-weava-owner-navigation></style>').text(styles + editStyles));
  return changed ? $.html() : html;
}
