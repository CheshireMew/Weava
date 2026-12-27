import { useEffect, useState, type RefObject } from 'react';
import type { ApiOutput } from '@weava/contracts/api';
import type { useContentWorkspace } from './useContentWorkspace.ts';
import type { useEditSessions } from './EditSessions.tsx';

export function usePublicationCompletion(
  activeTab: RefObject<string>,
  workspace: ReturnType<typeof useContentWorkspace>,
  editors: ReturnType<typeof useEditSessions>,
  notify: (message: string) => void,
  setError: (message: string) => void,
) {
  const [completedPublication, setCompletedPublication] = useState(0);
  const publicationSelectionVersion = workspace.navigation.version();
  useEffect(() => {
    if (!completedPublication) return;
    notify('已发布');
    document.querySelector<HTMLElement>('.library')?.focus({ preventScroll: true });
  }, [completedPublication]);
  return async (review: ApiOutput<'publication'>) => {
    try {
      if (
        activeTab.current !== 'content' ||
        workspace.navigation.version() !== publicationSelectionVersion ||
        !review.entries.some((item) => item.id === workspace.navigation.current()?.id)
      )
        return;
      await editors.prepare();
      if (
        activeTab.current !== 'content' ||
        workspace.navigation.version() !== publicationSelectionVersion ||
        !workspace.navigation.finishPublication(review)
      )
        return;
      workspace.library.setStatus('all');
      workspace.library.setLibraryPage(1);
      setCompletedPublication((value) => value + 1);
    } catch (error: any) {
      setError('内容已发布，后续修改仍保留，请先处理：' + error.message);
    }
  };
}
