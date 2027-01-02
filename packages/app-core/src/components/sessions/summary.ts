import { create } from 'zustand'
import type { SessionMeta, SessionRuntime, WebSession, WorkspaceNotice } from '@zennotes/bridge-contract/web-chat'
import { clearSessionLists } from './session-list'
import { readTabMetadata, saveTabMetadata } from './tab-titles'
import { executing, type SessionSummary } from '@shared/web-chat'

const cachedTabs = readTabMetadata()
export const useSessionTitles = create<Record<string, string>>(() => cachedTabs.titles)
export function setSessionTitle(key: string, title?: string) {
  if (title && useSessionTitles.getState()[key] !== title) useSessionTitles.setState({ [key]: title })
}

export interface RoleCatalogEntry {
  role_id: string
  display_name?: string
  description?: string
  read_only?: boolean
  icon?: string
  tags?: string[]
}
// An empty array is a loaded catalog; undefined means no catalog has arrived yet.
export const useRoleCatalog = create<readonly RoleCatalogEntry[] | undefined>(() => undefined)
export const useMeetingIcons = create<ReadonlyMap<string, string>>(() => new Map())
export const useRoleIcons = create<ReadonlyMap<string, string>>(() => new Map())
export const useManagerRoles = create<ReadonlySet<string>>(() => new Set())
export function applyRoleIcons(roles: readonly RoleCatalogEntry[] | undefined) {
  const managers = new Set<string>()
  const icons = new Map<string, string>()
  for (const role of roles ?? []) {
    if (!role.role_id) continue
    const id = role.role_id.replace(/^@/, '')
    if (role.tags?.includes('groupmanager')) managers.add(id)
    if (role.icon) icons.set(id, role.icon)
  }
  useManagerRoles.setState(managers, true)
  useRoleIcons.setState(icons, true)
  useRoleCatalog.setState(roles, true)
}
export function roleToken(role?: string | null) {
  return useRoleIcons.getState().get(role?.replace(/^@/, '') || '')
}
export function lookupRoleDisplayName(
  roleCatalog: readonly RoleCatalogEntry[] | undefined,
  role?: string | null,
): string | undefined {
  const id = role?.trim().replace(/^@/, '')
  if (!id) return undefined
  return roleCatalog?.find((entry) => entry.role_id?.trim().replace(/^@/, '') === id)?.display_name?.trim() || undefined
}
export const useSummaries = create<Record<string, SessionSummary>>(() => cachedTabs.summaries)
function updatedSummary(
  key: string,
  old: SessionSummary,
  patch: SessionMeta | Partial<SessionRuntime>,
  focused: boolean,
) {
  const next = { ...old }
  const meta = patch as SessionMeta
  if (meta.session_mode) next.session_mode = meta.session_mode
  if (meta.is_group !== undefined) next.is_group = meta.is_group
  const isMeetingSession = Boolean(
    next.is_group || next.session_mode === 'meeting' || key.startsWith('web:meeting:'),
  )
  const allowCompletedUnread = isMeetingSession
    ? patch.notify_user === true
    : patch.notify_user !== false
  const state = patch.execution_state
  if (state) {
    next.execution_state = state
    next.waiting_input = false
    next.waiting_for = null
    if (state !== 'idle') next.completed_unread = false
    else if (executing(old.execution_state) && allowCompletedUnread)
      next.completed_unread = !focused
  }
  if (patch.waiting_input !== undefined) next.waiting_input = patch.waiting_input
  if (patch.waiting_for !== undefined) next.waiting_for = patch.waiting_for
  if (patch.completed_unread !== undefined)
    next.completed_unread = allowCompletedUnread ? patch.completed_unread && !focused : false
  if (patch.locked_by_local_nvim !== undefined) next.locked_by_local_nvim = patch.locked_by_local_nvim
  if (patch.action_permissions) next.action_permissions = patch.action_permissions
  if (meta.archived !== undefined) next.archived = meta.archived
  const meetingIcon = meta.meetingIcon ?? meta.meeting_icon
  const meetingType = meta.meetingType ?? meta.meeting_type
  const generation = meta.handoffGeneration ?? meta.handoff_generation
  const saveId = meta.saveId ?? meta.leaf_save_id
  if (meetingIcon) next.meeting_icon = meetingIcon
  if (meetingType) next.meeting_type = meetingType
  if (typeof generation === 'number' && Number.isSafeInteger(generation) && generation >= 1) {
    next.handoff_generation = Math.max(old.handoff_generation ?? 0, generation)
  }
  if (typeof saveId === 'string' && saveId.trim() && !saveId.trim().startsWith('pending:')) {
    next.leaf_save_id = saveId.trim()
  }
  const role = meta.roleId || meta.role_id || meta.role || meta.default_role
  if (role) next.role = role
  const projectId = (patch as { project_id?: string | null }).project_id ?? meta.project_id
  if (projectId) next.project_id = projectId
  if (typeof meta.checkout === 'string' && meta.checkout) next.checkout = meta.checkout
  if (meta.checkout_branch !== undefined) next.checkout_branch = meta.checkout_branch
  if (meta.checkout_available !== undefined) next.checkout_available = meta.checkout_available
  if (meta.checkout_label !== undefined) next.checkout_label = meta.checkout_label
  if (meta.is_primary_checkout !== undefined) next.is_primary_checkout = meta.is_primary_checkout
  if (meta.origin_kind) next.origin_kind = meta.origin_kind
  if (typeof meta.user_present === 'boolean') next.user_present = meta.user_present
  if (typeof meta.auto_initiated === 'boolean') next.auto_initiated = meta.auto_initiated
  return Object.keys(next).some((k) => next[k as keyof SessionSummary] !== old[k as keyof SessionSummary])
    ? next
    : undefined
}
export function summarize(key: string, patch: SessionMeta | Partial<SessionRuntime>, focused = false) {
  if (!key) return
  const next = updatedSummary(key, useSummaries.getState()[key] ?? {}, patch, focused)
  if (next) useSummaries.setState({ [key]: next })
}
export function summarizePage(items: WebSession[], before: Record<string, SessionSummary>) {
  const current = useSummaries.getState()
  const updates: Record<string, SessionSummary> = {}
  for (const item of items) {
    const key = item.session_key
    // A runtime/ask event that arrived during the GET takes precedence over the page.
    if (!key || before[key] !== current[key]) continue
    const next = updatedSummary(key, current[key] ?? {}, item, false)
    if (next) updates[key] = next
  }
  if (Object.keys(updates).length) useSummaries.setState(updates)
}
export function markSeen(key: string) {
  if (useSummaries.getState()[key]?.completed_unread) summarize(key, { completed_unread: false })
}

