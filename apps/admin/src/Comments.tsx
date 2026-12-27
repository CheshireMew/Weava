import { useEffect, useRef, useState } from 'react';
import type { ArticleComment } from '@weava/contracts';
import { api } from './api.ts';
import { useAdminQuery } from './useAdminQuery.ts';
import { CommentSettings, type SiteSettingProps } from './SiteSettingControls.tsx';
import { useManagedRecord, useEditSessions } from './EditSessions.tsx';
import { watchVisible } from './analytics/polling.ts';
import { LoadingState } from './LoadingState.tsx';
import {useDebouncedValue} from './useDebouncedValue.ts';
import {RefreshCw,Search} from 'lucide-react';

type Row = ArticleComment & { title: string; path: string };
export default function Comments(props: SiteSettingProps) {
  const { onError } = props;
  const [status, setStatus] = useState('all'), [page, setPage] = useState(1);
  const [searchInput,setSearchInput]=useState(''),[selection,setSelected]=useState<{id:string;expectedStatus:NonNullable<ArticleComment['status']>}[]>([]),[selectionNotice,setSelectionNotice]=useState(''),[bulkBusy,setBulkBusy]=useState(false);
  const search=useDebouncedValue(searchInput);
  const params=new URLSearchParams({status,page:String(page),q:search});
  const query = useAdminQuery<{ items: Row[]; total: number; hasMore: boolean }>(`comments?${params}`);
  const data = query.data;
  const filterKey=JSON.stringify({q:search,status,page});
  const selectable=(data?.total??0)>5;
  const selected=selection.map(item=>item.id);
  const [replyBusy,setReplyBusy]=useState(false),[savedStatuses,setSavedStatuses]=useState<Record<string,ArticleComment['status']>>({});
  const snapshot=(row:Row)=>({id:row.id,expectedStatus:savedStatuses[row.id]??row.status??'visible' as const});
  const stale=!!data && selection.length>0 && (!selectable || selection.some(item=>{
    const row=data.items.find(r=>r.id===item.id);
    return !row || snapshot(row).expectedStatus!==item.expectedStatus;
  }));
  useEffect(()=>{setSelected([]);setSelectionNotice('');},[filterKey]);
  useEffect(()=>{
    if(stale&&!bulkBusy){setSelected([]);setSelectionNotice('所选评论已移出本页或状态已变化，请重新选择。');}
  },[stale,bulkBusy]);
  useEffect(()=>{if(data&&!data.items.length&&data.total>0&&page>1)setPage(Math.max(1,Math.ceil(data.total/30)));},[data,page]);
  async function moderateSelected(status:'visible'|'hidden'){
    if(stale||bulkBusy||query.pending||!selection.length)return;
    const items=selection;setBulkBusy(true);
    try{await api('comments/moderate',{items,status});setSelected([]);await query.refresh();}catch(error:any){onError(error.message);}finally{setBulkBusy(false);}
  }
  const [pending,setPending]=useState<Set<string>>(new Set()),active=useRef(new Set<string>());
  useEffect(()=>setSavedStatuses(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>active.current.has(id)))),[data]);
  const editors=useEditSessions();
  const loadError = query.error;
  const replyEditor=useManagedRecord<{id:string;revision:null;value:{parentId:string;body:string;clientId:string}}>(null,async record=>{
    if(!record.value.body.trim())return record;
    throw new Error('回复尚未发布，请发布后再离开，或明确放弃这份回复。');
  },'评论回复');
  const reply=replyEditor.record?.value??null;
  const setReply=(value:{parentId:string;body:string;clientId:string}|null)=>{
    if(value)replyEditor.setRecord({id:value.parentId,revision:null,value});else replyEditor.session.adopt(null);
  };
  const refresh = () => query.refresh();
  useEffect(() => {
    const watch = watchVisible(() => query.refresh(), () => {}, () => {}, 15000);
    return watch.stop;
  }, [query.refresh]);
  useEffect(() => { if (loadError) onError(loadError); }, [loadError]);
  const refreshAfter=(message:string)=>{void refresh().catch(error=>onError(message+'，列表刷新失败：'+error.message));};
  async function moderate(row:Row){
    if(active.current.has(row.id))return;active.current.add(row.id);setPending(new Set(active.current));
    const next=(savedStatuses[row.id]??row.status)==='visible'?'hidden':'visible';
    try{await api('comment',{id:row.id,status:next});setSavedStatuses(previous=>({...previous,[row.id]:next}));refreshAfter('评论状态已更新');}
    catch(error:any){onError(error.message);}finally{active.current.delete(row.id);setPending(new Set(active.current));}
  }
  const composer=(author:string)=>reply&&<form className="comment-reply" onSubmit={async event=>{event.preventDefault();if(replyBusy)return;setReplyBusy(true);try{await api('comment/reply',reply);replyEditor.session.discard();setReply(null);refreshAfter('回复已发布');}catch(error:any){onError(error.message);}finally{setReplyBusy(false);}}}><label>回复 {author}<textarea required disabled={replyBusy} maxLength={4000} value={reply.body} onChange={event=>setReply({...reply,body:event.target.value,clientId:crypto.randomUUID()})}/></label><div className="inline"><button className="primary" disabled={replyBusy}>{replyBusy?'正在发布…':'发布回复'}</button><button type="button" disabled={replyBusy} onClick={()=>{replyEditor.session.discard();setReply(null);}}>取消</button></div></form>;
  return <section className="panel comments-panel" aria-label="评论管理">
    <div className="panel-title"><h1>评论{data ? ` · ${data.total}` : ''}</h1>
      <CommentSettings {...props} />
    </div>
    <div className="comments-tools">
      <div className="comment-search"><Search size={18} aria-hidden="true"/><input type="search" aria-label="搜索评论" placeholder="搜索评论、评论者或文章" value={searchInput} onChange={event=>{setSearchInput(event.target.value);setPage(1);}}/></div>
      <select aria-label="评论状态" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
        <option value="all">全部</option><option value="visible">已显示</option><option value="hidden">已隐藏</option><option value="pending">待审核</option>
      </select>
      <button disabled={query.pending} onClick={() => refresh().catch(() => {})}><RefreshCw size={17} aria-hidden="true"/>刷新评论</button>
    </div>
    {reply&&!data?.items.some(row=>row.id===reply.parentId)&&<div className="comment-recovered-reply">{composer('评论')}</div>}
    {selectionNotice&&<p role="status">{selectionNotice}</p>}
    <div className="comment-list" aria-busy={query.pending}>
    {selectable&&data&&data.items.length>0&&<div className="comment-bulk"><label className="checkbox"><input type="checkbox" aria-label="全选本页评论" disabled={bulkBusy||stale||query.pending||pending.size>0} checked={data.items.every(row=>selected.includes(row.id))} ref={input=>{if(input)input.indeterminate=selected.length>0&&!data.items.every(row=>selected.includes(row.id));}} onChange={event=>{setSelectionNotice('');setSelected(event.target.checked?data.items.map(snapshot):[]);}}/>全选本页</label>{selected.length>0&&<><span>已选 {selected.length} 条</span><button disabled={bulkBusy||stale||query.pending||pending.size>0} onClick={()=>void moderateSelected('visible')}>通过所选评论</button><button disabled={bulkBusy||stale||query.pending||pending.size>0} onClick={()=>void moderateSelected('hidden')}>隐藏所选评论</button></>}</div>}
    {data ? <>
      {!data.items.length && <p className="comment-empty muted">暂无评论</p>}
      {data.items.map((original) => {const row={...original,status:savedStatuses[original.id]??original.status};return <article className={'admin-comment'+(selectable?'':' without-selection')} key={row.id}>
        {selectable&&<input className="comment-selection" type="checkbox" aria-label={'选择 '+row.author+' 的评论'} disabled={bulkBusy||stale||query.pending||pending.size>0} checked={selected.includes(row.id)} onChange={event=>{setSelectionNotice('');const checked=event.target.checked;setSelected(items=>checked?[...items,snapshot(row)]:items.filter(item=>item.id!==row.id));}}/>}
        <div className="comment-content">
          <header><strong>{row.author}</strong>{row.isOwner&&<span className="comment-owner">站主</span>}<time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short',timeZone:props.settings.value.timezone||'Asia/Shanghai'})}</time><span className={'comment-state '+(row.status??'visible')}>{row.status === 'pending' ? '待审核' : row.status === 'visible' ? '已显示' : '已隐藏'}</span></header>
          {row.path ? <a className="comment-entry" href={row.path + '#comments'} target="_blank" rel="noreferrer" title={row.title}>{row.title}</a> : <span className="comment-entry">{row.title}</span>}
          {row.replyTo&&<p className="comment-reply-to">回复 {row.replyTo}</p>}
          <p className="comment-body">{row.body}</p>
          {reply?.parentId===row.id&&composer(row.author)}
        </div>
        <div className="comment-actions">
        <button disabled={pending.has(row.id)} onClick={() => moderate(row)}>{row.status === 'pending' ? '通过审核' : row.status === 'visible' ? '隐藏评论' : '恢复显示'}</button>
        {row.status==='visible'&&<button disabled={pending.has(row.id)} onClick={async()=>{try{if(reply?.parentId===row.id)return;await editors.flush();replyEditor.session.adopt({id:row.id,revision:null,value:{parentId:row.id,body:'',clientId:crypto.randomUUID()}});}catch(error:any){onError(error.message);}}}>回复</button>}
        </div>
      </article>;})}
    </> : loadError ? <div className="panel-state" role="alert"><p>评论未能载入。</p><button onClick={() => refresh().catch(error => onError(error.message))}>重新读取评论</button></div> : <LoadingState label="读取评论" />}
    </div>
    {data&&(page>1||data.hasMore)&&<nav className="comment-pagination" aria-label="评论分页">
      <button disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</button><span>第 {page} 页</span><button disabled={!data.hasMore} onClick={() => setPage(page + 1)}>下一页</button>
    </nav>}
  </section>;
}
