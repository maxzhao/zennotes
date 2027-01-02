import { workspaceUi, updateUi } from '../../lib/workspace-ui-state'
import { create } from 'zustand'
import { chatKey, chatTabPath } from '@shared/web-chat'
import { allLeaves, findLeaf } from '../../lib/pane-layout'
import { useStore } from '../../store'
import { webWorkspace } from '../../lib/web-workspace'

export type ChatSide = 'dock' | 'overlay'
export interface OverlayPos {
  x: number
  y: number
}
export const DEFAULT_ROSTER_WIDTH = 220
export const ROSTER_WIDTH_MIN = 180
export const ROSTER_WIDTH_MAX = 520
export const DEFAULT_OVERLAY_WIDTH = 460
export const OVERLAY_WIDTH_MIN = 300
export const OVERLAY_MARGIN = 12
const OVERLAY_HEADER_SAFE_HEIGHT = 80
export function clampRosterWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_ROSTER_WIDTH
  return Math.max(ROSTER_WIDTH_MIN, Math.min(ROSTER_WIDTH_MAX, Math.round(width)))
}
export function clampOverlayWidth(
  width: number,
  viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth,
): number {
  if (!Number.isFinite(width)) return DEFAULT_OVERLAY_WIDTH
  const maxWidth = Math.max(OVERLAY_WIDTH_MIN, Math.round(viewportWidth) - OVERLAY_MARGIN * 2)
  return Math.max(OVERLAY_WIDTH_MIN, Math.min(maxWidth, Math.round(width)))
}
export function clampOverlayPos(
  pos: OverlayPos,
  width: number,
  height = 0,
  viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth,
  viewportHeight = typeof window === 'undefined' ? 800 : window.innerHeight,
): OverlayPos {
  const safeW = clampOverlayWidth(width, viewportWidth)
  const maxX = Math.max(OVERLAY_MARGIN, Math.round(viewportWidth) - safeW - OVERLAY_MARGIN)
  const minVisibleH = Math.min(Math.max(height || OVERLAY_HEADER_SAFE_HEIGHT, OVERLAY_HEADER_SAFE_HEIGHT), 240)
  const maxY = Math.max(OVERLAY_MARGIN, Math.round(viewportHeight) - minVisibleH - OVERLAY_MARGIN)
  const x = Number.isFinite(pos.x) ? Math.max(OVERLAY_MARGIN, Math.min(maxX, Math.round(pos.x))) : maxX
  const y = Number.isFinite(pos.y) ? Math.max(OVERLAY_MARGIN, Math.min(maxY, Math.round(pos.y))) : OVERLAY_MARGIN
  return { x, y }
}
interface Layout {
  // One retained owner per detached session, independent of DOM mount lifetime.
  sides: Record<string, ChatSide>
  visible: string | null
  collapsed?: string
  dockWidth: number
  rosterWidth: number
  overlayWidth?: number
  overlayPos?: OverlayPos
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
    const rawOverlayWidth = saved?.overlayWidth
    const overlayWidth =
      typeof rawOverlayWidth === 'number' && Number.isFinite(rawOverlayWidth) && rawOverlayWidth >= OVERLAY_WIDTH_MIN
        ? clampOverlayWidth(rawOverlayWidth)
        : undefined
    const rawPos = saved?.overlayPos
    const overlayPos =
      rawPos &&
      typeof rawPos === 'object' &&
      typeof rawPos.x === 'number' &&
      Number.isFinite(rawPos.x) &&
      typeof rawPos.y === 'number' &&
      Number.isFinite(rawPos.y)
        ? { x: Math.round(rawPos.x), y: Math.round(rawPos.y) }
        : undefined
    return {
      ...empty,
      sides,
      visible,
      collapsed,
      dockWidth,
      rosterWidth,
      ...(overlayWidth != null ? { overlayWidth } : {}),
      ...(overlayPos ? { overlayPos } : {}),
    }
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
useChatLayout.subscribe(({ sides, visible, collapsed, dockWidth, rosterWidth, overlayWidth, overlayPos }, previous) => {
  if (
    sides === previous.sides &&
    visible === previous.visible &&
    collapsed === previous.collapsed &&
    dockWidth === previous.dockWidth &&
    rosterWidth === previous.rosterWidth &&
    overlayWidth === previous.overlayWidth &&
    overlayPos?.x === previous.overlayPos?.x &&
    overlayPos?.y === previous.overlayPos?.y
  ) return
  const payload = {
    sides,
    visible,
    collapsed,
    dockWidth,
    rosterWidth,
    ...(overlayWidth != null ? { overlayWidth } : {}),
    ...(overlayPos ? { overlayPos } : {}),
  }
  if (!restoring) updateUi({ chatLayout: lastLocal = payload })
  try {
    localStorage.setItem(layoutKey(), JSON.stringify(payload))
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
    const keys = Object.keys(sides)
    const idx = keys.indexOf(key)
    const remaining = { ...sides }
    delete remaining[key]
    const remainingKeys = Object.keys(remaining)
    if (visible === key) closedVisible = true
    const nextVisible =
      visible === key
        ? (idx >= 0 ? (keys[idx + 1] ?? keys[idx - 1] ?? null) : (remainingKeys[0] ?? null))
        : visible
    return {
      sides: remaining,
      ...(collapsed === key ? { collapsed: undefined } : {}),
      ...(visible === key
        ? nextVisible
          ? { visible: nextVisible }
          : { visible: null, sideFocused: false }
        : {}),
    }
  })
  if (
    closedVisible &&
    !useChatLayout.getState().visible &&
    useStore.getState().focusedPanel === 'chatside'
  ) {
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
  const leaves = allLeaves(state.paneLayout)
  const preferred = leaves.find((p) => p.id === state.activePaneId && p.tabs.includes(path))
  const existing = preferred ?? leaves.find((p) => p.tabs.includes(path))
  await state.openNoteInPane(existing?.id ?? state.activePaneId, path)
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
