import type { CheckoutOccupancy, HostState, QuotaPool, WebSession } from './web-chat'
export type {
  CheckoutOccupancy,
  HostState,
  QuotaPool,
  SessionCrossCheckoutDerived,
  SessionRuntimeChanged,
} from './web-chat'
/** Same-origin znserver /maxa/supervisor/v1 wire types. */
export type AutomationTier = 'observe' | 'supervised'

export interface Page<T> {
  items: T[]
  next_cursor: string | null
  has_more: boolean
  total_count: number
}
export interface MessagePage extends Omit<Page<ChatMessage>, 'next_cursor'> {
  oldest_id: number | null
}
export type StorageTarget =
  | 'mandate_run_blobs'
  | 'radar_lead_archived'
  | 'chat_thread_archived'
  | 'decision_audit'
  | 'trigger_log'
  | 'inbound_queue'
  | 'orphan_workers'
export interface StorageCleanup {
  target: StorageTarget
  older_than_days?: number
  export_archive?: boolean
  dry_run: boolean
  confirm?: boolean
}
export interface CleanupResult {
  estimated_bytes?: number
  archive_path?: string
  archive_bytes?: number
  matched_count: number
  deleted_count: number
  warning: string | null
  db_bytes?: number
  wal_bytes?: number
}
export interface VacuumResult {
  before_db_bytes: number
  after_db_bytes: number
  reclaimed_bytes: number
  freelist_bytes: number
  auto_vacuum_mode: 'none' | 'full' | 'incremental'
}
export interface StorageStats {
  page_size: number
  page_count: number
  freelist_count: number
  freelist_bytes: number
  reclaimable_ratio: number
  auto_vacuum_mode: VacuumResult['auto_vacuum_mode']
  vacuum_recommended: boolean
  blob_bytes: number
  archives_bytes: number
  archive_count: number
  db_bytes: number
  wal_bytes: number
  log_bytes: number
  orphan_worker_count: number
  tables: Record<string, Record<string, number>>
}
export type ThreadList = Page<ChatThread>
export interface TagDefinition {
  tag_id: string
  name: string
  description: string
  routing_hint: string
  project_id: string | null
  enabled: boolean
  revision: number
  created_at: string
  updated_at: string
}
export type TagInput = Omit<TagDefinition, 'revision' | 'created_at' | 'updated_at'>
export interface ProjectMeta {
  responsibility?: string
  routing_rules?: { keywords?: string[]; scope_notes?: string; exclusions?: string[] }
}
export interface SupervisorProject extends ProjectMeta {
  project_id: string
  name: string
  alias?: string | null
  /** Relative to the current workspace's supervisor /v1 endpoint. */
  icon_path?: string | null
  preview_path?: string | null
  background_path?: string | null
  project_root: string
  zennotes_slug: string | null
  registry_revision: number
  automation_tier: AutomationTier
  enabled: boolean
  available: boolean
  availability_error: string | null
  worktree_scope: 'listed' | 'repository'
  checkouts: Checkout[]
  approved_checkouts: { path: string; available: boolean; error: string | null }[]
  open_mandates: number
  active_mandates: number
  unavailable_checkout_session_count?: number
}

export interface ConfigChangePrompt {
  proposal_id: string
  action:
    | `${'radar' | 'cron'}.${'create' | 'update' | 'toggle' | 'delete'}`
    | 'radar.deep_research'
    | 'tag.upsert'
    | 'tag.delete'
    | 'project.update_meta'
  target_kind: string
  target_id: string
  base_revision: number | null
  rationale: string
  capsules: { label: string; value: string }[]
  diff_summary: unknown
  payload: Record<string, unknown>
}
export interface ApprovalCard {
  request_id: string
  mandate_id: string | null
  project_id: string | null
  kind:
    | 'ask'
    | 'risk_gate'
    | 'takeover'
    | 'pipeline_blocked'
    | 'memory_write'
    | 'radar_upgrade'
    | 'meeting_verdict'
    | 'config_change'
  status: 'pending' | 'settled'
  resolution?: Record<string, unknown> | null
  settled_at?: string | null
  prompt: Record<string, unknown> &
    Partial<
      Omit<MemoryChange, 'action'> & RadarUpgrade & MeetingVerdict & Omit<ConfigChangePrompt, 'action'>
    > & {
      action?: string
    }
  created_at: string
}

