// Maxa schedule center contract (`/api/maxa/schedule*`, served by znserver).
// Field names mirror the server JSON verbatim; consumers must not re-parse
// `_meta.yaml` or meeting frontmatter themselves.

export type ScheduleTaskStatus = 'pending' | 'in-progress' | 'done' | 'review' | 'deferred' | 'cancelled'
export type ScheduleMeetingStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled'
export const SCHEDULE_TASK_STATUSES: readonly ScheduleTaskStatus[] = ['pending', 'in-progress', 'done', 'review', 'deferred', 'cancelled']
export const SCHEDULE_MEETING_STATUSES: readonly ScheduleMeetingStatus[] = ['scheduled', 'in_progress', 'completed', 'cancelled']

/** One checkbox parsed from `tasks/<tag>/task_NNN/{plan,todo}.md`. */
export interface ScheduleChecklistItem {
  id: string
  sourcePath: string
  lineNumber: number
  taskIndex: number
  rawText: string
  content: string
  checked: boolean
  cancelled?: boolean
  inProgress?: boolean
  forwarded?: boolean
  due?: string
  priority?: string
  status?: string
  /** `'todoseq'` for keyword items (`TODO`/`DONE` …); absent for checkboxes. */
  syntax?: 'todoseq'
  keyword?: string
}

export interface ScheduleChecklistGroup {
  source: 'plan' | 'todo'
  path: string
  done: number
  total: number
  items: ScheduleChecklistItem[]
}

export interface ScheduleTaskItem {
  pipeline_ref?: string
  id: number
  tag: string
  name: string
  description: string
  status: string
  priority: string
  dependencies: number[]
  workspace?: string
  /** `YYYY-MM-DD` (TaskAdmin). Readers also accept `YYYY-MM-DDTHH:mm`. */
  start_date?: string
  due_date?: string
  milestone?: string
  blocked_by_meeting?: string
  updated: string
  /** SHA-256 of `_meta.yaml`; the `baseVersion` for task PATCH. */
  meta_version: string
  plan_path: string
  todo_path: string
  checklist_groups: ScheduleChecklistGroup[]
}

export interface ScheduleEventInput {
  title: string
  kind: 'personal'|'meeting'|'review'
  start_at: string
  end_at: string
  project_slug: string
  meeting_type?: string
  manager_role?: string
  participants?: string[]
  agenda?: string
}
export interface ScheduleMeetingItem {
  agenda?: string
  kind?: ScheduleEventInput['kind']
  project_slug?: string
  project_name?: string
  minutes_ref?: string
  pipeline_ref?: string
  meeting_id: string
  /** Vault-relative note path (`meetings/<id>.md`). */
  path: string
  /** SHA-256 of the meeting note; the `baseVersion` for meeting PATCH. */
  version: string
  title: string
  displayTitle: string
  status: string
  /** RFC 3339 with explicit offset. */
  start_at: string
  end_at: string
  meeting_type: string
  manager_role: string
  participants: string[]
  related_tasks: string[]
  verdict?: string
  chat_save_id?: string
}

export interface ScheduleSnapshot {
  project_options?: {slug:string;name:string}[]
  tags: string[]
  current_tag: string
  tag: string
  tasks: ScheduleTaskItem[]
  meetings: ScheduleMeetingItem[]
}

export interface ScheduleQuery {
  project?: string
  tag?: string
  /** `YYYY-MM-DD` inclusive. */
  from?: string
  to?: string
}

/** `null` clears an optional field; an omitted key leaves it unchanged. */
export interface ScheduleTaskPatch {
  baseVersion: string
  start_date?: string | null
  due_date?: string | null
  milestone?: string | null
  blocked_by_meeting?: string | null
  status?: ScheduleTaskStatus
}

export interface ScheduleMeetingPatch {
  baseVersion: string
  start_at?: string
  end_at?: string
  status?: ScheduleMeetingStatus
}

/** `HH:MM` (00:00..23:59, or `24:00` as an end). */
export interface AvailabilityTimeRange {
  start: string
  end: string
}

export type AvailabilityWeekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
export const AVAILABILITY_WEEKDAYS: readonly AvailabilityWeekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

export interface AvailabilityFocusBlock {
  days: AvailabilityWeekday[]
  start: string
  end: string
  label?: string
}

export interface AvailabilityDateOverride {
  unavailable?: boolean
  ranges?: AvailabilityTimeRange[]
  reason?: string
}

export interface AvailabilityConfig {
  version: 1
  /** IANA zone the weekly hours are expressed in. */
  timezone: string
  weekly_hours: Partial<Record<AvailabilityWeekday, AvailabilityTimeRange[]>>
  focus_blocks: AvailabilityFocusBlock[]
  /** Keyed by `YYYY-MM-DD`. */
  date_overrides: Record<string, AvailabilityDateOverride>
  buffer_minutes: number
  reminder_lead_minutes: number[]
}

/** Cross-project blocks carry only the masked fields (plus `project_name`
 *  under verified local single-user opt-in). Current-project blocks add the
 *  meeting identity. */
export interface ScheduleBusyBlock {
  start_at: string
  end_at: string
  status: string
  is_current_project: boolean
  project_name?: string
  meeting_id?: string
  title?: string
  note_path?: string
}

export interface GlobalAvailabilityResponse {
  /** SHA-256 of `availability.yaml`; `""` while defaults are in effect. */
  version: string
  availability: AvailabilityConfig
  busy_blocks: ScheduleBusyBlock[]
  can_include_project_names: boolean
}

export interface GlobalAvailabilityQuery {
  /** RFC 3339. */
  from?: string
  to?: string
  includeProjectNames?: boolean
}

export interface AvailabilitySaveResult {
  version: string
  availability: AvailabilityConfig
}

/** A schedule write lost a `baseVersion` race; `version` is the current one. */
export class ScheduleVersionConflictError extends Error {
  readonly code = 'VERSION_CONFLICT'
  constructor(
    readonly resource: string,
    readonly version: string
  ) {
    super(`${resource} changed on disk; reload before saving again.`)
    this.name = 'ScheduleVersionConflictError'
  }
}

export function isScheduleVersionConflict(error: unknown): error is ScheduleVersionConflictError {
  return error instanceof Error && (error as { code?: unknown }).code === 'VERSION_CONFLICT' && 'resource' in error
}
