import { MeetingIcon } from '../sessions/SessionIndicator'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { usePaneScroll } from '../../lib/use-tab-scroll-memory'
import {
  addDaysIso,
  availabilityWindows,
  complementIntervals,
  diffDaysIso,
  isoDateLocal,
  meetingTimesAfterDrag,
  parseInstant,
  scheduleTaskShape,
  snapMinutes,
  startOfMonthIso,
  startOfWeekIso,
  taskDatesAfterDrag,
  taskShapeRange,
  type AvailabilityConfig,
  type CalendarScale,
  type GlobalAvailabilityResponse,
  type ScheduleMeetingItem,
  type ScheduleSnapshot,
  type ScheduleTaskItem,
  type ScheduleTaskShape,
  type TaskDragEdge
} from '@shared/schedule'
import { startPointerDrag, type DragDelta } from './pointer-drag'
import {
  DAY_MINUTES,
  HOUR_PX,
  MEETING_STATUS_LABELS,
  SNAP_MINUTES,
  TASK_STATUS_LABELS,
  WEEKDAY_SHORT,
  formatClock,
  formatDayLabel,
  meetingTone,
  taskTone
} from './schedule-ui'

export interface CalendarActions {
  openMeeting: (meeting: ScheduleMeetingItem) => void
  moveMeeting: (meeting: ScheduleMeetingItem, edge: TaskDragEdge, deltaMinutes: number) => void
  moveTask: (task: ScheduleTaskItem, patch: { start_date?: string; due_date?: string }) => void
  navigate: (scale: CalendarScale, anchor: string) => void
}

interface CalendarProps {
  scale: CalendarScale
  anchor: string
  today: string
  weekStart: number
  snapshot: ScheduleSnapshot
  availability: GlobalAvailabilityResponse | null
  overlay: boolean
  actions: CalendarActions
}

export function ScheduleCalendar(props: CalendarProps): JSX.Element {
  const { scale, anchor, weekStart } = props
  if (scale === 'day' || scale === 'week') {
    const days = scale === 'day' ? [anchor] : Array.from({ length: 7 }, (_, i) => addDaysIso(startOfWeekIso(anchor, weekStart), i))
    return <TimeGrid {...props} days={days} />
  }
  if (scale === 'month') return <MonthGrid {...props} />
  return <YearGrid {...props} />
}

// ---------------------------------------------------------------------------
// Shared task lanes (all-day bar, month rows)
// ---------------------------------------------------------------------------

interface LaneItem {
  task: ScheduleTaskItem
  shape: Exclude<ScheduleTaskShape, { kind: 'undated' }>
  startIdx: number
  endIdx: number
  clippedStart: boolean
  clippedEnd: boolean
  lane: number
}

function layoutLanes(tasks: readonly ScheduleTaskItem[], first: string, count: number): { items: LaneItem[]; lanes: number } {
  const last = addDaysIso(first, count - 1)
  const items: LaneItem[] = []
  for (const task of tasks) {
    const shape = scheduleTaskShape(task)
    const range = taskShapeRange(shape)
    if (!range || shape.kind === 'undated' || range.end < first || range.start > last) continue
    items.push({
      task,
      shape,
      startIdx: Math.max(0, diffDaysIso(first, range.start)),
      endIdx: Math.min(count - 1, diffDaysIso(first, range.end)),
      clippedStart: range.start < first,
      clippedEnd: range.end > last,
      lane: 0
    })
  }
  items.sort((a, b) => a.startIdx - b.startIdx || b.endIdx - b.startIdx - (a.endIdx - a.startIdx) || a.task.id - b.task.id)
  const laneEnds: number[] = []
  for (const item of items) {
    let lane = laneEnds.findIndex((end) => end < item.startIdx)
    if (lane < 0) lane = laneEnds.length
    laneEnds[lane] = item.endIdx
    item.lane = lane
  }
  return { items, lanes: laneEnds.length }
}