export interface ApprovalSettlement {
  settled: boolean
  already_settled: boolean
  settled_by_channel: string | null
  card: ApprovalCard
}

export interface SupervisorTrigger {
  id: string
  project_id: string | null
  source_kind: string
  source_key: string
  payload: Record<string, unknown>
  created_at: string
}

export interface SupervisorDecision {
  id: string
  suite_id: string
  backend: string
  target_ref: string
  verdict: Record<string, unknown>
  verdict_summary?: string | null
  created_at: string
  overruled_at: string | null
}

export interface GlobalHostStatus {
  host_state: HostState
  active_exec_key?: string | null
  active_exec_keys?: string[]
  occupancy: CheckoutOccupancy | null
  occupying_sessions?: CheckoutOccupancy[]
}

export type NotificationKind = 'daily_report' | 'run_failed' | 'minutes' | 'run_notice'
export type NotificationStatus = 'unread' | 'read'

export interface NotificationItem {
  notification_id: string
  dedup_key: string
  kind: NotificationKind
  project_id: string
  title: string
  summary: string
  body?: string
  source_ref?: {
    target_kind?: string
    vault_scope?: string
    note_path?: string
    cron_job_id?: string
    run_id?: string
    session_key?: string
    message_id?: string
    [key: string]: unknown
  }
  action_spec?: {
    retry_mandate_id?: string
    [key: string]: unknown
  }
  status: NotificationStatus
  content_sha256: string
  created_at: string
  updated_at: string
  read_at: string | null
}

export interface NotificationPage {
  items: NotificationItem[]
  next_cursor: string | null
  unread_count: number
}

export interface NotificationsReadBody {
  notification_ids?: string[]
  dedup_key?: string
  note_path?: string
  project_id?: string
  mark_all?: boolean
}

export interface NotificationsReadResult {
  updated_count: number
  notification_ids: string[]
  unread_count: number
}

export interface NotificationsCleanupBody {
  status_scope: 'read' | 'all'
  project_id?: string | null
  older_than_days?: number
  dry_run?: boolean
  confirm?: boolean
}

export interface NotificationsCleanupResult {
  dry_run: boolean
  confirm: boolean
  matched: number
  deleted: number
}

export interface GlobalDailyReport {
  date: string
  is_today: boolean
  note_path: string
  title: string
  tldr: string
  sections: string[]
  dedup_key: string
  read: boolean
}

export interface ProjectDailyDigest {
  window_date: string
  summary: string
  completed: string[]
  decisions: string[]
  open_items: string[]
}

export interface GlobalHomeSummary {
  scope: 'global'
  report: GlobalDailyReport | null
  pending_memory_proposals: number
  fleet_summary: {
    active_projects: number
    enabled_projects: number
  }
}

export interface ProjectHomeSummary {
  scope: 'project'
  project_id: string
  digest: ProjectDailyDigest | null
  fallback: {
    active_branch: string | null
    latest_main_session: {
      session_key: string
      title: string
      summary: string
      updated_at: string | null
    } | null
    global_report_note_path: string | null
  }
}

export type HomeSummary = GlobalHomeSummary | ProjectHomeSummary

export interface EventFeedTarget {
  kind: 'pipeline' | 'report' | 'minutes' | 'cron' | 'session' | 'maxa'
  ref: string
  query?: Record<string, string>
}

export interface EventFeedItem {
  event_id: string
  kind: string
  project_id: string
  project_label: string
  title: string
  summary: string
  occurred_at: string
  target: EventFeedTarget
}

export interface EventFeedResponse {
  items: EventFeedItem[]
}

export interface ExtensionHomeCardManifest {
  id: string
  title: string
  title_i18n?: Record<string, string>
  workspaces: ('global' | 'project')[]
  size?: 'sm' | 'md' | 'lg'
  order?: number
  default_visible?: boolean
  target_view: string
}

export interface HomeCardBadge {
  label?: string
  count?: number
  tone?: 'accent' | 'danger' | 'neutral'
}

