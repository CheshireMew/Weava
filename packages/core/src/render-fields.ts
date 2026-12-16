import { fieldVisible, mediaKind, safeContentUrl, textFor, type FieldDefinition, type Release } from '@weava/contracts';
import { escapeHtml as e } from '../../runtime-common/src/html.ts';
import { renderDocument } from './documents.ts';
export function renderFields(
  defs: FieldDefinition[],
  values: Record<string, any>,
  release: Release,
): string {
  const t = textFor(release.settings.language);
  const rows = defs.flatMap((d) => {
    if (!fieldVisible(d, values)) return [];
    const value = values[d.key];
    if (value === undefined || value === null || value === '') return [];
    const items = d.multiple ? value : [value];
    const html = items
      .map((v: any) => {
        switch (d.type) {
          case 'select':
            return e(d.optionLabels?.[String(v)] ?? v);
          case 'reference': {
            const target = release.entries.find((entry) => entry.id === v);
            return target ? `<a href="${e(target.path)}">${e(target.title)}</a>` : '';
          }
          case 'media':
            if (!safeContentUrl(v, true)) return '';
            return mediaKind(v) === 'image'
              ? `<img src="${e(v)}" alt="${e(d.label)}" loading="lazy">`
              : `<a href="${e(v)}">${e(d.label)}</a>`;
          case 'richtext':
            return renderDocument({ version: 1, format: 'markdown', source: v });
          case 'boolean':
            return t(v ? '是' : '否');
          case 'group':
            return renderFields(d.fields ?? [], v, release);
          default:
            return e(v);
        }
      })
      .join('、');
    return [`<dt>${e(d.label)}</dt><dd>${html}</dd>`];
  });
  return rows.length ? `<dl class="content-fields">${rows.join('')}</dl>` : '';
}
