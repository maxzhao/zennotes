import { t as tr } from '@shared/i18n'
import { mergeSeats, mergeChildren, activeChild, normalizeChild } from '@shared/session-activity'
import type { ChildPreviewFrame, SessionTreeNode, TreeDelta, ChildActivity, MeetingGroup, MeetingSeat } from '@zennotes/bridge-contract/web-chat'
import type { ChatScrollAnchor } from './chat-scroll'
import { askKey, summarize, useSettled, useSummaries, workspaceNotice } from './summary'
import { createStore } from 'zustand/vanilla'
import {
  blockingOccupant,
  chatKey,
  executing,
  isCheckoutUnavailable,
  mergeOverviewOccupyingSessions,
  nextOccupancy,
  nextOccupyingSessions,
  readOnlyReason,
  type SessionNetwork,
} from '@shared/web-chat'
import type { SupervisorOverview } from '@zennotes/bridge-contract/supervisor'
import {
  isSessionCrossCheckoutDerived,
  type ActionPermissions,
  type WebAsset,
  type WebSession,
  type ChatEvent,
  type SessionCommand,
  type ChatAction,
  type CallerState,
  type CheckoutOccupancy,
  type HostState,
  type SessionCrossCheckoutDerived,
  type SessionExternalRef,
  type SessionRuntime,
  type SessionWait,
  type WorktreeBusy,
  type SessionHistory,
  type ChatAsk,
  type SettledMessage,
  type ClientCall,
  type LiveToolNode,
  type QueuedMessageItem,
  type SessionInfo,
  type SessionMeta,
  type SessionQueueInfo,
  type Delivery,
  type WorkerAsk,
} from '@zennotes/bridge-contract/web-chat'
import { handleCrossCheckoutDerived } from './cross-checkout'
import { chatRefs, currentChat, useChatLayout } from './layout'
import { allLeaves } from '../../lib/pane-layout'
import { webWorkspace } from '../../lib/web-workspace'
import { idleTransportMs, observeForeground, resumeCooldownMs, staleAfterHiddenMs } from '../../lib/foreground-resume'
import { useStore } from '../../store'

export const CHAT_DRAFTS_KEY = 'zen:chat-drafts:v1'
const MAX_DRAFT_ENTRIES = 100
const MAX_DRAFT_CHARS = 50_000
const MAX_TOTAL_DRAFT_CHARS = 500_000
const DRAFT_DEBOUNCE_MS = 150

interface PersistedDraftEntry {
  text: string
  updatedAt: number
}

const pendingDrafts = new Map<string, string>()
let draftSaveTimer: ReturnType<typeof setTimeout> | undefined

function draftStorageKey(sessionKey: string): string {
  const scope = webWorkspace?.key ?? webWorkspace?.workspaceBase ?? 'default'
  return `${scope}::${sessionKey}`
}

function readDraftStore(): Record<string, PersistedDraftEntry> {
  const result: Record<string, PersistedDraftEntry> = Object.create(null)
  try {
    const raw = JSON.parse(localStorage.getItem(CHAT_DRAFTS_KEY) ?? 'null')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result
    for (const [k, value] of Object.entries(raw)) {
      if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') continue
      if (
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        typeof (value as PersistedDraftEntry).text === 'string' &&
        (value as PersistedDraftEntry).text.length > 0
      ) {
        result[k] = {
          text: (value as PersistedDraftEntry).text.slice(0, MAX_DRAFT_CHARS),
          updatedAt:
            typeof (value as PersistedDraftEntry).updatedAt === 'number' &&
            Number.isFinite((value as PersistedDraftEntry).updatedAt)
              ? (value as PersistedDraftEntry).updatedAt
              : 0,
        }
      }
    }
  } catch {
    /* Storage may be unavailable or corrupted. */
  }
  return result
}

function pruneDraftEntries(store: Record<string, PersistedDraftEntry>) {
  const entries = Object.entries(store).sort((a, b) => b[1].updatedAt - a[1].updatedAt)
  let total = 0
  const kept: Record<string, PersistedDraftEntry> = Object.create(null)
  for (const [k, entry] of entries) {
    if (Object.keys(kept).length >= MAX_DRAFT_ENTRIES) break
    if (total + entry.text.length > MAX_TOTAL_DRAFT_CHARS && Object.keys(kept).length > 0) break
    kept[k] = entry
    total += entry.text.length
  }
  return kept
}

function writeDraftStore(store: Record<string, PersistedDraftEntry>) {
  const pruned = pruneDraftEntries(store)
  const keys = Object.keys(pruned)
  try {
    if (!keys.length) {
      localStorage.removeItem(CHAT_DRAFTS_KEY)
      return
    }
    localStorage.setItem(CHAT_DRAFTS_KEY, JSON.stringify(pruned))
  } catch {
    try {
      const entries = Object.entries(pruned).sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      const trimmed = Object.fromEntries(entries.slice(0, Math.max(1, Math.floor(entries.length / 2))))
      localStorage.setItem(CHAT_DRAFTS_KEY, JSON.stringify(trimmed))
    } catch {
      /* Ignore quota or private-browsing failures so chatting keeps working. */
    }
  }
}

export function loadChatDraft(sessionKey: string): string {
  const id = draftStorageKey(sessionKey)
  if (pendingDrafts.has(id)) return pendingDrafts.get(id)!
  return readDraftStore()[id]?.text ?? ''
}

export function flushChatDrafts(): void {
  if (draftSaveTimer !== undefined) {
    clearTimeout(draftSaveTimer)
    draftSaveTimer = undefined
  }
  if (!pendingDrafts.size) return
  const store = readDraftStore()
  const now = Date.now()
  for (const [id, text] of pendingDrafts) {
    if (!text) delete store[id]
    else store[id] = { text: text.slice(0, MAX_DRAFT_CHARS), updatedAt: now }
  }
  pendingDrafts.clear()
  writeDraftStore(store)
}

function scheduleChatDraftSave(sessionKey: string, value: string): void {
  const id = draftStorageKey(sessionKey)
  if (!value) {
    pendingDrafts.delete(id)
    const store = readDraftStore()
    if (Object.hasOwn(store, id)) {
      delete store[id]
      writeDraftStore(store)
    }
    if (!pendingDrafts.size && draftSaveTimer !== undefined) {
      clearTimeout(draftSaveTimer)
      draftSaveTimer = undefined
    }
    return
  }
  pendingDrafts.set(id, value)
  if (draftSaveTimer !== undefined) clearTimeout(draftSaveTimer)
  draftSaveTimer = setTimeout(() => {
    draftSaveTimer = undefined
    flushChatDrafts()
  }, DRAFT_DEBOUNCE_MS)
}

export function seedChatDraft(sessionKey: string, value: string): void {
  scheduleChatDraftSave(sessionKey, value)
}

export function clearChatDraft(sessionKey: string): void {
  scheduleChatDraftSave(sessionKey, '')
}

export function clearChatDrafts(): void {
  if (draftSaveTimer !== undefined) {
    clearTimeout(draftSaveTimer)
    draftSaveTimer = undefined
  }
  pendingDrafts.clear()
  try {
    localStorage.removeItem(CHAT_DRAFTS_KEY)
  } catch {
    /* Storage may be unavailable. */
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushChatDrafts)
  window.addEventListener('beforeunload', flushChatDrafts)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushChatDrafts()
  })
  window.addEventListener('zn:workspace-logout', clearChatDrafts)
}
import {
  post,
  request,
  enc,
  refreshOverview,
  refreshOverviewOnConnect,
  currentOverview,
  observeRuntime,
  RequestError,
} from '../supervisor/feed'
import { clientActions } from './actions'
import { setSessionTitle, sessionTitle, openChatTab } from './navigation'

