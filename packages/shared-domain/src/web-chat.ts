import type {
  CheckoutOccupancy,
  ExecutionState,
  SessionRuntime,
  WebSession,
} from '@zennotes/bridge-contract/web-chat'

export type SessionNetwork = 'loading' | 'connecting' | 'online' | 'disconnected'
export const executing = (state?: ExecutionState) => state === 'running' || state === 'waiting_ask'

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
  if (s.locked_by_local_nvim) return s.action_permissions?.read_only_reason || '本地 Neovim 占用，仅供查阅'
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
    | 'meeting_type'
    | 'meeting_icon'
    | 'handoff_generation'
    | 'leaf_save_id'
    | 'project_id'
  >
>

export function sessionDot(s: SessionSummary): SessionDot {
  if (s.locked_by_local_nvim || s.archived) return 'read_only'
  if (s.waiting_input || s.waiting_for === 'input') return 'waiting_input'
  if (s.execution_state === 'waiting_ask' || s.waiting_for === 'meeting_verdict' || s.waiting_for === 'ask')
    return 'waiting_ask'
  if (s.execution_state === 'running' || s.execution_state === 'queued') return 'running'
  if (s.execution_state === 'failed') return 'failed'
  if (s.completed_unread) return 'completed_unread'
  return s.action_permissions?.can_send === false ? 'read_only' : 'idle'
}

export function sessionGroup(s: SessionSummary) {
  if (s.execution_state === 'waiting_ask' || s.waiting_input || s.waiting_for) return '等待拍板'
  return s.execution_state === 'running' || s.execution_state === 'queued' ? '运行中' : '最近会话'
}
