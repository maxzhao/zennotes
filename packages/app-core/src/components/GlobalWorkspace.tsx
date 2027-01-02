import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../lib/i18n'
import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { findTheme, resolveAuto } from '../lib/themes'
import { isExtensionTabPath } from '../lib/extension-path'
import { allLeaves, findLeaf } from '../lib/pane-layout'
import { restoreGlobalWorkspace, useStore } from '../store'
import { ExtensionRuntime } from './ExtensionHost'
import { isWorkspaceTool } from '@shared/workspace-tools'
import { isChatTabPath } from '@shared/web-chat'
import { SessionsPanel } from './sessions/SessionsPanel'
import { useSessionListReveal } from './sessions/navigation'
import { ChatSide } from './sessions/ChatSide'
import { ActivityBar } from './ActivityBar'
import { activityBarThickness, useActivityBarPrefs } from '../lib/activity-bar-prefs'
const SettingsModal = lazy(() =>
  import('./SettingsModal').then((module) => ({ default: module.SettingsModal })),
)
import { isTerminalTabPath } from '../lib/project-terminal-state'
import { ProjectDirectoryView } from './ProjectDirectory'
import { PromptHost } from './PromptHost'
import { ConfirmHost } from './ConfirmHost'
import { ToastHost } from './ui'

const VaultWorkspace = lazy(() => import('../App'))
const Editor = lazy(() => import('./Editor').then((module) => ({ default: module.Editor })))
const WorktreeSwitcher = lazy(() =>
  import('./WorktreeSwitcher').then((module) => ({ default: module.WorktreeSwitcher })),
)

import { WorkspaceIdentity } from './WorkspaceIdentity'

