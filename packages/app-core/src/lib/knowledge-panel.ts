import { useLayoutEffect, useState } from 'react'
import { useStore } from '../store'
import { findLeaf } from './pane-layout'
import { isHelpTabPath } from '@shared/help'
import { isWorkspaceTool } from '@shared/workspace-tools'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { isTerminalTabPath } from './project-terminal-state'
import { isWorkbenchExtensionTabPath } from './extension-path'
import { webWorkspace } from './web-workspace'

export function isNonKnowledgeTabPath(path: string | null | undefined): boolean {
  return (
    !!path &&
    (path === SCHEDULE_TAB_PATH ||
      isTerminalTabPath(path) ||
      isWorkspaceTool(path) ||
      (path.startsWith('ext:') && !isWorkbenchExtensionTabPath(path)) ||
      isHelpTabPath(path))
  )
}

export function knowledgePanelTransition(
  previous: string | null | undefined, next: string | null | undefined,
  open: boolean, autoCollapsed: boolean, wideOpen: boolean
): boolean | null {
  if (previous === next) return null
  if (isNonKnowledgeTabPath(next)) return open ? false : null
  return isNonKnowledgeTabPath(previous) && autoCollapsed && wideOpen ? true : null
}

const NARROW = '(width < 1024px)'
const WIDE_VISIBILITY = 'zen:knowledge-panel-wide-open'
const SIDEBAR_STATE_PREFIX = 'zen:sidebar-state:'
const VALID_EXT_PANEL_RE = /^ext:[a-z0-9-]+(?:\/[a-z0-9-]+)+$/i
const EXTERNAL_NAVIGATION = 'zen:external-navigation'

export function isValidSidebarPanelId(value: unknown): value is SidebarPanelId {
  return value === 'knowledge' || value === 'sessions' || (typeof value === 'string' && VALID_EXT_PANEL_RE.test(value))
}

function sidebarStateKey(): string {
  const scope = webWorkspace?.key ?? webWorkspace?.workspaceBase ?? 'default'
  return `${SIDEBAR_STATE_PREFIX}${scope}`
}

export function loadPersistedSidebarState(): { sidebarPanel: SidebarPanelId; sidebarOpen: boolean } | null {
  try {
    const raw = JSON.parse(localStorage.getItem(sidebarStateKey()) ?? 'null') as {
      sidebarPanel?: unknown
      sidebarOpen?: unknown
    } | null
    if (!raw || typeof raw !== 'object') return null
    if (!isValidSidebarPanelId(raw.sidebarPanel) || typeof raw.sidebarOpen !== 'boolean') return null
    return { sidebarPanel: raw.sidebarPanel, sidebarOpen: raw.sidebarOpen }
  } catch {
    return null
  }
}

export function savePersistedSidebarState(sidebarPanel: SidebarPanelId, sidebarOpen: boolean): void {
  if (!isValidSidebarPanelId(sidebarPanel)) return
  try {
    localStorage.setItem(sidebarStateKey(), JSON.stringify({ sidebarPanel, sidebarOpen }))
  } catch {
    /* storage disabled */
  }
}

// Re-selecting the current activity doesn't necessarily change the pane tree.
// Keep programmatic visibility writes inside the preference guard below.
export function closeKnowledgeForExternalNavigation(): void {
  window.dispatchEvent(new Event(EXTERNAL_NAVIGATION))
}

export function closeKnowledgeDrawer(): void {
  if (matchMedia(NARROW).matches) useStore.setState({ sidebarOpen: false })
}

/** sidebarOpen remains the single command/shortcut/focus visibility state.
 * Workspace snapshots must not restore an open drawer or override the local wide preference. */
