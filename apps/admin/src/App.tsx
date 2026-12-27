import { Suspense, useRef, useState } from 'react';
import { workspaceData } from './content-models.ts';
import { useAdminNavigation } from './useAdminNavigation.ts';
import { useAdminShell, useSiteIcon } from './useAdminShell.ts';
import { useAdminState } from './useAdminState.ts';
import { Check, Menu } from 'lucide-react';
import { FieldWidgetsProvider } from './Fields.tsx';
import { Dialog } from './Dialog.tsx';
import { useEditSessions } from './EditSessions.tsx';
import { AdminNavigation, adminTabLabel } from './AdminNavigation.tsx';
import { ContentDialogs } from './ContentDialogs.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { LoginScreen } from './LoginScreen.tsx';
import { PublicationDialog } from './PublicationDialog.tsx';
import { Reauthentication } from './Reauthentication.tsx';
import { adminPanel } from './admin-location.ts';
import { signOut, type AdminSession } from './useAdminSession.ts';
import { useContentWorkspace } from './useContentWorkspace.ts';
import { usePublication } from './usePublication.ts';
import { useSiteSettings } from './useSettingsApplication.ts';
import { useTransientMessage } from './useTransientMessage.ts';
import { LoadingState } from './LoadingState.tsx';
import { MediaUploadFeedback } from './media-uploads.tsx';
import { AdminPanels, preloadPanel } from './AdminPanels.tsx';
import { usePublicationCompletion } from './usePublicationCompletion.ts';
export interface AppProps {
  authentication: AdminSession;
  error: string;
  setError: (message: string) => void;
}
export function App({ authentication, error, setError }: AppProps) {
  const editors = useEditSessions();
  const { compact, menu, setMenu, toast, setToast, notify } = useAdminShell();
  const [tab, setTab] = useState(() => adminPanel(window.location.search));
  const activeTab = useRef(tab);
  const { session } = authentication;
  const { state, statePanel, panelQuery, receiveState, receiveSchedules, refresh, sync } = useAdminState(
    {
      authenticated: !!session?.authenticated,
      tab,
      activeTab,
      setTab,
      setError,
      currentEntry: () => workspace.navigation.current(),
    },
  );
  const publicationController = usePublication(sync, setError, notify);
  const { busy, setPublication, task } = publicationController;
  const workspace = useContentWorkspace({
    state: workspaceData(state),
    receiveSchedules,
    tab,
    compact,
    busy,
    isPublishing: publicationController.isPublishing,
    publicationPhase: publicationController.publicationPhase,
    setError,
    notify,
    refresh: sync,
    task,
  });
  const { record } = workspace.editor;
  const onPublished = usePublicationCompletion(activeTab, workspace, editors, notify, setError);
  const feedbackContext = tab + ':' + (record?.id ?? 'list');
  useTransientMessage(error, () => setError(''), feedbackContext, 0);
  useTransientMessage(toast, () => setToast(''), feedbackContext, 3000);
  useSiteIcon(state?.siteIcon ?? state?.settings.value.logo);
  const settings = useSiteSettings(state, sync, notify, setError);
  const focusedWriting = tab === 'content' && record?.value.kind === 'content';
  const navigate = useAdminNavigation({
    tab,
    setTab,
    activeTab,
    authenticated: !!session?.authenticated,
    ready: !!panelQuery.data,
    selection: workspace.navigation,
    editors,
    receiveState,
    setMenu,
    setError,
    preloadPanel,
  });
  const logout = () =>
    signOut(
      authentication,
      () => editors.flush(),
      () => workspace.navigation.clear(),
    ).catch((error) => setError(error.message));
  if (!session?.authenticated)
    return <LoginScreen model={authentication} error={error} setError={setError} />;
  const navigation = (
    <AdminNavigation
      compact={compact}
      state={state}
      tab={tab}
      setMenu={setMenu}
      navigate={navigate}
      preload={preloadPanel}
      logout={logout}
    />
  );
  return (
    <FieldWidgetsProvider value={state?.fieldWidgets ?? {}}>
      <div className={'app' + (focusedWriting ? ' writing-focus' : '')}>
        <a className="skip-link" href="#main-content">
          跳到主要内容
        </a>
        {!focusedWriting &&
          (compact ? (
            menu && (
              <Dialog className="sidebar mobile-sidebar" label="网站管理" onClose={() => setMenu(false)}>
                {navigation}
              </Dialog>
            )
          ) : (
            <aside className="sidebar">{navigation}</aside>
          ))}
        <main className="main-shell" id="main-content" tabIndex={-1}>
          {tab !== 'media' && <MediaUploadFeedback />}
          {compact && !focusedWriting && (
            <header className="topbar">
              <button
                className="mobile-toggle"
                onClick={() => setMenu(!menu)}
                aria-label="打开菜单"
                aria-expanded={menu}
                aria-haspopup="dialog"
              >
                <Menu size={20} />
              </button>
              <div className="breadcrumb">
                <span className="breadcrumb-site">{state?.settings.value.name}</span>
                <span aria-hidden="true">/</span>
                <strong className="breadcrumb-current">{adminTabLabel(tab, state?.types)}</strong>
              </div>
            </header>
          )}
          {!state || (tab === 'appearance' && statePanel !== tab) ? (
            <div className="loading-screen">
              {panelQuery.error ? (
                <button onClick={() => void panelQuery.refresh().catch(() => {})}>重新载入</button>
              ) : (
                <LoadingState />
              )}
            </div>
          ) : (
            <ErrorBoundary
              resetKey={tab}
              onReload={async () => {
                await editors.preserve();
                window.location.reload();
              }}
            >
              <Suspense fallback={<LoadingState />}>
                <AdminPanels
                  {...settings}
                  tab={tab}
                  state={state}
                  workspace={workspace}
                  navigate={navigate}
                  refresh={refresh}
                  sessionGeneration={authentication.sessionGeneration}
                  notify={notify}
                  error={error}
                  setError={setError}
                />
              </Suspense>
            </ErrorBoundary>
          )}
        </main>

        {state?.publicationWarning && !error && (
          <div className="recovery-banner" role="alert">
            公开内容需要修复。{state.publicationWarning}
          </div>
        )}
        {error && !publicationController.publication && !(tab === 'notes' && record) ? (
          <div className="toast error-toast" role="alert">
            <span>{error}</span>
            <button aria-label="关闭提示" onClick={() => setError('')}>
              ×
            </button>
          </div>
        ) : (
          toast && (
            <div className="toast success-toast" role="status" aria-live="polite" aria-atomic="true">
              <Check size={17} strokeWidth={2} aria-hidden="true" />
              <span>{toast}</span>
            </div>
          )
        )}
        <PublicationDialog model={publicationController} error={error} onPublished={onPublished} />
        <Reauthentication
          model={authentication}
          setError={setError}
          dirty={workspace.editor.dirty}
          onAuthenticated={async () => {
            setPublication(null);
            await editors.flush();
          }}
        />
        <ContentDialogs model={workspace.dialogs} />
      </div>
    </FieldWidgetsProvider>
  );
}
