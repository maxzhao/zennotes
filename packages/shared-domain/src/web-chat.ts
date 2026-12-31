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

export function blockingSession(key: string, occupancy?: CheckoutOccupancy | null) {
  return occupancy && occupancy.session_key !== key && executing(occupancy.execution_state) ? occupancy : null
}

// An idle event from an unrelated slot must not release the active execution.
export function nextOccupancy(
  current: CheckoutOccupancy | null,
  event: SessionRuntime,
): CheckoutOccupancy | null {
  if (event.occupancy !== undefined) return event.occupancy
  const same = current?.session_key === event.session_key
  if (!executing(event.execution_state)) return same ? null : current
  return {
    session_key: event.session_key,
    execution_state: event.execution_state,
    title: event.title ?? (same ? current.title : null),
    origin_kind: event.origin_kind ?? (same ? current.origin_kind : 'manual'),
  }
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
  >
>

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
