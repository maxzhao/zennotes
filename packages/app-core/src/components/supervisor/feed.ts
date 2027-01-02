import { t as tr } from '@shared/i18n'
import {
  applyRoleIcons,
  askKey,
  type RoleCatalogEntry,
  summarize,
  setSessionTitle,
  useSessionTitles,
  useSettled,
  useSummaries,
  workspaceNotice,
} from '../sessions/summary'
import {
  GLOBAL_PROJECT_ID,
  collectScopedHostOccupancies,
  matchesNoticeScope,
  matchesSessionSummaryScope,
  resolveAllowedProjects,
} from '../sessions/scope'
import { handleCrossCheckoutDerived } from '../sessions/cross-checkout'
import { sessionMembershipChanged } from '../sessions/session-list'
import { openSessionKeys, saveTabMetadata, tabMetadata } from '../sessions/tab-titles'
import { useChatLayout } from '../sessions/layout'
import { useStore } from '../../store'
import {
  isSessionCrossCheckoutDerived,
  isSessionRuntimeChanged,
  type SessionRuntimeChanged,
  type WorktreeBusy,
} from '@zennotes/bridge-contract/web-chat'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  supervisorClient,
  type CodexQuota,
  type Quota,
  type QuotaProvider,
  type QuotaRefreshResponse,
  type QuotaUpdatedEvent,
  type SupervisorOverview,
  type SupervisorProject,
} from '@zennotes/bridge-contract/supervisor'
import { webWorkspace } from '../../lib/web-workspace'
import { idleTransportMs, observeForeground, resumeCooldownMs, staleAfterHiddenMs } from '../../lib/foreground-resume'

export function api(base: string) {
  return supervisorClient(base, { request, post, change })
}

function failure(status: number, code: string, title?: string) {
  if (status === 409 && code === 'worktree_busy')
    return tr('sessions.thisWorktreeIsRunning') + (title || tr('supervisor.otherSession')) + tr('supervisor.waitForCompletionOrSwitchWorktrees')
  if (status === 409 && code === 'memory_entry_drifted') return tr('supervisor.itemChangedRefreshFirst')
  if (status === 400 && code.startsWith('secret_detected')) return tr('supervisor.removeUnredactedSecretsBeforeSaving')
  const known: Record<string, string> = {
    thread_active: tr('supervisor.sessionInUseWaitForCompletion'),
    run_active: tr('supervisor.cannotDeleteActiveRun'),
    collector_running: tr('supervisor.collectionInProgressWaitForCompletion'),
    approval_still_pending: tr('supervisor.cannotDeletePendingApproval'),
    proposal_still_pending: tr('supervisor.cannotDeletePendingProposal'),
    unknown_role: tr('supervisor.roleNotRegistered'),
    unknown_meeting_type: tr('supervisor.meetingTypeUnavailableRefreshDirectory'),
    observe_tier_readonly: tr('supervisor.upgradeReadOnlyProjectPermissionsFirst'),
    pending_ask_requires_answer: tr('supervisor.answerPendingApprovalsFirst'),
    worker_unavailable: tr('supervisor.neovimNotReadyRetryLater'),
    invalid_cwd: tr('supervisor.workingDirectoryMissingCheckServerPath'),
    invalid_name: tr('supervisor.enterANameOf180Characters'),
    journalctl_unavailable: tr('supervisor.hostLogsUnavailable'),
    journalctl_failed: tr('supervisor.cannotReadHostLog'),
    nvim_instance_create_failed: tr('supervisor.cannotCreateNeovimInstance'),
    nvim_instance_start_failed: tr('supervisor.cannotStartNeovimInstance'),
    nvim_instance_unavailable: tr('supervisor.neovimUnavailable'),
    revision_conflict: tr('supervisor.versionChangedReloadBeforeResubmitting'),
    meeting_pack_not_unattended_safe: tr('supervisor.meetingRequiresParticipationAndCannotBeScheduled'),
    invalid_title: tr('supervisor.enterASessionTitleOf1120'),
    workers_busy_for_full_vacuum: tr('supervisor.waitForWritesToFinishBeforeCompacting'),
    trigger_log_min_retention_7d: tr('supervisor.keepTriggerLogsForAtLeast7'),
    invalid_cron_expression: tr('supervisor.enterAValidFiveFieldLocalCron'),
    invalid_timezone: tr('supervisor.invalidIANATimeZone'),
    wecom_disconnected: tr('supervisor.wecomDisconnected'),
    wecom_not_ice_broken: tr('supervisor.initiateAWeComConversationFirst'),
    vault_unmounted: tr('supervisor.projectVaultNotMounted'),
    deep_research_monthly_cap_exceeded: tr('supervisor.deepResearchMonthlyLimitReached'),
    preview_timeout: tr('supervisor.testTimedOut'),
    child_session_forbidden: tr('supervisor.childSessionForbidden'),
    target_not_owned: tr('supervisor.targetNotOwned'),
    host_stream_unavailable: tr('supervisor.hostStreamUnavailable'),
    session_not_loaded: tr('supervisor.sessionNotLoaded'),
    session_locked_by_local_nvim: tr('supervisor.sessionLockedByLocalNvim'),
    session_readonly: tr('supervisor.sessionReadOnly'),
    invalid_provider: tr('supervisor.invalidProvider'),
    invalid_model: tr('supervisor.invalidModel'),
    provider_key_missing: tr('supervisor.providerKeyMissing'),
    human_only_endpoint: tr('supervisor.humanOnlyEndpoint'),
    store_quarantined: tr('supervisor.storeQuarantined'),
  }
  if (Object.hasOwn(known, code)) return known[code]
  return status === 503
    ? tr('supervisor.supervisorOffline')
    : status === 409
      ? tr('supervisor.versionChangedReviewAndRetry')
      : tr('supervisor.requestFailedHTTP0', {0: status})
}