interface FormRequest {
  args: ClientCall['args']
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}
export interface TimelineMessage extends SettledMessage {
  optimistic?: 'sending'
  pendingAttachments?: string[]
}
interface View {
  tree: SessionTreeNode[]
  seats: MeetingSeat[]
  children: ChildActivity[]
  session?: WebSession
  messages: TimelineMessage[]
  queuedMessages: QueuedMessageItem[]
  pendingQueueIds: string[]
  removingQueueIds: string[]
  before?: number
  info: SessionInfo
  network: SessionNetwork
  refreshing: boolean
  hostState?: HostState
  occupancy: CheckoutOccupancy | null
  occupyingSessions: CheckoutOccupancy[]
  concurrentSend?: { title: string; resolve: (confirmed: boolean) => void }
  preparing: boolean
  problem?: string
  running: boolean
  waitingFor?: SessionWait | null
  callerState?: CallerState | null
  stream: string
  tools: LiveToolNode[]
  ask?: ChatAsk
  form?: FormRequest
  preview?: WebAsset
  sending: boolean
  sentMessageId?: string
  files: File[]
}
const initial: View = {
  tree: [],
  seats: [],
  children: [],
  messages: [],
  queuedMessages: [],
  pendingQueueIds: [],
  removingQueueIds: [],
  info: {},
  network: 'loading',
  refreshing: false,
  occupancy: null,
  occupyingSessions: [],
  preparing: false,
  running: false,
  waitingFor: null,
  callerState: null,
  stream: '',
  tools: [],
  sending: false,
  files: [],
}
function isCallerState(value: unknown): value is CallerState {
  return value === 'waiting' || value === 'delivered' || value === 'cancelled_by_caller' || value === 'failed'
}
export function resolveCallerState(
  externalRef?: SessionExternalRef | null,
  meta?: {
    callerState?: unknown
    caller_state?: unknown
    externalRef?: SessionExternalRef | null
    external_ref?: SessionExternalRef | null
  },
): CallerState | undefined {
  for (const candidate of [
    meta?.callerState,
    meta?.caller_state,
    meta?.externalRef?.caller_state,
    meta?.externalRef?.callerState,
    meta?.external_ref?.caller_state,
    meta?.external_ref?.callerState,
    externalRef?.caller_state,
    externalRef?.callerState,
  ]) {
    if (isCallerState(candidate)) return candidate
  }
  return undefined
}
function viewOccupancies(view: Pick<View, 'occupyingSessions' | 'occupancy'>): CheckoutOccupancy[] {
  return view.occupyingSessions.length
    ? view.occupyingSessions
    : view.occupancy
      ? [view.occupancy]
      : []
}
function sameOccupancy(a: CheckoutOccupancy | undefined, b: CheckoutOccupancy | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  const aMembers = a.member_session_keys ?? []
  const bMembers = b.member_session_keys ?? []
  return (
    a.session_key === b.session_key &&
    a.title === b.title &&
    a.origin_kind === b.origin_kind &&
    a.execution_state === b.execution_state &&
    a.waiting_for === b.waiting_for &&
    a.waiting_child_session_key === b.waiting_child_session_key &&
    aMembers.length === bMembers.length &&
    aMembers.every((k, i) => k === bMembers[i])
  )
}
function mergeExternalRef(
  prev?: SessionExternalRef,
  incoming?: SessionExternalRef | null,
  nextCallerState?: CallerState,
): SessionExternalRef | undefined {
  if (!prev && !incoming && !nextCallerState) return undefined
  return {
    ...(prev ?? {}),
    ...(incoming ?? {}),
    ...(nextCallerState ? { caller_state: nextCallerState } : {}),
  }
}
function resolveHydratedWaitingFor(frame: {
  waiting_for?: SessionWait | null
  waitingFor?: SessionWait | null
  meta?: SessionMeta
}): SessionWait | null | undefined {
  if (frame.waiting_for !== undefined) return frame.waiting_for
  if (frame.waitingFor !== undefined) return frame.waitingFor
  if (frame.meta?.waiting_for !== undefined) return frame.meta.waiting_for
  if (frame.meta?.waitingFor !== undefined) return frame.meta.waitingFor
  return undefined
}
function resolveHydratedReadOnly(frame: {
  readOnly?: boolean
  readOnlyReason?: string | null
  meta?: SessionMeta
}): { readOnly?: boolean; readOnlyReason?: string | null } {
  const topRo = frame.readOnly
  const metaRo = frame.meta?.read_only ?? frame.meta?.readOnly
  const readOnly =
    topRo === true || metaRo === true
      ? true
      : topRo !== undefined
        ? topRo
        : metaRo
  const candidates = [
    frame.readOnlyReason,
    frame.meta?.read_only_reason,
    frame.meta?.readOnlyReason,
  ]
  const nonEmptyReason = candidates.find(
    (value): value is string => typeof value === 'string' && value.length > 0,
  )
  const readOnlyReason =
    nonEmptyReason !== undefined
      ? nonEmptyReason
      : candidates.some((value) => value === null)
        ? null
        : undefined
  return { readOnly, readOnlyReason }
}
function resolveHydratedActionPermissions(
  frame: {
    action_permissions?: ActionPermissions
    readOnly?: boolean
    readOnlyReason?: string | null
    meta?: SessionMeta
  },
  fallback?: ActionPermissions,
): ActionPermissions | undefined {
  const base = frame.action_permissions ?? frame.meta?.action_permissions ?? fallback
  const { readOnly, readOnlyReason: roReason } = resolveHydratedReadOnly(frame)
  const effectiveReason = typeof roReason === 'string' && roReason.length > 0 ? roReason : undefined
  if (readOnly === true || effectiveReason !== undefined) {
    const nextReason = effectiveReason ?? base?.read_only_reason ?? null
    if (!base) {
      return {
        can_send: false,
        can_cancel: false,
        can_answer_ask: false,
        read_only_reason: nextReason,
        external_reply_target: null,
      }
    }
    return {
      ...base,
      can_send: false,
      can_cancel: false,
      read_only_reason: nextReason,
    }
  }
  return base
}
export function queueCount(queue?: SessionQueueInfo): number | undefined {
  if (!queue) return undefined
  if (typeof queue.pending === 'number' && Number.isFinite(queue.pending)) return queue.pending
  if (typeof queue.count === 'number' && Number.isFinite(queue.count)) return queue.count
  if (Array.isArray(queue.items)) return queue.items.length
  return undefined
}
function normalizeQueueItems(raw: unknown): QueuedMessageItem[] {
  if (!Array.isArray(raw)) return []
  const items: QueuedMessageItem[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Partial<QueuedMessageItem>
    if (typeof rec.id !== 'string' || !rec.id || typeof rec.text !== 'string') continue
    items.push({
      id: rec.id,
      text: rec.text,
      ...(typeof rec.created_at === 'number' && Number.isFinite(rec.created_at)
        ? { created_at: rec.created_at }
        : {}),
    })
  }
  return items
}
function normalizeQueue(
  metaQueue?: SessionQueueInfo,
  prevQueue?: SessionQueueInfo,
): SessionQueueInfo | undefined {
  if (!metaQueue) return prevQueue
  const hasItems = Array.isArray(metaQueue.items)
  const items = hasItems ? normalizeQueueItems(metaQueue.items) : undefined
  const rawCount =
    typeof metaQueue.pending === 'number' && Number.isFinite(metaQueue.pending)
      ? metaQueue.pending
      : typeof metaQueue.count === 'number' && Number.isFinite(metaQueue.count)
        ? metaQueue.count
        : items
          ? items.length
          : queueCount(prevQueue)
  const resolvedItems = hasItems ? items : rawCount === 0 ? [] : prevQueue?.items
  const next: SessionQueueInfo = {}
  if (rawCount != null) {
    next.pending = rawCount
    next.count = rawCount
  }
  if (resolvedItems !== undefined) next.items = resolvedItems
  return next
}
function mergeQueuedWithPending(
  incoming: QueuedMessageItem[],
  prev: QueuedMessageItem[],
  pendingQueueIds: string[],
): QueuedMessageItem[] {
  if (!pendingQueueIds.length) return incoming
  const seen = new Set(incoming.map((m) => m.id))
  const pendingSet = new Set(pendingQueueIds)
  const extras = prev.filter((m) => pendingSet.has(m.id) && !seen.has(m.id))
  return extras.length ? [...incoming, ...extras] : incoming
}
function projectQueuePatch(
  view: View,
  metaQueue?: SessionQueueInfo,
): Pick<View, 'queuedMessages'> {
  if (!metaQueue) return { queuedMessages: view.queuedMessages }
  if (Array.isArray(metaQueue.items)) {
    return {
      queuedMessages: mergeQueuedWithPending(
        normalizeQueueItems(metaQueue.items),
        view.queuedMessages,
        view.pendingQueueIds,
      ),
    }
  }
  const count = queueCount(metaQueue)
  if (count === 0) {
    return {
      queuedMessages: mergeQueuedWithPending([], view.queuedMessages, view.pendingQueueIds),
    }
  }
  return { queuedMessages: view.queuedMessages }
}
export function isMeeting(key: string, view?: View) {
  return (
    key.startsWith('web:meeting:') ||
    view?.session?.session_mode === 'meeting' ||
    view?.session?.is_group === true ||
    !!view?.seats.length
  )
}
export function activeNode(node: SessionTreeNode | MeetingSeat) {
  const kind = 'kind' in node ? node.kind : node.seatKind
  return (
    kind !== 'departed' &&
    ['queued', 'started', 'thinking', 'running', 'running_tool', 'speaking', 'tool', 'waiting_ask'].includes(
      node.status ?? '',
    )
  )
}

// Permissions on the history snapshot describe that instant. Don't store inferred
// grants: when a stream settles, the next check must see the current state.
function writable(view: View) {
  const session = view.session
  return !!session && !readOnlyReason(session) && !session.action_permissions?.read_only_reason
}
function cancelable(view: View) {
  const session = view.session
  if (!session) return false
  if (session.archived || session.locked_by_local_nvim || isCheckoutUnavailable(session)) return false
  return !session.action_permissions?.read_only_reason
}
export function isWaitingChildMeeting(view: Pick<View, 'waitingFor' | 'session'>) {
  return view.waitingFor === 'child_meeting' || view.session?.waiting_for === 'child_meeting'
}
function hasActiveNodes(tree: SessionTreeNode[], seats: MeetingSeat[]) {
  return tree.some(activeNode) || seats.some(activeNode)
}
export function liveExecution(view: View) {
  return view.running || hasActiveNodes(view.tree, view.seats)
}
export function canCancel(view: View) {
  if (isWaitingChildMeeting(view)) {
    return cancelable(view) && view.session?.action_permissions?.can_cancel === true
  }
  return writable(view) && (liveExecution(view) || !!view.session?.action_permissions?.can_cancel)
}
export function canAnswerAsk(view: View) {
  return writable(view) && (!!view.ask || !!view.session?.action_permissions?.can_answer_ask)
}
export function canSend(view: View) {
  if (!view.session) return false
  if (view.session.action_permissions?.can_send === false) return false
  if (isWaitingChildMeeting(view)) return false
  return (
    !readOnlyReason(view.session) &&
    (view.network === 'online' ||
      view.network === 'connecting' ||
      (view.network === 'disconnected' && !view.problem))
  )
}

