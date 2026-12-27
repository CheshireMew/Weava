import {$getRoot, $isElementNode, $setState, createState, type LexicalEditor, type LexicalNode} from 'lexical';
import {CodeNode} from '@lexical/code';
import {$generateNodesFromDOM} from '@lexical/html';
import {$isTableCellNode} from '@lexical/table';
import type {Document} from '@weava/contracts';
import {createMarkdownParser, markdownFootnotes} from '../../../../packages/runtime-common/src/markdown.ts';
import {FootnoteNode, writingDescendants} from './WritingNodes.tsx';
import {videoLink, webAddress} from '../../../../packages/runtime-common/src/video-links.ts';
import {insertMarkdownBlock, replaceText, type Selection} from './markdown-text.ts';

const parser = createMarkdownParser();
let parsed: {source:string;tokens:ReturnType<typeof parser.parse>;env:any}|undefined;
function parse(source:string){
  if(parsed?.source===source)return parsed;
  const env:any={},tokens=parser.parse(source,env);
  return parsed={source,tokens,env};
}
export const codeMetadata = createState('weavaCodeMetadata', {parse: value => typeof value === 'string' ? value : ''});
export const footnoteOrphans = createState('weavaFootnoteOrphans', {parse: (value): Record<string, string> => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).filter(([, source]) => typeof source === 'string')) as Record<string, string> : {}});

const inlineHTML = /^(?:<\/?(?:strong|em|s|u|sub|sup|mark|code)>|<mark class="weava-highlight-(?:yellow|green|blue|pink)">|<span class="weava-color-(?:accent|red|blue|green|muted)">|<\/span>|<a(?: class="weava-link-button")? href="[^"]*">|<\/a>|<br\s*\/?>)$/i;
const blockHTML = /^(?:<details(?: class="weava-details")?>\s*<summary>[^<]*<\/summary>|<\/details>|<div class="weava-align-(?:center|right|justify)">|<\/div>)\s*$/i;
const mediaHTML = /^(?:<figure><(video|audio) src="[^"]*" controls preload="metadata"><\/\1>(?:<figcaption>[^<]*<\/figcaption>)?<\/figure>|<iframe src="[^"]*" title="[^"]*"(?: width="[^"]*")?(?: height="[^"]*")? allowfullscreen><\/iframe>)\s*$/i;

/** Use the same block boundaries as publication. Never preview a URL inside a code sample. */
export function markdownVideoAt(source: string, offset: number) {
  const start = offset ? source.lastIndexOf('\n', offset - 1) + 1 : 0;
  const next = source.indexOf('\n', offset), end = next < 0 ? source.length : next;
  const text = source.slice(start, end).trim();
  if (!text.includes('.') || (!text.startsWith('<') && !text.startsWith('[') && !videoLink(text))) return;
  const line = source.slice(0, start).split('\n').length - 1;
  const {tokens} = parse(source);
  const index = tokens.findIndex(token => token.level === 0 && token.map?.[0] === line && token.map[1] === line + 1);
  const token = tokens[index], inline = tokens[index + 1];
  if (!token) return;
  let address = '', caption = '', linked = false;
  if (token.type === 'weava_video') address = token.content;
  else if (token.type === 'html_block' && mediaHTML.test(text)) {
    const html = new DOMParser().parseFromString(text, 'text/html');
    address = html.querySelector('video')?.getAttribute('src') ?? '';
    caption = html.querySelector('figcaption')?.textContent ?? '';
  } else if (token.type === 'paragraph_open' && inline?.type === 'inline') {
    const children = inline.children;
    if (children?.length !== 3 || children[0].type !== 'link_open' || children[1].type !== 'text' || children[2].type !== 'link_close') return;
    linked = true;
    address = children[0].attrGet('href') ?? '';
    if (children[1].content !== address) caption = children[1].content;
  }
  const video = videoLink(address);
  if (video) return {start, end, video, linked, caption};
}

export function pasteMarkdownAddress(source: string, at: Selection, clipboard: string) {
  if (at.start !== at.end) return;
  const url = webAddress(clipboard);
  if (!url) return;
  const before = source.slice(at.start ? source.lastIndexOf('\n', at.start - 1) + 1 : 0, at.start);
  const after = source.slice(at.start).split('\n', 1)[0];
  const blank = !before.trim() && !after.trim();
  const video = videoLink(url);
  if (blank && video) {
    if (!/^ {0,3}$/.test(before)) return;
    const from = at.start - before.length, to = at.end + after.length;
    const block = insertMarkdownBlock(source, {start: from, end: to}, url);
    if (markdownVideoAt(block.source, block.start)) return {...block, start: block.end, from, to};
    return;
  }
  // Only add Markdown autolink delimiters if they actually become a link.
  // In a fence, inline code, HTML or an existing destination paste verbatim.
  if ((!blank && !video) || /(?:\]\([^)]*|<[^>]*)$/.test(before)) return;
  const text = '<' + url + '>';
  const result = replaceText(source, at, text, text.length);
  const line = source.slice(0, at.start).split('\n').length - 1;
  // A different autolink with the same URL on this line is not evidence
  // that the insertion point accepts markup. Probe this exact range.
  let marker = 'weava-paste';
  while (source.includes(marker) || url.includes(marker)) marker += '-';
  const probeUrl = url + '#' + marker;
  const probe = source.slice(0, at.start) + '<' + probeUrl + '>' + source.slice(at.end);
  const inline = parse(probe).tokens.find(token => token.type === 'inline' && token.map && token.map[0] <= line && token.map[1] > line);
  if (inline?.children?.some(token => token.type === 'link_open' && token.markup === 'autolink' && token.attrGet('href') === parser.normalizeLink(probeUrl)))
    return {...result, from: at.start, to: at.end};
}

