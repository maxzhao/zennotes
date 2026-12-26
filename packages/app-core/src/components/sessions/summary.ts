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
function updatedSummary(old: SessionSummary, patch: SessionMeta | Partial<SessionRuntime>, focused: boolean) {
  const next = { ...old }
  const meta = patch as SessionMeta
  const state = patch.execution_state
  if (state) {
    next.execution_state = state
    next.waiting_input = false
    next.waiting_for = null
    if (state !== 'idle') next.completed_unread = false
    else if (executing(old.execution_state)) next.completed_unread = !focused
  }
  if (patch.waiting_input !== undefined) next.waiting_input = patch.waiting_input
  if (patch.waiting_for !== undefined) next.waiting_for = patch.waiting_for
  if (patch.completed_unread !== undefined) next.completed_unread = patch.completed_unread && !focused
  if (patch.locked_by_local_nvim !== undefined) next.locked_by_local_nvim = patch.locked_by_local_nvim
  if (patch.action_permissions) next.action_permissions = patch.action_permissions
  if (meta.archived !== undefined) next.archived = meta.archived
  if (meta.session_mode) next.session_mode = meta.session_mode
  const meetingIcon = meta.meetingIcon ?? meta.meeting_icon
  const meetingType = meta.meetingType ?? meta.meeting_type
  const generation = meta.handoffGeneration ?? meta.handoff_generation
  const saveId = meta.saveId ?? meta.leaf_save_id
  if (meetingIcon) next.meeting_icon = meetingIcon
  if (meetingType) next.meeting_type = meetingType
  if (generation) next.handoff_generation = generation
  if (typeof saveId === 'string' && saveId.trim() && !saveId.trim().startsWith('pending:')) {
    next.leaf_save_id = saveId.trim()
  }
  const role = meta.roleId || meta.role_id || meta.role || meta.default_role
  if (role) next.role = role
  const projectId = (patch as { project_id?: string | null }).project_id ?? meta.project_id
  if (projectId) next.project_id = projectId
  return Object.keys(next).some((k) => next[k as keyof SessionSummary] !== old[k as keyof SessionSummary])
    ? next
    : undefined
}
export function summarize(key: string, patch: SessionMeta | Partial<SessionRuntime>, focused = false) {
  if (!key) return
  const next = updatedSummary(useSummaries.getState()[key] ?? {}, patch, focused)
  if (next) useSummaries.setState({ [key]: next })
}
export function summarizePage(items: WebSession[], before: Record<string, SessionSummary>) {
  const current = useSummaries.getState()
  const updates: Record<string, SessionSummary> = {}
  for (const item of items) {
    const key = item.session_key
    // A runtime/ask event that arrived during the GET takes precedence over the page.
    if (!key || before[key] !== current[key]) continue
    const next = updatedSummary(current[key] ?? {}, item, false)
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
