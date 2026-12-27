import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Entry, Revision } from '@weava/contracts';
import type { EditSession } from './edit-session.ts';
import { drafts } from './draft-repository.ts';
import { saveLocalDraft, type LocalDraft } from './local-drafts.ts';

export function useEntryDrafts(reference: RefObject<EditSession<Revision<Entry>> | null>) {
  const localDraftSince = useRef(0);
  const lastLocalDraft = useRef<Revision<Entry> | null>(null);
  const recoveryTarget = useRef<string | null>(null);
  const recoveryOrigin = useRef<LocalDraft | null>(null);
  const [pendingDrafts, setPendingDrafts] = useState<LocalDraft[]>([]);
  useEffect(() => {
    let active = true;
    let queue = Promise.resolve();
    // Apply notifications in arrival order, including those received during initial load.
    const load = (event?: Event) => {
      const detail = (event as CustomEvent<{id?:string;copies?:LocalDraft[]}> | undefined)?.detail;
      const id = detail?.id;
      queue = queue.then(async () => {
        if (!active) return;
        const rows = id ? detail?.copies ?? await drafts().read(id) : await drafts().list();
        if (active) setPendingDrafts(previous => id
          ? [...previous.filter(copy=>copy.record.id!==id), ...rows]
          : rows);
      }).catch(() => {});
    };
    const storage = (event:StorageEvent) => {
      if (!event.key || event.key==='weava-drafts:v2') load();
      else if (event.key.startsWith('weava-draft-session:v1:') && event.newValue) {
        try { load(new CustomEvent('weava-drafts-change',{detail:{id:decodeURIComponent(event.key.split(':').at(-1)!)}})); }
        catch { load(); }
      }
    };
    load();
    window.addEventListener('weava-drafts-change', load);
    window.addEventListener('storage', storage);
    window.addEventListener('focus', load);
    return () => {
      active = false;
      window.removeEventListener('weava-drafts-change', load);
      window.removeEventListener('storage', storage);
      window.removeEventListener('focus', load);
    };
  }, []);
  const [restoreLocal, setRestoreLocal] = useState<Revision<Entry> | null>(null),
    [recoveryCopies, setRecoveryCopies] = useState<LocalDraft[]>([]);
  const [draftNotice, setDraftNotice] = useState('');
  const record = reference.current?.record ?? null,
    dirty = reference.current?.dirty ?? false;
  function forgetDraft(id: string) {
    void drafts()
      .forget(id)
      .catch((error) => setDraftNotice(error.message));
  }
  function saved(snapshot: Revision<Entry>, unchanged: boolean) {
    const origin = recoveryOrigin.current;
    if (origin && recoveryTarget.current === snapshot.id && unchanged) {
      recoveryOrigin.current = null;
      recoveryTarget.current = null;
      void drafts()
        .discard(origin)
        .catch((error) => setDraftNotice(error.message));
    }
    if (unchanged) {
      void drafts()
        .acknowledge(snapshot)
        .then(
          () => setDraftNotice(''),
          (error) => setDraftNotice(error.message),
        );
      setRecoveryCopies((copies) =>
        copies.filter(
          (copy) => copy !== origin && (copy.sessionId ?? 'legacy') !== drafts().sessionId,
        ),
      );
      setRestoreLocal(null);
    }
  }
  useEffect(() => {
    const session = reference.current!;
    if (!dirty || !record) {
      localDraftSince.current = 0;
      const local = lastLocalDraft.current;
      lastLocalDraft.current = null;
      if (local && record?.id === local.id)
        void drafts()
          .acknowledge(local)
          .catch((error) => setDraftNotice(error.message));
      return;
    }
    localDraftSince.current ||= Date.now();
    const local = setTimeout(
      () => {
        localDraftSince.current = 0;
        if (session.dirty && session.record) {
          lastLocalDraft.current = session.record;
          void drafts()
            .save(session.record)
            .then(
              () => setDraftNotice(''),
              (error) => setDraftNotice(error.message),
            );
        }
      },
      Math.max(0, Math.min(250, 1000 - (Date.now() - localDraftSince.current))),
    );
    return () => {
      clearTimeout(local);
    };
  }, [record, dirty]);
  useEffect(() => {
    const session = reference.current!;
    const leave = () => {
      try {
        if (session.dirty && session.record) {
          lastLocalDraft.current = session.record;
          saveLocalDraft(session.record, localStorage, Date.now(), drafts().sessionId);
        }
      } catch {}
    };
    window.addEventListener('beforeunload', leave);
    const hidden = () => {
      if (
        document.visibilityState === 'hidden' &&
        session.dirty &&
        session.record
      ) {
        lastLocalDraft.current = session.record;
        void drafts()
          .save(session.record)
          .catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('beforeunload', leave);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [reference]);
  return {
    recoveryOrigin,
    recoveryTarget,
    pendingDrafts,
    restoreLocal,
    setRestoreLocal,
    recoveryCopies,
    setRecoveryCopies,
    draftNotice,
    setDraftNotice,
    forgetDraft,
    saved,
  };
}
