import type { Entry } from '@weava/contracts';

/** Structured bodies need the complete entry; an empty Markdown field is not their content. */
export function entryDownload(entry: Entry) {
  const markdown = entry.document.format === 'markdown' && !entry.blocks.length;
  return {
    text: markdown ? String(entry.document.source) : JSON.stringify(entry, null, 2),
    type: markdown ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8',
    name: entry.id.replace(/[\x00-\x1f<>:"/\\|?*]/g, '-') + (markdown ? '.md' : '.json'),
  };
}

export function downloadEntry(entry: Entry) {
  const content = entryDownload(entry), url = URL.createObjectURL(new Blob([content.text], {type:content.type}));
  const link = document.createElement('a'); link.href = url; link.download = content.name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