function TaskChip({
  item,
  count,
  laneHeight,
  top,
  colWidth,
  rowStep,
  onMove
}: {
  item: LaneItem
  count: number
  laneHeight: number
  top: number
  colWidth: () => number
  /** Days per vertical row (month view drags across weeks). */
  rowStep?: { height: number; days: number }
  onMove: (task: ScheduleTaskItem, patch: { start_date?: string; due_date?: string }) => void
}): JSX.Element {
  const [preview, setPreview] = useState<{ edge: TaskDragEdge; dx: number; dy: number } | null>(null)
  const { task, shape } = item
  const begin = (edge: TaskDragEdge) => (event: React.PointerEvent) =>
    startPointerDrag(event, {
      onMove: ({ dx, dy }) => setPreview({ edge, dx, dy }),
      onEnd: ({ dx, dy }, moved) => {
        setPreview(null)
        if (!moved) return
        const width = colWidth() || 1
        let days = Math.round(dx / width)
        if (rowStep && edge === 'move') days += Math.round(dy / rowStep.height) * rowStep.days
        const patch = taskDatesAfterDrag(task, edge, days)
        if (patch) onMove(task, patch)
      }
    })
  const left = (item.startIdx / count) * 100
  const width = ((item.endIdx - item.startIdx + 1) / count) * 100
  const style: React.CSSProperties = {
    top,
    height: laneHeight - 3,
    left: `calc(${left}% + 2px)`,
    width: `calc(${width}% - 4px)`
  }
  if (preview) {
    if (preview.edge === 'move') style.transform = `translate(${preview.dx}px, ${rowStep ? preview.dy : 0}px)`
    else if (preview.edge === 'end') style.width = `calc(${width}% - 4px + ${preview.dx}px)`
    else {
      style.left = `calc(${left}% + 2px + ${preview.dx}px)`
      style.width = `calc(${width}% - 4px - ${preview.dx}px)`
    }
    style.zIndex = 30
  }
  const title = `#${task.id} ${task.name} · ${TASK_STATUS_LABELS[task.status] ?? task.status}${shape.kind === 'bar' ? ` · ${shape.start} → ${shape.end}` : ` · ${shape.date}`}${task.milestone ? ` · 里程碑 ${task.milestone}` : ''}`
  if (shape.kind !== 'bar') {
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label={title}
        title={title}
        data-schedule-task={`${task.tag}/${task.id}`}
        data-shape={shape.kind}
        onPointerDown={begin('move')}
        className="absolute flex cursor-grab touch-none select-none items-center gap-1 overflow-hidden whitespace-nowrap rounded px-1 text-2xs text-ink-800 hover:bg-paper-300/60"
        style={style}
      >
        {shape.kind === 'milestone' ? (
          <span aria-hidden className="text-[11px] leading-none text-accent">◆</span>
        ) : (
          <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-[rgb(var(--z-blue))]" />
        )}
        <span className="truncate">
          {shape.kind === 'milestone' ? shape.milestone : `#${task.id} ${task.name}`}
        </span>
      </div>
    )
  }
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={title}
      title={title}
      data-schedule-task={`${task.tag}/${task.id}`}
      data-shape="bar"
      onPointerDown={begin('move')}
      className={`group absolute flex cursor-grab touch-none select-none items-center gap-1 overflow-hidden whitespace-nowrap rounded px-1.5 text-2xs ring-1 ring-inset ${taskTone(task.status)} ${item.clippedStart ? 'rounded-l-none' : ''} ${item.clippedEnd ? 'rounded-r-none' : ''}`}
      style={style}
    >
      {!item.clippedStart && (
        <span onPointerDown={begin('start')} className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize" aria-hidden />
      )}
      <span className="truncate font-medium">#{task.id} {task.name}</span>
      {shape.milestone && (
        <span className="shrink-0 rounded bg-paper-100/70 px-1 text-[10px] text-ink-700">[{shape.milestone}]</span>
      )}
      {!item.clippedEnd && (
        <span onPointerDown={begin('end')} className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize" aria-hidden />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Day / Week time grid
// ---------------------------------------------------------------------------

interface Segment {
  meeting: ScheduleMeetingItem
  top: number
  bottom: number
  lane: number
  lanes: number
  continuesBefore: boolean
  continuesAfter: boolean
}

function dayBounds(iso: string): { start: number; end: number } {
  const [y, m, d] = iso.split('-').map(Number)
  return { start: new Date(y, m - 1, d).getTime(), end: new Date(y, m - 1, d + 1).getTime() }
}

function columnSegments(meetings: readonly ScheduleMeetingItem[], iso: string): Segment[] {
  const { start, end } = dayBounds(iso)
  const minute = (end - start) / DAY_MINUTES
  const segs: Segment[] = []
  for (const meeting of meetings) {
    const ms = parseInstant(meeting.start_at)?.getTime()
    const me = parseInstant(meeting.end_at)?.getTime()
    if (ms === undefined || me === undefined || me <= start || ms >= end) continue
    segs.push({
      meeting,
      top: (Math.max(ms, start) - start) / minute,
      bottom: (Math.min(me, end) - start) / minute,
      lane: 0,
      lanes: 1,
      continuesBefore: ms < start,
      continuesAfter: me > end
    })
  }
  segs.sort((a, b) => a.top - b.top || b.bottom - a.bottom)
  let cluster: Segment[] = []
  let clusterEnd = -1
  const flush = (): void => {
    const lanes = Math.max(1, ...cluster.map((s) => s.lane + 1))
    for (const s of cluster) s.lanes = lanes
    cluster = []
  }
  for (const seg of segs) {
    if (seg.top >= clusterEnd) {
      flush()
      clusterEnd = -1
    }
    const used = new Set(cluster.filter((s) => s.bottom > seg.top).map((s) => s.lane))
    let lane = 0
    while (used.has(lane)) lane += 1
    seg.lane = lane
    cluster.push(seg)
    clusterEnd = Math.max(clusterEnd, seg.bottom)
  }
  flush()
  return segs
}

function MeetingBlock({
  seg,
  colWidth,
  actions
}: {
  seg: Segment
  colWidth: () => number
  actions: CalendarActions
}): JSX.Element {
  const [preview, setPreview] = useState<{ edge: TaskDragEdge; dx: number; dy: number } | null>(null)
  const { meeting } = seg
  const begin = (edge: TaskDragEdge) => (event: React.PointerEvent) =>
    startPointerDrag(event, {
      onMove: ({ dx, dy }) => setPreview({ edge, dx, dy }),
      onEnd: ({ dx, dy }: DragDelta, moved) => {
        setPreview(null)
        if (!moved) {
          if (edge === 'move') actions.openMeeting(meeting)
          return
        }
        let minutes = snapMinutes((dy / HOUR_PX) * 60, SNAP_MINUTES)
        if (edge === 'move') minutes += Math.round(dx / (colWidth() || 1)) * DAY_MINUTES
        if (minutes !== 0) actions.moveMeeting(meeting, edge, minutes)
      }
    })
  const pxPerMinute = HOUR_PX / 60
  const snappedDy = preview ? snapMinutes((preview.dy / HOUR_PX) * 60, SNAP_MINUTES) * pxPerMinute : 0
  let top = seg.top * pxPerMinute
  let height = Math.max(18, (seg.bottom - seg.top) * pxPerMinute)
  const style: React.CSSProperties = {
    left: `calc(${(seg.lane / seg.lanes) * 100}% + 2px)`,
    width: `calc(${100 / seg.lanes}% - 4px)`
  }
  if (preview?.edge === 'move') {
    style.transform = `translate(${Math.round(preview.dx / (colWidth() || 1)) * (colWidth() || 0)}px, ${snappedDy}px)`
    style.zIndex = 40
  } else if (preview?.edge === 'end') {
    height = Math.max(HOUR_PX / 4, height + snappedDy)
  } else if (preview?.edge === 'start') {
    top += snappedDy
    height = Math.max(HOUR_PX / 4, height - snappedDy)
  }
  const start = parseInstant(meeting.start_at)
  const end = parseInstant(meeting.end_at)
  const time = start && end ? `${formatClock(start)}–${formatClock(end)}` : ''
  const label = [meeting.project_name,meeting.displayTitle || meeting.title || meeting.meeting_id].filter(Boolean).join(' · ')
  const draggable = meeting.status === 'scheduled' || meeting.status === 'in_progress'
  return (
    <div
      role="button"
      tabIndex={0}
      data-schedule-meeting={meeting.meeting_id}
      aria-label={`${label} ${time} ${MEETING_STATUS_LABELS[meeting.status] ?? meeting.status}`}
      title={`${label}\n${time} · ${MEETING_STATUS_LABELS[meeting.status] ?? meeting.status}${meeting.participants?.length ? `\n参与：${meeting.participants.join('、')}` : ''}`}
      data-draggable={draggable ? 'true' : 'false'}
      // Completed/cancelled meetings are history: click opens the note, no drag.
      onPointerDown={draggable ? begin('move') : undefined}
      onClick={draggable ? undefined : () => actions.openMeeting(meeting)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') actions.openMeeting(meeting)
      }}
      className={`absolute z-20 flex cursor-pointer select-none flex-col ${draggable ? 'touch-none' : ''} overflow-hidden rounded-md border-l-[3px] px-1.5 py-0.5 text-2xs shadow-sm ${meetingTone(meeting.status)} ${preview ? 'opacity-90 ring-2 ring-accent' : ''}`}
      style={{ ...style, top, height }}
    >
      {draggable && !seg.continuesBefore && (
        <span onPointerDown={begin('start')} className="absolute inset-x-0 top-0 h-1.5 cursor-ns-resize" aria-hidden />
      )}
      <span className="truncate font-semibold leading-tight"><MeetingIcon type={meeting.meeting_type} />{label}</span>
      {height >= 30 && <span className="truncate leading-tight opacity-80">{time}</span>}
      {draggable && !seg.continuesAfter && (
        <span onPointerDown={begin('end')} className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize" aria-hidden />
      )}
    </div>
  )
}

const BUSY_STRIPES: React.CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(135deg, rgb(var(--z-grey-1) / 0.32) 0 6px, rgb(var(--z-grey-1) / 0.12) 6px 12px)'
}