export function supportsVisualEditing(document: Document) {
  if (document.format === 'lexical') return true;
  if (document.format !== 'markdown') return false;
  const supported = (tokens: ReturnType<typeof parser.parse>): boolean => tokens.every(token => token.meta?.weavaTask ||
    !(token.type === 'html_block' && !blockHTML.test(token.content.trim()) && !mediaHTML.test(token.content.trim())) && !(token.type === 'html_inline' && !inlineHTML.test(token.content)) &&
    !(token.type === 'text' && /(?:^::|\$\$)/m.test(token.content)) && (!token.children || supported(token.children)));
  // The checkboxes are generated from Markdown, rather than authored HTML.
  const {tokens}=parse(document.source);
  return supported(tokens);
}

export function importMarkdown(editor: LexicalEditor, source: string) {
  const root = $getRoot(); root.clear(); $setState(root, footnoteOrphans, {});
  root.append(...markdownNodes(editor, source));
}

export function markdownChunks(source:string){
  const {tokens}=parse(source),chunks:typeof tokens[]=[],chunk:typeof tokens=[];let depth=0,blocks=0;
  for(const token of tokens){chunk.push(token);depth+=token.nesting;if(depth===0&&++blocks>=512){chunks.push(chunk.splice(0));blocks=0;}}
  if(chunk.length)chunks.push(chunk);return chunks;
}
export function markdownNodes(editor: LexicalEditor, source: string,selected?:ReturnType<typeof parser.parse>) {
  const parsed=parse(source),env=parsed.env,tokens=selected??parsed.tokens,codeBlocks = tokens.filter(token => token.type === 'fence' || token.type === 'code_block');
  const document = new DOMParser().parseFromString(parser.renderer.render(tokens, parser.options, env), 'text/html');
  const notes = markdownFootnotes(env), existing = new Map(notes.length?writingDescendants().filter(node => node instanceof FootnoteNode).map(node => [(node as FootnoteNode).getLabel(), (node as FootnoteNode).getSource()]):[]);
  const labels = notes.map(note => {
    let label = note.label, suffix = 1;
    while (existing.has(label) && existing.get(label) !== note.source) label = note.label + '-' + ++suffix;
    existing.set(label, note.source); return label;
  });
  document.querySelectorAll('sup.footnote-ref').forEach(reference => {
    const number = Number(/#fn(\d+)/.exec(reference.querySelector('a')?.getAttribute('href') ?? '')?.[1]) - 1;
    if (!notes[number]) return;
    const marker = document.createElement('span'); marker.setAttribute('data-weava-footnote', labels[number]); marker.setAttribute('data-weava-footnote-source', notes[number].source); reference.replaceWith(marker);
  });
  document.querySelectorAll('.footnotes,.footnotes-sep').forEach(element => element.remove());
  const referenced = new Set(notes.map(note => note.label));
  const orphaned = Object.fromEntries(Object.entries(env.weavaFootnoteSources ?? {}).filter(([label]) => !referenced.has(label)));
  if (Object.keys(orphaned).length) $setState($getRoot(), footnoteOrphans, previous => ({...previous, ...orphaned as Record<string, string>}));
  document.querySelectorAll('pre').forEach(block => {
    const code = block.querySelector('code');
    const language = /(?:^|\s)language-([^\s]+)/.exec(code?.className ?? '')?.[1];
    if (language) block.setAttribute('data-language', language);
    // One code node owns the block; a nested <code> would import a second one.
    // The closing Markdown fence contributes one presentation newline.
    block.replaceChildren(document.createTextNode((code?.textContent ?? block.textContent ?? '').replace(/\n$/, '')));
  });
  // A Lexical list has one kind. Split mixed Markdown lists into consecutive
  // groups so ordinary items do not turn into unchecked tasks.
  [...document.querySelectorAll('ul.contains-task-list,ol.contains-task-list')].reverse().forEach(list => {
    const items = [...list.children].filter(item => item.tagName === 'LI');
    if (list.tagName === 'UL' && items.every(item => item.classList.contains('task-list-item'))) return;
    const fragment = document.createDocumentFragment(); let group: HTMLElement | null = null, previous: boolean | undefined;
    items.forEach((item, index) => {
      const task = item.classList.contains('task-list-item');
      if (task !== previous) {
        group = document.createElement(task ? 'ul' : list.tagName.toLowerCase());
        if (task) group.className = 'contains-task-list';
        else if (list.tagName === 'OL') group.setAttribute('start', String(Number(list.getAttribute('start') ?? 1) + index));
        fragment.append(group); previous = task;
      }
      group!.append(item);
    });
    list.replaceWith(fragment);
  });
  document.querySelectorAll('li.task-list-item').forEach(item => {
    const input = item.querySelector('input[type="checkbox"]');
    if (input) { item.setAttribute('aria-checked', String(input.hasAttribute('checked'))); input.remove(); }
  });
  const nodes = $generateNodesFromDOM(editor, document);
  const cells = [...document.querySelectorAll<HTMLTableCellElement>('td,th')]; let cell = 0, code = 0;
  const align = (node: LexicalNode) => {
    if (node instanceof CodeNode) {
      const info = codeBlocks[code++]?.info.trim() ?? '';
      $setState(node, codeMetadata, info.replace(/^\S+\s*/, ''));
    }
    if ($isTableCellNode(node)) {
      const value = cells[cell++]?.style.textAlign;
      if (value === 'left' || value === 'center' || value === 'right') node.setFormat(value);
    }
    if ($isElementNode(node)) node.getChildren().forEach(align);
  };
  nodes.forEach(align);
  return nodes;
}