// Module lifetime is one window. Do not persist this in storage shared by tabs.
let windowId: string | undefined
function clientId() {
  return (windowId ??= crypto.randomUUID())
}
function foreground(key: string) {
  return !document.hidden && document.hasFocus() && currentChat() === key
}
function list<T>(value: T[] | undefined) {
  return Array.isArray(value) ? value : []
}
function groupSeats(group?: MeetingGroup) {
  const members = list(group?.members)
  return members.length ? members : list(group?.seats)
}
export function mergeTreeNode(old: SessionTreeNode | undefined, next: SessionTreeNode): SessionTreeNode {
  if (!old) return next
  return {
    ...old,
    ...next,
    ...(next.contextPercent == null && old.contextPercent != null
      ? { contextPercent: old.contextPercent }
      : {}),
    ...(next.sharedContextPercent == null && old.sharedContextPercent != null
      ? { sharedContextPercent: old.sharedContextPercent }
      : {}),
    ...(next.childSaveId == null && old.childSaveId != null
      ? { childSaveId: old.childSaveId }
      : {}),
    ...(next.childSessionKey == null && old.childSessionKey != null
      ? { childSessionKey: old.childSessionKey }
      : {}),
    ...(next.meetingType == null && old.meetingType != null
      ? { meetingType: old.meetingType }
      : {}),
    ...(next.activeSeats === undefined && old.activeSeats !== undefined
      ? { activeSeats: old.activeSeats }
      : {}),
    ...(next.userPresent === undefined && old.userPresent !== undefined
      ? { userPresent: old.userPresent }
      : {}),
  }
}
function replaceTreePreservingContext(prev: SessionTreeNode[], incoming: SessionTreeNode[]) {
  const byId = new Map(prev.map((n) => [n.nodeId, n]))
  return incoming.map((n) => mergeTreeNode(byId.get(n.nodeId), n))
}
function replaceSeatsPreservingContext(prev: MeetingSeat[], incoming: MeetingSeat[]) {
  const byNode = new Map<string, number>()
  const byMember = new Map<string, number>()
  const byRole = new Map<string, number>()
  for (const s of prev) {
    if (s.contextPercent == null) continue
    if (s.nodeId) byNode.set(s.nodeId, s.contextPercent)
    if (s.memberId) byMember.set(s.memberId, s.contextPercent)
    const role = s.role.trim().replace(/^@/, '')
    if (role && !byRole.has(role)) byRole.set(role, s.contextPercent)
  }
  return incoming.map((s) => {
    if (s.contextPercent != null) return s
    const role = s.role.trim().replace(/^@/, '')
    const preserved =
      (s.nodeId ? byNode.get(s.nodeId) : undefined) ??
      (s.memberId ? byMember.get(s.memberId) : undefined) ??
      (role ? byRole.get(role) : undefined)
    return preserved == null ? s : { ...s, contextPercent: preserved }
  })
}
// HTTP pages and WS frames are untyped JSON at runtime. Never retain the wire
// object: only these fields belong to the timeline, even if a producer sends
// additional trace data. Existing cached rows keep their object identity.
function timelineMessage(message: SettledMessage): SettledMessage {
  const { id, cycle, role, content, kind, attachments, speaker, createdAt, diff } = message
  const row: SettledMessage = { id, cycle, role, content, kind, attachments, speaker, createdAt, diff }
  if (Array.isArray(message.children)) row.children = mergeChildren([], message.children)
  if (typeof message.hasTrace === 'boolean') row.hasTrace = message.hasTrace
  if (typeof message.traceToolCount === 'number') row.traceToolCount = message.traceToolCount
  return row
}
function merge(first: TimelineMessage[], second: TimelineMessage[]): TimelineMessage[] {
  const byId = new Map<string, TimelineMessage>()
  for (const m of [...first, ...second])
    if (m && (m.role === 'user' || m.role === 'assistant' || m.kind === 'handoff_boundary')) {
      const old = byId.get(String(m.id))
      byId.set(
        String(m.id),
        old?.children?.length ? { ...m, children: mergeChildren(old.children, m.children || []) } : m,
      )
    }
  const settled: TimelineMessage[] = []
  const optimistic: TimelineMessage[] = []
  for (const m of byId.values()) {
    if (m.optimistic) optimistic.push(m)
    else settled.push(m)
  }
  return [...settled, ...optimistic]
}
function dropMatchingOptimistic(messages: TimelineMessage[], committed: SettledMessage): TimelineMessage[] {
  const target = committed.content.trim()
  let idx = messages.findIndex(
    (m) => m.optimistic && m.role === 'user' && m.content.trim() === target,
  )
  if (idx < 0) idx = messages.findIndex((m) => m.optimistic && m.role === 'user')
  if (idx < 0) return messages
  return [...messages.slice(0, idx), ...messages.slice(idx + 1)]
}
function normalizeInfo(previous: SessionInfo, meta: SessionMeta = {}): SessionInfo {
  // Title/context updates are sparse. Never carry another account's quota or
  // a previous model's display label across a backend switch.
  const old = previous.backend
  const next = meta.backend
  const switched = next && old && (['kind', 'provider', 'service'] as const).some(
    (key) => next[key] != null && old[key] != null && next[key] !== old[key],
  )
  const modelChanged = next?.model != null && old?.model != null && next.model !== old.model
  const accountChanged = next?.account != null && old?.account != null && next.account !== old.account
  const usage = switched || modelChanged || accountChanged ? undefined : previous.usage
  return {
    backend: next && !switched
      ? { ...old, ...(modelChanged ? { modelLabel: undefined } : {}), ...next }
      : next ?? old,
    usage: meta.usage && meta.usage.kind === usage?.kind ? { ...usage, ...meta.usage } : meta.usage ?? usage,
    title: meta.title || previous.title,
    roleId: meta.roleId || meta.role_id || meta.role || meta.default_role || previous.roleId,
    saveId: meta.saveId || meta.leaf_save_id || previous.saveId,
    context: meta.context ?? previous.context,
    meetingContext: meta.meetingContext !== undefined ? meta.meetingContext : previous.meetingContext,
    queue: normalizeQueue(meta.queue, previous.queue),
    cacheTtl: meta.cacheTtl ?? meta.cache_ttl ?? previous.cacheTtl,
    loopActive: meta.loopActive ?? meta.loop_active ?? previous.loopActive,
  }
}