export function useKnowledgePanelLayout(): boolean {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches)
  useLayoutEffect(() => {
    const media = matchMedia(NARROW)
    let wideOpen = true
    try {
      wideOpen = localStorage.getItem(WIDE_VISIBILITY) !== 'false'
    } catch {
      /* storage disabled */
    }
    let applying = false
    let autoCollapsedByContext = false
    const setVisibility = (sidebarOpen: boolean, sidebarPanel?: SidebarPanelId) => {
      applying = true
      try {
        useStore.setState(sidebarPanel ? { sidebarOpen, sidebarPanel } : { sidebarOpen })
      } finally {
        applying = false
      }
    }
    let initialRestoreDone = false
    const apply = () => {
      const state = useStore.getState()
      const tab = findLeaf(state.paneLayout, state.activePaneId)?.activeTab
      const saved = !initialRestoreDone && !location.hash.startsWith('#ext/') ? loadPersistedSidebarState() : null
      initialRestoreDone = true
      if (saved) {
        wideOpen = saved.sidebarOpen
        const panel = saved.sidebarPanel
        const shouldAutoCollapse = panel === 'knowledge' && !media.matches && wideOpen && isNonKnowledgeTabPath(tab)
        autoCollapsedByContext = shouldAutoCollapse
        setVisibility(!media.matches && wideOpen && !shouldAutoCollapse, panel)
        return
      }
      autoCollapsedByContext = state.sidebarPanel === 'knowledge' && !media.matches && wideOpen && isNonKnowledgeTabPath(tab)
      setVisibility(!media.matches && wideOpen && !autoCollapsedByContext)
    }
    const collapseForActivity = () => {
      const state = useStore.getState()
      if (!state.sidebarOpen || state.zenMode) return
      autoCollapsedByContext = !media.matches && wideOpen
      setVisibility(false)
    }
    window.addEventListener(EXTERNAL_NAVIGATION, collapseForActivity)
    apply()
    const change = () => {
      setNarrow(media.matches)
      apply()
    }
    media.addEventListener('change', change)
    const unsubscribe = useStore.subscribe((state, previous) => {
      if (applying) return
      if (
        (state.workspaceRestored && !previous.workspaceRestored) ||
        (!state.workspaceTransitioning && previous.workspaceTransitioning) ||
        (!state.zenMode && previous.zenMode)
      ) {
        apply()
        return
      }
      if (
        state.workspaceRestored &&
        !state.workspaceTransitioning &&
        !state.zenMode &&
        !previous.zenMode &&
        (state.sidebarOpen !== previous.sidebarOpen || state.sidebarPanel !== previous.sidebarPanel)
      ) {
        if (state.sidebarPanel !== previous.sidebarPanel) {
          savePersistedSidebarState(
            state.sidebarPanel,
            !media.matches ? state.sidebarOpen : (loadPersistedSidebarState()?.sidebarOpen ?? wideOpen),
          )
        }
        if (!media.matches && state.sidebarOpen !== previous.sidebarOpen) {
          autoCollapsedByContext = false
          const isKnowledgeTabContext =
            state.sidebarPanel === 'knowledge' &&
            isNonKnowledgeTabPath(findLeaf(state.paneLayout, state.activePaneId)?.activeTab)
          if (!isKnowledgeTabContext) {
            wideOpen = state.sidebarOpen
            savePersistedSidebarState(state.sidebarPanel, wideOpen)
            try {
              localStorage.setItem(WIDE_VISIBILITY, String(wideOpen))
            } catch {
              /* storage disabled */
            }
          }
        }
      }
      if (state.paneLayout === previous.paneLayout && state.activePaneId === previous.activePaneId) return
      // Folder selection temporarily clears selectedPath; its later restoration is
      // not a tab open. Observe the pane's actual active tab instead.
      const activeTab = findLeaf(
        state.paneLayout,
        state.activePaneId,
      )?.activeTab
      const previousTab = findLeaf(
        previous.paneLayout,
        previous.activePaneId,
      )?.activeTab
      if (media.matches) {
        if (state.sidebarOpen && activeTab && activeTab !== previousTab) closeKnowledgeDrawer()
        return
      }
      if (!state.workspaceRestored || state.workspaceTransitioning || state.zenMode) return
      const next = knowledgePanelTransition(previousTab, activeTab, state.sidebarOpen, autoCollapsedByContext, wideOpen)
      if (next === false) collapseForActivity()
      if (next === true) {
        autoCollapsedByContext = false
        setVisibility(true)
      }
    })
    return () => {
      unsubscribe()
      window.removeEventListener(EXTERNAL_NAVIGATION, collapseForActivity)
      media.removeEventListener('change', change)
    }
  }, [])
  useLayoutEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && useStore.getState().sidebarOpen)
        closeKnowledgeDrawer()
      // Do not consume the key: editor, menu and palette Escape handlers still run.
    }
    // Register once, even on wide screens, before passive global Vim listeners
    // that can stopImmediatePropagation. The close helper checks the live viewport.
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [])
  return narrow
}

export type SidebarPanelId = 'knowledge' | 'sessions' | `ext:${string}/${string}`

export function togglePanel(sidebarPanel: SidebarPanelId) {
  useStore.setState(s => ({ sidebarPanel, sidebarOpen: !s.sidebarOpen || s.sidebarPanel !== sidebarPanel }))
}
