import { workspaceUi, updateUi } from '../../lib/workspace-ui-state'
import { create } from 'zustand'
import { chatKey, chatTabPath } from '@shared/web-chat'
import { allLeaves, findLeaf } from '../../lib/pane-layout'
import { useStore } from '../../store'
import { webWorkspace } from '../../lib/web-workspace'

export type ChatSide = 'dock' | 'overlay'
export const DEFAULT_ROSTER_WIDTH = 220
export const ROSTER_WIDTH_MIN = 180
export const ROSTER_WIDTH_MAX = 520
export function clampRosterWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_ROSTER_WIDTH
  return Math.max(ROSTER_WIDTH_MIN, Math.min(ROSTER_WIDTH_MAX, Math.round(width)))
}
interface Layout {
  // One retained owner per detached session, independent of DOM mount lifetime.
  sides: Record<string, ChatSide>
  visible: string | null
  collapsed?: string
  dockWidth: number
  rosterWidth: number
  sideFocused: boolean
  roster: Record<string, boolean>
}
const empty: Layout = { sides: {}, visible: null, dockWidth: 420, rosterWidth: DEFAULT_ROSTER_WIDTH, sideFocused: false, roster: {} }
const layoutKey = () => `zen:chat:layout:${webWorkspace.key ?? webWorkspace.workspaceBase}`
const oldWidthKey = () => `zen:chat-width:${webWorkspace.workspaceBase}`

// Restore synchronously, before the supervisor collects tab titles. SessionTab
// will fetch history for the visible key; never persist messages or sockets.
function loadLayout(remote?: unknown): Layout {
  try {
    const saved = remote ?? JSON.parse(localStorage.getItem(layoutKey()) ?? '{}')
    const sides: Record<string, ChatSide> = {}
    for (const [key, mode] of Object.entries(saved?.sides ?? {})) {
      if (key && key !== '__proto__' && (mode === 'dock' || mode === 'overlay')) sides[key] = mode
    }
    const visible = typeof saved?.visible === 'string' && Object.hasOwn(sides, saved.visible) ? saved.visible : null
    const collapsed = !visible && typeof saved?.collapsed === 'string' && Object.hasOwn(sides, saved.collapsed)
      ? saved.collapsed : undefined
    const width = saved?.dockWidth ?? Number(localStorage.getItem(oldWidthKey()))
    const dockWidth = Number.isFinite(width) && width >= 300 ? width : empty.dockWidth
    const rawRosterWidth = saved?.rosterWidth
    const rosterWidth =
      typeof rawRosterWidth === 'number' && Number.isFinite(rawRosterWidth)
        ? clampRosterWidth(rawRosterWidth)
        : empty.rosterWidth
    return { ...empty, sides, visible, collapsed, dockWidth, rosterWidth }
  } catch {
    return empty
  }
}
export const useChatLayout = create<Layout>(()=>loadLayout())
let restoring = false
function restoreLayout(remote: unknown) {
  if (!remote) return
  restoring = true
  useChatLayout.setState(loadLayout(remote))
  restoring = false
}
restoreLayout(workspaceUi.store.getState().chatLayout)
workspaceUi.store.subscribe((state, prev) => {
  if (state.chatLayout !== prev.chatLayout && state.chatLayout !== lastLocal) restoreLayout(state.chatLayout)
})
let lastLocal: unknown
useChatLayout.subscribe(({ sides, visible, collapsed, dockWidth, rosterWidth }, previous) => {
  if (
    sides === previous.sides &&
    visible === previous.visible &&
    collapsed === previous.collapsed &&
    dockWidth === previous.dockWidth &&
    rosterWidth === previous.rosterWidth
  ) return
  if (!restoring) updateUi({ chatLayout: lastLocal = { sides, visible, collapsed, dockWidth, rosterWidth } })
  try {
    localStorage.setItem(layoutKey(), JSON.stringify({ sides, visible, collapsed, dockWidth, rosterWidth }))
  } catch {
    // Private browsing and storage limits must not prevent layout changes.
  }
})
export function chatRefs(key: string) {
  const path = chatTabPath(key)
  const panes = allLeaves(useStore.getState().paneLayout).filter((p) => p.tabs.includes(path))
  return panes.length + (useChatLayout.getState().sides[key] ? 1 : 0)
}
export function currentChat() {
  const { paneLayout, activePaneId, projectDirectoryOpen } = useStore.getState()
  if (projectDirectoryOpen) return null
  const { visible, sideFocused } = useChatLayout.getState()
  return visible && sideFocused ? visible : chatKey(findLeaf(paneLayout, activePaneId)?.activeTab)
}
export function showSide(key: string) {
  if (Object.hasOwn(useChatLayout.getState().sides, key)) useChatLayout.setState({ visible: key, collapsed: undefined, sideFocused: true })
}
export function hideSide() {
  const { visible } = useChatLayout.getState()
  if (visible) {
    useChatLayout.setState({ collapsed: visible, visible: null, sideFocused: false })
    if (useStore.getState().focusedPanel === 'chatside') useStore.getState().setFocusedPanel('editor')
  }
}
export function releaseSide(key: string) {
  let closedVisible = false
  useChatLayout.setState(({ sides, visible, collapsed }) => {
    const remaining = { ...sides }
    delete remaining[key]
    if (visible === key) closedVisible = true
    return {
      sides: remaining,
      ...(collapsed === key ? { collapsed: undefined } : {}),
      ...(visible === key ? { visible: null, sideFocused: false } : {}),
    }
  })
  if (closedVisible && useStore.getState().focusedPanel === 'chatside') {
    useStore.getState().setFocusedPanel('editor')
  }
}
// Add destination before releasing source. The channel never observes a zero
// count, including during an asynchronous pane close or a split transition.
export async function moveSide(key: string, side: ChatSide) {
  useChatLayout.setState((s) => ({ sides: { ...s.sides, [key]: side }, visible: key, collapsed: undefined, sideFocused: true }))
  const path = chatTabPath(key)
  const { paneLayout, closeTabInPane } = useStore.getState()
  for (const pane of allLeaves(paneLayout)) if (pane.tabs.includes(path)) await closeTabInPane(pane.id, path)
}
export async function moveMain(key: string) {
  const state = useStore.getState()
  const path = chatTabPath(key)
  await state.openNoteInPane(state.activePaneId, path)
  if (allLeaves(useStore.getState().paneLayout).some((p) => p.tabs.includes(path))) releaseSide(key)
}
export function toggleRoster(key: string) {
  useChatLayout.setState((s) => ({ roster: { ...s.roster, [key]: !s.roster[key] } }))
}
export function clearChatLayout() {
  useChatLayout.setState(empty, true)
  try {
    localStorage.removeItem(layoutKey())
    localStorage.removeItem(oldWidthKey())
  } catch {
    // The in-memory layout is already cleared.
  }
}