export interface HomeCardMetric {
  label: string
  value: string | number
}

export interface HomeCardItem {
  id: string
  title: string
  meta?: string
  targetQuery?: Record<string, string>
}

export interface HomeCardSummary {
  empty?: boolean
  hideWhenEmpty?: boolean
  badge?: HomeCardBadge | null
  metrics?: HomeCardMetric[]
  items?: HomeCardItem[]
}

export interface HomeCardLoadArgs {
  workspace: 'global' | 'project'
  signal: AbortSignal
  gitSummary?: unknown
  bundleIndex?: unknown
}

export type HomeCardRegistration =
  | {
      mode?: 'summary'
      load: (args: HomeCardLoadArgs) => Promise<HomeCardSummary>
      pollIntervalMs?: number
    }
  | {
      mode: 'component'
      Component: unknown
    }

export interface SupervisorOverview {
  registry_revision: number
  needs_you: ApprovalCard[]
  needs_you_count: number
  global_needs_you_count: number
  other_pending_count: number
  unread_notifications?: NotificationItem[]
  unread_notifications_count?: number
  global_unread_notifications_count?: number
  other_unread_notifications_count?: number
  active_mandates: ActiveMandate[]
  global_paused: boolean
  project_paused: Record<string, boolean>
  agy_quota: Quota
  codex_quota?: CodexQuota
  idle_status?: IdleStatus
  roles_catalog?: { role_id: string; display_name: string; description: string; read_only: boolean; icon?: string; tags?: string[] }[]
  channel_health: ChannelHealth
  fleet: SupervisorProject[]
  global_host?: GlobalHostStatus | null
  unmanaged_candidates: { name: string; path: string; exists: boolean }[]
  triggers: SupervisorTrigger[]
  decision_audit: SupervisorDecision[]
  suite_thresholds: Record<string, number>
  budget: {
    daily_spend_usd: number
    daily_soft_cap_usd: number
    monthly_spend_usd: number
    monthly_soft_cap_usd: number
    daily_tokens: number
    budget_exceeded: boolean
    active_provider?: string
    active_model?: string
    active_zdr?: boolean
    circuit_breaker?: DecisionCircuitBreaker
  }
  store_quarantined: boolean
}

export interface DecisionCircuitBreaker {
  state: string
  blocking: boolean
  reason: string | null
  status_code: number | null
  cooldown_until: string | null
  cooldown_remaining_s: number
  consecutive_transient_failures: number
  requests_last_60s: number
  max_requests_per_minute: number
  key_fingerprint?: string | null
}
export interface DecisionModelOption {
  id: string
  label: string
  default: boolean
  zdr_verified: boolean
  price_input_per_1m_usd: number | null
}
export interface DecisionProviderOption {
  id: string
  label: string
  key_configured: boolean
  key_env_name: string
  supports_zdr: boolean
  models: DecisionModelOption[]
}
export interface DecisionSettingsActive {
  provider: string
  model: string
  zdr: boolean
  key_configured: boolean
  endpoint_host: string | null
  updated_at: string | null
}
export interface DecisionSettingsEnvDefault {
  provider: string
  model: string
  zdr: boolean
}
export interface DecisionSettings {
  source: 'kv' | 'env'
  active: DecisionSettingsActive
  env_default: DecisionSettingsEnvDefault
  providers: DecisionProviderOption[]
  circuit_breaker: DecisionCircuitBreaker
}
export type DecisionSettingsUpdate =
  | { provider: string; model?: string; zdr?: boolean }
  | { reset_to_env: true }
export interface DecisionSettingsUpdateResponse extends DecisionSettings {
  ok: true
  reloaded: boolean
  breaker_reset: boolean
}
export interface DecisionProbeResult {
  ok: boolean
  provider: string
  model: string
  resolved_model?: string | null
  latency_ms?: number | null
  input_tokens?: number | null
  cost_micro_usd?: number | null
  status_code?: number | null
  reason?: string | null
  circuit_breaker: DecisionCircuitBreaker
}

