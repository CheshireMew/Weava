export interface Selection {
  start: number;
  end: number;
}
export interface Snapshot extends Selection {
  source: string;
}

export function replaceText(
  source: string,
  at: Selection,
  text: string,
  innerStart = 0,
  innerEnd = text.length,
): Snapshot {
  return {
    source: source.slice(0, at.start) + text + source.slice(at.end),
    start: at.start + innerStart,
    end: at.start + innerEnd,
  };
}
export function fenceAt(source: string, position: number) {
  let opened: { start: number; body: number; marker: string; language: string } | undefined;
  for (const match of source.matchAll(/^ {0,3}(`{3,}|~{3,})([^\n]*)$/gm)) {
    if (
      opened &&
      match[1][0] === opened.marker[0] &&
      match[1].length >= opened.marker.length &&
      !match[2].trim()
    ) {
      if (position >= opened.start && position <= match.index + match[0].length)
        return {
          ...opened,
          end: match.index + match[0].length,
          bodyEnd: match.index,
        };
      opened = undefined;
    } else if (!opened)
      opened = {
        start: match.index,
        body: match.index + match[0].length + 1,
        marker: match[1],
        language: match[2].trim() || 'text',
      };
  }
  return opened && position >= opened.start
    ? { ...opened, end: source.length, bodyEnd: source.length }
    : undefined;
}
export function wrapMarkdown(source: string, at: Selection, marker: string) {
  const text = source.slice(at.start, at.end);
  if (/\n[ \t]*\n/.test(text)) {
    const paragraphs = text.split(/(\n[ \t]*\n)/);
    const plain = paragraphs.filter((_, index) => index % 2 === 0 && paragraphs[index].trim());
    const remove = plain.every(
      (part) => part.trim().startsWith(marker) && part.trim().endsWith(marker),
    );
    return replaceText(
      source,
      at,
      paragraphs
        .map((part, index) => {
          if (index % 2 || !part.trim()) return part;
          const content = part.trim(),
            next = remove
              ? content.slice(marker.length, -marker.length)
              : marker + content + marker;
          return (
            part.slice(0, part.indexOf(content)) +
            next +
            part.slice(part.indexOf(content) + content.length)
          );
        })
        .join(''),
    );
  }
  if (text.startsWith(marker) && text.endsWith(marker) && text.length >= marker.length * 2)
    return replaceText(source, at, text.slice(marker.length, -marker.length));
  if (
    source.slice(at.start - marker.length, at.start) === marker &&
    source.slice(at.end, at.end + marker.length) === marker
  )
    return replaceText(
      source,
      { start: at.start - marker.length, end: at.end + marker.length },
      text,
    );
  const content = text.trim() || '文字',
    leading = text.match(/^\s*/)?.[0] ?? '',
    trailing = text.trim() ? (text.match(/\s*$/)?.[0] ?? '') : '';
  return replaceText(
    source,
    at,
    leading + marker + content + marker + trailing,
    leading.length + marker.length,
    leading.length + marker.length + content.length,
  );
}
export function markdownBlock(source: string, at: Selection, type: string) {
  if (type === 'code') {
    const existing = fenceAt(source, at.start);
    if (existing)
      return replaceText(
        source,
        { start: existing.start, end: existing.end },
        source.slice(existing.body, existing.bodyEnd).replace(/\n$/, ''),
      );
    const content = source.slice(at.start, at.end) || '代码',
      marker = '`'.repeat(
        Math.max(3, ...[...content.matchAll(/`+/g)].map((match) => match[0].length + 1)),
      );
    const prefix = (at.start && source[at.start - 1] !== '\n' ? '\n\n' : '') + marker + 'text\n';
    return replaceText(
      source,
      at,
      prefix +
        content +
        '\n' +
        marker +
        (at.end < source.length && source[at.end] !== '\n' ? '\n\n' : ''),
      prefix.length,
      prefix.length + content.length,
    );
  }
  const start = at.start === 0 ? 0 : source.lastIndexOf('\n', at.start - 1) + 1;
  const last = at.end > at.start && source[at.end - 1] === '\n' ? at.end - 1 : at.end;
  const nextLine = source.indexOf('\n', last),
    end = nextLine < 0 ? source.length : nextLine,
    lines = source.slice(start, end).split('\n');
  const prefix = /^h[1-6]$/.test(type)
    ? '#'.repeat(Number(type.slice(1))) + ' '
    : type === 'quote'
      ? '> '
      : type === 'bullet'
        ? '- '
        : '';
  const already =
    type !== 'paragraph' &&
    lines.every(
      (line) =>
        !line.trim() || (type === 'ordered' ? /^\d+\. /.test(line) : line.startsWith(prefix)),
    );
  const result = lines
    .map((line, index) => {
      const content = line.replace(/^(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, '');
      return !content.trim()
        ? content
        : already || type === 'paragraph'
          ? content
          : (type === 'ordered' ? index + 1 + '. ' : prefix) + content;
    })
    .join('\n');
  return replaceText(source, { start, end }, result);
}
export function insertMarkdownBlock(source: string, at: Selection, text: string) {
  const before =
    at.start && !source.slice(0, at.start).endsWith('\n\n')
      ? source[at.start - 1] === '\n'
        ? '\n'
        : '\n\n'
      : '';
  const after =
    at.end < source.length && !source.slice(at.end).startsWith('\n\n')
      ? source[at.end] === '\n'
        ? '\n'
        : '\n\n'
      : '';
  return replaceText(source, at, before + text + after, before.length, before.length + text.length);
}
export function wrapMarkdownHtml(source: string, at: Selection, tag: string, className?: string) {
  const selected = source.slice(at.start, at.end) || '文字';
  return replaceText(
    source,
    at,
    selected
      .split(/(\n[ \t]*\n)/)
      .map((part, index) => {
        if (index % 2 || !part.trim()) return part;
        const content = part.trim(),
          prefix = part.slice(0, part.indexOf(content)),
          suffix = part.slice(part.indexOf(content) + content.length);
        return (
          prefix +
          `<${tag}${className ? ' class="' + className + '"' : ''}>${content}</${tag}>` +
          suffix
        );
      })
      .join(''),
  );
}
