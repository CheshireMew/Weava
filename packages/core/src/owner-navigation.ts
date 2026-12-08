import { load } from 'cheerio';

const styles = `[data-weava-admin-entry]{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;min-height:36px;box-sizing:border-box;padding:8px 13px;border:0;border-radius:6px;background:color-mix(in srgb,currentColor 6%,transparent);color:inherit;font-family:inherit;font-size:13px;font-weight:600;line-height:1.25;text-decoration:none;white-space:nowrap}[data-weava-admin-entry]:focus-visible{outline:2px solid currentColor;outline-offset:3px}[data-weava-admin-entry][data-weava-admin-floating]{position:fixed;right:16px;top:16px;z-index:1000;background:#f1f1f1;color:#171717;box-shadow:0 1px 5px #0002}`;

/** One authenticated entry point for built-in themes and site-owned HTML. */
export function addOwnerNavigation(html: string, options: { owner: boolean; adminPath: string; label: string }) {
  if (!options.owner) return html;
  const $ = load(html);
  if ($('[data-weava-admin-entry]').length) return html;
  const link = $('<a data-weava-admin-entry></a>')
    .attr('href', options.adminPath.replace(/\/+$/, '') + '/')
    .text(options.label);
  const actions = $('[data-weava-admin-actions]').first();
  if (actions.length) actions.append(link);
  else $('body').append(link.attr('data-weava-admin-floating', ''));
  $('head').append($('<style data-weava-owner-navigation></style>').text(styles));
  return $.html();
}
