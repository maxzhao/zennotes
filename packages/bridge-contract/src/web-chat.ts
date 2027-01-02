export type ExecutionState = 'idle' | 'queued' | 'running' | 'waiting_ask' | 'failed'
export type HostState = 'sleeping' | 'starting' | 'ready' | 'degraded'
export interface ActionPermissions {
  can_send: boolean
  can_cancel: boolean
  can_answer_ask: boolean
  read_only_reason: string | null
  external_reply_target: { channel: string; label: string } | string | null
}
export interface CheckoutOccupancy {
  session_key: string
  title: string | null
  origin_kind: WebSession['origin_kind']
  execution_state: ExecutionState
  waiting_for?: SessionWait | null
  waiting_child_session_key?: string | null
  member_session_keys?: string[]
}
export type SessionWait = 'input' | 'ask' | 'meeting_verdict' | 'child_meeting'
export type CallerState = 'waiting' | 'delivered' | 'cancelled_by_caller' | 'failed'
export interface SessionExternalRef {
  derived_from_session_key?: string | null
  derived_from_save_id?: string | null
  caller_state?: CallerState
  callerState?: CallerState
  user_present?: boolean
  userPresent?: boolean
  [key: string]: unknown
}
export interface SessionSignals {
  waiting_input?: boolean
  waiting_for?: SessionWait | null
  completed_unread?: boolean
  notify_user?: boolean
}
export interface SessionRuntime extends SessionSignals {
  project_id: string
  checkout: string
  session_key: string
  execution_state: ExecutionState
  host_state?: HostState
  occupancy?: CheckoutOccupancy | null
  waiting_child_session_key?: string | null
  waitingChildSessionKey?: string | null
  member_session_keys?: string[]
  locked_by_local_nvim?: boolean
  action_permissions?: ActionPermissions
  title?: string | null
  origin_kind?: WebSession['origin_kind']
  user_present?: boolean
  auto_initiated?: boolean
}
export type SessionRuntimeChanged = SessionRuntime & { type: 'session_runtime_changed' }
// Only scoped updates can mutate a mounted session. Other SSE payloads still
// invalidate the overview, including notifications without a runtime snapshot.
export function isSessionRuntimeChanged(value: unknown): value is SessionRuntimeChanged {
  if (!value || typeof value !== 'object') return false
  const event = value as Partial<SessionRuntimeChanged>
  return (
    event.type === 'session_runtime_changed' &&
    typeof event.project_id === 'string' &&
    typeof event.checkout === 'string' &&
    typeof event.session_key === 'string' &&
    !!event.session_key &&
    ['idle', 'queued', 'running', 'waiting_ask', 'failed'].includes(event.execution_state ?? '')
  )
}
export interface WorktreeBusy {
  occupying_session_key: string
  occupying_save_id?: string | null
  occupying_title?: string | null
  occupying_origin_kind?: WebSession['origin_kind']
  occupying_sessions?: CheckoutOccupancy[]
  checkout?: string
  status?: string
}
export type SessionProtectionReason = 'active_project_topic_binding'
export interface SessionCrossCheckoutDerived {
  type: 'session.cross_checkout_derived'
  project_id: string
  source_session_key: string
  target_session_key: string
  source_checkout: string
  target_checkout: string
  auto_started: boolean
  worktree_busy: boolean
  title: string
}
export function isSessionCrossCheckoutDerived(value: unknown): value is SessionCrossCheckoutDerived {
  if (!value || typeof value !== 'object') return false
  const event = value as Partial<SessionCrossCheckoutDerived>
  return (
    event.type === 'session.cross_checkout_derived' &&
    typeof event.project_id === 'string' &&
    typeof event.source_session_key === 'string' &&
    !!event.source_session_key &&
    typeof event.target_session_key === 'string' &&
    !!event.target_session_key &&
    typeof event.source_checkout === 'string' &&
    typeof event.target_checkout === 'string' &&
    typeof event.auto_started === 'boolean' &&
    typeof event.worktree_busy === 'boolean' &&
    typeof event.title === 'string'
  )
}
export type SessionOriginKind = 'manual' | 'cron' | 'pipeline' | 'channel' | 'derived'
export interface SessionOriginInfo {
  kind: SessionOriginKind
  cron_job_id?: string | null
  cron_name?: string | null
  run_id?: string | null
  schedule?: string | null
  schedule_id?: string | null
  pipeline_slug?: string | null
  pipeline_ref?: string | null
  stage_id?: string | null
  channel?: string | null
  external_ref?: SessionExternalRef | null
  source_save_id?: string | null
  source_title?: string | null
  direction?: 'chat_to_meeting' | 'meeting_to_chat' | 'call_meeting' | (string & {}) | null
  minutes_path?: string | null
}
export interface MeetingContextInfo {
  usedBytes?: number | null
  limitBytes?: number | null
  percent?: number | null
  source?: 'manager_context_window' | 'fallback_bytes' | 'override_bytes' | string | null
  thresholdPercent?: number | null
}
export interface SessionGenerationItem {
  save_id: string
  generation: number
  title: string
  updated_at?: number | string | null
  turn_count?: number
  is_latest: boolean
  read_only: boolean
}
export interface SessionGenerationsResponse {
  session_key: string
  total: number
  generations: SessionGenerationItem[]
}
export interface SessionGenerationSnapshot extends SessionHistory {
  save_id: string
  is_latest: boolean
  generation: number
  total_generations: number
  total_count: number
  save_id_chain: string[]
  handoffGeneration?: number
  presence?: string
  origin_kind?: SessionOriginKind
  origin?: SessionOriginInfo
  read_only?: boolean
  read_only_reason?: string | null
  user_present?: boolean
  auto_initiated?: boolean
}
export interface WebSession extends SessionSignals {
  session_key: string
  protected?: boolean
  protection_reason?: SessionProtectionReason | null
  title: string
  display_title?: string
  project_id: string
  checkout: string
  checkout_branch: string | null
  checkout_available?: boolean
  checkout_label?: string | null
  is_primary_checkout: boolean
  execution_state: ExecutionState
  locked_by_local_nvim: boolean
  action_permissions: ActionPermissions
  leaf_save_id?: string
  archived: boolean
  session_mode: 'chat' | 'meeting'
  is_group?: boolean
  origin_kind: SessionOriginKind
  origin?: SessionOriginInfo
  channel: 'telegram' | 'wecom' | 'web' | 'nvim'
  cron_job_id?: string
  cron_name?: string
  external_ref?: SessionExternalRef
  meetingContext?: MeetingContextInfo | null
  read_only?: boolean
  read_only_reason?: string | null
  role?: string
  default_role?: string
  meeting_type?: string
  meeting_icon?: string
  handoff_generation?: number
  group_member_count?: number
  minutes_path?: string
  last_run_status?: string | null
  last_error?: string
  loop_active?: boolean
  user_present?: boolean
  auto_initiated?: boolean
}
export type CreateSession = {
  scope: 'project' | 'global'
  project_id?: string
  checkout?: string
} & (
  | { session_kind: 'single_role'; default_role: string }
  | { session_kind: 'meeting'; meeting_type: string; members: string[] }
  | { session_kind: 'auto'; initial_message: string }
)
export type SessionMetaUpdated = {
  type: 'session_meta_updated'
  session_key: string
  meta?: SessionMeta
  title?: string
  display_title?: string
  role?: string
  callerState?: CallerState
  caller_state?: CallerState
  externalRef?: SessionExternalRef
  external_ref?: SessionExternalRef
}
export interface WorkspaceNotice {
  type: 'approval_created' | 'approval_settled' | 'human_notify' | 'turn_done'
  request_id: string
  session_key?: string
  title?: string
  message?: string
  status?: string
  notify_user?: boolean
}
export type AskAnswer = { id: string } & ({ text: string } | { selected: string })
export type AskResponse =
  | { text: string }
  | { selected: string; guidance?: string }
  | { answers: AskAnswer[] }