// Replace the authoritative tail rather than appending a second copy. A rewind can
// shorten that tail; keeping the whole cache would resurrect discarded turns.
function hydrateHistory(
  view: View,
  incoming: SettledMessage[],
  hasEarlier?: boolean,
  oldestCycle?: number | null,
): Pick<View, 'messages' | 'before'> {
  const previous = new Map(view.messages.filter((m) => m.children?.length).map((m) => [m.id, m.children]))
  const settledPrev = view.messages.filter((m) => !m.optimistic)
  const settledPrevIds = new Set(settledPrev.map((m) => String(m.id)))
  const pendingOptimistic = view.messages.filter((m) => m.optimistic)
  const page = merge(
    [],
    list(incoming).map((raw) => {
      const row = timelineMessage(raw)
      row.children ??= previous.get(row.id)
      return row
    }),
  )
  const remainingOptimistic = pendingOptimistic.filter((opt) => {
    const target = opt.content.trim()
    return !page.some(
      (m) => m.role === 'user' && !settledPrevIds.has(String(m.id)) && m.content.trim() === target,
    )
  })
  if (!page.length) {
    // A live-only update has no authority over paginated disk history.
    if (oldestCycle === undefined) return { messages: view.messages, before: view.before }
    return { messages: remainingOptimistic, before: undefined }
  }
  const first = page[0]
  const overlap = settledPrev.findIndex((m) => m.id === first.id)
  const start = oldestCycle ?? first.cycle
  const prefix = overlap >= 0 ? settledPrev.slice(0, overlap) : settledPrev.filter((m) => m.cycle < start)
  const before =
    prefix.length || (overlap === 0 && view.before == null)
      ? view.before
      : hasEarlier === undefined
        ? view.before
        : hasEarlier
          ? start
          : undefined
  return { messages: merge(merge(prefix, page), remainingOptimistic), before }
}
function normalizeAsk(ask?: WorkerAsk | ChatAsk): ChatAsk | undefined {
  if (!ask) return undefined
  if ('params' in ask) return { ...ask.params, requestId: ask.request_id, runSeq: ask.run_seq }
  return ask
}
function childUpdate(view: View, update: ChildActivity): Partial<View> {
  let index = view.messages.length - 1
  while (index >= 0) {
    const m = view.messages[index]
    if (m.role === 'assistant' && (m.children?.some((c) => c.id === update.id) || update.cycle === m.cycle))
      break
    index--
  }
  if (index < 0) return { children: mergeChildren(view.children, [update]) }
  const messages = view.messages.slice()
  const row = messages[index]
  messages[index] = { ...row, children: mergeChildren(row.children || [], [update]) }
  return { messages }
}
export function projectEvent(view: View, e: ChatEvent): Partial<View> {
  switch (e.type) {
    case 'session.hydrated': {
      const extraMeetingCtx = (e as { meetingContext?: SessionInfo['meetingContext'] }).meetingContext
      const hydratedMeta =
        extraMeetingCtx !== undefined && e.meta?.meetingContext === undefined
          ? { ...e.meta, meetingContext: extraMeetingCtx }
          : e.meta
      const info = normalizeInfo(view.info, hydratedMeta)
      const stateExec = e.executionState
        ? executing(e.executionState)
        : e.meta?.execution_state
          ? executing(e.meta.execution_state)
          : undefined
      const nextTree = e.tree ? replaceTreePreservingContext(view.tree, e.tree) : view.tree
      const nextSeats = e.group ? replaceSeatsPreservingContext(view.seats, mergeSeats([], groupSeats(e.group))) : view.seats
      const activeTreeOrSeat = hasActiveNodes(nextTree, nextSeats)
      const running =
        stateExec === false
          ? activeTreeOrSeat
          : (e.loopActive ?? stateExec ?? info.loopActive ?? view.running) || activeTreeOrSeat
      const rawWaitingFor = resolveHydratedWaitingFor(e)
      const hydratedWaitingFor =
        rawWaitingFor !== undefined
          ? rawWaitingFor
          : stateExec === false
            ? null
            : view.waitingFor
      const hydratedCallerState = resolveCallerState(view.session?.external_ref, e.meta)
      return {
        ...hydrateHistory(view, e.messages, e.hasEarlier, e.oldestCycle),
        ...projectQueuePatch(view, e.meta?.queue),
        tree: nextTree,
        seats: nextSeats,
        children: e.children
          ? mergeChildren([], list(e.children))
          : running
            ? view.children
            : [],
        running,
        waitingFor: hydratedWaitingFor ?? null,
        ...(hydratedCallerState ? { callerState: hydratedCallerState } : {}),
        info: { ...info, loopActive: running },
        stream: running ? e.activeStream?.text || '' : '',
        tools: running ? list(e.liveTools) : [],
        ask: normalizeAsk(e.pendingAsk),
      }
    }
    case 'group.wave_status': {
      const nextSeats = mergeSeats(view.seats, [
        ...groupSeats(e.group),
        ...groupSeats(e),
        ...(e.seat ? [e.seat] : []),
      ])
      const explicitRunning =
        typeof e.running === 'boolean'
          ? e.running
          : typeof e.group?.running === 'boolean'
            ? e.group.running
            : undefined
      const hadActiveSeat = hasActiveNodes(view.tree, view.seats)
      const activeTreeOrSeat = hasActiveNodes(view.tree, nextSeats)
      const nextRunning =
        explicitRunning !== undefined
          ? explicitRunning || activeTreeOrSeat
          : activeTreeOrSeat ||
            (hadActiveSeat
              ? view.tools.length > 0 || !!view.stream || executing(view.session?.execution_state)
              : view.running)
      return { seats: nextSeats, running: nextRunning }
    }
    case 'subagent.activity':
    case 'session.mode_transition': {
      const activity = normalizeChild({ ...e, ...(e.activity ?? e.child) })
      const patch = activity ? childUpdate(view, activity) : {}
      if (e.type === 'session.mode_transition') {
        const mode =
          e.direction === 'enter_meeting' ? 'meeting' : e.direction === 'return_chat' ? 'chat' : e.mode
        const nextSaveId =
          mode === 'meeting'
            ? (e.meetingSaveId || undefined)
            : mode === 'chat'
              ? (e.sourceSaveId || undefined)
              : undefined
        if (view.session && (mode === 'meeting' || mode === 'chat')) {
          patch.session = {
            ...view.session,
            session_mode: mode,
            is_group: mode === 'meeting',
            ...(nextSaveId ? { leaf_save_id: nextSaveId } : {}),
          }
        }
        if (nextSaveId) {
          patch.info = { ...view.info, saveId: nextSaveId }
        }
        if (mode === 'chat') {
          patch.seats = []
          patch.tree = view.tree.filter((n) => n.kind === 'subagent' || n.kind === 'meeting')
        }
      }
      return patch
    }
    case 'activity.tool_upsert': {
      const tools = list(e.tools)
      return { running: tools.length > 0 ? true : view.running, tools, stream: '' }
    }
    case 'activity.cleared': {
      const now = Date.now()
      const settle = (child: ChildActivity) =>
        activeChild(child.status)
          ? { ...child, status: 'completed', elapsedMs: Math.max(child.elapsedMs ?? 0, now - (child.startedAt ?? now)) }
          : child
      const hasActiveInMessages = view.messages.some((m) => m.children?.some((c) => activeChild(c.status)))
      const keepRunning = hasActiveNodes(view.tree, view.seats)
      return {
        running: keepRunning,
        tools: [],
        stream: '',
        ask: undefined,
        children: view.children.map(settle),
        ...(hasActiveInMessages
          ? {
              messages: view.messages.map((m) =>
                m.children?.some((c) => activeChild(c.status))
                  ? { ...m, children: m.children.map(settle) }
                  : m,
              ),
            }
          : {}),
      }
    }
    case 'message.committed': {
      const message = timelineMessage(e.message)
      // Match post-refresh clean timeline: settle/clear live subagent cards on assistant commit
      // instead of attaching them below the final reply bubble.
      const remainingChildren =
        message.role === 'assistant'
          ? view.children.filter((child) => child.cycle != null && child.cycle !== message.cycle)
          : view.children
      const baseMessages =
        message.role === 'user' ? dropMatchingOptimistic(view.messages, message) : view.messages
      const remainingQueue =
        message.role === 'user' && view.queuedMessages.some((q) => q.id === message.id)
          ? view.queuedMessages.filter((q) => q.id !== message.id)
          : view.queuedMessages
      return {
        children: remainingChildren,
        messages: merge(baseMessages, [message]),
        ...(remainingQueue !== view.queuedMessages ? { queuedMessages: remainingQueue } : {}),
        stream: '',
        running: e.message.role === 'user' || view.running,
      }
    }
    case 'session.meta_updated': {
      const nextCallerState = resolveCallerState(view.session?.external_ref, {
        callerState: e.callerState ?? e.meta.callerState,
        caller_state: e.caller_state ?? e.meta.caller_state,
        externalRef: e.externalRef ?? e.meta.externalRef,
        external_ref: e.external_ref ?? e.meta.external_ref,
      })
      const nextWaitingFor =
        e.meta.waiting_for !== undefined
          ? e.meta.waiting_for
          : e.meta.waitingFor !== undefined
            ? e.meta.waitingFor
            : view.waitingFor
      const activeTreeOrSeat = hasActiveNodes(view.tree, view.seats)
      const baseRunning =
        e.meta.loopActive ??
        e.meta.loop_active ??
        (e.meta.execution_state ? executing(e.meta.execution_state) : view.running)
      return {
        ...projectQueuePatch(view, e.meta.queue),
        info: normalizeInfo(view.info, e.meta),
        waitingFor: nextWaitingFor ?? null,
        ...(nextCallerState ? { callerState: nextCallerState } : {}),
        running: baseRunning || activeTreeOrSeat,
      }
    }
    case 'session.runtime_changed': {
      const activeTreeOrSeat = hasActiveNodes(view.tree, view.seats)
      const nextWaitingFor =
        e.waiting_for !== undefined
          ? e.waiting_for
          : e.execution_state && !executing(e.execution_state)
            ? null
            : view.waitingFor
      return {
        waitingFor: nextWaitingFor ?? null,
        ...(e.execution_state ? { running: executing(e.execution_state) || activeTreeOrSeat } : {}),
      }
    }
    case 'stream.delta':
      return e.kind === 'reasoning'
        ? { running: true }
        : e.kind === 'reset'
          ? { stream: '' }
          : { stream: view.stream + e.delta, running: true }
    case 'interaction.ask_opened':
      return { ask: normalizeAsk(e.ask), running: true }
    case 'interaction.ask_closed':
      return view.ask && askKey(view.ask.requestId) === askKey(e.requestId) ? { ask: undefined } : {}
    default:
      return {}
  }
}
type Reply = {
  type: 'ack' | 'completion.result' | 'slash.result' | 'error'
  reqId?: string
  sessionKey?: string
  result?: { ok?: boolean; error?: string; queue?: SessionQueueInfo } & Partial<WorktreeBusy>
  error?: string
  ok?: boolean
} & Partial<WorktreeBusy>
// A passive history socket can be online while the first send still has to
// start the WorktreeHost (~45s). Allow time for startup and the acknowledgement.
const hostWakeTimeoutMs = 75_000
interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: number
}
export class SessionChannel {
  readonly state = createStore<View>(() => ({ ...initial }))
  readonly url: string
  private _draft = ''
  private draftListeners = new Set<(draft: string, force?: boolean) => void>()
  get draft(): string {
    return this._draft
  }
  set draft(value: string) {
    if (this._draft === value) return
    this._draft = value
    scheduleChatDraftSave(this.key, value)
  }
  onDraftChange(listener: (draft: string, force?: boolean) => void) {
    this.draftListeners.add(listener)
    return () => {
      this.draftListeners.delete(listener)
    }
  }
  private syncDraft(value: string, force = false) {
    this.draft = value
    for (const listener of this.draftListeners) listener(value, force)
  }
  replaceDraft(value: string) {
    this.syncDraft(value, true)
  }
  scrollAnchor?: ChatScrollAnchor
  private readonly bottomListeners = new Set<() => void>()
  onScrollToBottom(listener: () => void) {
    this.bottomListeners.add(listener)
    return () => { this.bottomListeners.delete(listener) }
  }
  scrollToBottom = () => {
    this.scrollAnchor = { atBottom: true, scrollRatio: 1 }
    for (const listener of this.bottomListeners) listener()
  }
  private refreshTimer?: number
  private stopForeground?: () => void
  private lastResume = -Infinity
  private lastActivity = 0
  private hydratedSeq: number | null = null
  private hydratedIdle = false
  private socket?: WebSocket
  private controller?: AbortController
  private retry?: number
  private failures = 0
  private focused = false
  private unobserve?: () => void
  private stopSettlement?: () => void
  private pending = new Map<string, Pending>()
  private calls = new Map<string, Promise<unknown>>()
  private actions: ReturnType<typeof clientActions>
  constructor(
    readonly key: string,
    base: string,
  ) {
    this.url = base + '/sessions/' + enc(key)
    this._draft = loadChatDraft(key)
    this.actions = clientActions(
      key,
      (preview) => {
        openChatTab(key)
        this.state.setState({ preview })
      },
      (args) =>
        new Promise((resolve, reject) => {
          if (this.state.getState().form) return reject(Error('form_busy'))
          this.state.setState({ form: { args, resolve, reject } })
        }),
    )
  }
  report = (error: unknown) => {
    if (error instanceof RequestError && error.busy) {
      this.handleBusy(error.busy)
      return
    }
    this.state.setState({ problem: error instanceof Error ? error.message : String(error) })
  }
  private handleBusy(busy: WorktreeBusy) {
    const session = this.state.getState().session
    if (!session || (busy.checkout && session.checkout !== busy.checkout)) return
    const primary: CheckoutOccupancy = {
      session_key: busy.occupying_session_key,
      title: busy.occupying_title ?? null,
      origin_kind: busy.occupying_origin_kind ?? 'manual',
      execution_state: ['waiting_ask', 'waiting_input'].includes(busy.status ?? '')
        ? 'waiting_ask'
        : 'running',
    }
    this.state.setState({
      occupancy: primary,
      occupyingSessions: mergeOverviewOccupyingSessions(primary, busy.occupying_sessions),
    })
    refreshOverview()
  }
  private runtime = (update: SessionRuntime | SupervisorOverview) => {
    const { session, occupancy, occupyingSessions, hostState, network } = this.state.getState()
    if (!session) return
    if ('fleet' in update) {
      const tree = update.fleet
        .find((p) => p.project_id === session.project_id)
        ?.checkouts.find((c) => c.path === session.checkout)
      if (tree) {
        const nextList = mergeOverviewOccupyingSessions(tree.occupancy, tree.occupying_sessions)
        const listChanged =
          nextList.length !== occupyingSessions.length ||
          nextList.some((item, i) => !sameOccupancy(item, occupyingSessions[i]))
        if (hostState !== tree.host_state || occupancy !== tree.occupancy || listChanged)
          this.state.setState({
            hostState: tree.host_state,
            occupancy: tree.occupancy,
            occupyingSessions: nextList,
          })
      }
      return
    }
    if (update.project_id !== session.project_id || update.checkout !== session.checkout) return
    const patch: Partial<View> = {
      occupancy: nextOccupancy(occupancy, update),
      occupyingSessions: nextOccupyingSessions(occupyingSessions, update),
      hostState: update.host_state ?? hostState,
    }
    if (update.session_key === this.key) {
      const nextWaitingFor =
        update.waiting_for !== undefined
          ? update.waiting_for
          : update.execution_state && !executing(update.execution_state)
            ? null
            : session.waiting_for
      patch.waitingFor = nextWaitingFor ?? null
      patch.session = {
        ...session,
        execution_state: update.execution_state ?? session.execution_state,
        waiting_for: nextWaitingFor,
        action_permissions: update.action_permissions ?? session.action_permissions,
        locked_by_local_nvim: update.locked_by_local_nvim ?? session.locked_by_local_nvim,
        ...(typeof update.user_present === 'boolean' ? { user_present: update.user_present } : {}),
        ...(typeof update.auto_initiated === 'boolean' ? { auto_initiated: update.auto_initiated } : {}),
      }
      patch.running =
        executing(patch.session.execution_state) ||
        hasActiveNodes(this.state.getState().tree, this.state.getState().seats)
    }
    this.state.setState(patch)
    if (update.session_key !== this.key) return
    const unlocked = session.locked_by_local_nvim && update.locked_by_local_nvim === false
    const resumed =
      network === 'disconnected' &&
      executing(update.execution_state) &&
      !session.archived &&
      !patch.session?.locked_by_local_nvim &&
      !isCheckoutUnavailable(patch.session)
    if (unlocked || resumed) void this.connect()
  }
  syncFocus = (event?: Event) => {
    const focused = event?.type !== 'blur' && foreground(this.key)
    if (this.focused === focused) return
    this.focused = focused
    if (this.socket?.readyState === WebSocket.OPEN)
      this.send({ op: 'session.focus', focused, clientId: clientId() })
  }
  private disconnect() {
    this.controller?.abort()
    window.clearTimeout(this.retry)
    if (this.socket) {
      if (this.socket.readyState === WebSocket.OPEN) this.send({ op: 'session.unsubscribe' })
      this.socket.onclose = null
      this.socket.onmessage = null
      this.socket.close()
      this.socket = undefined
    }
    for (const p of this.pending.values()) {
      clearTimeout(p.timer)
      p.reject(Error(tr('sessions.disconnectedCheckSessionAndRetry')))
    }
    this.pending.clear()
    this.hydratedSeq = null
    this.hydratedIdle = false
  }
  private resume = (now: number, hiddenMs: number) => {
    const { session, sending, refreshing, network } = this.state.getState()
    if (
      !session ||
      session.archived ||
      session.locked_by_local_nvim ||
      isCheckoutUnavailable(session) ||
      sending ||
      refreshing
    )
      return
    if (now - this.lastResume < resumeCooldownMs) return
    const { paneLayout, projectDirectoryOpen } = useStore.getState()
    const visible = useChatLayout.getState().visible === this.key ||
      (!projectDirectoryOpen && allLeaves(paneLayout).some((pane) => chatKey(pane.activeTab) === this.key))
    if (!visible) return
    // Don't interrupt a fresh ticket or handshake. A suspended handshake can
    // itself be stale, so allow recovery after a long background interval.
    const stale = hiddenMs >= staleAfterHiddenMs || now - this.lastActivity >= idleTransportMs
    if (!stale && (network === 'loading' || network === 'connecting' || this.socket?.readyState === WebSocket.OPEN)) return
    this.lastResume = now
    void this.refresh()
  }
  private finishRefresh() {
    window.clearTimeout(this.refreshTimer)
    if (this.state.getState().refreshing) this.state.setState({ refreshing: false })
  }
  async refresh() {
    const { refreshing, sending } = this.state.getState()
    if (refreshing || sending) return
    this.failures = 0
    this.state.setState({ refreshing: true })
    // A stale transport may never deliver hydration. Allow another manual
    // attempt without replaying messages or waking a passive history host.
    this.refreshTimer = window.setTimeout(() => this.finishRefresh(), 30_000)
    await this.connect()
    if (this.state.getState().network === 'disconnected') this.finishRefresh()
  }
  dispose() {
    this.childPreview?.close()
    this.stopForeground?.()
    this.stopForeground = undefined
    this.finishRefresh()
    this.unobserve?.()
    this.stopSettlement?.()
    window.removeEventListener('focus', this.syncFocus)
    window.removeEventListener('blur', this.syncFocus)
    document.removeEventListener('visibilitychange', this.syncFocus)
    this.state.setState({ network: 'disconnected' })
    this.disconnect()
    this.state.getState().concurrentSend?.resolve(false)
    this.state.getState().form?.reject(Error('web_client_disconnected'))
    this.calls.clear()
  }
  connect = async (execute = false) => {
    this.disconnect()
    this.lastActivity = Date.now()
    this.stopForeground ??= observeForeground(this.resume)
    this.unobserve ??= observeRuntime(this.runtime)
    this.stopSettlement ??= useSettled.subscribe((ids) => {
      const ask = this.state.getState().ask
      if (ask && ids.has(askKey(ask.requestId))) this.state.setState({ ask: undefined })
    })
    window.addEventListener('focus', this.syncFocus)
    window.addEventListener('blur', this.syncFocus)
    document.addEventListener('visibilitychange', this.syncFocus)
    const controller = (this.controller = new AbortController()),
      { signal } = controller
    this.state.setState({ network: 'loading', problem: undefined })
    try {
      const data = await request<SessionHistory>(this.url, { signal })
      if (signal.aborted) return
      const s = data.session
      setSessionTitle(this.key, sessionTitle(s))
      summarize(this.key, s, foreground(this.key))
      const historyOnly = s.archived || s.locked_by_local_nvim || isCheckoutUnavailable(s)
      this.state.setState((view) => ({
        session: s,
        info: normalizeInfo(
          view.info,
          data.meetingContext !== undefined ? { ...s, meetingContext: data.meetingContext } : s,
        ),
        ...hydrateHistory(view, data.messages, data.has_more, data.oldest_cycle ?? null),
        tree: data.tree ? replaceTreePreservingContext(view.tree, data.tree) : view.tree,
        seats: data.group ? replaceSeatsPreservingContext(view.seats, mergeSeats([], groupSeats(data.group))) : view.seats,
        children: data.children ? mergeChildren([], data.children) : executing(s.execution_state) ? view.children : [],
        network: historyOnly ? 'disconnected' : 'connecting',
        tools: [],
        stream: '',
        running: executing(s.execution_state),
        waitingFor: s.waiting_for ?? null,
        callerState: resolveCallerState(s.external_ref) ?? null,
      }))
      const overview = currentOverview()
      if (overview) this.runtime(overview)
      if (historyOnly) return
      const { ticket } = await post<{ ticket: string }>(
        this.url + '/ticket',
        { origin: location.origin, wake_if_needed: execute },
        signal,
      )
      if (signal.aborted) return
      if (!ticket) throw Error(tr('sessions.missingSessionTicket'))
      const url = new URL(this.url + '/ws', location.origin)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      url.searchParams.set('ticket', ticket)
      const socket = (this.socket = new WebSocket(url))
      socket.onopen = () => {
        if (signal.aborted) return
        this.lastActivity = Date.now()
        this.focused = foreground(this.key)
        const scope = { clientId: clientId(), focused: this.focused }
        this.send({ op: 'session.subscribe', ...scope })
        this.send({
          op: 'client_tool.register',
          ...scope,
          tools: [
            ...this.actions.names,
            'media_viewer',
            'interactive_form',
            'zennotes_pane',
            'zenbundle_host',
          ],
        })
        this.state.setState({ network: 'online' })
        refreshOverviewOnConnect()
      }
      socket.onmessage = (event) => {
        if (signal.aborted) return
        this.lastActivity = Date.now()
        try {
          this.receive(JSON.parse(event.data))
        } catch (e) {
          this.report(e)
        }
      }
      socket.onclose = (event) => {
        if (signal.aborted) return
        this.finishRefresh()
        this.disconnect()
        // A service restart can close cleanly. Other clean closes (idle
        // reclamation) stay passive until a send or matching active SSE.
        this.state.setState({
          network: 'disconnected',
          problem: event.wasClean ? undefined : event.reason || tr('sessions.disconnected'),
        })
        if ((event.code === 1012 || !event.wasClean) && this.failures < 4)
          this.retry = window.setTimeout(this.connect, 1000 * 2 ** this.failures++)
      }
    } catch (e) {
      if (!signal.aborted) {
        this.state.setState({ network: 'disconnected' })
        this.report(e)
      }
    }
  }
  private send(cmd: SessionCommand, reqId?: string) {
    if (this.socket?.readyState !== WebSocket.OPEN) throw Error(tr('sessions.sessionOffline'))
    this.socket.send(JSON.stringify({ ...cmd, sessionKey: this.key, reqId }))
  }
  private childPreview?: { nodeId: string; push(frame: ChildPreviewFrame): void; close(): void }
  observeChild(node: SessionTreeNode, push: (frame: ChildPreviewFrame) => void, fail: (error: Error) => void, replaced: () => void) {
    this.childPreview?.close()
    const subscription = {
      nodeId: node.nodeId, push,
      close: () => { stop(); replaced() },
    }
    this.childPreview = subscription
    const stop = () => {
      if (this.childPreview !== subscription) return
      this.childPreview = undefined
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.send({op:'child.preview.unsubscribe', targetNodeId:node.nodeId}, crypto.randomUUID())
      }
    }
    void this.rpc({op:'child.preview.subscribe',targetNodeId:node.nodeId,childSaveId:node.childSaveId || undefined}).catch(error => {
      if (this.childPreview !== subscription) return
      stop()
      fail(error)
    })
    return stop
  }
  cancel(mode: 'hard' | 'soft' = 'hard', target?: SessionTreeNode) {
    return this.rpc({ op: 'chat.cancel', mode, targetNodeId:target?.nodeId, targetSaveId:target?.childSaveId || undefined })
  }
  rpc<T = unknown>(cmd: ChatAction): Promise<T> {
    const view = this.state.getState()
    if (cmd.op === 'chat.send' && cmd.delivery === 'interrupt' && !canCancel(view))
      return Promise.reject(Error(tr('sessions.cannotInterruptThisSession')))
    if (cmd.op === 'chat.send' || cmd.op === 'slash.execute') {
      if (!canSend(view)) return Promise.reject(Error(tr('sessions.cannotSendToThisSession')))
      if (
        blockingOccupant(this.key, viewOccupancies(view), view.session) &&
        !(cmd.op === 'chat.send' && cmd.allowConcurrent)
      )
        return Promise.reject(Error(tr('sessions.worktreeStatusChangedSubmitAgain')))
    }
    if (
      (cmd.op === 'chat.cancel' && !canCancel(view)) ||
      (cmd.op === 'chat.queue_remove' && !canSend(view)) ||
      (cmd.op === 'interaction.ask_reply' && !canAnswerAsk(view))
    )
      return Promise.reject(Error(tr('sessions.notPermittedInThisSession')))
    const id = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      this.send(cmd, id)
      // Signal dispatch, not preparation or the potentially much later ACK.
      if (cmd.op === 'chat.send') this.state.setState({ sentMessageId: cmd.messageId })
      const timer = window.setTimeout(() => {
        this.pending.delete(id)
        reject(Error(tr('sessions.requestTimedOutCheckSessionFirst')))
      }, cmd.op === 'chat.send' ? hostWakeTimeoutMs : 15_000)
      this.pending.set(id, {
        resolve: (value) => {
          if (cmd.op === 'interaction.ask_reply') this.settle(cmd.requestId)
          resolve(value as T)
        },
        reject,
        timer,
      })
    })
  }
  private settle(requestId: string) {
    workspaceNotice({ type: 'approval_settled', request_id: requestId, session_key: this.key })
  }
  private invoke(call: ClientCall) {
    let task = this.calls.get(call.callId)
    if (task) return
    task = Promise.resolve().then(() => this.actions.execute(call))
    this.calls.set(call.callId, task)
    const done = (ok: boolean, value: unknown) => {
      if (this.socket?.readyState === WebSocket.OPEN)
        this.send({
          op: 'client_tool.result',
          ok,
          callId: call.callId,
          ...(ok ? { result: value } : { error: String(value) }),
        })
      if (this.calls.size > 512) this.calls.delete(this.calls.keys().next().value!)
    }
    task.then(
      (v) => done(true, v),
      (e) => done(false, e),
    )
  }
  receive(frame: ChatEvent | Reply | TreeDelta | ChildPreviewFrame | SessionCrossCheckoutDerived) {
    if (isSessionCrossCheckoutDerived(frame)) {
      if (frame.source_session_key === this.key || frame.target_session_key === this.key) {
        handleCrossCheckoutDerived(frame, refreshOverview)
      }
      return
    }
    if (frame.sessionKey && frame.sessionKey !== this.key) return
    if (frame.type === 'session.tree_delta') {
      if (frame.sessionKey !== this.key || !Array.isArray(frame.nodes)) return
      let becomeRunning = false
      this.state.setState(s => {
        const nodes = new Map(s.tree.map(n => [n.nodeId, n]))
        for (const n of frame.nodes) nodes.set(n.nodeId, mergeTreeNode(nodes.get(n.nodeId), n))
        for (const id of frame.removedNodeIds ?? []) nodes.delete(id)
        const nextTree = [...nodes.values()]
        const active = hasActiveNodes(nextTree, s.seats)
        becomeRunning = active
        return active ? { tree: nextTree, running: true } : { tree: nextTree }
      })
      if (becomeRunning && useSummaries.getState()[this.key]?.execution_state !== 'waiting_ask') {
        const pid = this.state.getState().session?.project_id
        summarize(this.key, { execution_state: 'running', ...(pid ? { project_id: pid } : {}) })
      }
      return
    }
    if (frame.type === 'child.preview.hydrated' || frame.type === 'child.preview.delta') {
      if (frame.sessionKey === this.key && frame.clientId === clientId() && this.childPreview?.nodeId === frame.targetNodeId) this.childPreview.push(frame)
      return
    }
    if (
      frame.type === 'ack' ||
      frame.type === 'completion.result' ||
      frame.type === 'slash.result' ||
      frame.type === 'error'
    ) {
      const p = frame.reqId && this.pending.get(frame.reqId)
      const error = frame.error || frame.result?.error
      const busy = frame.result?.occupying_session_key ? frame.result : frame
      const failure =
        error === 'worktree_busy' && busy.occupying_session_key
          ? new RequestError(409, error, busy.occupying_title ?? undefined, undefined, {
              ...busy,
              occupying_session_key: busy.occupying_session_key,
            })
          : Error(error || tr('sessions.failed'))
      if (p) {
        clearTimeout(p.timer)
        this.pending.delete(frame.reqId!)
        if (frame.type === 'error' || error || frame.ok === false || frame.result?.ok === false) p.reject(failure)
        else p.resolve(frame.result ?? frame)
      } else if (error) this.report(failure)
      return
    }
    if (frame.sessionKey !== this.key) return
    if (frame.type === 'session.runtime_changed') {
      const curState = this.state.getState()
      const session = curState.session
      const keepActive =
        frame.execution_state === 'idle' && hasActiveNodes(curState.tree, curState.seats)
      summarize(
        this.key,
        {
          ...(session?.project_id ? { ...frame, project_id: session.project_id } : frame),
          ...(keepActive ? { execution_state: 'running' as const } : {}),
        },
        this.focused,
      )
      if (session) this.runtime({ ...session, ...frame, session_key: this.key })
      return
    }
    if (!('seq' in frame)) return
    if (frame.type === 'client_tool.invoke') {
      if (frame.targetClientId === clientId()) this.invoke(frame.call)
      return
    }
    if (frame.type === 'session.hydrated') {
      this.hydratedSeq = typeof frame.seq === 'number' && Number.isFinite(frame.seq) ? frame.seq : null
      const stateExec = frame.executionState ?? frame.meta?.execution_state ?? this.state.getState().session?.execution_state
      this.hydratedIdle = stateExec === 'idle'
      this.finishRefresh()
      this.failures = 0
      for (const call of list(frame.pendingClientTools))
        if (call.targetClientId === clientId()) this.invoke(call)
    } else if (
      this.hydratedSeq !== null &&
      typeof frame.seq === 'number' &&
      frame.seq <= this.hydratedSeq &&
      (this.state.getState().session?.execution_state === 'idle' ||
        (this.hydratedIdle && !this.state.getState().running)) &&
      (frame.type === 'stream.delta' ||
        frame.type === 'activity.tool_upsert' ||
        frame.type === 'subagent.activity')
    ) {
      return
    }
    if (frame.type === 'session.meta_updated' || frame.type === 'session.hydrated') {
      const hydratedReadOnly =
        frame.type === 'session.hydrated' ? resolveHydratedReadOnly(frame) : undefined
      const meta = frame.type === 'session.hydrated' ? {
        ...frame.meta,
        ...(frame.executionState ? { execution_state: frame.executionState } : {}),
        ...(typeof frame.user_present === 'boolean' ? { user_present: frame.user_present } : {}),
        ...(typeof frame.auto_initiated === 'boolean' ? { auto_initiated: frame.auto_initiated } : {}),
        meeting_icon: frame.group?.meetingIcon ?? frame.meta?.meeting_icon,
        meeting_type: frame.group?.meetingType ?? frame.meta?.meeting_type,
        handoff_generation: frame.handoffGeneration ?? frame.meta?.handoff_generation,
      } : {
        ...frame.meta,
        ...(frame.callerState !== undefined ? { callerState: frame.callerState } : {}),
        ...(frame.caller_state !== undefined ? { caller_state: frame.caller_state } : {}),
        ...(frame.externalRef !== undefined ? { externalRef: frame.externalRef } : {}),
        ...(frame.external_ref !== undefined ? { external_ref: frame.external_ref } : {}),
      }
      const nextWaitingFor =
        frame.type === 'session.hydrated'
          ? resolveHydratedWaitingFor(frame)
          : meta?.waiting_for !== undefined
            ? meta.waiting_for
            : meta?.waitingFor
      const session = this.state.getState().session
      const nextActionPermissions =
        frame.type === 'session.hydrated'
          ? resolveHydratedActionPermissions(frame, session?.action_permissions)
          : meta?.action_permissions
      const effectiveReadOnlyReason = hydratedReadOnly?.readOnlyReason
      const normalizedMeta = meta
        ? {
            ...meta,
            ...(nextWaitingFor !== undefined ? { waiting_for: nextWaitingFor } : {}),
            ...(nextActionPermissions !== undefined ? { action_permissions: nextActionPermissions } : {}),
            ...(hydratedReadOnly?.readOnly !== undefined ? { read_only: hydratedReadOnly.readOnly } : {}),
            ...(effectiveReadOnlyReason !== undefined ? { read_only_reason: effectiveReadOnlyReason } : {}),
          }
        : meta
      if (normalizedMeta) summarize(this.key, normalizedMeta, this.focused)
      if (session && normalizedMeta) {
        const nextCallerState = resolveCallerState(session.external_ref, normalizedMeta)
        const nextExternalRef = mergeExternalRef(
          session.external_ref,
          normalizedMeta.external_ref ?? normalizedMeta.externalRef,
          nextCallerState,
        )
        const resolvedWaitingFor =
          nextWaitingFor !== undefined
            ? nextWaitingFor
            : normalizedMeta.execution_state && !executing(normalizedMeta.execution_state)
              ? null
              : session.waiting_for
        this.state.setState({
          waitingFor: resolvedWaitingFor ?? null,
          ...(nextCallerState ? { callerState: nextCallerState } : {}),
          session: {
            ...session,
            session_mode: normalizedMeta.session_mode ?? session.session_mode,
            archived:
              normalizedMeta.archived !== undefined
                ? normalizedMeta.archived
                : effectiveReadOnlyReason === 'session_archived'
                  ? true
                  : session.archived,
            is_group: normalizedMeta.is_group ?? session.is_group,
            execution_state: normalizedMeta.execution_state ?? session.execution_state,
            waiting_for: resolvedWaitingFor,
            origin: normalizedMeta.origin ?? session.origin,
            external_ref: nextExternalRef ?? session.external_ref,
            action_permissions: nextActionPermissions ?? session.action_permissions,
            read_only:
              hydratedReadOnly?.readOnly !== undefined ? hydratedReadOnly.readOnly : session.read_only,
            read_only_reason:
              effectiveReadOnlyReason !== undefined
                ? effectiveReadOnlyReason
                : nextActionPermissions?.read_only_reason !== undefined
                  ? nextActionPermissions.read_only_reason
                  : session.read_only_reason,
            locked_by_local_nvim:
              normalizedMeta.locked_by_local_nvim !== undefined
                ? normalizedMeta.locked_by_local_nvim
                : effectiveReadOnlyReason === 'session_locked_by_local_nvim'
                  ? true
                  : session.locked_by_local_nvim,
            checkout: normalizedMeta.checkout ?? session.checkout,
            checkout_branch:
              normalizedMeta.checkout_branch !== undefined ? normalizedMeta.checkout_branch : session.checkout_branch,
            checkout_available:
              frame.type === 'session.hydrated' && effectiveReadOnlyReason === 'checkout_unavailable'
                ? false
                : normalizedMeta.checkout_available !== undefined
                  ? normalizedMeta.checkout_available
                  : session.checkout_available,
            checkout_label:
              normalizedMeta.checkout_label !== undefined ? normalizedMeta.checkout_label : session.checkout_label,
            is_primary_checkout:
              normalizedMeta.is_primary_checkout !== undefined
                ? normalizedMeta.is_primary_checkout
                : session.is_primary_checkout,
            user_present:
              typeof normalizedMeta.user_present === 'boolean'
                ? normalizedMeta.user_present
                : session.user_present,
            auto_initiated:
              typeof normalizedMeta.auto_initiated === 'boolean'
                ? normalizedMeta.auto_initiated
                : session.auto_initiated,
          },
        })
      }
      const channel = session?.origin_kind === 'channel'
      // A raw worker title must not override the gateway's bot/topic label.
      const title = meta?.display_title || (channel ? session && sessionTitle(session) : meta?.title)
      setSessionTitle(this.key, title)
    }
    const pidPatch = this.state.getState().session?.project_id
      ? { project_id: this.state.getState().session!.project_id }
      : {}
    if (frame.type === 'interaction.ask_closed') {
      this.settle(frame.requestId)
      summarize(this.key, { execution_state: 'running', ...pidPatch })
    }
    if (frame.type === 'interaction.ask_opened') {
      const ask = normalizeAsk(frame.ask)
      if (ask && useSettled.getState().has(askKey(ask.requestId))) return
      summarize(this.key, { execution_state: 'waiting_ask', waiting_input: ask?.mode === 'input', ...pidPatch })
    }
    if (frame.type === 'message.committed' && frame.message.role === 'user')
      summarize(this.key, { execution_state: 'running', ...pidPatch })
    if (frame.type === 'activity.cleared') {
      const keepRunning = hasActiveNodes(this.state.getState().tree, this.state.getState().seats)
      if (!keepRunning) {
        summarize(
          this.key,
          {
            execution_state: 'idle',
            ...(frame.notify_user !== undefined ? { notify_user: frame.notify_user } : {}),
            ...pidPatch,
          },
          this.focused,
        )
      }
      this.finishForm()
      refreshOverview()
    }
    this.state.setState((s) => projectEvent(s, frame))
    if (
      (frame.type === 'group.wave_status' || (frame.type === 'stream.delta' && frame.kind === 'reasoning')) &&
      this.state.getState().running &&
      useSummaries.getState()[this.key]?.execution_state !== 'waiting_ask'
    ) {
      summarize(this.key, { execution_state: 'running', ...pidPatch })
    }
  }
  finishForm(result?: unknown) {
    const form = this.state.getState().form
    if (!form) return
    this.state.setState({ form: undefined })
    if (result) form.resolve(result)
    else form.reject(Error('cancelled'))
  }
  async earlier() {
    const { before } = this.state.getState()
    if (before == null) return
    const history = await request<SessionHistory>(this.url + '?before_cycle=' + before, {
      signal: this.controller?.signal,
    })
    this.state.setState((s) =>
      s.before !== before
        ? s
        : {
            messages: merge(list(history.messages).map(timelineMessage), s.messages),
            before: history.has_more ? history.oldest_cycle : undefined,
          },
    )
  }
  private waitForConnection(timeoutMs = 30_000) {
    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        stop()
        reject(Error(tr('sessions.connectionTimedOut')))
      }, timeoutMs)
      const stop = this.state.subscribe(({ network }) => {
        if (network === 'connecting') return
        stop()
        clearTimeout(timer)
        resolve()
      })
    })
  }
  async submit(text: string, files: File[], delivery: Delivery) {
    let view = this.state.getState()
    if (view.sending || view.concurrentSend || !canSend(view) || (!text.trim() && !files.length)) return false
    if (delivery === 'interrupt' && !canCancel(view)) return false
    // All submit paths (including Vim and inline choices) share one decision.
    // Never upload files, wake a host or discard the draft on cancellation.
    const occupant = blockingOccupant(this.key, viewOccupancies(view), view.session)
    if (occupant) {
      const confirmed = await new Promise<boolean>((resolve) => {
        this.state.setState({ concurrentSend: { title: occupant.title || occupant.session_key, resolve } })
      })
      this.state.setState({ concurrentSend: undefined })
      view = this.state.getState()
      if (!confirmed || !canSend(view)) return false
    }
    const messageId = crypto.randomUUID()
    const isQueued = delivery === 'queue'
    const optimisticId = `optimistic:${messageId}`
    const submittedFiles = [...files]
    const optimisticQueueItem: QueuedMessageItem = {
      id: messageId,
      text,
      created_at: Math.floor(Date.now() / 1000),
    }
    const optimisticMessage: TimelineMessage = {
      id: optimisticId,
      cycle: 0,
      role: 'user',
      content: text,
      kind: 'normal',
      createdAt: Date.now(),
      optimistic: 'sending',
      ...(submittedFiles.length ? { pendingAttachments: submittedFiles.map((f) => f.name) } : {}),
    }
    const preparing = view.network !== 'online' || view.hostState !== 'ready'
    const clearedDraft = this.draft === text && text ? text : ''
    if (clearedDraft) this.syncDraft('')
    this.state.setState((s) => {
      if (isQueued) {
        const queuedMessages = s.queuedMessages.some((m) => m.id === messageId)
          ? s.queuedMessages
          : [...s.queuedMessages, optimisticQueueItem]
        const nextCount = queuedMessages.length
        return {
          sending: true,
          preparing,
          problem: undefined,
          sentMessageId: messageId,
          files: s.files.filter((f) => !submittedFiles.includes(f)),
          queuedMessages,
          pendingQueueIds: s.pendingQueueIds.includes(messageId)
            ? s.pendingQueueIds
            : [...s.pendingQueueIds, messageId],
          info: {
            ...s.info,
            queue: { ...s.info.queue, pending: nextCount, count: nextCount, items: queuedMessages },
          },
        }
      }
      return {
        sending: true,
        preparing,
        problem: undefined,
        sentMessageId: messageId,
        files: s.files.filter((f) => !submittedFiles.includes(f)),
        messages: merge(s.messages, [optimisticMessage]),
      }
    })
    if (!isQueued) this.scrollToBottom()

    const rollback = () => {
      this.state.setState((s) => {
        if (isQueued) {
          const queuedMessages = s.queuedMessages.filter((m) => m.id !== messageId)
          const pendingQueueIds = s.pendingQueueIds.filter((id) => id !== messageId)
          const nextCount = queuedMessages.length
          return {
            sentMessageId: s.sentMessageId === messageId ? undefined : s.sentMessageId,
            queuedMessages,
            pendingQueueIds,
            info: {
              ...s.info,
              queue: s.info.queue || nextCount > 0
                ? { ...s.info.queue, pending: nextCount, count: nextCount, items: queuedMessages }
                : undefined,
            },
            files: submittedFiles.length
              ? [...submittedFiles.filter((f) => !s.files.includes(f)), ...s.files]
              : s.files,
          }
        }
        return {
          sentMessageId: s.sentMessageId === messageId ? undefined : s.sentMessageId,
          messages: s.messages.filter((m) => m.id !== optimisticId),
          files: submittedFiles.length
            ? [...submittedFiles.filter((f) => !s.files.includes(f)), ...s.files]
            : s.files,
        }
      })
      if (clearedDraft && !this.draft) {
        this.syncDraft(clearedDraft)
      }
    }

    try {
      // A cold ticket may still be in flight. Wait for this connection only;
      // never automatically retry a mutation after a transport failure.
      if (view.network === 'disconnected') await this.connect(true)
      if (this.state.getState().network === 'connecting') await this.waitForConnection(hostWakeTimeoutMs)
      const connected = this.state.getState()
      if (connected.network !== 'online' || !canSend(connected)) {
        rollback()
        return false
      }
      const paths = []
      for (const file of submittedFiles) {
        const body = new FormData()
        body.append('file', file)
        const { attachment: asset } = await request<{ attachment: WebAsset }>(this.url + '/upload', {
          method: 'POST',
          body,
          signal: this.controller?.signal,
        })
        if (!asset?.path) throw Error(tr('sessions.missingUploadedFilePath'))
        paths.push(asset.path)
      }
      // Never transfer consent to a different occupant during a reconnect/upload.
      const currentView = this.state.getState()
      const current = blockingOccupant(this.key, viewOccupancies(currentView), currentView.session)
      if (current && current.session_key !== occupant?.session_key) throw Error(tr('sessions.worktreeStatusChangedSubmitAgain'))
      const ack = await this.rpc<{ ok?: boolean; queue?: SessionQueueInfo }>({
        op: 'chat.send',
        ...(current && { allowConcurrent: true }),
        messageId,
        text,
        attachmentPaths: paths,
        delivery,
      })
      if (isQueued) {
        this.state.setState((s) => {
          const pendingQueueIds = s.pendingQueueIds.filter((id) => id !== messageId)
          if (ack && typeof ack === 'object' && ack.queue) {
            const nextInfo = normalizeInfo(s.info, { queue: ack.queue })
            const patch = projectQueuePatch({ ...s, pendingQueueIds }, ack.queue)
            return { pendingQueueIds, info: nextInfo, ...patch }
          }
          return { pendingQueueIds }
        })
      }
      return true
    } catch (e) {
      rollback()
      this.report(e)
      return false
    } finally {
      this.state.setState({ sending: false, preparing: false })
    }
  }
  async removeQueued(id: string) {
    if (!id) return false
    const snapshot = this.state.getState()
    if (snapshot.removingQueueIds.includes(id) || snapshot.pendingQueueIds.includes(id)) return false
    const previousItems = snapshot.queuedMessages
    const previousQueue = snapshot.info.queue
    const nextItems = previousItems.filter((item) => item.id !== id)
    const nextCount = nextItems.length
    this.state.setState((s) => ({
      removingQueueIds: [...s.removingQueueIds, id],
      queuedMessages: nextItems,
      info: {
        ...s.info,
        queue: { ...s.info.queue, pending: nextCount, count: nextCount, items: nextItems },
      },
    }))
    try {
      const ack = await this.rpc<{ ok?: boolean; queue?: SessionQueueInfo }>({
        op: 'chat.queue_remove',
        id,
      })
      this.state.setState((s) => {
        const removingQueueIds = s.removingQueueIds.filter((itemId) => itemId !== id)
        if (ack && typeof ack === 'object' && ack.queue) {
          const info = normalizeInfo(s.info, { queue: ack.queue })
          const patch = projectQueuePatch(s, ack.queue)
          return { removingQueueIds, info, ...patch }
        }
        return { removingQueueIds }
      })
      return true
    } catch (e) {
      this.state.setState((s) => ({
        removingQueueIds: s.removingQueueIds.filter((itemId) => itemId !== id),
        queuedMessages: previousItems,
        info: { ...s.info, queue: previousQueue },
      }))
      this.report(e)
      return false
    }
  }
  async slash(command: string, args?: string) {
    const view = this.state.getState()
    if (view.network === 'disconnected' && canSend(view)) await this.connect(true)
    if (this.state.getState().network === 'connecting') await this.waitForConnection()
    const res = await this.rpc<{ text?: string; saveId?: string; mode: string }>({
      op: 'slash.execute',
      command,
      args,
      draft: this.draft,
    })
    if (res.saveId) openChatTab('nvim:' + res.saveId)
    return res
  }
  answer(ask: ChatAsk, payload: string) {
    return this.rpc({
      op: 'interaction.ask_reply',
      requestId: ask.requestId,
      runSeq: ask.runSeq,
      payload,
    }).catch(this.report)
  }
}
// EditorPane only renders the selected tab. Session ownership follows the pane tree,
// not component mounting (tab changes, splits and StrictMode remounts).
const sessions = new Map<string, SessionChannel>()
export function existingChannel(key: string) {
  return sessions.get(key)
}
export function acquire(key: string, base: string) {
  const existing = sessions.get(key)
  if (existing) return existing
  const channel = new SessionChannel(key, base)
  sessions.set(key, channel)
  const refresh = (e: Event) => {
    if ((e as CustomEvent).detail === key) void channel.connect()
  }
  window.addEventListener('zn:session-refresh', refresh)
  const dispose = () => {
    unsubscribe()
    unsubscribeLayout()
    channel.dispose()
    sessions.delete(key)
    window.removeEventListener('zn:session-refresh', refresh)
    window.removeEventListener('zn:workspace-logout', dispose)
  }
  const unsubscribe = useStore.subscribe((next, prev) => {
    if (
      next.paneLayout !== prev.paneLayout ||
      next.activePaneId !== prev.activePaneId ||
      next.projectDirectoryOpen !== prev.projectDirectoryOpen
    )
      channel.syncFocus()
    if (next.paneLayout !== prev.paneLayout && !chatRefs(key)) dispose()
  })
  const unsubscribeLayout = useChatLayout.subscribe(() => {
    if (!chatRefs(key)) dispose()
    else channel.syncFocus()
  })
  window.addEventListener('zn:workspace-logout', dispose)
  void channel.connect()
  return channel
}
