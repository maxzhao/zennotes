import { t as tr } from '@shared/i18n'
import { moveSide, showSide, useChatLayout } from './layout'
import { setSessionTitle, useSummaries } from './summary'
import { existingChannel } from './channel'
import { normalizeSaveId } from './session-id'
import { sessionMembershipChanged } from './session-list'
import { create } from 'zustand'
import type { SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import type { WebSession, CreateSession } from '@zennotes/bridge-contract/web-chat'
import { change, post } from '../supervisor/feed'
import { formatMaxaLink, parseMaxaLink, type MaxaLinkTarget } from '@shared/maxa-links'
import { chatKey, chatTabPath } from '@shared/web-chat'
import { selectedTree } from '@shared/workbench'
import { APPROVALS_TAB_PATH } from '@shared/workspace-tools'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { allLeaves, findLeaf } from '../../lib/pane-layout'
import { findExistingTabLeaf } from '../../lib/workspace-tabs'
import { closeKnowledgeDrawer } from '../../lib/knowledge-panel'
import { webWorkspace } from '../../lib/web-workspace'
import { useStore } from '../../store'

export const executionLabels = {
  get idle() { return tr('sessions.idle') },
  get queued() { return tr('sessions.queued') },
  get running() { return tr('sessions.running') },
  get waiting_ask() { return tr('nav.awaitingApproval') },
  get failed() { return tr('sessions.failed') },
} as const
export { useSessionTitles, setSessionTitle } from './summary'
export function sessionTitle(session: WebSession) {
  return session.display_title?.trim() || session.title?.trim() || tr('sessions.untitledSession')
}
export function canEditTitle(session: WebSession) {
  return (
    !session.protected &&
    session.origin_kind === 'manual' &&
    !session.locked_by_local_nvim &&
    session.action_permissions?.can_send
  )
}
export async function renameSession(endpoint: string, key: string, title: string) {
  const updated = await change<Partial<WebSession>>(endpoint, 'PATCH', { title })
  setSessionTitle(key, updated?.title || title)
}
const TREE_SELECTION_KEY = 'zen:worktree-selection:v1'

function isSafeProjectId(projectId: string) {
  return !!projectId && projectId !== '__proto__' && projectId !== 'constructor' && projectId !== 'prototype'
}

function readSavedTrees(): Record<string, string> {
  const result: Record<string, string> = Object.create(null)
  try {
    const raw = JSON.parse(localStorage.getItem(TREE_SELECTION_KEY) ?? 'null')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result
    for (const [projectId, checkout] of Object.entries(raw)) {
      if (isSafeProjectId(projectId) && typeof checkout === 'string' && checkout) {
        result[projectId] = checkout
      }
    }
  } catch {
    // Storage may be disabled or contain invalid JSON.
  }
  return result
}

export function getSavedTree(projectId?: string): string | undefined {
  if (!projectId || !isSafeProjectId(projectId)) return undefined
  const saved = readSavedTrees()
  return Object.hasOwn(saved, projectId) ? saved[projectId] : undefined
}

function saveTree(projectId: string, checkout: string) {
  if (!isSafeProjectId(projectId) || !checkout) return
  try {
    const next = readSavedTrees()
    next[projectId] = checkout
    localStorage.setItem(TREE_SELECTION_KEY, JSON.stringify(next))
  } catch {
    // Storage may be disabled or full. The in-memory selection still works.
  }
}

export function resolveTree(
  project?: SupervisorProject,
  selection?: { projectId?: string; checkout?: string },
) {
  if (!project) return undefined
  if (selection?.projectId === project.project_id && selection.checkout) {
    return selectedTree(project, selection)
  }
  const saved = getSavedTree(project.project_id)
  return selectedTree(project, saved ? { projectId: project.project_id, checkout: saved } : undefined)
}

function initialTreeSelection(): { projectId?: string; checkout?: string } {
  if (webWorkspace?.scope !== 'project' || !webWorkspace.projectId) return {}
  const checkout = getSavedTree(webWorkspace.projectId)
  return checkout ? { projectId: webWorkspace.projectId, checkout } : {}
}

// A selection changes the list and creation default, never an open tab's checkout.
export const useTreeSelection = create<{ projectId?: string; checkout?: string }>(() => initialTreeSelection())
export function setTreeSelection(projectId: string, checkout?: string) {
  if (checkout) saveTree(projectId, checkout)
  useTreeSelection.setState({ projectId, checkout })
}

let treeStorageSyncInstalled = false
export function installTreeSelectionStorageSync() {
  if (treeStorageSyncInstalled || typeof window === 'undefined') return
  treeStorageSyncInstalled = true
  window.addEventListener('storage', (event) => {
    if (event.key !== TREE_SELECTION_KEY) return
    if (webWorkspace?.scope !== 'project' || !webWorkspace.projectId) return
    const checkout = getSavedTree(webWorkspace.projectId)
    const current = useTreeSelection.getState()
    if (current.projectId !== webWorkspace.projectId || current.checkout !== checkout) {
      useTreeSelection.setState({ projectId: webWorkspace.projectId, checkout })
    }
  })
}
installTreeSelectionStorageSync()
export function selectTree(projectId: string, checkout?: string) {
  setTreeSelection(projectId, checkout)
  useStore.setState({ sidebarPanel: 'sessions', sidebarOpen: true })
}
function sessionSaveIdForDedup(key: string): string | null {
  const view = existingChannel(key)?.state.getState()
  const summary = useSummaries.getState()[key]
  const fromMeta =
    normalizeSaveId(view?.session?.leaf_save_id) ??
    normalizeSaveId(view?.info.saveId) ??
    normalizeSaveId(summary?.leaf_save_id)
  if (fromMeta) return fromMeta
  if (key.startsWith('nvim:')) return normalizeSaveId(key.slice('nvim:'.length))
  return null
}

/** Resolve an incoming session key to an already-open alias (main tab or side dock)
 *  when both refer to the same non-pending `leaf_save_id`. */
export function resolveOpenChatKey(requestedKey: string): string {
  const clean = requestedKey.trim()
  if (!clean) return ''
  const state = useStore.getState()
  const layout = useChatLayout.getState()
  const openKeys: string[] = []
  const seen = new Set<string>()
  for (const leaf of allLeaves(state.paneLayout)) {
    for (const tab of leaf.tabs) {
      const k = chatKey(tab)
      if (k && !seen.has(k)) {
        seen.add(k)
        openKeys.push(k)
      }
    }
  }
  for (const k of Object.keys(layout.sides)) {
    if (k && !seen.has(k)) {
      seen.add(k)
      openKeys.push(k)
    }
  }
  if (seen.has(clean)) return clean
  const targetSaveId = sessionSaveIdForDedup(clean)
  if (!targetSaveId) return clean
  const matches = openKeys.filter((k) => sessionSaveIdForDedup(k) === targetSaveId)
  if (matches.length === 0) return clean
  const activeTabKey = chatKey(findLeaf(state.paneLayout, state.activePaneId)?.activeTab)
  return (
    matches.find((k) => !k.startsWith('nvim:') && (k === layout.visible || k === activeTabKey)) ??
    matches.find((k) => !k.startsWith('nvim:')) ??
    matches.find((k) => k === layout.visible || k === activeTabKey) ??
    matches[0] ??
    clean
  )
}

export function focus(path: string) {
  useStore.setState({ projectDirectoryOpen: false })
  const state = useStore.getState()
  state.recordNoteJump?.(path)
  const pane = findExistingTabLeaf(state.paneLayout, path, state.activePaneId)
  void state.openNoteInPane(pane?.id ?? state.activePaneId, path)
  closeKnowledgeDrawer()
}
export function openChatTab(key: string, title?: string) {
  if (!key) return
  const targetKey = resolveOpenChatKey(key)
  if (targetKey === key) setSessionTitle(targetKey, title)
  if (useChatLayout.getState().sides[targetKey]) {
    useStore.setState({ projectDirectoryOpen: false })
    showSide(targetKey)
  } else {
    useChatLayout.setState({ sideFocused: false })
    focus(chatTabPath(targetKey))
  }
}
export interface SessionJumpTarget {
  sessionKey: string
  messageId?: string
  requestId?: string
  nonce: number
}
interface PendingCrossWorkspaceJump {
  sessionKey: string
  messageId?: string
  requestId?: string
  destinationPath: string
  createdAt: number
}
const PENDING_SESSION_JUMP_KEY = 'zen:pending-session-jump:v1'
const PENDING_WORKSPACE_JUMP_KEY = 'zen:pending-workspace-jump:v1'
const PENDING_MAXA_LINK_JUMP_KEY = 'zen:pending-maxa-link-jump:v1'
const PENDING_SESSION_JUMP_TTL_MS = 30_000

export interface PendingMaxaLinkJump {
  uri: string
  destinationPath: string
  dedupKey?: string
  createdAt: number
}

export function stashPendingMaxaLinkJump(
  destination: string,
  target: MaxaLinkTarget,
  opts?: { dedupKey?: string },
): void {
  if (typeof window === 'undefined') return
  let uri: string
  try {
    uri = formatMaxaLink(target)
    if (!parseMaxaLink(uri)) return
  } catch {
    return
  }
  try {
    const destUrl = new URL(destination, location.origin)
    const payload: PendingMaxaLinkJump = {
      uri,
      destinationPath: destUrl.pathname,
      ...(opts?.dedupKey ? { dedupKey: opts.dedupKey } : {}),
      createdAt: Date.now(),
    }
    sessionStorage.setItem(PENDING_MAXA_LINK_JUMP_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage errors (private browsing / quota).
  }
}

export function peekPendingMaxaLinkJump(): (PendingMaxaLinkJump & { target: MaxaLinkTarget }) | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = sessionStorage.getItem(PENDING_MAXA_LINK_JUMP_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingMaxaLinkJump> | null
    const target = typeof parsed?.uri === 'string' ? parseMaxaLink(parsed.uri) : null
    if (!parsed || !target || typeof parsed.destinationPath !== 'string') {
      sessionStorage.removeItem(PENDING_MAXA_LINK_JUMP_KEY)
      return null
    }
    if (typeof parsed.createdAt !== 'number' || Date.now() - parsed.createdAt > PENDING_SESSION_JUMP_TTL_MS) {
      sessionStorage.removeItem(PENDING_MAXA_LINK_JUMP_KEY)
      return null
    }
    if (location.pathname !== parsed.destinationPath) return null
    return {
      uri: parsed.uri!,
      destinationPath: parsed.destinationPath,
      ...(typeof parsed.dedupKey === 'string' ? { dedupKey: parsed.dedupKey } : {}),
      createdAt: parsed.createdAt,
      target,
    }
  } catch {
    try {
      sessionStorage.removeItem(PENDING_MAXA_LINK_JUMP_KEY)
    } catch {
      // Ignore cleanup failures.
    }
    return null
  }
}

export function takePendingMaxaLinkJump(): (PendingMaxaLinkJump & { target: MaxaLinkTarget }) | null {
  const jump = peekPendingMaxaLinkJump()
  if (!jump) return null
  try {
    sessionStorage.removeItem(PENDING_MAXA_LINK_JUMP_KEY)
  } catch {
    // Ignore cleanup failures.
  }
  return jump
}

export interface ScheduleJumpTarget {
  date?: string
  booking?: string
  create?: boolean
  project?: string
  nonce: number
}
let scheduleJumpNonce = 0
export const useScheduleJumpTarget = create<{ target: ScheduleJumpTarget | null }>(() => ({ target: null }))
export function setScheduleJumpTarget(target: {
  date?: string
  booking?: string
  create?: boolean
  project?: string
}) {
  if (!target.date && !target.booking && !target.create && !target.project) return
  scheduleJumpNonce += 1
  useScheduleJumpTarget.setState({
    target: {
      ...(target.date ? { date: target.date } : {}),
      ...(target.booking ? { booking: target.booking } : {}),
      ...(target.create ? { create: true } : {}),
      ...(target.project ? { project: target.project } : {}),
      nonce: scheduleJumpNonce,
    },
  })
}
export function clearScheduleJumpTarget(nonce: number) {
  useScheduleJumpTarget.setState((s) => (s.target?.nonce === nonce ? { target: null } : s))
}
const PIPELINE_WORKBENCH_TAB_PATH = 'ext:pipeline-admin/workbench'
const ALLOWED_JUMP_TABS = new Set<string>([APPROVALS_TAB_PATH, PIPELINE_WORKBENCH_TAB_PATH, SCHEDULE_TAB_PATH])
export interface PendingWorkspaceJump {
  kind: 'note' | 'tab'
  path: string
  dedupKey?: string
  destinationPath: string
  createdAt: number
}
function isSafeJumpPath(kind: 'note' | 'tab', path: string): boolean {
  if (!path || /[\\\x00-\x1f]/.test(path)) return false
  if (kind === 'tab') {
    return (
      ALLOWED_JUMP_TABS.has(path) ||
      /^ext:pipeline-admin\/workbench\?slug=[a-z0-9-]+$/.test(path)
    )
  }
  if (path.startsWith('/') || path.includes('?') || path.includes('#')) return false
  return !path.split('/').some((seg) => !seg || seg === '.' || seg === '..')
}
export function stashPendingWorkspaceJump(
  destination: string,
  target: { kind: 'note' | 'tab'; path: string; dedupKey?: string },
): void {
  if (typeof window === 'undefined' || !isSafeJumpPath(target.kind, target.path)) return
  try {
    const destUrl = new URL(destination, location.origin)
    const payload: PendingWorkspaceJump = {
      kind: target.kind,
      path: target.path,
      ...(target.dedupKey ? { dedupKey: target.dedupKey } : {}),
      destinationPath: destUrl.pathname,
      createdAt: Date.now(),
    }
    sessionStorage.setItem(PENDING_WORKSPACE_JUMP_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage errors (private browsing / quota).
  }
}
export function peekPendingWorkspaceJump(): PendingWorkspaceJump | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = sessionStorage.getItem(PENDING_WORKSPACE_JUMP_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingWorkspaceJump> | null
    if (
      !parsed ||
      (parsed.kind !== 'note' && parsed.kind !== 'tab') ||
      typeof parsed.path !== 'string' ||
      typeof parsed.destinationPath !== 'string' ||
      !isSafeJumpPath(parsed.kind, parsed.path)
    ) {
      sessionStorage.removeItem(PENDING_WORKSPACE_JUMP_KEY)
      return null
    }
    if (typeof parsed.createdAt !== 'number' || Date.now() - parsed.createdAt > PENDING_SESSION_JUMP_TTL_MS) {
      sessionStorage.removeItem(PENDING_WORKSPACE_JUMP_KEY)
      return null
    }
    if (location.pathname !== parsed.destinationPath) return null
    return {
      kind: parsed.kind,
      path: parsed.path,
      ...(typeof parsed.dedupKey === 'string' ? { dedupKey: parsed.dedupKey } : {}),
      destinationPath: parsed.destinationPath,
      createdAt: parsed.createdAt,
    }
  } catch {
    try {
      sessionStorage.removeItem(PENDING_WORKSPACE_JUMP_KEY)
    } catch {
      // Ignore cleanup failures.
    }
    return null
  }
}
export function consumePendingWorkspaceJump(): PendingWorkspaceJump | null {
  const jump = peekPendingWorkspaceJump()
  if (!jump) return null
  try {
    sessionStorage.removeItem(PENDING_WORKSPACE_JUMP_KEY)
  } catch {
    // Ignore cleanup failures.
  }
  focus(jump.path)
  return jump
}
let jumpNonce = 0
export const useSessionJumpTarget = create<{ target: SessionJumpTarget | null }>(() => ({ target: null }))
export function openChatSessionAt(
  key: string,
  target: { messageId?: string; requestId?: string; title?: string } = {},
) {
  if (!key) return
  const targetKey = resolveOpenChatKey(key)
  jumpNonce += 1
  useSessionJumpTarget.setState({
    target: {
      sessionKey: targetKey,
      messageId: target.messageId || undefined,
      requestId: target.requestId || undefined,
      nonce: jumpNonce,
    },
  })
  openChatTab(targetKey, targetKey === key ? target.title : undefined)
  closeKnowledgeDrawer()
}
export function clearSessionJumpTarget(nonce: number) {
  useSessionJumpTarget.setState((s) => (s.target?.nonce === nonce ? { target: null } : s))
}

export interface SessionListRevealTarget {
  sessionKey: string
  projectId?: string
  checkout?: string
  nonce: number
}
let revealNonce = 0
export const useSessionListReveal = create<{ target: SessionListRevealTarget | null }>(() => ({
  target: null,
}))
export function clearSessionListReveal(nonce: number) {
  useSessionListReveal.setState((s) => (s.target?.nonce === nonce ? { target: null } : s))
}
export function locateSessionInSidebar(
  sessionKey: string,
  opts: {
    title?: string
    projectId?: string
    checkout?: string
    openTab?: boolean
  } = {},
) {
  if (!sessionKey) return
  const targetKey = resolveOpenChatKey(sessionKey)
  const state = useStore.getState()
  if (state.zenMode) state.setFocusMode(false)
  if (state.maximizedPaneId) state.setMaximizedPane(null)
  if (opts.openTab !== false) {
    openChatTab(targetKey, targetKey === sessionKey ? opts.title : undefined)
  }
  useStore.setState({
    sidebarPanel: 'sessions',
    sidebarOpen: true,
    projectDirectoryOpen: false,
  })
  revealNonce += 1
  useSessionListReveal.setState({
    target: {
      sessionKey: targetKey,
      ...(opts.projectId ? { projectId: opts.projectId } : {}),
      ...(opts.checkout ? { checkout: opts.checkout } : {}),
      nonce: revealNonce,
    },
  })
  closeKnowledgeDrawer()
}
export function stashPendingSessionJump(
  destination: string,
  target: { sessionKey: string; messageId?: string; requestId?: string },
) {
  if (typeof window === 'undefined' || !target.sessionKey) return
  try {
    const destUrl = new URL(destination, location.origin)
    const payload: PendingCrossWorkspaceJump = {
      sessionKey: target.sessionKey,
      messageId: target.messageId || undefined,
      requestId: target.requestId || undefined,
      destinationPath: destUrl.pathname,
      createdAt: Date.now(),
    }
    sessionStorage.setItem(PENDING_SESSION_JUMP_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage errors (private browsing / quota).
  }
}
export function consumePendingSessionJump(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const raw = sessionStorage.getItem(PENDING_SESSION_JUMP_KEY)
    if (!raw) return false
    const parsed = JSON.parse(raw) as Partial<PendingCrossWorkspaceJump> | null
    if (!parsed || typeof parsed.sessionKey !== 'string' || typeof parsed.destinationPath !== 'string') {
      sessionStorage.removeItem(PENDING_SESSION_JUMP_KEY)
      return false
    }
    if (typeof parsed.createdAt !== 'number' || Date.now() - parsed.createdAt > PENDING_SESSION_JUMP_TTL_MS) {
      sessionStorage.removeItem(PENDING_SESSION_JUMP_KEY)
      return false
    }
    if (location.pathname !== parsed.destinationPath) return false
    sessionStorage.removeItem(PENDING_SESSION_JUMP_KEY)
    openChatSessionAt(parsed.sessionKey, {
      messageId: typeof parsed.messageId === 'string' ? parsed.messageId : undefined,
      requestId: typeof parsed.requestId === 'string' ? parsed.requestId : undefined,
    })
    return true
  } catch {
    try {
      sessionStorage.removeItem(PENDING_SESSION_JUMP_KEY)
    } catch {
      // Ignore cleanup failures.
    }
    return false
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener('zn:workspace-logout', () => {
    useSessionJumpTarget.setState({ target: null })
    useSessionListReveal.setState({ target: null })
    useScheduleJumpTarget.setState({ target: null })
    try {
      sessionStorage.removeItem(PENDING_SESSION_JUMP_KEY)
      sessionStorage.removeItem(PENDING_WORKSPACE_JUMP_KEY)
      sessionStorage.removeItem(PENDING_MAXA_LINK_JUMP_KEY)
    } catch {
      // Ignore storage errors.
    }
  })
}
export type ApprovalsCenterTab = 'approvals' | 'unread' | 'all_notifications'
export const useApprovalSelection = create<{ id: string; all: boolean; tab?: ApprovalsCenterTab }>(() => ({
  id: '',
  all: false,
}))
export const useApprovalSelectionNonce = create<{ value: number }>(() => ({ value: 0 }))
export function openApprovals(id = '', all = false, tab?: ApprovalsCenterTab) {
  useApprovalSelection.setState(tab ? { id, all, tab } : { id, all }, true)
  useApprovalSelectionNonce.setState((s) => ({ value: s.value + 1 }))
  focus(APPROVALS_TAB_PATH)
}
export async function forkSession(
  endpoint: string,
  upToCycle?: number,
  opts?: { targetCheckout?: string },
) {
  const body: { up_to_cycle?: number; target_checkout?: string } = {}
  if (upToCycle !== undefined) body.up_to_cycle = upToCycle
  if (opts?.targetCheckout) body.target_checkout = opts.targetCheckout
  const fork = await post<WebSession>(endpoint + '/fork', body)
  sessionMembershipChanged()
  return fork
}

export const useComposerFocus = create<{ key?: string }>(() => ({}))
export async function createSession(
  base: string,
  body: CreateSession,
  close: () => void,
  onCreated?: (sessionKey: string) => void,
  opts?: { dockSide?: boolean },
): Promise<string> {
  const result = await post<{ session_key?: string; thread_key?: string; title?: string }>(
    base + '/sessions',
    body,
  )
  const key = result.session_key || result.thread_key
  if (!key) throw Error(tr('sessions.missingSessionID'))
  sessionMembershipChanged()
  onCreated?.(key)
  close()
  if (body.session_kind !== 'auto') useComposerFocus.setState({ key })
  if (opts?.dockSide) {
    setSessionTitle(key, result.title)
    void moveSide(key, 'dock')
  } else {
    openChatTab(key, result.title)
  }
  return key
}