// Chat uses the raw request id; hub cards use worker_ask:<id> or local_ask:<id>.
export const askKey = (id: string) => id.replace(/^(worker_ask|local_ask):/, '')
export const useSettled = create<ReadonlySet<string>>(() => new Set<string>())
export function settleAsk(id: string) {
  workspaceNotice({ type: 'approval_settled', request_id: id })
}
function markSettled(id: string) {
  if (!id) return
  const key = askKey(id)
  const previous = useSettled.getState()
  if (previous.has(key)) return
  const ids = new Set(previous)
  ids.add(key)
  if (ids.size > 1024) ids.delete(ids.values().next().value!)
  useSettled.setState(ids, true)
}
const listeners = new Set<(event: WorkspaceNotice) => void>()
export function observeNotices(fn: (event: WorkspaceNotice) => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function workspaceNotice(event: WorkspaceNotice) {
  if (event.type === 'approval_settled') markSettled(event.request_id)
  for (const fn of listeners) fn(event)
}
export function resetSummaries() {
  clearSessionLists()
  applyRoleIcons(undefined)
  useMeetingIcons.setState(new Map(), true)
  useSessionTitles.setState({}, true)
  useSummaries.setState({}, true)
  saveTabMetadata([], {}, {})
  useSettled.setState(new Set<string>(), true)
}