export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code = '',
    readonly occupyingTitle?: string,
    readonly field?: string,
    readonly busy?: WorktreeBusy,
  ) {
    super((field ? `${field} · ${code}：` : '') + failure(status, code, occupyingTitle))
  }
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const detail = body?.detail && typeof body.detail === 'object' ? body.detail : body
    const code = detail?.error ?? detail?.code ?? detail?.detail
    throw new RequestError(
      response.status,
      typeof code === 'string' ? code : '',
      detail?.occupying_title,
      typeof detail?.field === 'string' ? detail.field : undefined,
      code === 'worktree_busy' && detail.occupying_session_key ? detail : undefined,
    )
  }
  if (response.status === 204 && init?.method === 'DELETE') return undefined as T
  return response.json()
}

export function post<T>(url: string, body: object, signal?: AbortSignal): Promise<T> {
  return request<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
}

/** Revalidate only mounted resources on overview refresh. Never replay a mutation. */
export function useRead<T>(url: string, revision?: unknown) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: string }>()
  const pending = useRef<{ url: string; done: Promise<void> }>()
  useEffect(() => {
    if (!url) return
    let current = true
    // Skip discarded mounts (StrictMode). An invalidation during a read queues one
    // fresh GET behind it, rather than aborting it or returning pre-mutation data.
    async function read() {
      await (pending.current?.url === url ? pending.current.done : undefined)
      if (!current) return
      const done = request<T>(url).then(
        (data) => {
          if (current) setResult({ url, data })
        },
        (error) => {
          if (current)
            setResult((prev) => ({
              url,
              data: prev?.url === url ? prev.data : undefined,
              error: String(error.message),
            }))
        },
      )
      pending.current = { url, done }
      await done
      if (pending.current?.done === done) pending.current = undefined
    }
    void read()
    return () => {
      current = false
    }
  }, [url, revision])
  return {
    data: result?.url === url ? result.data : undefined,
    error: result?.url === url ? result.error : undefined,
    update: (change: (current: T) => T) =>
      setResult((prev) =>
        prev?.url === url && prev.data !== undefined ? { url, data: change(prev.data) } : prev,
      ),
  }
}

export type RunAction = (action: () => Promise<string>) => void

interface Snapshot {
  global: boolean
  base: string
  overview?: SupervisorOverview
  error?: string
}

function initial(global = webWorkspace.mode === 'legacy' || webWorkspace.scope === 'global'): Snapshot {
  const api =
    global && webWorkspace.mode === 'multi-project' ? webWorkspace.hostApiBase : webWorkspace.apiBase
  return { global, base: `${api}/maxa/supervisor/v1` }
}

// One stream per authenticated workspace, shared by the fixed badge and all visible panes.
const listeners = new Set<() => void>()
let snapshot = initial()
let stop: (() => void) | undefined
let reload: ((onlyIfStale?: boolean) => void) | undefined
// The sender refreshes on POST completion. Don't repeat that refresh for its SSE echo.
let lastSent: string | undefined
export function rememberSentMessage(id?: string) {
  lastSent = id
}

