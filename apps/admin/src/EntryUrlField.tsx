import {useEffect, useId, useRef, useState} from 'react';
import {Languages} from 'lucide-react';
import type {Entry} from '@weava/contracts';
import {englishSlug, entryUrlParts, sanitizeEnglishTitle} from './entry-url.ts';

export function EntryUrlField({value, onChange}: {value: Entry; onChange: (patch: Partial<Entry>) => void}) {
  const {prefix, slug} = entryUrlParts(value.path, value.id);
  const defaultSlug = value.id.slice(0, 8);
  const title = slug === defaultSlug || slug === value.id ? '' : slug;
  const [text, setText] = useState(title), [error, setError] = useState('');
  // Persist the normalized path on input, while keeping the raw text and
  // caret intact until blur. A keyboard save sees the same path as a click.
  const editing=useRef<{id:string;path:string}|null>(null);
  const inputId = useId(), errorId = useId();
  useEffect(() => {
    if(editing.current?.id===value.id && editing.current.path===value.path)return;
    editing.current=null;
    setText(title);setError('');
  }, [value.id, value.path]);
  const change = (raw:string) => {
    setText(raw);
    const candidate=sanitizeEnglishTitle(raw)||defaultSlug;
    if(!englishSlug(candidate)){setError('英文标题请使用英文字母、数字和短横线。');return;}
    setError('');
    const path=prefix+candidate+'/';
    editing.current={id:value.id,path};
    if(path!==value.path)onChange({path});
  };
  const commit = () => {
    if(!editing.current)return;
    editing.current=null;
    const candidate=sanitizeEnglishTitle(text)||defaultSlug;
    setText(candidate===defaultSlug?'':candidate);
  };
  return <div className="entry-url-field" data-field-path="path">
    <label htmlFor={inputId}><Languages size={16} aria-hidden="true" />英文标题</label>
    <input id={inputId} value={text} spellCheck={false} autoCapitalize="none" aria-invalid={!!error} aria-describedby={error ? errorId : undefined}
      onChange={event => change(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); commit(); } }} />
    {error && <span className="entry-url-error" id={errorId} role="alert">{error}</span>}
  </div>;
}