export interface SessionPage {
  items: WebSession[]
  next_cursor?: string
  has_more: boolean
  total_count: number
}
export interface WebAsset {
  path: string
  name: string
  mimeType: string
  sizeBytes?: number
  mediaUrl?: string
  page?: number
  timestamp?: number
}
export interface MeetingSeat {
  nodeId?: string
  memberId?: string
  alias?: string
  handoffGeneration?: number
  role: string
  seatKind: 'manager' | 'member' | 'departed'
  displayName?: string
  title?: string
  taskTitle?: string | null
  childSaveId?: string | null
  contextPercent?: number | null
  turnsTaken?: number
  status?: string
  currentTool?: string | null
  tool?: string
}
// Historical snapshots may carry disk field names instead of live seat fields.
export type SeatUpdate = Partial<MeetingSeat> & ({ role: string } | { role_id: string }) & {
  role_id?: string
  member_id?: string
  display_name?: string
  seat_kind?: MeetingSeat['seatKind']
  save_id?: string | null
}
export interface MeetingGroup {
  meetingIcon?: string
  meetingType?: string
  running?: boolean
  phase?: string
  members?: SeatUpdate[]
  seats?: SeatUpdate[]
}
export interface ChildActivity {
  id: string
  parentCallId?: string | null
  role?: string
  title?: string
  status?: string
  cycle?: number
  kind?: 'session' | 'meeting'
  startedAt?: number
  elapsedMs?: number
  summary?: string
  steps?: TurnTraceStep[]
  stageTail?: string
  childSaveId?: string | null
  childSessionKey?: string | null
  ephemeral?: boolean
  meetingType?: string
  sourceSaveId?: string | null
  verdict?: string | null
  minutesPath?: string | null
  sharedContextPercent?: number | null
  activeSeats?: string[]
  userPresent?: boolean
}
export interface ChildActivityUpdate extends Partial<ChildActivity> {
  meetingSaveId?: string | null
  childId?: string
  recentSteps?: (TurnTraceStep | LiveToolNode)[]
  liveTools?: LiveToolNode[]
  streamTail?: string
  direction?: 'enter_meeting' | 'return_chat' | 'call_meeting'
}
export interface SessionTreeNode {
  nodeId: string
  memberId?: string
  alias?: string
  parentNodeId?: string | null
  kind: 'manager' | 'member' | 'departed' | 'subagent' | 'meeting'
  childSaveId?: string | null
  childSessionKey?: string | null
  ephemeral?: boolean
  role: string
  displayName?: string
  icon?: string
  title?: string
  taskTitle?: string | null
  backend?: SessionBackendInfo
  status?: string
  currentTool?: string | null
  contextPercent?: number | null
  sharedContextPercent?: number | null
  meetingType?: string
  activeSeats?: string[]
  userPresent?: boolean
  turnsTaken?: number
  handoffGeneration?: number
  canStop?: boolean
  canRemove?: boolean
}
export interface ChildPreviewFrame {
  reset?: boolean
  streamTail?: string
  type: 'child.preview.hydrated' | 'child.preview.delta'
  sessionKey: string
  targetNodeId: string
  clientId: string
  childSaveId?: string
  title?: string
  backend?: SessionBackendInfo
  deltaKind?: 'stream' | 'tool' | 'message' | 'status' | 'handoff'
  messages?: ChildTrace['messages']
  message?: ChildTrace['messages'][number]
  activeStream?: {text: string} | string | null
  delta?: string
  text?: string
  liveTools?: LiveToolNode[]
  tool?: LiveToolNode
  status?: string
  contextPercent?: number | null
  handoffGeneration?: number
}
export interface TreeDelta {
  type: 'session.tree_delta'
  sessionKey: string
  nodes: SessionTreeNode[]
  removedNodeIds?: string[]
}
export interface ChildTrace {
  title?: string
  backend?: SessionBackendInfo
  context_percent?: number | null
  status?: string
  handoff_generation?: number
  leaf_child_save_id?: string
  messages: { role: string; content: string; kind?: string; cycle?: number }[]
  steps?: TurnTraceStep[]
  traces?: { cycle: number; save_id: string; steps?: TurnTraceStep[] }[]
}
export interface PreviewToolItem {
  callId?: string
  name: string
  summary: string
  status?: string
}
export interface ChildPreviewMessage {
  id: string
  cycle: number
  role: 'user' | 'assistant'
  content: string
  tools?: PreviewToolItem[]
  hasTrace?: boolean
  traceToolCount?: number
  createdAt?: string | number
}
export interface ChildPreviewPayload {
  messages: ChildPreviewMessage[]
  tools?: PreviewToolItem[]
  title?: string
  backend?: SessionBackendInfo
  context_percent?: number | null
  handoff_generation?: number
  leaf_child_save_id?: string
  status?: string
}
export interface SettledMessage {
  children?: ChildActivity[]
  id: string
  cycle: number
  // Trace bodies belong only to the on-demand turn endpoint.
  hasTrace?: boolean
  traceToolCount?: number
  role: 'user' | 'assistant' | 'system'
  content: string
  kind?: 'normal' | 'turn_aborted' | 'handoff_boundary'
  attachments?: WebAsset[]
  speaker?: { role: string; label: string }
  createdAt?: number
  diff?: { before: string; after: string }
}
export interface SessionHistory {
  tree?: SessionTreeNode[]
  group?: MeetingGroup
  children?: ChildActivity[]
  session: WebSession
  messages: SettledMessage[]
  meetingContext?: MeetingContextInfo | null
  oldest_cycle?: number
  has_more?: boolean
  next_before_cycle?: number
}
export interface LiveToolNode {
  callId: string
  name: string
  status: string
  summary?: string
  detail?: string
  keepalive?: string
  members?: LiveToolNode[]
  view?: {
    summary?: string | false
    progress?: boolean
    right?: string
    footer?: string
    blocks?: { kind: 'markdown' | 'fold' | 'message'; content: string; title?: string; collapsed?: boolean }[]
  }
}
export interface ChatCompletion {
  trigger: string
  replaceFrom: number
  replaceTo: number
  items: {
    label: string
    insertText: string
    detail?: string
    category?: string
    executionMode: 'insert' | 'action'
  }[]
  total?: number
  truncated?: boolean
}
export interface AskQuestion {
  id: string
  message: string
  mode: 'choice' | 'input' | 'batch'
  choices?: { label: string; value: string }[][]
  parse_mode?: 'Markdown' | 'HTML'
  photo?: string
}
export interface ChatAsk extends AskQuestion {
  requestId: string
  runSeq?: number
  questions?: AskQuestion[]
}
export interface WorkerAsk {
  request_id: string
  run_seq?: number
  params: AskQuestion & { questions?: AskQuestion[] }
}
export interface ClientCall {
  callId: string
  name: string
  args: Record<string, unknown>
}
export interface SessionBackendInfo {
  kind?: string
  provider?: string
  service?: string
  displayName?: string
  model?: string
  modelLabel?: string
  account?: string
  preset?: string
  state?: string
}
export type QuotaPool = 'gemini' | '3p' | 'codex'
export interface SessionUsageWindow {
  window?: string
  label?: string
  remainingPercent?: number
  remainingFraction?: number
  percent?: number
  ratio?: number
  resetAt?: number | string
}
export interface SessionUsageInfo {
  kind: 'acp_windows' | 'http_billing'
  pool?: QuotaPool | (string & {})
  windows?: SessionUsageWindow[] | Partial<Record<'5h' | 'weekly', SessionUsageWindow>>
  planType?: string
  creditsBalance?: string | number | null
  balanceValue?: number
  balanceText?: string
  subscriptionText?: string
  /** Remaining subscription fraction, from 0 to 1. */
  subscriptionRatio?: number
  stale?: boolean
  loading?: boolean
  updatedAt?: number
}
export interface QueuedMessageItem {
  id: string
  text: string
  created_at?: number
}
export interface SessionQueueInfo {
  pending?: number
  count?: number
  items?: QueuedMessageItem[]
}
export interface SessionInfo {
  backend?: SessionBackendInfo
  usage?: SessionUsageInfo
  title?: string
  roleId?: string
  saveId?: string
  context?: { used?: number; limit?: number; percent?: number }
  meetingContext?: MeetingContextInfo | null
  cacheTtl?: number
  queue?: SessionQueueInfo
  loopActive?: boolean
}
/** Gateway snapshots combine disk session attributes with live host metadata. */
export type SessionMeta = SessionInfo &
  Partial<WebSession> & {
    handoffGeneration?: number
    meetingIcon?: string
    meetingType?: string
    role_id?: string
    cache_ttl?: number
    waitingFor?: SessionWait | null
    callerState?: CallerState
    caller_state?: CallerState
    externalRef?: SessionExternalRef
    readOnly?: boolean
    readOnlyReason?: string | null
  }
