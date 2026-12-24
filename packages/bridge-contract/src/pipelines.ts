// Wire contract for the project-scoped znserver /maxa/pipelines endpoints.
export type DriftState = 'aligned' | 'ahead' | 'historical_view' | 'code_rewound'
export type VaultMode = 'mounted' | 'legacy_inline'
export type BranchState = 'unborn' | 'active' | 'merged' | 'diverged_or_stale'
export type SliceCertainty = 'uphill' | 'downhill'

export interface CheckpointRow {
  seq: number
  ts: string
  code_sha: string
  vault_sha: string
  branch: string
  reason: string
  pipeline_ref: string
  tag: string
}

export interface TwoPlaneBaselineDTO {
  drift_state: DriftState
  current_code_sha?: string
  current_branch?: string
  detached?: boolean
  baseline_code_sha?: string
  baseline_vault_sha?: string
  baseline_seq?: number
  rewound_acknowledged: boolean
}

export interface AppetiteInfo {
  budget_days?: number
  started_at?: string
  due_at?: string
  circuit_breaker_tripped: boolean
}

export interface ExternalWaitInfo {
  provider: string
  submission_ref?: string
  submitted_at: string
  expected_by?: string
  resolved_at?: string
  outcome?: string
  note?: string
}

export interface BaselineInfo {
  created_code_sha?: string
  last_checkpoint_seq?: number
  last_code_sha?: string
  last_vault_sha?: string
}

export interface IterativeLoopInfo {
  enabled: boolean
  current_iteration?: number
  max_iterations: number
  exit_meeting_type?: string
  exit_verdict?: string
}

export interface JoinGateMeetingInfo {
  meeting_type?: string
  meeting_id?: string
  allowed_verdicts?: string[]
  rework_verdicts?: string[]
  abort_verdicts?: string[]
}

export interface JoinGateInfo {
  meeting_id?: string
  meeting?: JoinGateMeetingInfo
  verdict?: string
  status?: string
}

export interface BudgetApprovalInfo {
  required: boolean
  status: string
  approved_at?: string
}

export interface PipelineTransition {
  ts: string
  action: string
  actor?: string
  phase_id?: string
  slice_id?: string
  from?: string
  to?: string
  note?: string
  meeting_id?: string
  verdict?: string
  checkpoint_seq?: number
}

export interface PipelineTaskSummaryDTO {
  tag: string
  total: number
  done: number
  in_progress: number
  blocked_by_meeting_count: number
}

export interface PipelineMeetingSummaryDTO {
  chat_save_id?:string
  meeting_id: string
  path: string
  title?: string
  meeting_type?: string
  status: string
  verdict?: string
  start_at: string
  end_at: string
}

export interface SpecSummaryDTO {
  path: string
  exists: boolean
  status?: string
  authority?: string
  semantic_sha256?: string
}

export interface GitBranchProbe {
  state: BranchState
  branch: string
  head_sha?: string
  ahead_count: number
  behind_count: number
  matches_verified_sha: boolean
  has_active_worktree: boolean
}

export interface PipelinePhaseDetailDTO {
  id: string
  title: string
  topology: 'trunk' | 'fan_out'
  status: string
  appetite_days?: number
  freeze_lock?: string
  exploration_exempt?: boolean
  started_at?: string
  completed_at?: string
  due_at?: string
  iterative_loop?: IterativeLoopInfo
  join_gate?: JoinGateInfo
  meeting_summary?: PipelineMeetingSummaryDTO
  slices: PipelineSliceDetailDTO[]
}

export interface PipelineSlice {
  id: string
  title?: string
  kind: 'code' | 'asset_pack' | 'integration'
  status: string
  owner_role?: string
  certainty?: SliceCertainty
  workspace?: string
  branch?: string
  base_sha?: string
  verified_sha?: string
  merged_sha?: string
  task_tag?: string
  spec_ref?: string
  start_date?: string
  due_date?: string
  started_at?: string
  completed_at?: string
  rework_count: number
  max_rework: number
  budget_approval?: BudgetApprovalInfo
  deliverables?: string[]
  dailies_meeting_id?: string
  gate_meeting_id?: string
  upstream_slices?: string[]
}

export interface PipelineSliceDetailDTO extends PipelineSlice {
  task_summary?: PipelineTaskSummaryDTO
  spec_summary?: SpecSummaryDTO
  meeting_summary?: PipelineMeetingSummaryDTO
  git_probe?: GitBranchProbe
}

export interface PipelineBranchStateCounts {
  unborn: number
  active: number
  merged: number
  diverged_or_stale: number
}

export interface PipelineSummaryDTO {
  slug: string
  path: string
  version: string
  title: string
  status: string
  preset_id: string
  preset_source: string
  current_phase_id: string
  freeze_state: string
  created: string
  updated: string
  appetite?: AppetiteInfo
  external_wait?: ExternalWaitInfo
  phase_count: number
  slice_count: number
  slices_done_count: number
  rework_total: number
  max_rework: number
  task_summary: PipelineTaskSummaryDTO
  branch_states: PipelineBranchStateCounts
  current_gate_meeting?: PipelineMeetingSummaryDTO
}

export interface PipelineListResponse {
  vault_mode: VaultMode
  drift_state: DriftState
  two_plane: TwoPlaneBaselineDTO
  latest_checkpoint?: CheckpointRow
  items: PipelineSummaryDTO[]
}

export interface PipelineDetailDTO {
  slug: string
  path: string
  version: string
  vault_mode: VaultMode
  title: string
  created: string
  updated: string
  tags: string[] | null
  sources: string[] | null
  confidence: string
  schema_version: number
  status: string
  preset_id: string
  preset_source: string
  preset_revision_sha256: string
  current_phase_id: string
  freeze_state: string
  driver_save_id?:string
  last_chat_save_id?: string
  appetite?: AppetiteInfo
  external_wait?: ExternalWaitInfo
  baseline?: BaselineInfo
  two_plane: TwoPlaneBaselineDTO
  latest_checkpoint?: CheckpointRow
  phases: PipelinePhaseDetailDTO[]
  transitions: PipelineTransition[] | null
  human_notes_markdown: string
  rendered_card_markdown: string
}

export type PipelineAction =
  | { action: 'set_slice_certainty'; phase_id: string; slice_id: string; certainty: SliceCertainty }
  | { action: 'update_external_wait'; provider: string; submitted_at: string; submission_ref?: string; expected_by?: string; note?: string }
  | { action: 'update_external_wait'; resolve: true; outcome: string; note?: string }
  | { action: 'resolve_code_rewound'; mode: 'inspect_only' | 'restore_plane_a' }
  | { action: 'update_human_notes'; human_notes_markdown: string }

export type PipelinePatchRequest = { baseVersion: string } & PipelineAction
export interface PipelineConflictResponse {
  code: 'VERSION_CONFLICT'
  version: string
  pipeline: PipelineDetailDTO
}

export class PipelineVersionConflictError extends Error {
  constructor(readonly conflict: PipelineConflictResponse) {
    super('流水线已在磁盘上更新，本次修改未写入。')
    this.name = 'PipelineVersionConflictError'
  }
}
