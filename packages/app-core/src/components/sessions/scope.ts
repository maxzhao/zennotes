import type { CheckoutOccupancy, SupervisorOverview } from '@zennotes/bridge-contract/supervisor'
import { isRunningSession, type SessionSummary } from '@shared/web-chat'

export const GLOBAL_PROJECT_ID = '__global__'
const EXECUTING_MANDATE_STATUSES = new Set(['queued', 'running', 'repairing'])

export interface WorkspaceActivityScope {
  global?: boolean
  projectId?: string | null
  projectIds?: readonly string[]
}

export function isGlobalProjectId(projectId?: string | null): boolean {
  return projectId === GLOBAL_PROJECT_ID
}

export function isGlobalApprovalProjectId(projectId?: string | null): boolean {
  return !projectId || projectId === GLOBAL_PROJECT_ID
}

export function extractProjectIdFromSessionKey(sessionKey?: string | null): string | null {
  if (typeof sessionKey !== 'string') return null
  if (sessionKey.startsWith('web:global:')) return GLOBAL_PROJECT_ID
  if (sessionKey.startsWith('web:project:')) {
    const rest = sessionKey.slice('web:project:'.length)
    const idx = rest.indexOf(':')
    const pid = idx >= 0 ? rest.slice(0, idx) : rest
    return pid || null
  }
  return null
}

export function resolveAllowedProjects(
  overview?: Pick<SupervisorOverview, 'fleet'>,
  scope?: WorkspaceActivityScope,
): Set<string> {
  const isGlobal = scope?.global ?? true
  if (isGlobal) return new Set([GLOBAL_PROJECT_ID])
  if (scope?.projectIds?.length) return new Set(scope.projectIds)
  if (scope?.projectId) return new Set([scope.projectId])
  return new Set((overview?.fleet ?? []).map((p) => p.project_id))
}

export function matchesSessionSummaryScope(
  sessionKey: string,
  projectId: string | null | undefined,
  allowedProjects: ReadonlySet<string>,
  _isGlobal: boolean,
): boolean {
  const effProjectId = projectId || extractProjectIdFromSessionKey(sessionKey)
  if (effProjectId) return allowedProjects.has(effProjectId)
  return true
}

export function matchesApprovalScope(
  projectId: string | null | undefined,
  allowedProjects: ReadonlySet<string>,
  isGlobal: boolean,
): boolean {
  if (isGlobal) return isGlobalApprovalProjectId(projectId)
  return !!projectId && allowedProjects.has(projectId)
}

export function matchesNoticeScope(
  projectId: string | null | undefined,
  sessionKey: string | null | undefined,
  allowedProjects: ReadonlySet<string>,
  isGlobal: boolean,
): boolean {
  const effProjectId = projectId || extractProjectIdFromSessionKey(sessionKey)
  if (effProjectId) return allowedProjects.has(effProjectId)
  return isGlobal || true
}

export function collectScopedHostOccupancies(
  overview?: Pick<SupervisorOverview, 'fleet' | 'global_host'>,
  allowedProjects?: ReadonlySet<string>,
  isGlobal = true,
): CheckoutOccupancy[] {
  const out: CheckoutOccupancy[] = []
  if (isGlobal) {
    const gh = overview?.global_host
    if (gh) {
      if (gh.occupying_sessions?.length) out.push(...gh.occupying_sessions)
      if (gh.occupancy) out.push(gh.occupancy)
    }
    return out
  }
  for (const project of overview?.fleet ?? []) {
    if (allowedProjects && !allowedProjects.has(project.project_id)) continue
    for (const checkout of project.checkouts ?? []) {
      if (checkout.occupying_sessions?.length) out.push(...checkout.occupying_sessions)
      if (checkout.occupancy) out.push(checkout.occupancy)
    }
  }
  return out
}

export function activeSessionCount(
  overview?: Pick<SupervisorOverview, 'active_mandates' | 'fleet' | 'global_host'>,
  summaries?: Record<string, SessionSummary>,
  scope?: WorkspaceActivityScope,
): number {
  const isGlobal = scope?.global ?? true
  const allowedProjects = resolveAllowedProjects(overview, scope)
  const settled = new Set<string>()
  const active = new Set<string>()
  for (const [key, summary] of Object.entries(summaries ?? {})) {
    if (!key) continue
    if (!matchesSessionSummaryScope(key, summary.project_id, allowedProjects, isGlobal)) continue
    if (isRunningSession(summary)) {
      active.add(key)
    } else if (summary.execution_state || summary.waiting_for === 'child_meeting') {
      settled.add(key)
    }
  }
  for (const occ of collectScopedHostOccupancies(overview, allowedProjects, isGlobal)) {
    if (!occ.session_key) continue
    if (occ.waiting_for === 'child_meeting') {
      settled.add(occ.session_key)
      const childKey = occ.waiting_child_session_key
      if (
        childKey &&
        (occ.execution_state === 'running' || occ.execution_state === 'queued') &&
        !settled.has(childKey)
      ) {
        active.add(childKey)
      }
      continue
    }
    if (isRunningSession(occ)) {
      if (!settled.has(occ.session_key)) active.add(occ.session_key)
    } else if (occ.execution_state) {
      settled.add(occ.session_key)
    }
  }
  for (const mandate of overview?.active_mandates ?? []) {
    if (!EXECUTING_MANDATE_STATUSES.has(mandate.status)) continue
    if (!allowedProjects.has(mandate.project_id)) continue
    const key = mandate.value?.thread_key?.trim()
    if (!key) continue
    if (!settled.has(key)) active.add(key)
  }
  return active.size
}