export interface MemoryDocument {
  path: string
  rel_path: string
  project_id?: string
  exists: boolean
  chars: number
  limit: number
  ratio: number
  updated_at: string | null
  sha256: string
  read_only: boolean
}
export interface MemoryOverview {
  global: MemoryDocument
  project: MemoryDocument | null
  pending_proposals_count: number
}
export interface MemoryChange {
  target: 'global_agents' | 'project_agents'
  target_path: string
  pinned_sha256: string
  action: 'add' | 'patch' | 'remove' | 'batch'
  source_mandate_id: string | null
  operations: Array<
    | { op: 'add'; content: string }
    | { op: 'patch'; old_text: string; new_text: string }
    | { op: 'remove'; old_text: string }
  >
  matched_entries: { op_index: number; matched_entry: string; entry_sha256: string }[]
}

export interface MemoryProposal extends MemoryChange {
  id: string
  status: string
  created_at: string
  resolved_at: string | null
  approval_request_id: string | null
}

export interface RadarUpgrade {
  source_id: string
  risk_tier: string
  diff: { collector_yaml_diff: string; parser_py_diff: string }
  shadow_samples: { lead_id: string; title: string; url: string }[]
}

export interface RadarCollector {
  default_tags?: string[]
  association_hint?: string
  latest_lead_seq?: number
  last_success_at?: string | null
  revision?: number
  source_id: string
  category: 'github' | 'competitor' | 'social'
  risk_tier: string
  status: 'active' | 'observe' | 'degraded' | 'quarantined' | 'paused'
  observe_passes: number
  interval_minutes: number
  precision_14d: number | null
  last_error_kind: string | null
  target_project: string | null
  adapter: string
  has_backup: boolean
}

export type RadarFeedback = 'useful' | 'noise'
export interface RadarLead {
  matched_tags?: string[]
  lead_seq?: number
  archived: boolean
  id: string
  source_id: string
  first_seen_at: string
  shadow: 0 | 1
  status: string
  score: (Record<string, unknown> & { is_relevant_prob?: number | null; confidence?: number | null }) | null
  payload: { title?: string; url?: string; summary?: string }
  user_feedback: RadarFeedback | null
  deep_research_id: string | null
  deep_research_status: string | null
  deep_research_report_path: string | null
}

export interface ResearchLaunch {
  lead_id: string
  deep_research_id: string
  status: string
}

export type AttendMode = 'unattended'
export interface MeetingPack {
  icon?: string
  unattended_recommended?: boolean
  type: string
  display_name: string
  description: string
  manager_role: string
  require_human_verdict: boolean
  verdicts: string[]
  seats: { role: string; icon?: string; optional: boolean; defer_early: boolean; mandate: string }[]
}
export interface MeetingVerdict {
  meeting_type: string
  verdicts: string[]
  pipeline_ref: string
  schedule: string
  artifact_preview: unknown
}
export interface MeetingResult {
  meeting_type?: string | null
  verdict?: string | null
  minutes_path?: string | null
}
export interface MeetingThread extends MeetingResult {
  session_kind?: 'chat' | 'single_role' | 'meeting' | 'auto'
  display_name?: string
  attend_mode?: AttendMode
  pipeline_ref?: string
  schedule?: string
}
export interface MeetingMessage extends MeetingResult {
  speaker_role?: string | null
  speaker_label?: string | null
}