function TimeGrid({
  days,
  today,
  snapshot,
  availability,
  overlay,
  actions
}: CalendarProps & { days: string[] }): JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const columnsRef = useRef<HTMLDivElement>(null)
  const allDayRef = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(timer)
  }, [])
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 8 * HOUR_PX - 8
  }, [])
  usePaneScroll(scrollRef, 'time-grid')
  const colWidth = (): number => (columnsRef.current ? columnsRef.current.getBoundingClientRect().width / days.length : 0)
  const allDayWidth = (): number => (allDayRef.current ? allDayRef.current.getBoundingClientRect().width / days.length : 0)
  const lanes = useMemo(() => layoutLanes(snapshot.tasks, days[0], days.length), [snapshot.tasks, days])
  const config: AvailabilityConfig | null = availability?.availability ?? null
  const foreignBusy = useMemo(
    () => (availability?.busy_blocks ?? []).filter((block) => !block.is_current_project),
    [availability]
  )
  const LANE = 22
  const visibleLanes = Math.min(lanes.lanes, 4)
  const gridTemplate = { gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))` }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-schedule-calendar={days.length === 1 ? 'day' : 'week'}>
      <div className="grid shrink-0 overflow-y-hidden border-b border-paper-300" style={{ ...gridTemplate, scrollbarGutter: 'stable' }}>
        <div />
        {days.map((day) => {
          const date = dayBounds(day)
          const isToday = day === today
          return (
            <button
              type="button"
              key={day}
              onClick={() => actions.navigate('day', day)}
              className={`flex items-baseline justify-center gap-1 border-l border-paper-300 py-1.5 text-xs ${isToday ? 'text-accent' : 'text-ink-600'} hover:bg-paper-200/60`}
            >
              <span>周{WEEKDAY_SHORT[new Date(date.start).getDay()]}</span>
              <span className={`tabular-nums text-sm font-semibold ${isToday ? 'rounded-full bg-accent px-1.5 text-white' : 'text-ink-800'}`}>
                {Number(day.slice(8))}
              </span>
            </button>
          )
        })}
      </div>
      <div className="grid shrink-0 overflow-y-hidden border-b border-paper-300 bg-paper-50/40" style={{ ...gridTemplate, scrollbarGutter: 'stable' }} aria-label="全天与里程碑">
        <div className="flex items-start justify-end pr-2 pt-1 text-[10px] text-ink-500">全天</div>
        <div
          ref={allDayRef}
          className="relative border-l border-paper-300"
          style={{ gridColumn: `2 / span ${days.length}`, height: Math.max(1, visibleLanes) * LANE + 6 }}
        >
          {days.map((day, i) => (
            <span
              key={day}
              aria-hidden
              className="absolute inset-y-0 border-l border-paper-300 first:border-l-0"
              style={{ left: `${(i / days.length) * 100}%` }}
            />
          ))}
          {lanes.items
            .filter((item) => item.lane < visibleLanes)
            .map((item) => (
              <TaskChip
                key={`${item.task.tag}/${item.task.id}`}
                item={item}
                count={days.length}
                laneHeight={LANE}
                top={3 + item.lane * LANE}
                colWidth={allDayWidth}
                onMove={actions.moveTask}
              />
            ))}
          {lanes.lanes > visibleLanes && (
            <span className="absolute bottom-0 right-1 text-[10px] text-ink-500">+{lanes.items.filter((i) => i.lane >= visibleLanes).length}</span>
          )}
        </div>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" style={{ scrollbarGutter: 'stable' }}>
        <div className="grid" style={{ ...gridTemplate, height: 24 * HOUR_PX }}>
          <div className="relative">
            {Array.from({ length: 24 }, (_, hour) => (
              <span
                key={hour}
                className="absolute right-2 -translate-y-1/2 text-[10px] tabular-nums text-ink-500"
                style={{ top: hour * HOUR_PX }}
              >
                {hour === 0 ? '' : `${String(hour).padStart(2, '0')}:00`}
              </span>
            ))}
          </div>
          <div ref={columnsRef} className="relative grid" style={{ gridColumn: `2 / span ${days.length}`, gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
            {days.map((day) => (
              <DayColumn
                key={day}
                day={day}
                isToday={day === today}
                now={now}
                meetings={snapshot.meetings}
                config={overlay ? config : null}
                busy={overlay ? foreignBusy : []}
                colWidth={colWidth}
                actions={actions}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function DayColumn({
  day,
  isToday,
  now,
  meetings,
  config,
  busy,
  colWidth,
  actions
}: {
  day: string
  isToday: boolean
  now: Date
  meetings: readonly ScheduleMeetingItem[]
  config: AvailabilityConfig | null
  busy: GlobalAvailabilityResponse['busy_blocks']
  colWidth: () => number
  actions: CalendarActions
}): JSX.Element {
  const { start, end } = dayBounds(day)
  const minute = (end - start) / DAY_MINUTES
  const pxPerMinute = HOUR_PX / 60
  const segments = useMemo(() => columnSegments(meetings, day), [meetings, day])
  const shading = useMemo(() => {
    if (!config) return null
    const windows = availabilityWindows(config, start, end)
    return {
      off: complementIntervals(windows.working, start, end),
      focus: windows.focus.filter((f) => f.end > start && f.start < end),
      unavailable: windows.unavailable.find((u) => u.date === day)
    }
  }, [config, start, end, day])
  const busyBlocks = useMemo(
    () =>
      busy
        .map((block) => ({ block, s: parseInstant(block.start_at)?.getTime(), e: parseInstant(block.end_at)?.getTime() }))
        .filter((b): b is { block: (typeof busy)[number]; s: number; e: number } => b.s !== undefined && b.e !== undefined && b.e > start && b.s < end),
    [busy, start, end]
  )
  const y = (t: number): number => ((Math.max(t, start) - start) / minute) * pxPerMinute
  const h = (s: number, e: number): number => y(Math.min(e, end)) - y(s)
  return (
    <div className="relative border-l border-paper-300" data-schedule-day={day}>
      {Array.from({ length: 24 }, (_, hour) => (
        <span key={hour} aria-hidden className="absolute inset-x-0 border-t border-paper-300/70" style={{ top: hour * HOUR_PX }} />
      ))}
      {shading?.off.map((gap) => (
        <div
          key={`off-${gap.start}`}
          aria-hidden
          data-schedule-offhours
          className="pointer-events-none absolute inset-x-0 bg-black/[0.18]"
          style={{ top: y(gap.start), height: h(gap.start, gap.end) }}
        />
      ))}
      {shading?.unavailable && (
        <div className="pointer-events-none absolute inset-x-1 top-1 z-10 truncate rounded bg-paper-400/70 px-1 text-[10px] text-ink-700">
          不可用{shading.unavailable.reason ? `：${shading.unavailable.reason}` : ''}
        </div>
      )}
      {shading?.focus.map((focus) => (
        <div
          key={`focus-${focus.start}`}
          data-schedule-focus
          title={focus.label || '专注时段'}
          className="pointer-events-none absolute inset-x-0 border-y border-dashed border-[rgb(var(--z-aqua)/0.6)] bg-[rgb(var(--z-aqua)/0.10)]"
          style={{ top: y(focus.start), height: h(focus.start, focus.end) }}
        >
          <span className="absolute right-1 top-0.5 text-[10px] text-ink-600">{focus.label || '专注'}</span>
        </div>
      ))}
      {busyBlocks.map(({ block, s, e }) => (
        <div
          key={`busy-${block.start_at}-${block.end_at}-${block.project_name ?? ''}`}
          data-schedule-busy
          title={`${block.project_name ? `${block.project_name} · ` : ''}忙碌（其他项目）`}
          className="pointer-events-none absolute inset-x-1 z-10 overflow-hidden rounded-sm text-[10px] text-ink-700"
          style={{ ...BUSY_STRIPES, top: y(s), height: Math.max(12, h(s, e)) }}
        >
          <span className="m-0.5 inline-block rounded bg-paper-100/80 px-1">{block.project_name || '忙碌'}</span>
        </div>
      ))}
      {segments.map((seg) => (
        <MeetingBlock key={seg.meeting.meeting_id} seg={seg} colWidth={colWidth} actions={actions} />
      ))}
      {isToday && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 z-30 border-t-2 border-danger"
          style={{ top: ((now.getTime() - start) / minute) * pxPerMinute }}
        >
          <span className="absolute -left-1 -top-[5px] h-2 w-2 rounded-full bg-danger" />
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Month
// ---------------------------------------------------------------------------

function MonthGrid({ anchor, today, weekStart, snapshot, actions }: CalendarProps): JSX.Element {
  const first = startOfWeekIso(startOfMonthIso(anchor), weekStart)
  const month = anchor.slice(0, 7)
  const weeks = Array.from({ length: 6 }, (_, w) => addDaysIso(first, w * 7))
  const gridRef = useRef<HTMLDivElement>(null)
  usePaneScroll(gridRef, 'month')
  const colWidth = (): number => (gridRef.current ? gridRef.current.getBoundingClientRect().width / 7 : 0)
  const rowHeight = (): number => (gridRef.current ? gridRef.current.getBoundingClientRect().height / 6 : 1)
  const meetingsByDay = useMemo(() => {
    const map = new Map<string, ScheduleMeetingItem[]>()
    for (const meeting of snapshot.meetings) {
      const start = parseInstant(meeting.start_at)
      if (!start) continue
      const key = isoDateLocal(start)
      map.set(key, [...(map.get(key) ?? []), meeting])
    }
    return map
  }, [snapshot.meetings])
  const LANE = 18
  const MAX_LANES = 3
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-schedule-calendar="month">
      <div className="grid shrink-0 grid-cols-7 border-b border-paper-300 text-center text-xs text-ink-500">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="py-1.5">周{WEEKDAY_SHORT[(weekStart + i) % 7]}</div>
        ))}
      </div>
      <div ref={gridRef} className="grid min-h-0 flex-1 grid-rows-6 overflow-y-auto">
        {weeks.map((weekStartIso) => {
          const lanes = layoutLanes(snapshot.tasks, weekStartIso, 7)
          const shown = Math.min(lanes.lanes, MAX_LANES)
          return (
            <div key={weekStartIso} className="relative grid min-h-[104px] grid-cols-7 border-b border-paper-300">
              {Array.from({ length: 7 }, (_, i) => {
                const day = addDaysIso(weekStartIso, i)
                const meetings = meetingsByDay.get(day) ?? []
                const hidden = lanes.items.filter((item) => item.lane >= shown && item.startIdx <= i && item.endIdx >= i).length
                return (
                  <div
                    key={day}
                    data-schedule-day={day}
                    className={`flex min-w-0 flex-col border-l border-paper-300 px-1 pb-1 first:border-l-0 ${day.slice(0, 7) === month ? '' : 'bg-paper-200/40 text-ink-400'}`}
                  >
                    <button
                      type="button"
                      onClick={() => actions.navigate('day', day)}
                      className={`mt-1 self-start rounded px-1 text-xs tabular-nums ${day === today ? 'bg-accent font-semibold text-white' : 'text-ink-700 hover:bg-paper-300/60'}`}
                    >
                      {Number(day.slice(8))}
                    </button>
                    <div aria-hidden style={{ height: shown * LANE + 2 }} />
                    {meetings.slice(0, 2).map((meeting) => {
                      const start = parseInstant(meeting.start_at)
                      return (
                        <button
                          type="button"
                          key={meeting.meeting_id}
                          data-schedule-meeting={meeting.meeting_id}
                          onClick={() => actions.openMeeting(meeting)}
                          title={meeting.displayTitle || meeting.title}
                          className={`mt-0.5 flex min-w-0 items-center gap-1 truncate rounded border-l-2 px-1 text-left text-[10px] ${meetingTone(meeting.status)}`}
                        >
                          <span className="tabular-nums opacity-75">{start ? formatClock(start) : ''}</span>
                          <span className="truncate"><MeetingIcon type={meeting.meeting_type} />{meeting.displayTitle || meeting.title || meeting.meeting_id}</span>
                        </button>
                      )
                    })}
                    {(meetings.length > 2 || hidden > 0) && (
                      <button type="button" onClick={() => actions.navigate('day', day)} className="mt-0.5 self-start text-[10px] text-ink-500 hover:text-ink-800">
                        +{Math.max(0, meetings.length - 2) + hidden} 项
                      </button>
                    )}
                  </div>
                )
              })}
              {lanes.items
                .filter((item) => item.lane < shown)
                .map((item) => (
                  <TaskChip
                    key={`${item.task.tag}/${item.task.id}`}
                    item={item}
                    count={7}
                    laneHeight={LANE}
                    top={24 + item.lane * LANE}
                    colWidth={colWidth}
                    rowStep={{ height: rowHeight(), days: 7 }}
                    onMove={actions.moveTask}
                  />
                ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Year
// ---------------------------------------------------------------------------

function YearGrid({ anchor, today, weekStart, snapshot, actions }: CalendarProps): JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  usePaneScroll(scrollRef, 'year')
  const year = anchor.slice(0, 4)
  const density = useMemo(() => {
    const meetings = new Map<string, number>()
    const milestones = new Map<string, string[]>()
    const dues = new Set<string>()
    for (const meeting of snapshot.meetings) {
      const start = parseInstant(meeting.start_at)
      if (start) meetings.set(isoDateLocal(start), (meetings.get(isoDateLocal(start)) ?? 0) + 1)
    }
    for (const task of snapshot.tasks) {
      const shape = scheduleTaskShape(task)
      if (shape.kind === 'milestone') milestones.set(shape.date, [...(milestones.get(shape.date) ?? []), shape.milestone])
      else if (shape.kind === 'bar') {
        if (shape.milestone) milestones.set(shape.end, [...(milestones.get(shape.end) ?? []), shape.milestone])
        dues.add(shape.end)
      } else if (shape.kind === 'point') dues.add(shape.date)
    }
    return { meetings, milestones, dues }
  }, [snapshot])
  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto p-3" data-schedule-calendar="year">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
        {Array.from({ length: 12 }, (_, m) => {
          const monthIso = `${year}-${String(m + 1).padStart(2, '0')}-01`
          const first = startOfWeekIso(monthIso, weekStart)
          const cells = Array.from({ length: 42 }, (_, i) => addDaysIso(first, i))
          return (
            <section key={monthIso} className="rounded-lg border border-paper-300 bg-paper-50/40 p-2">
              <button
                type="button"
                onClick={() => actions.navigate('month', monthIso)}
                className="mb-1 rounded px-1 text-sm font-semibold text-ink-800 hover:bg-paper-300/60"
              >
                {m + 1} 月
              </button>
              <div className="grid grid-cols-7 text-center text-[10px] text-ink-400">
                {Array.from({ length: 7 }, (_, i) => (
                  <span key={i}>{WEEKDAY_SHORT[(weekStart + i) % 7]}</span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-y-0.5 text-center">
                {cells.map((day) => {
                  if (day.slice(0, 7) !== monthIso.slice(0, 7)) return <span key={day} />
                  const meetings = density.meetings.get(day) ?? 0
                  const milestones = density.milestones.get(day)
                  const label = [
                    formatDayLabel(day, { month: 'long', day: 'numeric' }),
                    meetings ? `${meetings} 个会议` : '',
                    milestones ? `里程碑 ${milestones.join('、')}` : ''
                  ].filter(Boolean).join(' · ')
                  return (
                    <button
                      type="button"
                      key={day}
                      title={label}
                      aria-label={label}
                      onClick={() => actions.navigate('day', day)}
                      className={`relative mx-auto flex h-6 w-6 flex-col items-center justify-center rounded text-[10px] tabular-nums ${day === today ? 'ring-1 ring-accent' : ''} ${meetings ? (meetings > 2 ? 'bg-accent/45 text-ink-900' : 'bg-accent/20 text-ink-900') : 'text-ink-600 hover:bg-paper-300/60'}`}
                    >
                      {Number(day.slice(8))}
                      {milestones && <span aria-hidden className="absolute -right-0.5 -top-1 text-[8px] text-accent">◆</span>}
                      {!milestones && density.dues.has(day) && (
                        <span aria-hidden className="absolute bottom-0 h-1 w-1 rounded-full bg-[rgb(var(--z-blue))]" />
                      )}
                    </button>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

export function calendarRange(scale: CalendarScale, anchor: string, weekStart: number): { from: string; to: string } {
  if (scale === 'day') return { from: anchor, to: anchor }
  if (scale === 'week') {
    const from = startOfWeekIso(anchor, weekStart)
    return { from, to: addDaysIso(from, 6) }
  }
  if (scale === 'month') {
    const from = startOfWeekIso(startOfMonthIso(anchor), weekStart)
    return { from, to: addDaysIso(from, 41) }
  }
  return { from: `${anchor.slice(0, 4)}-01-01`, to: `${anchor.slice(0, 4)}-12-31` }
}