export type ChatEvent = { sessionKey: string; seq: number } & (
  | {
      type: 'session.hydrated'
      tree?: SessionTreeNode[]
      handoffGeneration?: number
      group?: MeetingGroup
      children?: ChildActivity[]
      readOnly?: boolean
      readOnlyReason?: string | null
      waitingFor?: SessionWait | null
      waiting_for?: SessionWait | null
      waitingChildSessionKey?: string | null
      waiting_child_session_key?: string | null
      action_permissions?: ActionPermissions
      user_present?: boolean
      auto_initiated?: boolean
      streamConnected?: boolean
      messages: SettledMessage[]
      hasEarlier?: boolean
      oldestCycle?: number | null
      saveIdChain?: string[]
      executionState?: ExecutionState
      loopActive?: boolean
      liveTools?: LiveToolNode[]
      pendingAsk?: ChatAsk | WorkerAsk
      pendingClientTools?: (ClientCall & { targetClientId: string })[]
      meta?: SessionMeta
      activeStream?: { text: string }
    }
  | {
      type: 'group.wave_status'
      running?: boolean
      phase?: string
      group?: MeetingGroup
      members?: SeatUpdate[]
      seats?: SeatUpdate[]
      seat?: SeatUpdate
    }
  | ({
      type: 'subagent.activity' | 'session.mode_transition'
      activity?: ChildActivityUpdate
      child?: ChildActivityUpdate
      mode?: string
    } & ChildActivityUpdate)
  | { type: 'stream.delta'; kind: 'text' | 'reasoning' | 'reset'; delta: string }
  | { type: 'message.committed'; message: SettledMessage }
  | { type: 'activity.tool_upsert'; tools: LiveToolNode[] }
  | { type: 'activity.cleared'; notify_user?: boolean }
  | { type: 'interaction.ask_opened'; ask: ChatAsk | WorkerAsk }
  | { type: 'interaction.ask_closed'; requestId: string }
  | { type: 'client_tool.invoke'; targetClientId: string; call: ClientCall }
  | ({ type: 'session.runtime_changed' } & Partial<SessionRuntime>)
  | {
      type: 'session.meta_updated'
      meta: SessionMeta
      callerState?: CallerState
      caller_state?: CallerState
      externalRef?: SessionExternalRef
      external_ref?: SessionExternalRef
    }
)
export type Delivery = 'send' | 'queue' | 'interrupt'
export type ChatAction =
  | {
      op: 'chat.send'
      messageId: string
      text: string
      attachmentPaths?: string[]
      delivery: Delivery
      allowConcurrent?: boolean
    }
  | { op: 'chat.cancel'; mode: 'hard' | 'soft'; targetNodeId?: string; targetSaveId?: string }
  | { op: 'chat.queue_remove'; id: string }
  | { op: 'child.preview.subscribe'; targetNodeId: string; childSaveId?: string }
  | { op: 'child.preview.unsubscribe'; targetNodeId?: string }
  | { op: 'completion.query'; line: string; col: number }
  | { op: 'slash.execute'; command: string; args?: string; draft?: string }
  | { op: 'interaction.ask_reply'; requestId: string; runSeq?: number; payload: string }
  | { op: 'client_tool.result'; callId: string; ok: boolean; result?: unknown; error?: string }

type ClientFocus = { clientId: string; focused: boolean }
export type SessionCommand =
  | ChatAction
  | ({ op: 'session.subscribe'; lastSeq?: number } & ClientFocus)
  | ({ op: 'session.focus' } & ClientFocus)
  | ({ op: 'client_tool.register'; tools: string[] } & ClientFocus)
  | { op: 'session.unsubscribe' }

export type ChatCommand = SessionCommand & { sessionKey: string }

export type TurnTraceStep =
  | { kind: 'reasoning' | 'assistant_intermediate'; content: string; createdAt?: number }
  | {
      kind: 'tool_call'
      callId: string
      name: string
      summary: string
      args?: unknown
      result?: string
      status: string
      createdAt?: number
    }
export interface TurnTrace {
  session_key: string
  cycle: number
  steps: TurnTraceStep[]
}