export interface Checkout {
  path: string
  label: string
  is_primary: boolean
  available: boolean
  error: string | null
  branch: string | null
  ahead: number
  behind: number
  dirty: boolean
  responsibility: string
  host_state: HostState
  locked_by_local_nvim?: boolean
  occupancy: CheckoutOccupancy | null
  occupying_sessions?: CheckoutOccupancy[]
  pending_ask_id?: string | null
}
export interface ActiveMandate {
  id: string
  project_id: string
  checkout: string
  status: string
  updated_at: string
  value: {
    summary?: string
    target_role?: string
    pipeline_slug?: string
    pipeline_ref?: string | null
    schedule?: string | null
    meeting_type?: string
    worker_started_at_iso?: string | null
    thread_key?: string
    message_id?: string
    last_error?: string | null
    blocked_reason?: string | null
  }
}
export interface ConversationDecision {
  audit_id: string | null
  auto_routed: boolean
  session_kind: 'single_role' | 'meeting'
  role_or_meeting: string
  degraded: boolean
}
export interface CreateThread {
  scope: 'project' | 'global'
  project_id?: string | null
  checkout?: string | null
  default_role?: string | null
  title?: string | null
  session_kind?: 'single_role' | 'meeting' | 'auto'
  initial_message?: string | null
  meeting_type?: string
}
export interface ChatThread extends MeetingThread {
  session_key?:string
  decision_meta?: ConversationDecision
  nvim_session_id: string | null
  nvim_save_id: string | null
  thread_mode: 'single_role' | 'meeting' | 'global_assistant' | 'channel_mirror'
  archived: boolean
  is_current_active?: boolean
  external_ref?:
    | (MeetingThread & {
        intent_decision?: ConversationDecision
        resolved_role_id?: string
        auto_title_pending?: boolean
      })
    | null
  thread_key: string
  scope: 'project' | 'global'
  title: string
  project_id: string | null
  checkout: string | null
  default_role: string
  channel: 'web' | 'telegram' | 'wecom'
  last_message_at: string | null
}
export interface ChatMessage extends MeetingMessage {
  meta?:
    | (MeetingMessage & {
        kind?: string // handoff_boundary marks a transition, not a chat bubble
        predecessor_save_id?: string
        successor_save_id?: string
        session_id?: string
        save_id?: string
        worker_msg_id?: string
      })
    | null
  id: string
  thread_key: string
  sender: string
  direction: 'inbound' | 'outbound' | 'system'
  body_md: string
  mandate_id: string | null
  run_id: string | null
  role_id: string | null
  delivery_status: string
  created_at: string
}
interface RunFields {
  run_id: string
  mandate_id: string
  project_id: string
  checkout: string | null
  role_id: string
  source_kind: string
  thread_key: string | null
  cron_job_id: string | null
  trial: boolean
  status: string
  blocked_reason: string | null
  summary: string
  duration_ms: number | null
  started_at: string
  finished_at: string | null
}
export interface RunSummary extends RunFields {
  has_log: boolean
  log_bytes: number
}
export interface MandateRun extends RunFields, MeetingResult {
  meta?: MeetingResult | null
  log_redacted: string
  receipt: (Record<string, unknown> & MeetingResult & { meta?: MeetingResult }) | null
}
export interface IdleStatus {
  is_idle: boolean
  interactive_busy_instances: number
  headless_busy_workers: number
  supervisor_active_jobs: number
  quiet_sec?: number
  last_busy_at?: string | null
}
export interface CalendarDay {
  day: string
  is_workday: boolean
  holiday_name: string
  source: string
}
export interface CollectorPreview {
  ok?: boolean
  error?: string | null
  error_kind?: string | null
  reason?: string | null
  message?: string | null
  detail?: string | null
  http_status: number | null
  adapter: string
  item_count: number
  dedup_count: number
  sanitized: boolean
  sample_items: { dedup_key: string; title: string; url: string; summary: string }[]
}
export interface ChannelHealth {
  bridge_stale: boolean
  received_at: string | null
  telegram?: {
    configured: boolean
    polling_healthy: boolean
    bot_username: string | null
    display_name?: string | null
    notify_enabled?: boolean
    ask_enabled?: boolean
    private_topics_enabled: boolean
    bound_topics_count: number
    last_poll_ok_at: string | null
    last_error: string | null
  }
  wecom?: {
    configured: boolean
    ws_connected: boolean
    ice_broken: boolean
    display_name?: string | null
    notify_enabled?: boolean
    ask_enabled?: boolean
    owner_count: number
    last_ping_at: string | null
    last_error: string | null
  }
}
export type ChannelId = 'telegram' | 'wecom'
export interface ChannelSettingsEntry {
  display_name?: string | null
  notify_enabled?: boolean
  ask_enabled?: boolean
}
export interface ChannelSettingsUpdate {
  channel: ChannelId
  display_name?: string | null
  notify_enabled?: boolean
  ask_enabled?: boolean
}
export interface ChannelSettingsResponse {
  ok: true
  channel: ChannelId
  display_name?: string | null
  notify_enabled?: boolean
  ask_enabled?: boolean
  settings: Partial<Record<ChannelId, ChannelSettingsEntry>>
}
export interface TelegramTopic {
  thread_id: number
  topic_name: string
  project_id: string
  deep_link: string
  created_at: string
}
export type QuotaStatus = 'complete' | 'ok' | 'unavailable'
export type QuotaProvider = 'antigravity' | 'codex' | 'all'
export interface QuotaCredits {
  has_credits?: boolean
  unlimited?: boolean
  balance?: string | number | null
}
export interface QuotaBucket {
  id: string
  pool?: QuotaPool
  window: '5h' | 'weekly'
  remaining_fraction: number
  remaining_percent?: number
  reset_at?: number | string | null
}
export type QuotaWindow = QuotaBucket
export type QuotaPools = Partial<Record<QuotaPool, Partial<Record<'5h' | 'weekly', QuotaBucket>>>>
export interface QuotaAccount {
  account_id: string
  is_default: boolean
  status: QuotaStatus
  stale: boolean
  updated_at?: number | null
  last_attempt_at?: number
  last_error?: string | null
  last_error_message?: string | null
  plan_type?: string | null
  credits?: QuotaCredits | null
  groups?: { name: string; buckets: QuotaBucket[] }[]
  pools?: QuotaPools
}
export interface Quota extends Partial<
  Pick<
    QuotaAccount,
    'stale' | 'updated_at' | 'last_error' | 'last_error_message' | 'groups' | 'pools' | 'plan_type' | 'credits'
  >
