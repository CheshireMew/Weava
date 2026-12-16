import { api,waitJob } from './api.ts';
import {zonedDateTime} from '@weava/contracts';
import { drafts } from './draft-repository.ts';
import type { ApiOutput } from '@weava/contracts/api';
import { downloadEntry } from './content-download.ts';
import type { useEntryEditor } from './useEntryEditor.ts';
import type { useContentLibrary } from './useContentLibrary.ts';

interface CommandOptions {
  timezone?: string;
  editor: ReturnType<typeof useEntryEditor>;
  library: ReturnType<typeof useContentLibrary>;
  refresh: () => Promise<unknown>;
  notify: (message: string) => void;
  onError?: (message:string)=>void;
}

/** Editing transitions stay together; views receive commands instead of session internals. */
export function contentCommands({ editor, library, refresh, notify,onError=notify,timezone='Asia/Shanghai' }: CommandOptions) {
  const refreshDisplay=()=>{void refresh().catch(error=>onError('操作已完成，列表刷新失败：'+error.message));};
  const { session, persist, adopt } = editor;
  const current = () => session.record;
  async function check() {
    const row = current();
    if (!row) return;
    const checkpoint = session.checkpoint();
    const result = await api('entry/check', { value: row.value });
    if (session.unchanged(checkpoint)) editor.setContentCheck({ ...result, id: row.id });
  }
  async function openHistory() {
    const row = await persist();
    if (!row) return;
    if (!row.revision) { editor.setHistory([]); return; }
    const rows = await api(`history?id=${encodeURIComponent(row.id)}`);
    if (current()?.id === row.id) editor.setHistory(rows);
  }
  async function openPreview() {
    const row = await persist();
    if (row && !row.revision) throw new Error('请先填写标题或正文。');
    if (row && current()?.id === row.id)
      editor.setPreview('/__preview/' + encodeURIComponent(row.id) + '?revision=' + row.revision);
  }
  async function exportContent() {
    const row = await persist();
    if (!row) return;
    if (!row.revision) throw new Error('请先填写标题或正文。');
    downloadEntry(row.value);
  }
  function finishPublication(review: ApiOutput<'publication'>) {
    const row = current();
    if (!row) return false;
    const item = review.entries.find(item => item.id === row.id);
    if (!item) return false;
    const revision = item.revision ?? review.options.revisions?.[row.id];
    if (revision === undefined || row.revision !== revision || session.dirty || session.saving) {
      notify('已发布所确认的版本，后续修改仍保留在编辑器中。');
      return false;
    }
    editor.clear();
    return true;
  }
  async function openLocalDrafts() {
    const row = current();
    if (!row) return;
    try {
      const copies = await drafts().read(row.id);
      if (current()?.id !== row.id) return;
      editor.setRecoveryCopies(copies);
      editor.setRestoreLocal(copies[0]?.record ?? null);
      if (!copies.length) notify('没有未保存的本地草稿。');
    } catch (error: any) {
      editor.setDraftNotice(error.message);
    }
  }
  async function compare() {
    const row = current();
    if (row) await editor.showConflict(row);
  }
  async function restoreHistory(version: number) {
    const row = current();
    if (!row) return;
    const checkpoint = session.checkpoint();
    const restored = await api('restore', { id: row.id, version, revision: row.revision });
    if (current()?.id === row.id) {
      if (!adopt(restored, checkpoint)) await editor.showConflict(current()!);
      editor.setHistory(null);
    }
    refreshDisplay();
    notify('历史版本已恢复为工作稿，公开页面保持原版本。');
  }
  async function saveMerge(choices: any) {
    const conflict = editor.conflict;
    if (!conflict) return;
    if (!conflict.checkpoint || !session.unchanged(conflict.checkpoint)) {
      await compare();
      throw new Error('比较期间内容已变化，请查看更新后的合并结果。');
    }
    try {
      const row = await api('entry/merge/save', {
        id: conflict.id,
        baseRevision: conflict.base.revision,
        currentRevision: conflict.remote.revision,
        value: conflict.local,
        choices,
      });
      if (current()?.id === row.id && !adopt(row, conflict.checkpoint)) await editor.showConflict(current()!);
      refreshDisplay();
      notify('已保存合并结果。');
    } catch (error: any) {
      if (error.status === 409 && current()?.id === conflict.id) await compare();
      throw error;
    }
  }
  async function openBulk() {
    await persist();
    library.setBulkOpen(true);
  }
  async function finishBulk() {
    const checkpoint = session.checkpoint();
    const row = current();
    refreshDisplay();
    if (row && library.bulkIds.includes(row.id)) {
      const remote = await api(`entry/${encodeURIComponent(row.id)}`);
      if (current()?.id === row.id && !adopt(remote, checkpoint)) await editor.showConflict(current()!);
    }
    library.setBulkIds([]);
  }
  async function withdraw(archive = false) {
    const row = await persist();
    if (!row) return;
    const checkpoint=session.checkpoint();
    const done=await waitJob(await api('withdraw', {
      id: row.id,
      revision: row.revision,
      ...(archive ? { archive: true } : {}),
    }),()=>{});
    refreshDisplay();
    const remote=done.result;
    if (current()?.id === row.id&&!adopt(remote,checkpoint)) await editor.showConflict(current()!);
  }
  async function schedule(occurrence?: 'earlier' | 'later') {
    const dueAt = zonedDateTime(editor.scheduleDueAt, timezone, occurrence);
    const row = await persist();
    if (!row) return;
    await waitJob(await api('schedule', {
      id: row.id,
      revision: row.revision,
      dueAt,
    }),()=>{});
    editor.setScheduleDueAt('');
    await editor.refreshSchedules();
    refreshDisplay();
    notify('定时发布已安排');
  }
  async function changeSchedule(action: 'cancel' | 'retry', id: string, revision: number) {
    await api(`schedule/${action}`, { id, revision });
    await editor.refreshSchedules();
    refreshDisplay();
  }
  return {
    check,
    openHistory,
    openPreview,
    exportContent,
    finishPublication,
    openLocalDrafts,
    compare,
    restoreHistory,
    saveMerge,
    openBulk,
    finishBulk,
    withdraw,
    schedule,
    changeSchedule,
  };
}