// Open channels outlive their editor component. Keep them on the one workspace
// feed, even when only the sidebar or notifications badge is mounted.
type RuntimeListener = (update: SessionRuntimeChanged | SupervisorOverview) => void
const runtimeListeners = new Set<RuntimeListener>()
export function observeRuntime(listener: RuntimeListener) {
  runtimeListeners.add(listener)
  return () => runtimeListeners.delete(listener)
}
export const currentOverview = () => snapshot.overview

const instanceEvents = ['host_restarted', 'host_state_changed', 'worktree_host_changed', 'nvim_instance_changed']
const instanceListeners = new Set<() => void>()
export function observeInstances(listener: () => void) {
  instanceListeners.add(listener)
  // Keep the shared stream alive even if the activity bar is hidden.
  const unsubscribe = subscribe(() => {})
  return () => {
    instanceListeners.delete(listener)
    unsubscribe()
  }
}

function publish(next: Snapshot) {
  snapshot = next
  if (next.overview) for (const listener of runtimeListeners) listener(next.overview)
  listeners.forEach((listener) => listener())
}

const DAILY_REPORT_PATH_RE = /^reports\/daily\/\d{4}-\d{2}-\d{2}\.md$/
const readReportPaths = new Set<string>()
export function markDailyReportReadIfNeeded(notePath: string | null | undefined, base?: string, dedupKey?: string) {
  if (webWorkspace.mode === 'multi-project' && webWorkspace.scope !== 'global') return
  if (!notePath) return
  const normalized = notePath.trim().replace(/^\/+/, '').replace(/^\.maxa\//, '')
  if (!DAILY_REPORT_PATH_RE.test(normalized)) return
  const key = `${base ?? snapshot.base}:${normalized}:${dedupKey ?? ''}`
  if (readReportPaths.has(key)) return
  readReportPaths.add(key)
  if (readReportPaths.size > 128) readReportPaths.delete(readReportPaths.values().next().value!)
  const targetBase = base ?? `${webWorkspace.hostApiBase}/maxa/supervisor/v1`
  void post(targetBase + '/notifications/read', {
    note_path: normalized,
    project_id: GLOBAL_PROJECT_ID,
    ...(dedupKey ? { dedup_key: dedupKey } : {}),
  })
    .then(() => {
      if (snapshot.overview) {
        const nextUnread = (snapshot.overview.unread_notifications ?? []).filter(
          (n) => n.source_ref?.note_path !== normalized && (!dedupKey || n.dedup_key !== dedupKey),
        )
        const removed = (snapshot.overview.unread_notifications?.length ?? 0) - nextUnread.length
        if (removed > 0) {
          publish({
            ...snapshot,
            overview: {
              ...snapshot.overview,
              unread_notifications: nextUnread,
              unread_notifications_count: Math.max(
                0,
                (snapshot.overview.unread_notifications_count ?? nextUnread.length + removed) - removed,
              ),
            },
          })
        }
      }
      refreshOverview()
    })
    .catch(() => {
      readReportPaths.delete(key)
    })
}

export function resetReadReportPaths() {
  readReportPaths.clear()
}

// A late overview must not undo a newer quota POST or SSE snapshot.
function quotaTimestampMs(q: Quota) {
  if (q.cached_at_ms != null) return q.cached_at_ms
  if (q.updated_at == null) return 0
  return q.updated_at > 1e12 ? q.updated_at : q.updated_at * 1000
}
function latestQuota(previous: Quota | undefined, next: Quota) {
  if (next.reason === 'quota_not_configured') return next
  return previous && quotaTimestampMs(previous) > quotaTimestampMs(next) ? previous : next
}
function isQuotaPayload(value: unknown): value is Quota {
  return (
    !!value &&
    typeof value === 'object' &&
    'status' in value &&
    typeof (value as Quota).status === 'string' &&
    ['complete', 'ok', 'unavailable'].includes((value as Quota).status)
  )
}
function extractQuotaUpdate(payload: QuotaRefreshResponse | QuotaUpdatedEvent | Quota | unknown): {
  agy_quota?: Quota
  codex_quota?: CodexQuota
} {
  if (!payload || typeof payload !== 'object') return {}
  const record = payload as QuotaUpdatedEvent
  if ('agy_quota' in record || 'codex_quota' in record) {
    return {
      agy_quota: isQuotaPayload(record.agy_quota) ? record.agy_quota : undefined,
      codex_quota: isQuotaPayload(record.codex_quota) ? record.codex_quota : undefined,
    }
  }
  const single = record.quota ?? record
  return isQuotaPayload(single) ? { agy_quota: single } : {}
}
function publishQuota(payload: QuotaRefreshResponse | QuotaUpdatedEvent | Quota) {
  const { overview } = snapshot
  if (!overview) return
  const patch = extractQuotaUpdate(payload)
  let nextAgy = overview.agy_quota
  let nextCodex = overview.codex_quota
  let changed = false
  if (patch.agy_quota) {
    const candidate = latestQuota(overview.agy_quota, patch.agy_quota)
    if (candidate !== overview.agy_quota) {
      nextAgy = { deep_research: overview.agy_quota?.deep_research, ...candidate }
      changed = true
    }
  }
  if (patch.codex_quota) {
    const candidate = latestQuota(overview.codex_quota, patch.codex_quota)
    if (candidate !== overview.codex_quota) {
      nextCodex = candidate
      changed = true
    }
  }
  if (!changed) return
  publish({
    ...snapshot,
    overview: {
      ...overview,
      agy_quota: nextAgy,
      ...(nextCodex !== undefined ? { codex_quota: nextCodex } : {}),
    },
  })
}
export async function refreshQuota(base: string, provider?: QuotaProvider) {
  const result = await api(base).refreshQuota(provider ? { provider } : undefined)
  if (base === snapshot.base) publishQuota(result)
  // ServiceScope.run also forces a full overview on successful mutations.
  return result
}

// Apply settlements to both the live snapshot and late GETs. A fresh response
// only needs adjusting for cards it still includes, never for an already-pruned ID.
function isExecutingState(state?: string | null) {
  return state === 'running' || state === 'queued'
}
function withoutActiveSession(overview: SupervisorOverview, key: string): SupervisorOverview {
  let changed = false
  const active_mandates = overview.active_mandates.filter((m) => {
    const match = m.value?.thread_key === key
    if (match) changed = true
    return !match
  })
  const fleet = overview.fleet.map((project) => {
    let projectChanged = false
    const checkouts = project.checkouts.map((checkout) => {
      const occMatch = checkout.occupancy?.session_key === key
      const listMatch = checkout.occupying_sessions?.some((s) => s.session_key === key) ?? false
      if (!occMatch && !listMatch) return checkout
      projectChanged = true
      return {
        ...checkout,
        occupancy: occMatch ? null : checkout.occupancy,
        ...(checkout.occupying_sessions
          ? { occupying_sessions: checkout.occupying_sessions.filter((s) => s.session_key !== key) }
          : {}),
      }
    })
    if (!projectChanged) return project
    changed = true
    return { ...project, checkouts }
  })
  let global_host = overview.global_host
  if (global_host) {
    const gOccMatch = global_host.occupancy?.session_key === key
    const gListMatch = global_host.occupying_sessions?.some((s) => s.session_key === key) ?? false
    if (gOccMatch || gListMatch) {
      changed = true
      global_host = {
        ...global_host,
        occupancy: gOccMatch ? null : global_host.occupancy,
        ...(global_host.occupying_sessions
          ? { occupying_sessions: global_host.occupying_sessions.filter((s) => s.session_key !== key) }
          : {}),
      }
    }
  }
  return changed ? { ...overview, active_mandates, fleet, global_host } : overview
}
function reconcileStaleSummaries(
  overview: SupervisorOverview,
  before: Record<string, ReturnType<typeof useSummaries.getState>[string]>,
  global: boolean,
) {
  const allowedProjects = resolveAllowedProjects(overview, { global })
  const liveKeys = new Set<string>()
  for (const occ of collectScopedHostOccupancies(overview, allowedProjects, global)) {
    if (occ.session_key && isExecutingState(occ.execution_state)) liveKeys.add(occ.session_key)
  }
  for (const mandate of overview.active_mandates ?? []) {
    if (!allowedProjects.has(mandate.project_id)) continue
    if (['queued', 'running', 'repairing'].includes(mandate.status) && mandate.value?.thread_key) {
      liveKeys.add(mandate.value.thread_key)
    }
  }
  const current = useSummaries.getState()
  for (const [key, prev] of Object.entries(before)) {
    if (!isExecutingState(prev?.execution_state)) continue
    if (current[key] !== prev) continue
    if (!matchesSessionSummaryScope(key, prev.project_id, allowedProjects, global)) continue
    if (!liveKeys.has(key)) summarize(key, { execution_state: 'idle', notify_user: false })
  }
}
function withoutSettled(overview: SupervisorOverview, global: boolean, justSettled = false) {
  const settled = useSettled.getState()
  const pending = overview.needs_you.filter((card) => !settled.has(askKey(card.request_id)))
  const removed = overview.needs_you.length - pending.length
  if (!removed && !justSettled) return overview
  // A workspace notice may refer to another project, outside this scoped list.
  const previousTotal = overview.global_needs_you_count ?? overview.needs_you.length
  const total = Math.max(pending.length, previousTotal - (removed || 1))
  const count = global ? total : pending.length
  return {
    ...overview,
    needs_you: pending,
    needs_you_count: count,
    global_needs_you_count: total,
    other_pending_count: total - count,
  }
}

// A restored tab need not own a socket. Refresh the initial tab set in one
// request and keep subsequent live title/role changes in the workspace cache.
function observeTabTitles(base: string, signal: AbortSignal) {
  let keys: string[] = []
  let requested = false
  let stopped = false
  function save() {
    if (!stopped && requested) saveTabMetadata(keys, useSessionTitles.getState(), useSummaries.getState())
  }
  function sync() {
    const { paneLayout, workspaceRestored } = useStore.getState()
    keys = openSessionKeys(paneLayout, useChatLayout.getState().sides)
    if (!workspaceRestored && !keys.length) return
    if (requested) return save()
    requested = true
    save()
    if (!keys.length) return
    const initial = keys
    const titles = useSessionTitles.getState()
    const summaries = useSummaries.getState()
    void post<unknown>(base + '/sessions/titles', { session_keys: initial }, signal).then((data) => {
      if (signal.aborted || stopped) return
      const fresh = tabMetadata(data)
      const nextTitles: Record<string, string> = {}
      const nextRoles: typeof summaries = {}
      const current = useSummaries.getState()
      const latest = useSessionTitles.getState()
      for (const key of initial) {
        const title = fresh.titles[key]
        if (title && latest[key] === titles[key] && title !== latest[key]) nextTitles[key] = title
        const meta = fresh.summaries[key]
        if (meta) {
          const stable = Object.entries(meta).filter(([field]) => {
            const prop = field as keyof typeof meta
            return current[key]?.[prop] === summaries[key]?.[prop]
          })
          nextRoles[key] = { ...current[key], ...Object.fromEntries(stable) }
        }
      }
      if (Object.keys(nextTitles).length) useSessionTitles.setState(nextTitles)
      if (Object.keys(nextRoles).length) useSummaries.setState(nextRoles)
    }).catch(() => { /* Cached labels remain usable on an offline or older server. */ })
  }
  const unsubscribe = [
    useStore.subscribe((s, prev) => {
      if (s.paneLayout !== prev.paneLayout || s.workspaceRestored !== prev.workspaceRestored) sync()
      if (
        (webWorkspace.scope === 'global' || webWorkspace.mode === 'legacy') &&
        s.selectedPath !== prev.selectedPath &&
        s.selectedPath
      ) {
        markDailyReportReadIfNeeded(s.selectedPath, base)
      }
    }),
    useChatLayout.subscribe((s, prev) => { if (s.sides !== prev.sides) sync() }),
    useSessionTitles.subscribe(save),
    useSummaries.subscribe((s, prev) => {
      if (keys.some((key) => s[key] !== prev[key])) save()
    }),
  ]
  function stop() {
    stopped = true
    unsubscribe.forEach((off) => off())
    window.removeEventListener('zn:workspace-logout', stop)
  }
  window.addEventListener('zn:workspace-logout', stop)
  sync()
  return stop
}

function observe(scope: Snapshot) {
  const controller = new AbortController()
  const { signal } = controller
  let supported = false
  let rolesRequested = false
  let stopTitles: (() => void) | undefined
  let source: EventSource | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let busy = false
  let again = false
  let runtimeVersion = 0
  let instancesChanged = false
  let lastOverview = -Infinity
  let lastActivity = -Infinity
  let lastResume = -Infinity

  function schedule(delay: number) {
    clearTimeout(timer)
    timer = setTimeout(refresh, delay)
  }

  async function refresh() {
    if (signal.aborted) return
    if (busy) {
      again = true
      return
    }
    clearTimeout(timer)
    timer = undefined
    busy = true
    // Coalesce host/instance bursts with the overview tick, without waiting for its response.
    if (instancesChanged) {
      instancesChanged = false
      for (const listener of instanceListeners) listener()
    }
    try {
      if (window.zen?.getAppInfo().runtime !== 'web') throw new Error(tr('supervisor.openSupervisorInTheWebWorkspace'))
      if (!supported) supported = (await window.zen.getServerCapabilities?.())?.supportsSupervisor === true
      if (signal.aborted) return
      if (!supported) throw new Error(tr('supervisor.supervisorOfflineOrNotConfigured'))
      const query =
        !scope.global && webWorkspace.projectId
          ? '?project_id=' + encodeURIComponent(webWorkspace.projectId)
          : ''
      const version = runtimeVersion
      const beforeSummaries = useSummaries.getState()
      const overview = await request<SupervisorOverview>(scope.base + '/overview' + query, { signal })
      if (signal.aborted) return
      // The service can return an unfiltered overview for an unregistered slug.
      if (!scope.global && webWorkspace.mode === 'multi-project') {
        const slug = webWorkspace.workspaceBase.split('/').pop()
        const current =
          overview.fleet.find((p) => p.project_id === webWorkspace.projectId) ??
          overview.fleet.find((p) => p.zennotes_slug === slug)
        overview.fleet = current ? [current] : []
        const projects = new Set(overview.fleet.map((p) => p.project_id))
        overview.needs_you = overview.needs_you.filter((c) => c.project_id && projects.has(c.project_id))
        overview.active_mandates = overview.active_mandates.filter((m) => projects.has(m.project_id))
        overview.triggers = overview.triggers.filter((t) => t.project_id && projects.has(t.project_id))
      }
      for (const project of overview.fleet) project.registry_revision ??= overview.registry_revision
      overview.needs_you = overview.needs_you.filter((c) => c.status === 'pending')
      overview.needs_you_count = scope.global
        ? (overview.global_needs_you_count ?? overview.needs_you.length)
        : overview.needs_you.length
      overview.other_pending_count =
        overview.other_pending_count ??
        Math.max(0, overview.global_needs_you_count - overview.needs_you_count)
      if (version !== runtimeVersion) {
        again = true
        return
      }
      if (!rolesRequested) {
        rolesRequested = true
        void request<{ items: RoleCatalogEntry[] }>(scope.base + '/roles?include_groupmanager=true', { signal })
          .then((catalog) => {
            if (!signal.aborted && Array.isArray(catalog.items)) applyRoleIcons(catalog.items)
          })
          .catch(() => {
            rolesRequested = false
          })
      }
      stopTitles ??= observeTabTitles(scope.base, signal)
      lastOverview = Date.now()
      if (overview.agy_quota) overview.agy_quota = latestQuota(snapshot.overview?.agy_quota, overview.agy_quota)
      if (overview.codex_quota) overview.codex_quota = latestQuota(snapshot.overview?.codex_quota, overview.codex_quota)
      const nextOverview = withoutSettled(overview, scope.global)
      reconcileStaleSummaries(nextOverview, beforeSummaries, scope.global)
      publish({ ...scope, overview: nextOverview })
      if (!source && typeof EventSource !== 'undefined') {
        const stream = (source = new EventSource(`${scope.base}/events/stream`))
        const heartbeat = () => {
          if (source === stream) lastActivity = Date.now()
        }
        stream.onopen = heartbeat
        stream.addEventListener?.('heartbeat', heartbeat)
        stream.addEventListener?.('ping', heartbeat)
        // The opening snapshot already precedes each connection. A hello isn't a mutation.
        const receive = (event: MessageEvent) => {
          if (signal.aborted || source !== stream) return
          heartbeat()
          if (instanceEvents.includes(event?.type)) instancesChanged = true
          if (event?.data) {
            try {
              const update = JSON.parse(event.data)
              if (['hello', 'heartbeat', 'ping'].includes(update.type)) return
              if (event.type && event.type !== 'message') update.type = event.type
              else if (instanceEvents.includes(update.type)) instancesChanged = true
              const key = update.session_key ?? update.card?.session_key ?? update.card?.prompt?.session_key
              if (update.type === 'quota_updated') {
                publishQuota(update)
                runtimeVersion++
                void refresh()
                return
              }
              if (update.type === 'decision_settings_updated') {
                runtimeVersion++
                void refresh()
                return
              }
              if (update.type === 'approvals_cleaned') {
                runtimeVersion++
                useSettled.setState(new Set<string>(), true)
                void refresh()
                return
              }
              if (update.type === 'notification_created') {
                const ntfProjectId = update.project_id ?? update.notification?.project_id
                const noticeAllowed = matchesNoticeScope(
                  ntfProjectId,
                  update.source_ref?.session_key ?? update.notification?.source_ref?.session_key,
                  resolveAllowedProjects(snapshot.overview, {
                    global: scope.global,
                    projectId: !scope.global ? webWorkspace.projectId : undefined,
                  }),
                  scope.global,
                )
                if (noticeAllowed) {
                  workspaceNotice({
                    type: 'human_notify',
                    request_id:
                      update.notification_id ??
                      update.notification?.notification_id ??
                      update.dedup_key ??
                      `ntf:${Date.now()}`,
                    title: update.title ?? update.notification?.title,
                    message:
                      update.summary ??
                      update.notification?.summary ??
                      update.body ??
                      update.message ??
                      update.title,
                  })
                }
                runtimeVersion++
                if (!timer) schedule(120)
                return
              }
              if (update.type === 'notification_read') {
                const readId = update.notification_id
                if (readId && snapshot.overview?.unread_notifications) {
                  const prevList = snapshot.overview.unread_notifications
                  const nextList = prevList.filter((item) => item.notification_id !== readId)
                  if (nextList.length !== prevList.length) {
                    publish({
                      ...snapshot,
                      overview: {
                        ...snapshot.overview,
                        unread_notifications: nextList,
                        unread_notifications_count: Math.max(
                          0,
                          (snapshot.overview.unread_notifications_count ?? prevList.length) - 1,
                        ),
                      },
                    })
                  }
                }
                runtimeVersion++
                if (!timer) schedule(120)
                return
              }
              if (update.type === 'session_created') sessionMembershipChanged()
              if (update.type === 'session_deleted') sessionMembershipChanged(key)
              if (key && (update.type === 'session_archived' || update.type === 'session_unarchived')) {
                const archived = update.type === 'session_archived'
                summarize(key, { archived })
                sessionMembershipChanged(key, archived)
              }
              if (isSessionCrossCheckoutDerived(update)) {
                const allowed = matchesNoticeScope(
                  update.project_id,
                  update.source_session_key,
                  resolveAllowedProjects(snapshot.overview, {
                    global: scope.global,
                    projectId: !scope.global ? webWorkspace.projectId : undefined,
                  }),
                  scope.global,
                )
                if (allowed) {
                  handleCrossCheckoutDerived(update, refreshOverview)
                  runtimeVersion++
                  if (!timer) schedule(120)
                }
                return
              }
              if (update.type === 'session_meta_updated' && key) {
                const meta = update.meta ?? update
                const archived = useSummaries.getState()[key]?.archived
                setSessionTitle(key, meta.display_title || meta.title)
                summarize(key, meta)
                if (typeof meta.archived === 'boolean' && archived !== undefined && meta.archived !== archived)
                  sessionMembershipChanged(key, meta.archived)
              }
              if (
                ['approval_created', 'approval_settled', 'human_notify', 'turn_done'].includes(update.type)
              ) {
                const id = update.request_id ?? update.card?.request_id
                const existingSummary = key ? useSummaries.getState()[key] : undefined
                const isMeetingTurn =
                  !!key &&
                  (key.startsWith('web:meeting:') ||
                    existingSummary?.session_mode === 'meeting' ||
                    existingSummary?.is_group === true ||
                    update.session_mode === 'meeting' ||
                    update.is_group === true)
                const suppressTurnNotice =
                  update.type === 'turn_done' &&
                  (isMeetingTurn ? update.notify_user !== true : update.notify_user === false)
                if (update.type === 'turn_done' && key) {
                  summarize(key, {
                    execution_state: update.status === 'failed' ? 'failed' : 'idle',
                    completed_unread: update.status !== 'failed' && !suppressTurnNotice,
                    ...(update.notify_user !== undefined ? { notify_user: update.notify_user } : {}),
                    ...(update.project_id ? { project_id: update.project_id } : {}),
                  })
                  if (snapshot.overview) {
                    publish({ ...snapshot, overview: withoutActiveSession(snapshot.overview, key) })
                  }
                }
                if (id && !suppressTurnNotice) {
                  const eventProjectId =
                    update.project_id ??
                    update.card?.project_id ??
                    (key ? useSummaries.getState()[key]?.project_id : undefined)
                  const noticeAllowed =
                    update.type === 'approval_settled' ||
                    matchesNoticeScope(
                      eventProjectId,
                      key,
                      resolveAllowedProjects(snapshot.overview, {
                        global: scope.global,
                        projectId: !scope.global ? webWorkspace.projectId : undefined,
                      }),
                      scope.global,
                    )
                  if (noticeAllowed) {
                    workspaceNotice({
                      type: update.type,
                      session_key: key,
                      request_id: id,
                      title: update.title || update.card?.prompt?.title,
                      message: update.message || update.text || update.body || update.title,
                    })
                  }
                }
              }
              if (isSessionRuntimeChanged(update)) {
                setSessionTitle(update.session_key, update.title ?? undefined)
                summarize(update.session_key, update)
                if (snapshot.overview && !isExecutingState(update.execution_state)) {
                  publish({
                    ...snapshot,
                    overview: withoutActiveSession(snapshot.overview, update.session_key),
                  })
                }
                runtimeVersion++
                for (const listener of runtimeListeners) listener(update)
              }
              if (
                ['chat_message', 'chat_message_created'].includes(update.type) &&
                update.message?.id &&
                update.message.id === lastSent
              )
                return
            } catch {
              /* Unknown events still invalidate mounted reads. */
            }
          }
          if (!timer) schedule(120)
        }
        source.onmessage = receive
        for (const type of [
          ...instanceEvents,
          'quota_updated',
          'decision_settings_updated',
          'session_runtime_changed',
          'session.cross_checkout_derived',
          'session_meta_updated',
          'session_created',
          'session_deleted',
          'session_archived',
          'session_unarchived',
          'approval_created',
          'approval_settled',
          'approvals_cleaned',
          'notification_created',
          'notification_read',
          'human_notify',
          'turn_done',
        ])
          source.addEventListener?.(type, receive as EventListener)
        source.onerror = () => {
          if (signal.aborted || source !== stream) return
          source?.close()
          source = undefined
          schedule(3000)
        }
      }
      if (!source) schedule(30000)
    } catch (error) {
      if (signal.aborted) return
      supported = false
      source?.close()
      source = undefined
      publish({ ...scope, error: error instanceof Error ? error.message : tr('supervisor.supervisorOffline') })
      schedule(30000)
    } finally {
      busy = false
      if (again && !signal.aborted) {
        again = false
        schedule(0)
      }
    }
  }
  // Zustand notifies synchronously and only once per normalized request ID,
  // even if the reply ACK, ask_closed and SSE echo all arrive together.
  const stopSettlements = useSettled.subscribe((ids) => {
    if (!ids.size) return // Workspace reset.
    // An older scoped GET can still include a settled ask in its global count.
    runtimeVersion++
    if (snapshot.overview)
      publish({ ...snapshot, overview: withoutSettled(snapshot.overview, scope.global, true) })
    schedule(120)
  })
  const stopForeground = observeForeground((now, hiddenMs) => {
    if (now - lastResume < resumeCooldownMs) return
    const broken = typeof EventSource !== 'undefined' && (!source || source.readyState !== EventSource.OPEN)
    if (!broken && (now - lastOverview < resumeCooldownMs ||
      (hiddenMs < staleAfterHiddenMs && now - lastActivity < idleTransportMs))) return
    lastResume = now
    if (broken) {
      source?.close()
      source = undefined
    }
    // An in-flight overview will establish the replacement stream itself.
    if (!busy) void refresh()
  })
  reload = (onlyIfStale) => {
    if (onlyIfStale && (busy || Date.now() - lastOverview < resumeCooldownMs)) return
    void refresh()
  }
  void refresh()
  return () => {
    stopSettlements()
    stopTitles?.()
    controller.abort()
    source?.close()
    clearTimeout(timer)
    timer = undefined
    stopForeground()
    reload = undefined
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    snapshot = initial()
    stop = observe(snapshot)
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      stop?.()
      lastSent = undefined
      snapshot = initial()
    }
  }
}

export function refreshOverview() {
  reload?.()
}
// Several visible sockets can open together after one foreground check.
export function refreshOverviewOnConnect() {
  reload?.(true)
}
export function currentSupervisor() {
  return snapshot
}
export function subscribeSupervisor(listener: () => void) {
  return subscribe(listener)
}
export function useSupervisor() {
  return useSyncExternalStore(subscribe, () => snapshot)
}

export function change<T>(url: string, method: 'PUT' | 'PATCH' | 'DELETE', body?: object) {
  return request<T>(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
}
export const enc = encodeURIComponent
export function query(path: string, params: Record<string, string | undefined | null>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value)
  return search.size ? path + '?' + search : path
}
export function projectApiBase(project: SupervisorProject): string | undefined {
  if (webWorkspace.mode !== 'multi-project') return webWorkspace.apiBase
  const slug = project.zennotes_slug ?? (project.project_id === webWorkspace.projectId ? webWorkspace.workspaceBase.split('/').pop() : undefined)
  if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return
  return `${webWorkspace.deploymentBase}/p/${slug}/api`
}
