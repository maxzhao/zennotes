import { useLayoutEffect, useRef, useState } from 'react'
import { APPROVALS_TAB_PATH } from '@shared/workspace-tools'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { editPreferences, usePreferences } from '../lib/server-preferences'
import { useStore } from '../store'
import { allLeaves, findLeaf } from '../lib/pane-layout'
import { isTerminalTabPath, registerTerminalTabOpener, useProjectTerminal } from '../lib/project-terminal-state'
import { closeKnowledgeForExternalNavigation, isNonKnowledgeTabPath, type SidebarPanelId } from '../lib/knowledge-panel'
import { replaceExtensionHash } from '../lib/extension-path'
import { focus } from './sessions/navigation'
import { openExtensionView } from './ExtensionHost'

export interface Activity {
  id: string
  kind: 'view' | 'popover' | 'sidebar' | 'modal'
  open(): void
  close(): void
}

export function useActivityController(
  paths: string[],
  directorySessions?: [boolean, (open: boolean) => void],
  sidebarExtensionIds: SidebarPanelId[] = [],
) {
  const path = useStore((s) => findLeaf(s.paneLayout, s.activePaneId)?.activeTab)
  const projects = useStore((s) => s.projectDirectoryOpen)
  const settings = useStore((s) => s.settingsOpen)
  const terminal = useProjectTerminal((s) => s.open)
  const sidebar = useStore((s) => (s.sidebarOpen && !s.zenMode ? s.sidebarPanel : null))
  const panel = directorySessions ? (directorySessions[0] ? 'sessions' : null) : sidebar
  const [notifications, setNotifications] = useState(false)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const previous = useRef<string | null>(null)
  const overlay = settings
    ? 'settings'
    : notifications
      ? 'notifications'
      : terminal
        ? 'terminal'
        : projects
          ? 'directory'
          : panel
  const view =
    path === APPROVALS_TAB_PATH
      ? 'notifications'
      : isTerminalTabPath(path)
        ? 'terminal'
        : path && paths.includes(path)
          ? path
          : null
  const activeActivityId = overlay ?? (dismissed === path ? null : view)

  useLayoutEffect(() => {
    registerTerminalTabOpener((tabPath) => {
      closeKnowledgeForExternalNavigation()
      focus(tabPath)
    })
  }, [])

  // Close terminal popover whenever the terminal icon loses active state.
  useLayoutEffect(() => {
    if (terminal && activeActivityId !== 'terminal') {
      useProjectTerminal.getState().setOpen(false)
    }
  }, [terminal, activeActivityId])

  useLayoutEffect(() => {
    if (path && isNonKnowledgeTabPath(path) && !directorySessions && useStore.getState().sidebarOpen) {
      closeKnowledgeForExternalNavigation()
      if (useStore.getState().sidebarOpen) useStore.setState({ sidebarOpen: false })
    }
    if (path && !isNonKnowledgeTabPath(path)) previous.current = path
    setDismissed(null)
  }, [path])

  function returnToWork() {
    const tabs = allLeaves(useStore.getState().paneLayout)
      .flatMap((l) => l.tabs)
      .filter((tab) => !isNonKnowledgeTabPath(tab))
    const target = tabs.find((tab) => tab === previous.current) ?? tabs.at(-1)
    if (location.hash.startsWith('#ext/'))
      history.replaceState(history.state, '', location.pathname + location.search)
    if (target) focus(target)
    else setDismissed(path ?? null)
  }
  function setPanel(sidebarPanel: SidebarPanelId, sidebarOpen: boolean) {
    if (directorySessions) directorySessions[1](sidebarOpen)
    else {
      if (location.hash.startsWith('#ext/')) {
        const expected = sidebarOpen && sidebarPanel.startsWith('ext:') ? `#ext/${sidebarPanel.slice(4)}` : ''
        const hashBase = location.hash.split('?')[0]
        if (!expected || hashBase !== expected) replaceExtensionHash(expected)
      }
      useStore.setState({ sidebarOpen, sidebarPanel })
    }
  }
  const items = new Map<string, Activity>()
  function register(activity: Activity) {
    items.set(activity.id, activity)
  }
  register({
    id: 'directory',
    kind: 'modal',
    open: () => useStore.setState({ projectDirectoryOpen: true }),
    close: () => useStore.setState({ projectDirectoryOpen: false }),
  })
  register({
    id: 'settings',
    kind: 'modal',
    open: () => useStore.getState().setSettingsOpen(true),
    close: () => useStore.getState().setSettingsOpen(false),
  })
  register({
    id: 'terminal',
    kind: 'popover',
    open: () => useProjectTerminal.getState().setOpen(true),
    close: () => useProjectTerminal.getState().setOpen(false),
  })
  register({
    id: 'notifications',
    kind: 'popover',
    open: () => setNotifications(true),
    close: () => (notifications ? setNotifications(false) : returnToWork()),
  })
  for (const id of ['knowledge', 'sessions', ...sidebarExtensionIds] as SidebarPanelId[])
    register({ id, kind: 'sidebar', open: () => setPanel(id, true), close: () => setPanel(id, false) })
  for (const id of paths)
    register({
      id,
      kind: 'view',
      close: returnToWork,
      open() {
        if (id === SCHEDULE_TAB_PATH) focus(id)
        else {
          openExtensionView(id)
          if (directorySessions) history.replaceState(null, '', '#ext/' + id.slice(4))
        }
      },
    })
  function toggleActivity(
    id: string,
    canonicalId = 'builtin:' + id,
  ): { kind: Activity['kind']; opened: boolean } | null {
    const previous = usePreferences.getState().global.activityMruTimestamps as Record<string,number> | undefined
    editPreferences({activityMruTimestamps:{...previous,[canonicalId]:Date.now()}}, 'global')
    const next = items.get(id)
    if (!next) return null
    if (id === activeActivityId) {
      next.close()
      if (next.kind !== 'view') setDismissed(path ?? null)
      return { kind: next.kind, opened: false }
    }
    if (overlay) {
      if (panel && overlay === panel && next.kind === 'view' && !directorySessions)
        closeKnowledgeForExternalNavigation()
      else items.get(overlay)?.close()
    }
    // Enforce strict mutual exclusivity even if multiple overlays/sidebars were opened programmatically.
    if (next.kind === 'sidebar' && id !== 'terminal') {
      if (terminal) useProjectTerminal.getState().setOpen(false)
      if (projects) useStore.setState({ projectDirectoryOpen: false })
      if (settings) useStore.getState().setSettingsOpen(false)
      if (notifications) setNotifications(false)
    } else if (next.kind === 'view' && panel && !directorySessions && useStore.getState().sidebarOpen) {
      closeKnowledgeForExternalNavigation()
      if (useStore.getState().sidebarOpen) useStore.setState({ sidebarOpen: false })
    }
    setDismissed(null)
    next.open()
    return { kind: next.kind, opened: true }
  }
  const bind = (id: string) => ({ active: id === activeActivityId, onClick: () => toggleActivity(id) })
  return { activeActivityId, toggleActivity, bind, notifications, setNotifications, terminalOpen: terminal }
}