> {
  status: QuotaStatus
  age_seconds?: number | null
  ttl_seconds?: number | null
  reason?: string | null
  message?: string | null
  error?: string | null
  accounts?: QuotaAccount[]
  cached_at_ms?: number
  coalesced?: boolean
  default_account_id?: string | null
  deep_research?: { daily_used: number; daily_limit: number; monthly_used: number; monthly_limit: number }
}
export type CodexQuota = Quota
export interface QuotaRefreshResponse extends Partial<Quota> {
  agy_quota?: Quota
  codex_quota?: CodexQuota
}
export interface QuotaUpdatedEvent extends Partial<Quota> {
  type?: 'quota_updated'
  agy_quota?: Quota
  codex_quota?: CodexQuota
  quota?: Quota
}
/** Keep workspace selection, credentials, cancellation and error mapping in the host transport. */
export function supervisorClient(
  base: string,
  transport: {
    request<T>(url: string): Promise<T>
    post<T>(url: string, body: object): Promise<T>
    change<T>(url: string, method: 'PUT' | 'PATCH' | 'DELETE', body?: object): Promise<T>
  },
) {
  const { request, post, change } = transport
  const enc = encodeURIComponent
  return {
    refreshQuota: (body?: { provider?: QuotaProvider }) =>
      post<QuotaRefreshResponse>(base + '/quota/refresh', body ?? {}),
    updateChannelSettings: (body: ChannelSettingsUpdate) =>
      change<ChannelSettingsResponse>(`${base}/channels/settings`, 'PUT', body),
    getDecisionSettings: () => request<DecisionSettings>(base + '/decisions/settings'),
    updateDecisionSettings: (body: DecisionSettingsUpdate) =>
      change<DecisionSettingsUpdateResponse>(base + '/decisions/settings', 'PUT', body),
    probeDecisionSettings: () => post<DecisionProbeResult>(base + '/decisions/settings/probe', {}),
    tags: (project_id?: string, enabled?: boolean) => {
      const query = new URLSearchParams()
      if (project_id) query.set('project_id', project_id)
      if (enabled != null) query.set('enabled', enabled ? '1' : '0')
      return request<{ items: TagDefinition[] }>(base + '/tags' + (query.size ? '?' + query : ''))
    },
    createTag: (body: TagInput) => post<TagDefinition>(base + '/tags', body),
    updateTag: (id: string, body: Omit<TagInput, 'tag_id'> & { base_revision?: number }) =>
      change<TagDefinition>(`${base}/tags/${enc(id)}`, 'PUT', body),
    deleteTag: (id: string, confirm: true) =>
      change<void>(`${base}/tags/${enc(id)}?confirm=${confirm}`, 'DELETE'),
    updateProjectMeta: (id: string, body: ProjectMeta & { base_revision?: number }) =>
      change<unknown>(`${base}/projects/${enc(id)}/meta`, 'PATCH', body),
    createThread: (body: CreateThread) => post<ChatThread>(base + '/sessions', body),
    patchThread: (key: string, body: { title: string } | { archived: boolean }) =>
      change<ChatThread>(`${base}/sessions/${enc(key)}`, 'PATCH', body),
    forkSession: (key: string, body?: { up_to_cycle?: number; target_checkout?: string }) =>
      post<WebSession>(`${base}/sessions/${enc(key)}/fork`, body ?? {}),
    idleStatus: () => request<IdleStatus>(base + '/idle/status'),
    calendarDays: (year: number, month?: number) =>
      request<{ days: CalendarDay[] }>(
        `${base}/calendar/days?year=${year}` + (month ? `&month=${String(month).padStart(2, '0')}` : ''),
      ),
    setCalendarDay: (day: string, body: Pick<CalendarDay, 'is_workday' | 'holiday_name'>) =>
      change<CalendarDay>(`${base}/calendar/days/${enc(day)}`, 'PUT', body),
    storageStats: () => request<StorageStats>(base + '/storage/stats'),
    cleanupStorage: (body: StorageCleanup) => post<CleanupResult>(base + '/storage/cleanup', body),
    vacuum: (body: { mode: 'full' | 'incremental'; pages?: number; confirm: true }) =>
      post<VacuumResult>(base + '/storage/vacuum', body),
    listNotifications: (params?: {
      project_id?: string | null
      scope?: 'global' | 'projects' | 'all'
      status?: 'unread' | 'read' | 'all'
      kind?: NotificationKind | ''
      q?: string
      limit?: number
      cursor?: string | null
    }) => {
      const query = new URLSearchParams()
      if (params?.project_id) query.set('project_id', params.project_id)
      if (params?.scope) query.set('scope', params.scope)
      if (params?.status) query.set('status', params.status)
      if (params?.kind) query.set('kind', params.kind)
      if (params?.q) query.set('q', params.q)
      if (params?.limit != null) query.set('limit', String(params.limit))
      if (params?.cursor) query.set('cursor', params.cursor)
      return request<NotificationPage>(base + '/notifications' + (query.size ? '?' + query : ''))
    },
    markNotificationsRead: (body: NotificationsReadBody) =>
      post<NotificationsReadResult>(base + '/notifications/read', body),
    markNotificationRead: (notificationId: string) =>
      post<NotificationItem>(`${base}/notifications/${enc(notificationId)}/read`, {}),
    cleanupNotifications: (body: NotificationsCleanupBody) =>
      post<NotificationsCleanupResult>(base + '/notifications/cleanup', body),
    getHomeSummary: (projectId?: string | null) => {
      const query = new URLSearchParams()
      if (projectId) query.set('project_id', projectId)
      return request<HomeSummary>(base + '/home/summary' + (query.size ? '?' + query : ''))
    },
    getEventsFeed: (params?: {
      project_id?: string | null
      scope?: 'global' | 'projects' | 'all'
      limit?: number
    }) => {
      const query = new URLSearchParams()
      if (params?.project_id) query.set('project_id', params.project_id)
      if (params?.scope) query.set('scope', params.scope)
      if (params?.limit != null) query.set('limit', String(params.limit))
      return request<EventFeedResponse>(base + '/events/feed' + (query.size ? '?' + query : ''))
    },
  }
}

export interface ProjectFileTarget {
  project_id: string
  checkout: string
  path: string
  line?: number
  endLine?: number
}
export interface ProjectFileIndex {
  items: (string | {path: string})[]
}
export interface ProjectFile {
  path: string
  content: string
  language?: string
  truncated?: boolean
}
export interface RecipeParameter {
  name: string
  required?: boolean
  default?: string | null
}
export interface RecipeCatalog {
  checkout: string
  just_available: boolean
  recipes: ProjectRecipe[]
}
export interface ProjectRecipe {
  name: string
  doc?: string | null
  parameters?: (RecipeParameter | string)[]
}
export interface ProjectTerminalExec {
  project_id: string
  checkout: string
  command: string
  argv?: string[]
  title?: string
}
