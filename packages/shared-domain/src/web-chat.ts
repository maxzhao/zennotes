import type { SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import type {
  CheckoutOccupancy,
  ExecutionState,
  SessionRuntime,
  WebSession,
} from '@zennotes/bridge-contract/web-chat'

export const UNAVAILABLE_CHECKOUT_SENTINEL = '__unavailable__'

export type SessionNetwork = 'loading' | 'connecting' | 'online' | 'disconnected'
export const executing = (state?: ExecutionState) => state === 'running' || state === 'waiting_ask'

export function isCheckoutUnavailable(
  s?: Partial<Pick<WebSession, 'checkout_available' | 'action_permissions'>> | null,
): boolean {
  if (!s) return false
  return (
    s.checkout_available === false ||
    s.action_permissions?.read_only_reason === 'checkout_unavailable'
  )
}

export interface SessionWorktreeBadge {
  label: string
  title: string
  path: string
  removed: boolean
  isPrimary: boolean
  isDifferentFromActive: boolean
}

function normalizeCheckoutPath(path?: string | null): string {
  if (!path) return ''
  const trimmed = path.trim()
  if (!trimmed || trimmed === '/') return trimmed
  return trimmed.replace(/\/+$/, '')
}

function checkoutBasename(path: string): string {
  const normalized = normalizeCheckoutPath(path)
  if (!normalized) return ''
  const parts = normalized.split('/')
  return parts[parts.length - 1] || normalized
}

export function resolveSessionWorktreeBadge(
  session?: Partial<
    Pick<
      WebSession,
      | 'project_id'
      | 'checkout'
      | 'checkout_branch'
      | 'checkout_available'
      | 'checkout_label'
      | 'is_primary_checkout'
      | 'action_permissions'
    >
  > | null,
  project?: Pick<SupervisorProject, 'project_id' | 'checkouts'> | null,
  activeSelectedCheckout?: string | null,
): SessionWorktreeBadge | null {
  if (!session) return null
  if (!session.project_id || session.project_id === '__global__') return null
  const sessionPath = normalizeCheckoutPath(session.checkout)
  if (!sessionPath) return null

  const availableCheckouts = (project?.checkouts ?? []).filter((c) => c.available)
  const matched = project
    ? availableCheckouts.find((c) => normalizeCheckoutPath(c.path) === sessionPath)
    : undefined
  const explicitlyRemoved = isCheckoutUnavailable(session)
  const removed = explicitlyRemoved || (project != null && !matched)

  if (!removed && matched && availableCheckouts.length <= 1) return null
  if (!project && !explicitlyRemoved) return null

  const rawLabel = removed
    ? session.checkout_label?.trim() ||
      session.checkout_branch?.trim() ||
      checkoutBasename(sessionPath)
    : matched?.branch?.trim() ||
      session.checkout_branch?.trim() ||
      matched?.label?.trim() ||
      session.checkout_label?.trim() ||
      checkoutBasename(sessionPath)
  const isPrimary = matched?.is_primary !== undefined ? matched.is_primary : Boolean(session.is_primary_checkout)
  const activePath = normalizeCheckoutPath(activeSelectedCheckout)
  const isDifferentFromActive = !removed && !!activePath && activePath !== sessionPath
  const label = removed ? `${rawLabel} · 已移除` : rawLabel
  const titleParts = [sessionPath, isPrimary ? '主工作树' : '子工作树']
  if (removed) titleParts.push('已移除')
  else if (isDifferentFromActive) titleParts.push('与当前顶部选中工作树不同')
  return {
    label,
    title: titleParts.join(' · '),
    path: sessionPath,
    removed,
    isPrimary,
    isDifferentFromActive,
  }
}

export type CallMeetingIdentity = Partial<Pick<WebSession, 'session_key' | 'origin' | 'external_ref'>>

function asTrimmedText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

export function resolveCallerParentKey(
  session?: Partial<Pick<WebSession, 'origin' | 'external_ref'>> | null,
): string | undefined {
  if (!session) return undefined
  const direction = asTrimmedText(session.origin?.direction)
  const ext = session.external_ref
  const originExt = session.origin?.external_ref as WebSession['external_ref']
  const derivedKey =
    asTrimmedText(ext?.derived_from_session_key) ||
    asTrimmedText(originExt?.derived_from_session_key)
  if (derivedKey) return derivedKey
  const sourceSaveId =
    asTrimmedText(session.origin?.source_save_id) ||
    asTrimmedText(ext?.derived_from_save_id) ||
    asTrimmedText(originExt?.derived_from_save_id)
  if (direction === 'call_meeting' && sourceSaveId) return `nvim:${sourceSaveId}`
  return undefined
}

export function resolveNavigableCallerParentKey(
  session?: Partial<Pick<WebSession, 'origin' | 'external_ref'>> | null,
): string | undefined {
  if (!session) return undefined
  const direction = asTrimmedText(session.origin?.direction)
  const ext = session.external_ref
  const originExt = session.origin?.external_ref as WebSession['external_ref']
  const derivedKey =
    asTrimmedText(ext?.derived_from_session_key) ||
    asTrimmedText(originExt?.derived_from_session_key)
  const sourceSaveId =
    asTrimmedText(session.origin?.source_save_id) ||
    asTrimmedText(ext?.derived_from_save_id) ||
    asTrimmedText(originExt?.derived_from_save_id)
  if (derivedKey) {
    if (derivedKey.startsWith('mandate:') && sourceSaveId) {
      return `nvim:${sourceSaveId}`
    }
    return derivedKey
  }
  if (direction === 'call_meeting' && sourceSaveId) return `nvim:${sourceSaveId}`
  return undefined
}

export function isSameCallMeetingConversation(
  self: CallMeetingIdentity | null | undefined,
  occ: CheckoutOccupancy | null | undefined,
): boolean {
  if (!self?.session_key || !occ?.session_key) return false
  const rawCallerState = self.external_ref?.caller_state ?? self.external_ref?.callerState
  if (rawCallerState !== undefined && rawCallerState !== 'waiting') return false
  if (occ.member_session_keys?.includes(self.session_key)) return true
  const parentKey = resolveCallerParentKey(self)
  if (!parentKey || occ.session_key !== parentKey) return false
  if (rawCallerState !== 'waiting') return false
  if (occ.waiting_for !== 'child_meeting') return false
  if (occ.waiting_child_session_key && occ.waiting_child_session_key !== self.session_key) {
    return false
  }
  return true
}

export function blockingOccupant(
  key: string,
  occupancies: readonly (CheckoutOccupancy | null | undefined)[],
  self?: CallMeetingIdentity | null,
): CheckoutOccupancy | null {
  for (const occ of occupancies) {
    if (!occ || occ.session_key === key || !executing(occ.execution_state)) continue
    if (isSameCallMeetingConversation(self, occ)) continue
    return occ
  }
  return null
}

export function blockingSession(
  key: string,
  occupancy?: CheckoutOccupancy | null,
  self?: CallMeetingIdentity | null,
) {
  return blockingOccupant(key, occupancy ? [occupancy] : [], self)
}

export function mergeOverviewOccupyingSessions(
  primary: CheckoutOccupancy | null | undefined,
  list?: readonly CheckoutOccupancy[] | null,
): CheckoutOccupancy[] {
  const byKey = new Map<string, CheckoutOccupancy>()
  for (const item of list ?? []) {
    if (!item?.session_key) continue
    const prev = byKey.get(item.session_key)
    byKey.set(item.session_key, {
      ...prev,
      ...item,
      origin_kind: item.origin_kind ?? prev?.origin_kind ?? 'manual',
      execution_state: item.execution_state ?? prev?.execution_state ?? 'running',
      ...(item.title === undefined && prev?.title !== undefined ? { title: prev.title } : {}),
    })
  }
  if (primary?.session_key) {
    const prev = byKey.get(primary.session_key)
    byKey.set(primary.session_key, {
      ...prev,
      ...primary,
      ...(primary.waiting_for === undefined && prev?.waiting_for !== undefined
        ? { waiting_for: prev.waiting_for }
        : {}),
      ...(primary.waiting_child_session_key === undefined &&
      prev?.waiting_child_session_key !== undefined
        ? { waiting_child_session_key: prev.waiting_child_session_key }
        : {}),
      ...(primary.member_session_keys === undefined && prev?.member_session_keys !== undefined
        ? { member_session_keys: prev.member_session_keys }
        : {}),
    })
  }
  return [...byKey.values()]
}

// An idle event from an unrelated slot must not release the active execution.
export function nextOccupancy(
  current: CheckoutOccupancy | null,
  event: SessionRuntime,
): CheckoutOccupancy | null {
  if (event.occupancy !== undefined) return event.occupancy
  const same = current?.session_key === event.session_key
  if (!executing(event.execution_state)) return same ? null : current
  const nextWaitingFor =
    event.waiting_for !== undefined
      ? event.waiting_for
      : same
        ? current.waiting_for
        : undefined
  const incomingChildKey =
    event.waiting_child_session_key !== undefined
      ? event.waiting_child_session_key
      : event.waitingChildSessionKey
  const nextWaitingChildKey =
    nextWaitingFor === null
      ? null
      : incomingChildKey !== undefined
        ? incomingChildKey
        : same
          ? current.waiting_child_session_key
          : undefined
  const nextMemberKeys =
    event.member_session_keys !== undefined
      ? event.member_session_keys
      : nextWaitingFor === null
        ? undefined
        : same
          ? current.member_session_keys
          : undefined
  return {
    session_key: event.session_key,
    execution_state: event.execution_state,
    title: event.title ?? (same ? current.title : null),
    origin_kind: event.origin_kind ?? (same ? current.origin_kind : 'manual'),
    ...(nextWaitingFor !== undefined ? { waiting_for: nextWaitingFor } : {}),
    ...(nextWaitingChildKey !== undefined
      ? { waiting_child_session_key: nextWaitingChildKey }
      : {}),
    ...(nextMemberKeys !== undefined ? { member_session_keys: nextMemberKeys } : {}),
  }
}

export function nextOccupyingSessions(
  current: readonly CheckoutOccupancy[],
  event: SessionRuntime,
): CheckoutOccupancy[] {
  if (event.occupancy === null) return []
  const next = current.slice()
  if (event.occupancy !== undefined) {
    const idx = next.findIndex((item) => item.session_key === event.occupancy!.session_key)
    if (idx >= 0) next[idx] = event.occupancy
    else next.push(event.occupancy)
    return next
  }
  const idx = next.findIndex((item) => item.session_key === event.session_key)
  const prev = idx >= 0 ? next[idx] : null
  if (!executing(event.execution_state)) {
    if (idx < 0) return next
    next.splice(idx, 1)
    return next
  }
  const updated = nextOccupancy(prev, event)
  if (!updated) return next
  if (idx >= 0) next[idx] = updated
  else next.push(updated)
  return next
}

export function readOnlyReason(s: WebSession) {
  if (s.archived) return '已归档，仅供查阅'
  if (isCheckoutUnavailable(s)) {
    const meeting =
      s.session_mode === 'meeting' ||
      s.is_group === true ||
      Boolean(s.session_key?.startsWith('web:meeting:'))
    return meeting
      ? '原工作树已移除或不可用，当前会议已转为只读历史'
      : '原工作树已移除或不可用，当前会话已转为只读历史，可分叉到主工作树继续'
  }
  if (s.action_permissions?.read_only_reason === 'readonly_historical_generation') {
    return '正在查阅历史代级，仅供只读浏览，不可继续运行或发送消息。'
  }
  if (s.locked_by_local_nvim) return s.action_permissions?.read_only_reason || '本地 Neovim 占用，仅供查阅'
  if (s.waiting_for === 'child_meeting' && !s.action_permissions?.read_only_reason) return undefined
  if (!s.action_permissions?.can_send) return s.action_permissions?.read_only_reason || '当前会话为只读模式'
}

const prefix = 'zen://chat/'
export function chatTabPath(key: string) {
  if (!key || key === '.' || key === '..' || /[\u0000-\u001f]/.test(key)) throw Error('无效的会话标识')
  return prefix + encodeURIComponent(key)
}
export function chatKey(path?: string | null) {
  if (!path?.startsWith(prefix)) return null
  try {
    const key = decodeURIComponent(path.slice(prefix.length))
    return chatTabPath(key) === path ? key : null
  } catch {
    return null
  }
}
export const isChatTabPath = (path?: string | null) => chatKey(path) !== null

export type SessionDot =
  | 'running'
  | 'waiting_input'
  | 'waiting_ask'
  | 'completed_unread'
  | 'idle'
  | 'failed'
  | 'read_only'
export type SessionSummary = { icon?: string } & Partial<
  Pick<
    WebSession,
    | 'execution_state'
    | 'locked_by_local_nvim'
    | 'archived'
    | 'action_permissions'
    | 'role'
    | 'default_role'
    | 'waiting_input'
    | 'waiting_for'
    | 'completed_unread'
    | 'session_mode'
    | 'is_group'
    | 'meeting_type'
    | 'meeting_icon'
    | 'handoff_generation'
    | 'leaf_save_id'
    | 'project_id'
    | 'checkout'
    | 'checkout_branch'
    | 'checkout_available'
    | 'checkout_label'
    | 'is_primary_checkout'
    | 'origin_kind'
    | 'user_present'
    | 'auto_initiated'
  >
>

export function isRunningSession(
  s?: Partial<Pick<WebSession, 'execution_state' | 'waiting_for'>> | null,
): boolean {
  if (!s) return false
  return (
    (s.execution_state === 'running' || s.execution_state === 'queued') &&
    s.waiting_for !== 'child_meeting'
  )
}

export function resolveOccupancyTargetSessionKey(
  occ?: Pick<CheckoutOccupancy, 'session_key' | 'waiting_for' | 'waiting_child_session_key'> | null,
): string | null {
  if (!occ?.session_key) return null
  if (occ.waiting_for === 'child_meeting' && occ.waiting_child_session_key) {
    return occ.waiting_child_session_key
  }
  return occ.session_key
}

export function shouldDefaultCollapseComposer(
  session?: Partial<
    Pick<
      WebSession,
      | 'user_present'
      | 'auto_initiated'
      | 'origin_kind'
      | 'origin'
      | 'external_ref'
      | 'read_only_reason'
    >
  > | null,
): boolean {
  if (!session) return false
  if (session.origin_kind === 'channel') return false
  if (typeof session.auto_initiated === 'boolean' && typeof session.user_present === 'boolean') {
    return session.auto_initiated || !session.user_present
  }
  if (session.auto_initiated === true) return true
  if (session.user_present === false) return true
  if (session.read_only_reason === 'unattended_caller_meeting') return true
  const withFlag = session as { userPresent?: boolean }
  if (withFlag.userPresent === false) return true
  const ext = session.external_ref
  if (ext?.user_present === false || ext?.userPresent === false) return true
  if (ext?.attend_mode === 'unattended' || ext?.auto_started === true) return true
  if (session.origin_kind === 'cron' || session.origin_kind === 'pipeline') return true
  if (session.origin?.direction === 'call_meeting') return true
  if (session.origin?.schedule_id != null) return true
  return false
}

export function sessionDot(s: SessionSummary): SessionDot {
  if (s.locked_by_local_nvim || s.archived || isCheckoutUnavailable(s)) return 'read_only'
  if (s.waiting_input || s.waiting_for === 'input') return 'waiting_input'
  if (s.execution_state === 'waiting_ask' || s.waiting_for === 'meeting_verdict' || s.waiting_for === 'ask')
    return 'waiting_ask'
  if (s.execution_state === 'running' || s.execution_state === 'queued') return 'running'
  if (s.execution_state === 'failed') return 'failed'
  if (s.completed_unread) return 'completed_unread'
  return s.action_permissions?.can_send === false ? 'read_only' : 'idle'
}

export type SessionGroup = 'running' | 'awaiting_approval' | 'recent'

export function sessionGroup(s: SessionSummary): SessionGroup {
  if (s.waiting_for === 'child_meeting') return 'running'
  if (s.execution_state === 'waiting_ask' || s.waiting_input || s.waiting_for) return 'awaiting_approval'
  return s.execution_state === 'running' || s.execution_state === 'queued' ? 'running' : 'recent'
}