export function GlobalWorkspace(): JSX.Element {
  return (
    <>
      <WorkspaceIdentity />
      <GlobalContent />
    </>
  )
}
function GlobalContent(): JSX.Element {
  useLiveLocale()

  const [authenticated, setAuthenticated] = useState<boolean | null>(null)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [mounted, setMounted] = useState<boolean | null>(null)
  useEffect(() => {
    let current = true
    void window.zen
      .getServerSession()
      .then((session) => {
        if (current) setAuthenticated(session.authenticated)
      })
      .catch((reason) => {
        if (current) {
          setError(String(reason))
          setAuthenticated(false)
        }
      })
    return () => {
      current = false
    }
  }, [])
  useEffect(() => {
    if (!authenticated) return
    let current = true
    // Never initialise the directory-only snapshot first: it would mark the
    // store initialised and discard the global Vault's real document tabs.
    void (async () => {
      try {
        const info = await window.zen.getHostWorkspace?.()
        if (current) setMounted(info?.has_global_vault === true)
      } catch (err) {
        if (current) setError(String(err))
      }
    })()
    return () => {
      current = false
    }
  }, [authenticated])
  async function login(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const session = await window.zen.loginServerSession?.(token)
      if (!session?.authenticated) throw new Error(tr('nav.signInFailedCheckTheAccessToken'))
      setToken('')
      setAuthenticated(true)
    } catch (reason) {
      setError(String(reason))
    } finally {
      setBusy(false)
    }
  }
  if (!authenticated)
    return (
      <div className="zn-app-shell flex items-center justify-center bg-paper-100 p-6 text-ink-900">
        <form
          onSubmit={(event) => void login(event)}
          className="flex w-full max-w-sm flex-col gap-5 rounded-2xl border border-paper-300 bg-paper-50 p-8 shadow-panel"
        >
          <div>
            <p className="text-xs tracking-widest text-ink-500">ZENNOTES</p>
            <h1 className="mt-2 font-serif text-2xl font-semibold">{tr('nav.globalWorkspace')}</h1>
          </div>
          <p className="text-sm text-ink-500">{tr('nav.signInOnceToAccessRegisteredProjects')}</p>
          <label className="flex flex-col gap-2 text-sm">
            {tr('nav.accessToken')}
            <input
              type="password"
              autoComplete="current-password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              required
              autoFocus
              className="rounded-lg border border-paper-300 bg-paper-100 px-3 py-2 outline-none focus:border-accent"
            />
          </label>
          {error && (
            <p role="alert" className="break-words text-sm text-red-500">
              {error}
            </p>
          )}
          <button
            disabled={busy || authenticated === null}
            className="rounded-lg bg-accent px-4 py-2 text-paper-100 disabled:opacity-50"
          >
            {authenticated === null
              ? tr('nav.checkingSession')
              : busy
                ? tr('nav.signingIn')
                : tr('nav.signIn')}
          </button>
        </form>
      </div>
    )
  if (mounted === null)
    return error ? (
      <div role="alert" className="p-6 text-sm text-ink-900">
        {error} <button onClick={() => location.reload()}>{tr('nav.reload')}</button>
      </div>
    ) : (
      <p role="status" className="p-6 text-sm text-ink-500">
        {tr('nav.loadingWorkspace')}
      </p>
    )
  if (mounted)
    return (
      <Suspense fallback={<p role="status">{tr('nav.openingGlobalVault')}</p>}>
        <VaultWorkspace />
      </Suspense>
    )
  return <DirectoryWorkspace />
}
function DirectoryWorkspace(): JSX.Element {
  useLiveLocale()

  useEffect(() => {
    void restoreGlobalWorkspace()
  }, [])
  const settings = useStore((s) => s.settingsOpen)
  const zenMode = useStore((s) => s.zenMode)
  const maximizedPaneId = useStore((s) => s.maximizedPaneId)
  const chromeHidden = zenMode || !!maximizedPaneId
  const [sessions, showSessions] = useState(false)
  const revealTarget = useSessionListReveal((s) => s.target)
  useEffect(() => {
    if (revealTarget) showSessions(true)
  }, [revealTarget?.nonce])
  const setShowProjects = (projectDirectoryOpen: boolean) => useStore.setState({ projectDirectoryOpen })
  const layout = useStore((s) => s.paneLayout)
  const activePaneId = useStore((s) => s.activePaneId)
  const activePath = findLeaf(layout, activePaneId)?.activeTab
  const themeId = useStore((s) => s.themeId)
  const themeFamily = useStore((s) => s.themeFamily)
  const themeMode = useStore((s) => s.themeMode)
  const barStyle = useActivityBarPrefs((s) => s.style)
  const barSize = useActivityBarPrefs((s) => s.size)
  const barPosition = useActivityBarPrefs((s) => s.position)
  const barHidden = useActivityBarPrefs((s) => s.hidden)
  const barPx = activityBarThickness(barSize, barStyle, barPosition)
  const sideOffset = chromeHidden || barHidden || barPosition === 'bottom' ? '0px' : `${barPx}px`
  const bottomOffset = chromeHidden || barHidden || barPosition !== 'bottom' ? '0px' : `${barPx}px`

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const id = themeMode === 'auto' ? resolveAuto(themeFamily, media.matches, themeId) : themeId
      document.documentElement.dataset.theme = id
      document.documentElement.dataset.themeMode = findTheme(id).mode
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [themeId, themeFamily, themeMode])
  useEffect(() => {
    if (
      isChatTabPath(activePath) ||
      isTerminalTabPath(activePath) ||
      isExtensionTabPath(activePath ?? null) ||
      isWorkspaceTool(activePath)
    )
      setShowProjects(false)
    else if (!allLeaves(layout).some((leaf) => leaf.tabs.length)) setShowProjects(true)
    useStore.getState().persistWorkspace()
  }, [layout, activePaneId, activePath])
  const drawerBackdropStyle =
    barPosition === 'right'
      ? { left: 0, right: sideOffset, top: 0, bottom: bottomOffset }
      : { left: sideOffset, right: 0, top: 0, bottom: bottomOffset }
  const drawerStyle =
    barPosition === 'right'
      ? { right: sideOffset, top: 0, bottom: bottomOffset, width: `min(312px, calc(100vw - ${sideOffset}))` }
      : { left: sideOffset, top: 0, bottom: bottomOffset, width: `min(312px, calc(100vw - ${sideOffset}))` }

  return (
    <div
      className="zn-app-shell flex flex-col bg-paper-100 text-ink-900"
      data-activity-bar-position={barPosition}
    >
      <div
        className="zn-workspace-grid"
        data-activity-bar-position={barPosition}
        style={
          {
            '--zn-activity-bar-offset': sideOffset,
            '--zn-activity-bar-bottom-offset': bottomOffset,
          } as React.CSSProperties
        }
      >
        {!chromeHidden && (
          <ActivityBar
            projectName="全局"
            canOpenProjectMenu={false}
            openProjectMenu={() => {}}
            directorySessions={[sessions, showSessions]}
          />
        )}
        {!chromeHidden && sessions && (
          <>
            <button
              aria-label={tr('nav.closeSessionList')}
              onClick={() => showSessions(false)}
              className="absolute z-20 bg-black/50 lg:hidden"
              style={drawerBackdropStyle}
            />
            <aside
              data-zen-sidebar
              tabIndex={-1}
              className="zn-knowledge-panel glass-sidebar absolute z-30 flex min-h-0 shrink-0 flex-col pt-3 lg:static lg:!w-[312px]"
              style={drawerStyle}
            >
              <SessionsPanel
                onNavigate={() => {
                  setShowProjects(false)
                  if (matchMedia('(width < 1024px)').matches) showSessions(false)
                }}
              />
            </aside>
          </>
        )}
        <div className="zn-workspace-main relative flex min-h-0 min-w-0 flex-1">
          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            {!chromeHidden && (
              <Suspense fallback={null}>
                <WorktreeSwitcher />
              </Suspense>
            )}
            <ProjectDirectoryView>
              <Suspense fallback={<p className="p-6 text-sm text-ink-400">{tr('nav.loadingWorkspace2')}</p>}>
                <Editor />
              </Suspense>
            </ProjectDirectoryView>
          </main>
          <ChatSide />
        </div>
      </div>
      {settings && (
        <Suspense fallback={null}>
          <SettingsModal />
        </Suspense>
      )}
      <ExtensionRuntime />
      <PromptHost />
      <ConfirmHost />
      <ToastHost />
    </div>
  )
}
