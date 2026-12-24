import { AVAILABILITY_WEEKDAYS } from '@zennotes/bridge-contract/schedule'
import type {
  AvailabilityConfig,
  AvailabilityTimeRange,
  AvailabilityWeekday,
  ScheduleBusyBlock,
  ScheduleMeetingItem,
  ScheduleTaskItem
} from '@zennotes/bridge-contract/schedule'

export * from '@zennotes/bridge-contract/schedule'

/** Virtual tab path of the built-in schedule center. */
export const SCHEDULE_TAB_PATH = 'zen://schedule'
export function isScheduleTabPath(path: string | null | undefined): boolean {
  return path === SCHEDULE_TAB_PATH
}

export type ScheduleMode = 'calendar' | 'gantt' | 'pipeline'
export type CalendarScale = 'day' | 'week' | 'month' | 'year'
export type GanttZoom = 'week' | 'month' | 'quarter'

export interface ScheduleViewState {
  pipeline_slug: string
  mode: ScheduleMode
  scale: CalendarScale
  zoom: GanttZoom
  /** `''` follows the server's current tag. */
  tag: string
  overlay: boolean
  /** Anchor day (`YYYY-MM-DD`); `''` means today. */
  anchor: string
  includeProjectNames: boolean
}

export const DEFAULT_SCHEDULE_VIEW_STATE: ScheduleViewState = {
  pipeline_slug: '',
  mode: 'calendar',
  scale: 'week',
  zoom: 'month',
  tag: '',
  overlay: true,
  anchor: '',
  includeProjectNames: false
}

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback

/** Validate persisted view state field-by-field; unknown values fall back. */
export function parseScheduleViewState(raw: unknown): ScheduleViewState {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const d = DEFAULT_SCHEDULE_VIEW_STATE
  return {
    pipeline_slug: typeof value.pipeline_slug === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value.pipeline_slug) ? value.pipeline_slug : '',
    mode: pick(value.mode, ['calendar', 'gantt', 'pipeline'] as const, d.mode),
    scale: pick(value.scale, ['day', 'week', 'month', 'year'] as const, d.scale),
    zoom: pick(value.zoom, ['week', 'month', 'quarter'] as const, d.zoom),
    tag: typeof value.tag === 'string' && /^[A-Za-z0-9_-]*$/.test(value.tag) ? value.tag : d.tag,
    overlay: typeof value.overlay === 'boolean' ? value.overlay : d.overlay,
    anchor: typeof value.anchor === 'string' && parseScheduleDate(value.anchor) ? value.anchor.slice(0, 10) : d.anchor,
    includeProjectNames: typeof value.includeProjectNames === 'boolean' ? value.includeProjectNames : d.includeProjectNames
  }
}

// ---------------------------------------------------------------------------
// Day arithmetic (local calendar days, `YYYY-MM-DD`)
// ---------------------------------------------------------------------------

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?)?$/

export interface ScheduleDate {
  date: string
  /** Minutes after local midnight, or `null` for a day-only value. */
  minutes: number | null
}

/** Accepts TaskAdmin `YYYY-MM-DD` and the backward-compatible
 *  `YYYY-MM-DDTHH:mm[:ss]` form; rejects impossible calendar dates. */
