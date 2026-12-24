import { useLayoutEffect, useRef, useState } from 'react'
import { APPROVALS_TAB_PATH, PIPELINE_TAB_PATH } from '@shared/workspace-tools'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { editPreferences, usePreferences } from '../lib/server-preferences'
import { useStore } from '../store'
import { allLeaves, findLeaf } from '../lib/pane-layout'
import { useProjectTerminal } from '../lib/project-terminal-state'
import { closeKnowledgeForExternalNavigation, isNonKnowledgeTabPath } from '../lib/knowledge-panel'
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
  const view = path === APPROVALS_TAB_PATH ? 'notifications' : path && paths.includes(path) ? path : null
  const activeActivityId = overlay ?? (dismissed === path ? null : view)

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
  function setPanel(sidebarPanel: 'knowledge' | 'sessions', sidebarOpen: boolean) {
    if (directorySessions) directorySessions[1](sidebarOpen)
    else useStore.setState({ sidebarOpen, sidebarPanel })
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
    kind: 'sidebar',
    open: () => useProjectTerminal.getState().setOpen(true),
    close: () => useProjectTerminal.getState().setOpen(false),
  })
  register({
    id: 'notifications',
    kind: 'popover',
    open: () => setNotifications(true),
    close: () => (notifications ? setNotifications(false) : returnToWork()),
  })
  for (const id of ['knowledge', 'sessions'] as const)
    register({ id, kind: 'sidebar', open: () => setPanel(id, true), close: () => setPanel(id, false) })
  for (const id of paths)
    register({
      id,
      kind: 'view',
      close: returnToWork,
      open() {
        if (id === SCHEDULE_TAB_PATH || id === PIPELINE_TAB_PATH) focus(id)
        else {
          openExtensionView(id)
          if (directorySessions) history.replaceState(null, '', '#ext/' + id.slice(4))
        }
      },
    })
  function toggleActivity(id: string, canonicalId = 'builtin:' + id) {
    const previous = usePreferences.getState().global.activityMruTimestamps as Record<string,number> | undefined
    editPreferences({activityMruTimestamps:{...previous,[canonicalId]:Date.now()}}, 'global')
    const next = items.get(id)
    if (!next) return
    if (id === activeActivityId) {
      next.close()
      if (next.kind !== 'view') setDismissed(path ?? null)
      return
    }
    if (overlay) {
      if (panel && overlay === panel && next.kind === 'view' && !directorySessions)
        closeKnowledgeForExternalNavigation()
      else items.get(overlay)?.close()
    }
    setDismissed(null)
    next.open()
  }
  const bind = (id: string) => ({ active: id === activeActivityId, onClick: () => toggleActivity(id) })
  return { activeActivityId, toggleActivity, bind, notifications, setNotifications }
}
