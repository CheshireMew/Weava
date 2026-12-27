import { Suspense } from 'react';
import { retryableLazy as lazy } from './ErrorBoundary.tsx';
import { api } from './api.ts';
import { isNoteType } from '@weava/contracts';
import { ContentLibrary } from './ContentLibrary.tsx';
import { EntryEditor } from './EntryEditor.tsx';
import { NoteEditor } from './NoteEditor.tsx';
import { NotesLibrary } from './NotesLibrary.tsx';
import { LoadingState } from './LoadingState.tsx';
import type { ContentState } from './content-models.ts';
import type { useAdminNavigation } from './useAdminNavigation.ts';
import type { useContentWorkspace } from './useContentWorkspace.ts';
import type { useSiteSettings } from './useSettingsApplication.ts';

const panelModules = {
  appearance: () => import('./SettingsPanel.tsx'),
  operations: () => import('./Operations.tsx'),
  account: () => import('./AccountPanel.tsx'),
  analytics: () => import('./AnalyticsPanel.tsx'),
  comments: () => import('./Comments.tsx'),
  media: () => import('./MediaManager.tsx'),
  trash: () => import('./Trash.tsx'),
};
export const preloadPanel = (panel: string) => {
  const load = panelModules[panel as keyof typeof panelModules];
  if (load) void load().catch(() => {});
};
const SettingsPanel = lazy(panelModules.appearance);
const Operations = lazy(panelModules.operations);
const AccountPanel = lazy(panelModules.account);
const AnalyticsPanel = lazy(panelModules.analytics);

const Comments = lazy(panelModules.comments);

const MediaManager = lazy(panelModules.media);
const TrashPanel = lazy(panelModules.trash);

type PanelProps = ReturnType<typeof useSiteSettings> & {
  tab: string;
  state: ContentState;
  workspace: ReturnType<typeof useContentWorkspace>;
  navigate: ReturnType<typeof useAdminNavigation>;
  refresh: () => Promise<unknown>;
  sessionGeneration: number;
  notify: (message: string, duration?: number) => void;
  error: string;
  setError: (message: string) => void;
};
export function AdminPanels({
  tab,
  state,
  workspace,
  navigate,
  refresh,
  sessionGeneration,
  notify,
  error,
  setError,
  settingsApplication,
  saveSiteSettings,
}: PanelProps) {
  const { record } = workspace.editor;
  async function openLinkedEntry(id: string) {
    try {
      const row = await api(`entry/${encodeURIComponent(id)}`);
      if (row.value.kind === 'page') return await navigate('appearance');
      const type = state.types.find((type) => type.id === row.value.type)?.value;
      if (await navigate(isNoteType(type) ? 'notes' : 'content')) await workspace.navigation.select(id);
    } catch (error: any) {
      setError(error.message);
    }
  }
  return (
    <>
      {['content', 'notes'].includes(tab) && (
        <div className={'content-workspace' + (record && tab !== 'notes' ? ' has-record' : '')}>
          {tab === 'notes' ? (
            <>
              <NotesLibrary model={workspace.library} />
              {record &&
                isNoteType(state.types.find((row: any) => row.id === record.value.type)?.value) && (
                  <NoteEditor model={workspace.editor} error={error} />
                )}
            </>
          ) : record ? (
            <EntryEditor model={workspace.editor} />
          ) : (
            <ContentLibrary model={workspace.library} />
          )}
        </div>
      )}
      {tab === 'trash' && (
        <Suspense fallback={<LoadingState label="载入回收站" />}>
          <TrashPanel />
        </Suspense>
      )}
      {tab === 'media' && (
        <Suspense fallback={<LoadingState label="载入媒体" />}>
          <MediaManager onError={setError} onOpen={openLinkedEntry} />
        </Suspense>
      )}
      {tab === 'appearance' && (
        <SettingsPanel
          row={state.settings}
          contentEnabled={!state.features || state.features.includes('content')}
          mediaEnabled={!state.features || state.features.includes('media')}
          themes={state.themes ?? []}
          panels={state.extensionPanels ?? []}
          layouts={state.layouts ?? []}
          application={settingsApplication.state}
          applyTerms={settingsApplication.request}
          save={saveSiteSettings}
          onError={setError}
          siteInfo={state.siteInfo}
          terms={state.terms ?? []}
          refresh={refresh}
          initialSection={
            new URLSearchParams(window.location.search).get('panel') === 'terms'
              ? 'navigation'
              : undefined
          }
        />
      )}
      {tab === 'analytics' && (
        <AnalyticsPanel onError={setError} timezone={state.settings.value.timezone} />
      )}
      {tab === 'comments' && (
        <Suspense fallback={<LoadingState label="载入评论" />}>
          <Comments
            settings={state.settings}
            saveSettings={saveSiteSettings}
            application={settingsApplication.state}
            onError={setError}
          />
        </Suspense>
      )}
      {tab === 'account' && (
        <Suspense fallback={<LoadingState label="读取账户" />}>
          <AccountPanel sessionGeneration={sessionGeneration} setError={setError} notify={notify} />
        </Suspense>
      )}
      {tab === 'operations' && (
        <Operations
          contentEnabled={!state.features || state.features.includes('content')}
          refresh={async () => {
            await refresh();
          }}
          onError={setError}
        />
      )}
    </>
  );
}