export function parseScheduleDate(value: string | null | undefined): ScheduleDate | null {
  if (!value) return null
  const match = value.trim().match(DATE_RE)
  if (!match) return null
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const probe = new Date(Date.UTC(y, m - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null
  return {
    date: `${match[1]}-${match[2]}-${match[3]}`,
    minutes: match[4] === undefined ? null : Number(match[4]) * 60 + Number(match[5])
  }
}

const pad = (n: number): string => String(n).padStart(2, '0')

export function isoDateLocal(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function dateFromIso(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDaysIso(iso: string, days: number): string {
  const date = dateFromIso(iso)
  date.setDate(date.getDate() + days)
  return isoDateLocal(date)
}

/** Whole calendar days from `a` to `b` (DST-safe). */
export function diffDaysIso(a: string, b: string): number {
  const [ay, am, ad] = a.slice(0, 10).split('-').map(Number)
  const [by, bm, bd] = b.slice(0, 10).split('-').map(Number)
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000)
}

export function startOfWeekIso(iso: string, weekStart: number): string {
  const day = dateFromIso(iso).getDay()
  return addDaysIso(iso, -((day - weekStart + 7) % 7))
}

export function startOfMonthIso(iso: string): string {
  return `${iso.slice(0, 7)}-01`
}

export function addMonthsIso(iso: string, months: number): string {
  const date = dateFromIso(startOfMonthIso(iso))
  date.setMonth(date.getMonth() + months)
  return isoDateLocal(date)
}

export function daysInRange(from: string, to: string): string[] {
  const out: string[] = []
  for (let day = from; day <= to; day = addDaysIso(day, 1)) out.push(day)
  return out
}

/** Keep any time suffix of `original` when moving it to `date`. */
function withDate(original: string, date: string): string {
  return original.length > 10 ? `${date}${original.slice(10)}` : date
}

// ---------------------------------------------------------------------------
// TaskAdmin shapes
// ---------------------------------------------------------------------------

export type ScheduleTaskShape =
  | { kind: 'bar'; start: string; end: string; milestone?: string }
  | { kind: 'milestone'; date: string; milestone: string }
  | { kind: 'point'; date: string }
  | { kind: 'undated' }

/**
 * - `start < due` → duration bar (a `milestone` becomes a badge on it);
 * - `milestone` with zero duration (no start, or `start == due`) → diamond;
 * - a single date without a milestone → day marker;
 * - otherwise undated.
 */
export function scheduleTaskShape(task: Pick<ScheduleTaskItem, 'start_date' | 'due_date' | 'milestone'>): ScheduleTaskShape {
  const start = parseScheduleDate(task.start_date)?.date
  const due = parseScheduleDate(task.due_date)?.date
  const milestone = task.milestone?.trim() || undefined
  if (start && due && start < due) return { kind: 'bar', start, end: due, ...(milestone ? { milestone } : {}) }
  if (due && milestone) return { kind: 'milestone', date: due, milestone }
  const date = due ?? start
  return date ? { kind: 'point', date } : { kind: 'undated' }
}

export function taskShapeRange(shape: ScheduleTaskShape): { start: string; end: string } | null {
  if (shape.kind === 'bar') return { start: shape.start, end: shape.end }
  if (shape.kind === 'undated') return null
  return { start: shape.date, end: shape.date }
}

export type TaskDragEdge = 'move' | 'start' | 'end'

/**
 * The date fields a TaskAdmin drag writes. A moved point keeps whichever date
 * fields it had; edge drags clamp so `start_date <= due_date` always holds.
 * Returns `null` when nothing would change.
 */
export function taskDatesAfterDrag(
  task: Pick<ScheduleTaskItem, 'start_date' | 'due_date' | 'milestone'>,
  edge: TaskDragEdge,
  deltaDays: number
): { start_date?: string; due_date?: string } | null {
  if (deltaDays === 0) return null
  const shape = scheduleTaskShape(task)
  if (shape.kind === 'undated') return null
  const startRaw = parseScheduleDate(task.start_date) ? task.start_date! : undefined
  const dueRaw = parseScheduleDate(task.due_date) ? task.due_date! : undefined
  const range = taskShapeRange(shape)!
  if (edge === 'move' || shape.kind !== 'bar') {
    if (edge !== 'move' && shape.kind !== 'bar') {
      // Stretching a single day turns it into a span.
      const start = edge === 'start' ? addDaysIso(range.start, deltaDays) : range.start
      const end = edge === 'end' ? addDaysIso(range.end, deltaDays) : range.end
      if (start > end) return null
      return { start_date: start, due_date: end }
    }
    const out: { start_date?: string; due_date?: string } = {}
    if (startRaw) out.start_date = withDate(startRaw, addDaysIso(startRaw.slice(0, 10), deltaDays))
    if (dueRaw) out.due_date = withDate(dueRaw, addDaysIso(dueRaw.slice(0, 10), deltaDays))
    return out
  }
  if (edge === 'start') {
    const next = addDaysIso(range.start, deltaDays)
    const clamped = next > range.end ? range.end : next
    return clamped === range.start ? null : { start_date: startRaw ? withDate(startRaw, clamped) : clamped }
  }
  const next = addDaysIso(range.end, deltaDays)
  const clamped = next < range.start ? range.start : next
  return clamped === range.end ? null : { due_date: dueRaw ? withDate(dueRaw, clamped) : clamped }
}

/** Dropping an undated task on `date`: a milestone lands as a diamond, any
 *  other task as a `spanDays`-long bar. */
export function taskDatesForDrop(
  task: Pick<ScheduleTaskItem, 'milestone'>,
  date: string,
  spanDays = 3
): { start_date?: string; due_date: string } {
  if (task.milestone?.trim()) return { due_date: date }
  return { start_date: date, due_date: addDaysIso(date, Math.max(0, spanDays - 1)) }
}

const DONE_STATUSES = new Set(['done', 'cancelled'])
export function isTaskClosed(task: Pick<ScheduleTaskItem, 'status'>): boolean {
  return DONE_STATUSES.has(task.status)
}

export interface ScheduleDependencyEdge {
  from: number
  to: number
  /** Upstream is still open. */
  blocking: boolean
  /** Upstream is open and past its due day. */
  overdue: boolean
}

/** Finish-to-start edges between same-tag tasks (dependencies outside the
 *  loaded set are dropped). */
export function scheduleDependencyEdges(tasks: readonly ScheduleTaskItem[], today: string): ScheduleDependencyEdge[] {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const edges: ScheduleDependencyEdge[] = []
  for (const task of tasks) {
    for (const dep of task.dependencies ?? []) {
      const upstream = byId.get(dep)
      if (!upstream || upstream.tag !== task.tag || upstream.id === task.id) continue
      const blocking = !isTaskClosed(upstream)
      const due = parseScheduleDate(upstream.due_date)?.date
      edges.push({ from: upstream.id, to: task.id, blocking, overdue: blocking && !!due && due < today })
    }
  }
  return edges
}

// ---------------------------------------------------------------------------
// Meetings (RFC 3339 instants with explicit offsets)
// ---------------------------------------------------------------------------

const OFFSET_RE = /(Z|[+-]\d{2}:\d{2})$/i

export function parseInstant(value: string | null | undefined): Date | null {
  if (!value || !OFFSET_RE.test(value.trim())) return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time) : null
}

/** Offset in minutes east of UTC written on an RFC 3339 value. */
export function instantOffsetMinutes(value: string): number | null {
  const match = value.trim().match(OFFSET_RE)
  if (!match) return null
  if (match[1].toUpperCase() === 'Z') return 0
  const sign = match[1][0] === '-' ? -1 : 1
  return sign * (Number(match[1].slice(1, 3)) * 60 + Number(match[1].slice(4, 6)))
}

/** Serialize an instant at a fixed offset: `YYYY-MM-DDTHH:mm:ss±HH:MM`. */
export function formatInstant(date: Date, offsetMinutes: number): string {
  const shifted = new Date(date.getTime() + offsetMinutes * 60_000)
  const sign = offsetMinutes < 0 ? '-' : '+'
  const abs = Math.abs(offsetMinutes)
  return (
    `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}` +
    `T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  )
}

export function snapMinutes(minutes: number, step = 15): number {
  return Math.round(minutes / step) * step
}

/**
 * New `start_at`/`end_at` after a timeline drag of `deltaMinutes` (already
 * snapped). The original offsets are preserved so an Agent-written zone does
 * not silently change. Edge drags keep at least `minMinutes`.
 */
export function meetingTimesAfterDrag(
  meeting: Pick<ScheduleMeetingItem, 'start_at' | 'end_at'>,
  edge: TaskDragEdge,
  deltaMinutes: number,
  minMinutes = 15
): { start_at: string; end_at: string } | null {
  const start = parseInstant(meeting.start_at)
  const end = parseInstant(meeting.end_at)
  if (!start || !end || deltaMinutes === 0) return null
  const delta = deltaMinutes * 60_000
  let nextStart = start.getTime()
  let nextEnd = end.getTime()
  if (edge === 'move' || edge === 'start') nextStart += delta
  if (edge === 'move' || edge === 'end') nextEnd += delta
  if (nextEnd - nextStart < minMinutes * 60_000) {
    if (edge === 'start') nextStart = nextEnd - minMinutes * 60_000
    else nextEnd = nextStart + minMinutes * 60_000
  }
  if (nextStart === start.getTime() && nextEnd === end.getTime()) return null
  return {
    start_at: formatInstant(new Date(nextStart), instantOffsetMinutes(meeting.start_at) ?? 0),
    end_at: formatInstant(new Date(nextEnd), instantOffsetMinutes(meeting.end_at) ?? 0)
  }
}

// ---------------------------------------------------------------------------
// Availability (wall-clock ranges in `availability.timezone`)
// ---------------------------------------------------------------------------

export interface Interval {
  start: number
  end: number
}

const zoneFormatters = new Map<string, Intl.DateTimeFormat>()
function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = zoneFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
    zoneFormatters.set(timeZone, formatter)
  }
  return formatter
}

function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts: Record<string, number> = {}
  for (const part of zoneFormatter(timeZone).formatToParts(new Date(utcMs))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value)
  }
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second)
  return asUtc - Math.floor(utcMs / 1000) * 1000
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    zoneFormatter(timeZone)
    return true
  } catch {
    return false
  }
}

/** UTC epoch ms of wall-clock `date` + `minutes` in `timeZone`. */
export function zonedTimeToEpoch(date: string, minutes: number, timeZone: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d, 0, minutes)
  const first = guess - zoneOffsetMs(guess, timeZone)
  const second = guess - zoneOffsetMs(first, timeZone)
  return second
}

/** Zone-local calendar day containing an instant. */
export function zonedDate(epochMs: number, timeZone: string): string {
  const parts: Record<string, string> = {}
  for (const part of zoneFormatter(timeZone).formatToParts(new Date(epochMs))) parts[part.type] = part.value
  return `${parts.year}-${parts.month}-${parts.day}`
}

const HHMM_RE = /^(?:([01]\d|2[0-3]):([0-5]\d)|24:00)$/
export function parseHHMM(value: string): number | null {
  const match = value.trim().match(HHMM_RE)
  if (!match) return null
  return match[1] === undefined ? 24 * 60 : Number(match[1]) * 60 + Number(match[2])
}

const WEEKDAY_KEYS: AvailabilityWeekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
export function weekdayKey(date: string): AvailabilityWeekday {
  const [y, m, d] = date.split('-').map(Number)
  return WEEKDAY_KEYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
}

function rangesToIntervals(date: string, ranges: readonly AvailabilityTimeRange[], timeZone: string): Interval[] {
  const out: Interval[] = []
  for (const range of ranges) {
    const start = parseHHMM(range.start)
    const end = parseHHMM(range.end)
    if (start === null || end === null || end <= start) continue
    out.push({ start: zonedTimeToEpoch(date, start, timeZone), end: zonedTimeToEpoch(date, end, timeZone) })
  }
  return out
}

export interface AvailabilityWindows {
  working: Interval[]
  focus: (Interval & { label?: string })[]
  /** Zone-local days marked fully unavailable, with their reason. */
  unavailable: { date: string; reason?: string }[]
}

/** Working and focus windows overlapping `[from, to)` (epoch ms). */
export function availabilityWindows(config: AvailabilityConfig, from: number, to: number): AvailabilityWindows {
  const timeZone = isValidTimeZone(config.timezone) ? config.timezone : 'UTC'
  const out: AvailabilityWindows = { working: [], focus: [], unavailable: [] }
  const first = addDaysIso(zonedDate(from, timeZone), -1)
  const last = addDaysIso(zonedDate(to, timeZone), 1)
  for (const date of daysInRange(first, last)) {
    const override = config.date_overrides?.[date]
    const weekday = weekdayKey(date)
    if (override?.unavailable) {
      out.unavailable.push({ date, ...(override.reason ? { reason: override.reason } : {}) })
      continue
    }
    const ranges = override?.ranges ?? config.weekly_hours?.[weekday] ?? []
    out.working.push(...rangesToIntervals(date, ranges, timeZone))
    for (const block of config.focus_blocks ?? []) {
      if (!block.days.includes(weekday)) continue
      for (const interval of rangesToIntervals(date, [block], timeZone)) {
        out.focus.push({ ...interval, ...(block.label ? { label: block.label } : {}) })
      }
    }
  }
  const overlaps = (i: Interval): boolean => i.end > from && i.start < to
  out.working = out.working.filter(overlaps)
  out.focus = out.focus.filter(overlaps)
  return out
}

/** Gaps of `[from, to)` not covered by `intervals`. */
export function complementIntervals(intervals: readonly Interval[], from: number, to: number): Interval[] {
  const sorted = intervals
    .map((i) => ({ start: Math.max(i.start, from), end: Math.min(i.end, to) }))
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start)
  const gaps: Interval[] = []
  let cursor = from
  for (const i of sorted) {
    if (i.start > cursor) gaps.push({ start: cursor, end: i.start })
    cursor = Math.max(cursor, i.end)
  }
  if (cursor < to) gaps.push({ start: cursor, end: to })
  return gaps
}

export interface MeetingConflict {
  kind: 'busy' | 'buffer' | 'outside-hours' | 'focus'
  label: string
}

/** Soft warnings for a proposed meeting slot; never blocks the write. A busy
 *  block closer than `availability.buffer_minutes` to the slot (without
 *  overlapping it) is reported as a `buffer` conflict. */
export function meetingSlotConflicts(
  slot: Interval,
  options: { meetingId?: string; busy: readonly ScheduleBusyBlock[]; availability?: AvailabilityConfig | null }
): MeetingConflict[] {
  const conflicts: MeetingConflict[] = []
  const rawBuffer = options.availability?.buffer_minutes ?? 0
  const bufferMinutes = Number.isFinite(rawBuffer) && rawBuffer > 0 ? rawBuffer : 0
  const buffer = bufferMinutes * 60_000
  for (const block of options.busy) {
    if (block.meeting_id && block.meeting_id === options.meetingId) continue
    const start = parseInstant(block.start_at)?.getTime()
    const end = parseInstant(block.end_at)?.getTime()
    if (start === undefined || end === undefined) continue
    const name = block.is_current_project ? block.title || block.meeting_id || '本项目会议' : block.project_name ? `${block.project_name} 忙碌` : '其他项目忙碌'
    if (start < slot.end && end > slot.start) conflicts.push({ kind: 'busy', label: name })
    else if (buffer > 0 && start < slot.end + buffer && end > slot.start - buffer) {
      conflicts.push({ kind: 'buffer', label: `与「${name}」间隔不足 ${bufferMinutes} 分钟` })
    }
  }
  if (options.availability) {
    const windows = availabilityWindows(options.availability, slot.start, slot.end)
    if (complementIntervals(windows.working, slot.start, slot.end).length > 0) {
      conflicts.push({ kind: 'outside-hours', label: '超出可用时间' })
    }
    for (const focus of windows.focus) {
      if (focus.start < slot.end && focus.end > slot.start) conflicts.push({ kind: 'focus', label: focus.label || '专注时段' })
    }
  }
  return conflicts
}

export function scheduleConflictMessage(conflicts: readonly MeetingConflict[]): string {
  return [...new Set(conflicts.map((c) => c.label))].join('、')
}

// ---------------------------------------------------------------------------
// Availability editor draft
// ---------------------------------------------------------------------------

export const AVAILABILITY_WEEKDAY_LABELS: Record<AvailabilityWeekday, string> = {
  mon: '周一', tue: '周二', wed: '周三', thu: '周四', fri: '周五', sat: '周六', sun: '周日'
}

function availabilityRangeError(range: AvailabilityTimeRange, label: string): string | null {
  const start = parseHHMM(range.start)
  const end = parseHHMM(range.end)
  if (start === null || end === null || start >= 24 * 60) return `${label}：时间格式应为 HH:MM`
  if (end <= start) return `${label}：结束时间必须晚于开始时间`
  return null
}

/** Drop optional text fields left blank so they are omitted on save rather
 *  than written as empty strings. Returns a new config. */
export function normalizeAvailabilityDraft(config: AvailabilityConfig): AvailabilityConfig {
  const focus_blocks = config.focus_blocks.map((block) => {
    const { label, ...rest } = block
    return label?.trim() ? { ...rest, label } : rest
  })
  const date_overrides = Object.fromEntries(
    Object.entries(config.date_overrides).map(([date, override]) => {
      const { reason, ...rest } = override
      return [date, reason?.trim() ? { ...rest, reason } : rest]
    })
  )
  return { ...config, focus_blocks, date_overrides }
}

/** First user-facing validation error of an editor draft, or `null`. */
export function validateAvailabilityDraft(config: AvailabilityConfig): string | null {
  if (!isValidTimeZone(config.timezone)) return `时区无效：${config.timezone}`
  for (const day of AVAILABILITY_WEEKDAYS) {
    for (const range of config.weekly_hours[day] ?? []) {
      const error = availabilityRangeError(range, AVAILABILITY_WEEKDAY_LABELS[day])
      if (error) return error
    }
  }
  for (const [i, block] of config.focus_blocks.entries()) {
    if (block.days.length === 0) return `专注时段 ${i + 1}：至少选择一天`
    const error = availabilityRangeError(block, `专注时段 ${i + 1}`)
    if (error) return error
  }
  for (const [date, override] of Object.entries(config.date_overrides)) {
    if (date.length !== 10 || !parseScheduleDate(date)) return `日期例外：${date || '（空）'} 不是有效日期`
    if (!override.unavailable && !override.ranges?.length) return `日期例外 ${date}：请选择不可用或填写时间段`
    for (const range of override.ranges ?? []) {
      const error = availabilityRangeError(range, `日期例外 ${date}`)
      if (error) return error
    }
  }
  if (!Number.isInteger(config.buffer_minutes) || config.buffer_minutes < 0 || config.buffer_minutes > 120) return '缓冲时间需为 0–120 分钟'
  const leads = config.reminder_lead_minutes
  if (leads.some((n) => !Number.isInteger(n) || n < 1)) return '提醒提前量需为正整数（分钟）'
  if (new Set(leads).size !== leads.length) return '提醒提前量不能重复'
  return null
}
