import { MeetingIcon } from '../sessions/SessionIndicator'
import type { PipelineDetailDTO } from '@zennotes/bridge-contract/pipelines'
import { useGanttViewport } from './use-gantt-viewport'
import { usePaneScroll } from '../../lib/use-tab-scroll-memory'
import { PipelineLanes } from './PipelineLanes'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  addDaysIso,
  addMonthsIso,
  dateFromIso,
  diffDaysIso,
  isoDateLocal,
  parseInstant,
  scheduleDependencyEdges,
  scheduleTaskShape,
  startOfMonthIso,
  startOfWeekIso,
  taskDatesAfterDrag,
  taskDatesForDrop,
  type GanttZoom,
  type ScheduleMeetingItem,
  type ScheduleSnapshot,
  type ScheduleTaskItem,
  type TaskDragEdge
} from '@shared/schedule'
import { checklistItemTask } from '@shared/task-admin-checklists'
import type { VaultTask } from '@shared/tasks'
import { ChecklistGroups } from '../TaskAdminChecklistFolds'
import { startPointerDrag } from './pointer-drag'
import { TASK_STATUS_LABELS, formatDayLabel, relatedTaskKeys, taskKey, taskTone } from './schedule-ui'

const ROW = 36
const MARKER_LANE = 20
const LEFT = 300
const DAY_PX: Record<GanttZoom, number> = { week: 64, month: 26, quarter: 11 }

export function ganttRange(zoom: GanttZoom, anchor: string, weekStart: number): { from: string; to: string } {
  if (zoom === 'week') {
    const from = startOfWeekIso(anchor, weekStart)
    return { from, to: addDaysIso(from, 13) }
  }
  if (zoom === 'month') {
    const from = startOfMonthIso(anchor)
    return { from, to: addDaysIso(addMonthsIso(from, 2), -1) }
  }
  const month = Number(anchor.slice(5, 7))
  const from = `${anchor.slice(0, 4)}-${String(month - ((month - 1) % 3)).padStart(2, '0')}-01`
  return { from, to: addDaysIso(addMonthsIso(from, 3), -1) }
}

interface GanttProps {
  inspect?:(phase:string,slice?:string)=>void
  anchor: string
  navigation: number
  pipeline?: PipelineDetailDTO
  busy?: import('@shared/schedule').ScheduleBusyBlock[]
  zoom: GanttZoom
  from: string
  to: string
  today: string
  snapshot: ScheduleSnapshot
  openMeeting: (meeting: ScheduleMeetingItem) => void
  openPath: (path: string) => void
  moveTask: (task: ScheduleTaskItem, patch: { start_date?: string; due_date?: string }) => void
  toggleChecklist: (task: VaultTask) => void
}

const ARROW_FILL = { danger: 'rgb(var(--z-red))', warning: 'rgb(var(--z-yellow))', muted: 'rgb(var(--z-grey-0))' } as const

const PRIORITY_DOT: Record<string, string> = {
  high: 'bg-danger',
  medium: 'bg-warning',
  low: 'bg-ink-400'
}

export function ScheduleGantt({ inspect, anchor, navigation, pipeline, busy, zoom, from, to, today, snapshot, openMeeting, openPath, moveTask, toggleChecklist }: GanttProps): JSX.Element {
  const { scrollRef, dayPx, scale, zoomBy, minScale, maxScale, panning, panHandlers } = useGanttViewport(DAY_PX[zoom], LEFT, from, anchor, navigation)
  usePaneScroll(scrollRef, 'gantt')
  const days = diffDaysIso(from, to) + 1
  const width = days * dayPx
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [undatedOpen, setUndatedOpen] = useState(true)
  const [dropGhost, setDropGhost] = useState<{ x: number; y: number; label: string } | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const rowRefs = useRef(new Map<string, HTMLDivElement>())
  const [rowTops, setRowTops] = useState<Map<string, number>>(new Map())

  const { scheduled, undated } = useMemo(() => {
    const scheduled: ScheduleTaskItem[] = []
    const undated: ScheduleTaskItem[] = []
    for (const task of snapshot.tasks) (scheduleTaskShape(task).kind === 'undated' ? undated : scheduled).push(task)
    const start = (task: ScheduleTaskItem): string => {
      const shape = scheduleTaskShape(task)
      return shape.kind === 'bar' ? shape.start : shape.kind === 'undated' ? '9999' : shape.date
    }
    scheduled.sort((a, b) => start(a).localeCompare(start(b)) || a.id - b.id)
    undated.sort((a, b) => a.id - b.id)
    return { scheduled, undated }
  }, [snapshot.tasks])

  const meetingLinks = useMemo(() => {
    const byTask = new Map<string, ScheduleMeetingItem[]>()
    for (const meeting of snapshot.meetings) {
      for (const key of relatedTaskKeys(meeting.related_tasks ?? [])) byTask.set(key, [...(byTask.get(key) ?? []), meeting])
    }
    return byTask
  }, [snapshot.meetings])

  const edges = useMemo(() => scheduleDependencyEdges(snapshot.tasks, today), [snapshot.tasks, today])

  // Meeting markers stack into lanes so close meetings never overlap.
  const { meetingMarkers, meetingRowHeight } = useMemo(() => {
    const labelWidth = dayPx >= 20 ? Math.min(150, Math.max(dayPx * 3, 96)) : 16
    const laneEnds: number[] = []
    const markers = snapshot.meetings
      .map((meeting) => ({ meeting, start: parseInstant(meeting.start_at) }))
      .filter((m): m is { meeting: ScheduleMeetingItem; start: Date } => !!m.start && isoDateLocal(m.start) >= from && isoDateLocal(m.start) <= to)
      .sort((a, b) => a.start.getTime() - b.start.getTime())
      .map(({ meeting, start }) => {
        const left = diffDaysIso(from, isoDateLocal(start)) * dayPx + 1
        let lane = laneEnds.findIndex((end) => end <= left)
        if (lane < 0) lane = laneEnds.length
        laneEnds[lane] = left + labelWidth + 4
        return { meeting, left, lane, maxWidth: labelWidth, label: meeting.displayTitle || meeting.title || meeting.meeting_id }
      })
    return { meetingMarkers: markers, meetingRowHeight: Math.max(28, laneEnds.length * MARKER_LANE + 8) }
  }, [snapshot.meetings, from, to, dayPx])

  useLayoutEffect(() => {
    const next = new Map<string, number>()
    for (const [key, el] of rowRefs.current) next.set(key, el.offsetTop)
    setRowTops((cur) => (cur.size === next.size && [...next].every(([k, v]) => cur.get(k) === v) ? cur : next))
  })


  const x = (iso: string): number => diffDaysIso(from, iso) * dayPx
  const months = useMemo(() => {
    const out: { label: string; left: number; width: number }[] = []
    for (let month = startOfMonthIso(from); month <= to; month = addMonthsIso(month, 1)) {
      const start = month < from ? from : month
      const endOfMonth = addDaysIso(addMonthsIso(month, 1), -1)
      const end = endOfMonth > to ? to : endOfMonth
      out.push({ label: formatDayLabel(month, { year: 'numeric', month: 'long' }), left: x(start), width: (diffDaysIso(start, end) + 1) * dayPx })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, dayPx])
  const ticks = useMemo(() => {
    const out: { iso: string; label: string; weekend: boolean; major: boolean }[] = []
    for (let i = 0; i < days; i += 1) {
      const iso = addDaysIso(from, i)
      const dow = dateFromIso(iso).getDay()
      out.push({ iso, label: String(Number(iso.slice(8))), weekend: dow === 0 || dow === 6, major: dow === 1 })
    }
    return out
  }, [from, days])

  const dropUndated = (task: ScheduleTaskItem, clientX: number, clientY: number): void => {
    const body = bodyRef.current
    if (!body) return
    const rect = body.getBoundingClientRect()
    if (clientY < rect.top || clientY > rect.bottom) return
    const timelineX = clientX - rect.left - LEFT
    if (timelineX < 0 || timelineX > width) return
    const date = addDaysIso(from, Math.floor(timelineX / dayPx))
    moveTask(task, taskDatesForDrop(task, date, zoom === 'week' ? 3 : zoom === 'month' ? 5 : 14))
  }

  const renderRow = (task: ScheduleTaskItem, isUndated: boolean): JSX.Element => {
    const key = taskKey(task)
    const open = expanded[key] === true
    const progress = task.checklist_groups.reduce((acc, g) => ({ done: acc.done + g.done, total: acc.total + g.total }), { done: 0, total: 0 })
    const meetings = meetingLinks.get(key) ?? []
    return (
      <div
        key={key}
        ref={(el) => {
          if (el) rowRefs.current.set(key, el)
          else rowRefs.current.delete(key)
        }}
        data-gantt-row={key}
        className="flex border-b border-paper-300/70"
        style={{ width: LEFT + width }}
      >
        <div
          className="sticky left-0 z-20 flex shrink-0 flex-col border-r border-paper-300 bg-paper-100 px-2"
          style={{ width: LEFT }}
          onPointerDown={
            isUndated
              ? (event) => {
                  if ((event.target as HTMLElement).closest('button,[role=checkbox]')) return
                  const origin = { x: event.clientX, y: event.clientY }
                  const label = `#${task.id} ${task.name}`
                  startPointerDrag(event, {
                    onMove: ({ dx, dy }) => setDropGhost({ x: origin.x + dx, y: origin.y + dy, label }),
                    onEnd: (_delta, moved, up) => {
                      setDropGhost(null)
                      if (moved) dropUndated(task, up.clientX, up.clientY)
                    }
                  })
                }
              : undefined
          }
        >
          <div className="flex items-center gap-1.5 text-xs" style={{ height: ROW }}>
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${open ? '收起' : '展开'} #${task.id} 清单`}
              disabled={task.checklist_groups.length === 0}
              onClick={() => setExpanded((cur) => ({ ...cur, [key]: !open }))}
              className="w-4 shrink-0 text-ink-500 disabled:opacity-30"
            >
              {open ? '▾' : '▸'}
            </button>
            {isUndated && <span aria-hidden className="cursor-grab text-ink-400" title="拖到时间轴上排期">⠿</span>}
            <span className="shrink-0 tabular-nums text-ink-500">#{task.id}</span>
            <button type="button" onClick={() => openPath(task.plan_path)} className="min-w-0 truncate text-left font-medium text-ink-800 hover:underline" title={task.description || task.name}>
              {task.name}
            </button>
            {task.blocked_by_meeting && (
              <span title={`被会议阻塞：${task.blocked_by_meeting}`} aria-label={`被会议阻塞：${task.blocked_by_meeting}`} className="shrink-0 text-warning">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                  <rect x="5" y="11" width="14" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
              </span>
            )}
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${PRIORITY_DOT[task.priority] ?? 'bg-ink-400'}`} title={`优先级 ${task.priority}`} />
              <span className="rounded bg-paper-300/60 px-1 text-[10px] text-ink-600">{TASK_STATUS_LABELS[task.status] ?? task.status}</span>
              {progress.total > 0 && <span className="tabular-nums text-[10px] text-ink-500">{progress.done}/{progress.total}</span>}
            </span>
          </div>
          {open && (
            <div className="pb-2 pl-5" data-gantt-checklists={key}>
              <ChecklistGroups
                groups={task.checklist_groups.map((group) => ({ ...group, items: group.items.map((item) => checklistItemTask(item, group)) }))}
                onToggle={toggleChecklist}
                onOpen={(item) => openPath(item.sourcePath)}
              />
            </div>
          )}
        </div>
        <div className="relative shrink-0" style={{ width }}>
          {!isUndated && <GanttShape task={task} x={x} dayPx={dayPx} moveTask={moveTask} />}
          {meetings.map((meeting) => {
            const start = parseInstant(meeting.start_at)
            if (!start) return null
            const day = isoDateLocal(start)
            if (day < from || day > to) return null
            return (
              <button
                type="button"
                key={meeting.meeting_id}
                data-gantt-related-meeting={meeting.meeting_id}
                title={`关联会议：${meeting.displayTitle || meeting.title}`}
                onClick={() => openMeeting(meeting)}
                className="absolute z-10 h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 border-paper-100 bg-warning"
                style={{ left: x(day) + dayPx / 2, top: ROW - 9 }}
              />
            )
          })}
        </div>
      </div>
    )
  }

  const todayX = diffDaysIso(from, today) >= 0 && diffDaysIso(from, today) < days ? x(today) + dayPx / 2 : null
  const bodyHeight = (bodyRef.current?.scrollHeight ?? 0)

  return (
    <>
      <div role="group" aria-label="时间轴缩放" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-paper-300 px-3 py-1 text-xs text-ink-600">
        <span>时间轴</span>
        <button type="button" aria-label="缩小时间轴" disabled={minScale} onClick={() => zoomBy(1 / 1.25)} className="rounded border px-2 disabled:opacity-40">−</button>
        <span className="tabular-nums">{Math.round(scale * 100)}%</span>
        <button type="button" aria-label="放大时间轴" disabled={maxScale} onClick={() => zoomBy(1.25)} className="rounded border px-2 disabled:opacity-40">+</button>
        <button type="button" onClick={() => zoomBy('reset')} className="rounded border px-2">重置缩放</button>
        <span className="text-ink-500">拖动空白处平移 · Ctrl / ⌘ + 滚轮缩放</span>
      </div>
      <div ref={scrollRef} {...panHandlers} className={`relative min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain ${panning ? 'cursor-grabbing select-none' : 'cursor-grab'}`} data-schedule-gantt={zoom} data-day-px={dayPx}>
      <div style={{ width: LEFT + width }} className="relative">
        <div className="sticky top-0 z-30 flex border-b border-paper-300 bg-paper-100">
          <div className="sticky left-0 z-10 flex shrink-0 items-end border-r border-paper-300 bg-paper-100 px-3 pb-1 text-xs font-semibold text-ink-600" style={{ width: LEFT }}>
            {pipeline ? '阶段 / 切片' : '任务（'+(snapshot.tag || '—')+'）'}
          </div>
          <div className="relative shrink-0" style={{ width, height: 44 }}>
            {months.map((month) => (
              <div key={month.label} className="absolute top-0 border-l border-paper-300 text-xs font-medium text-ink-700" style={{ left: month.left, width: month.width }}>
                {/* Sticky inside its month span so the label follows horizontal scroll. */}
                <span className="sticky inline-block whitespace-nowrap bg-paper-100 px-1.5" style={{ left: LEFT }}>
                  {month.label}
                </span>
              </div>
            ))}
            {ticks.map((tick) =>
              zoom === 'quarter' && !tick.major ? null : (
                <span
                  key={tick.iso}
                  className={`absolute bottom-1 text-center text-[10px] tabular-nums ${tick.iso === today ? 'font-semibold text-accent' : tick.weekend ? 'text-ink-400' : 'text-ink-600'}`}
                  style={{ left: x(tick.iso), width: zoom === 'quarter' ? dayPx * 7 : dayPx, textAlign: zoom === 'quarter' ? 'left' : 'center' }}
                >
                  {zoom === 'week' ? `${formatDayLabel(tick.iso, { weekday: 'narrow' })} ${tick.label}` : tick.label}
                </span>
              )
            )}
          </div>
        </div>
        <div className="flex border-b border-paper-300 bg-paper-50/60" style={{ width: LEFT + width }}>
          <div className="sticky left-0 z-20 flex shrink-0 items-center border-r border-paper-300 bg-paper-50 px-3 text-xs text-ink-600" style={{ width: LEFT, height: meetingRowHeight }}>
            会议
            <span className="ml-auto flex items-center gap-1 text-[10px] text-ink-400">
              <span aria-hidden className="h-2 w-2 rounded-full border border-paper-100 bg-warning" />
              任务行上为关联会议
            </span>
          </div>
          <div className="relative shrink-0" style={{ width, height: meetingRowHeight }} aria-label="会议标记">
            {meetingMarkers.map(({ meeting, left, lane, maxWidth, label }) => (
              <button
                type="button"
                key={meeting.meeting_id}
                data-gantt-meeting={meeting.meeting_id}
                title={`${label}${meeting.related_tasks.length ? ` · 关联 ${meeting.related_tasks.join('、')}` : ''}`}
                aria-label={`会议 ${label}`}
                onClick={() => openMeeting(meeting)}
                className="absolute flex items-center gap-1 whitespace-nowrap rounded-full bg-warning/25 px-1.5 text-[10px] leading-[18px] text-ink-800 ring-1 ring-warning/60 hover:bg-warning/40"
                style={{ left, top: 4 + lane * MARKER_LANE, maxWidth }}
              >
                <MeetingIcon type={meeting.meeting_type} size={12} />
                {maxWidth > 28 && <span className="truncate">{label}</span>}
              </button>
            ))}
          </div>
        </div>
        {busy && busy.length > 0 && <div className="flex border-b border-paper-300"><div className="sticky left-0 z-20 bg-paper-100 px-3 text-xs" style={{ width: LEFT }}>全局忙闲</div>
          <div className="relative h-6 overflow-hidden" style={{ width }}>{busy.map((block, i) => {
            const start = parseInstant(block.start_at), end = parseInstant(block.end_at)
            if (!start || !end) return null
            const pos = (d: Date) => x(isoDateLocal(d)) + (d.getHours() + d.getMinutes() / 60) / 24 * dayPx
            return <span key={i} title={block.project_name || '忙碌'} className="absolute top-1 h-4 rounded bg-warning/55" style={{ left: pos(start), width: Math.max(2, pos(end)-pos(start)) }} />
          })}</div></div>}
        {pipeline && <PipelineLanes inspect={inspect} key={pipeline.slug} pipeline={pipeline} from={from} to={to} today={today} dayPx={dayPx} labelWidth={LEFT} openPath={openPath} />}
        {!pipeline && <div ref={bodyRef} className="relative">
          <div aria-hidden className="pointer-events-none absolute inset-y-0" style={{ left: LEFT, width }}>
            {ticks.map((tick) =>
              tick.weekend && zoom !== 'quarter' ? (
                <span key={tick.iso} className="absolute inset-y-0 bg-paper-200/50" style={{ left: x(tick.iso), width: dayPx }} />
              ) : tick.major ? (
                <span key={tick.iso} className="absolute inset-y-0 border-l border-paper-300/70" style={{ left: x(tick.iso) }} />
              ) : null
            )}
            {todayX !== null && <span className="absolute inset-y-0 z-10 border-l-2 border-danger/70" style={{ left: todayX }} />}
          </div>
          {scheduled.map((task) => renderRow(task, false))}
          {scheduled.length === 0 && (
            <div className="sticky left-0 px-4 py-6 text-sm text-ink-500" style={{ width: LEFT + 200 }}>
              当前标签下没有已排期的任务。
            </div>
          )}
          <div className="flex border-b border-paper-300 bg-paper-50/60" style={{ width: LEFT + width }}>
            <button
              type="button"
              aria-expanded={undatedOpen}
              onClick={() => setUndatedOpen((v) => !v)}
              className="sticky left-0 z-20 flex shrink-0 items-center gap-1.5 border-r border-paper-300 bg-paper-50 px-2 text-left text-xs font-semibold text-ink-700"
              style={{ width: LEFT, height: 30 }}
            >
              <span className="w-4 text-ink-500">{undatedOpen ? '▾' : '▸'}</span>
              未排期 <span className="font-normal text-ink-500">{undated.length}</span>
              <span className="ml-auto font-normal text-[10px] text-ink-400">拖到右侧时间轴排期</span>
            </button>
          </div>
          {undatedOpen && undated.map((task) => renderRow(task, true))}
          <DependencyArrows edges={edges} snapshot={snapshot} rowTops={rowTops} x={x} dayPx={dayPx} height={bodyHeight} />
        </div>}
      </div>
      {dropGhost && (
        <div className="pointer-events-none fixed z-50 rounded bg-accent px-2 py-1 text-xs text-white shadow-lg" style={{ left: dropGhost.x + 10, top: dropGhost.y + 8 }}>
          {dropGhost.label}
        </div>
      )}
    </div>
    </>
  )
}

function GanttShape({
  task,
  x,
  dayPx,
  moveTask
}: {
  task: ScheduleTaskItem
  x: (iso: string) => number
  dayPx: number
  moveTask: GanttProps['moveTask']
}): JSX.Element | null {
  const [preview, setPreview] = useState<{ edge: TaskDragEdge; dx: number } | null>(null)
  const shape = scheduleTaskShape(task)
  if (shape.kind === 'undated') return null
  const begin = (edge: TaskDragEdge) => (event: React.PointerEvent) =>
    startPointerDrag(event, {
      onMove: ({ dx }) => setPreview({ edge, dx }),
      onEnd: ({ dx }, moved) => {
        setPreview(null)
        if (!moved) return
        const patch = taskDatesAfterDrag(task, edge, Math.round(dx / dayPx))
        if (patch) moveTask(task, patch)
      }
    })
  const snapped = preview ? Math.round(preview.dx / dayPx) * dayPx : 0
  const label = `#${task.id} ${task.name}`
  if (shape.kind === 'bar') {
    let left = x(shape.start)
    let width = (diffDaysIso(shape.start, shape.end) + 1) * dayPx
    if (preview?.edge === 'move') left += snapped
    if (preview?.edge === 'start') {
      left += snapped
      width -= snapped
    }
    if (preview?.edge === 'end') width += snapped
    return (
      <div
        role="button"
        tabIndex={0}
        data-gantt-bar={taskKey(task)}
        aria-label={`${label} ${shape.start} → ${shape.end}`}
        title={`${label}\n${shape.start} → ${shape.end}${shape.milestone ? `\n里程碑：${shape.milestone}` : ''}`}
        onPointerDown={begin('move')}
        className={`absolute z-10 flex cursor-grab touch-none select-none items-center gap-1 overflow-hidden whitespace-nowrap rounded-md px-2 text-[11px] ring-1 ring-inset ${taskTone(task.status)} ${preview ? 'shadow-lg ring-2 ring-accent' : ''}`}
        style={{ left, width: Math.max(dayPx, width), top: 7, height: ROW - 14 }}
      >
        <span onPointerDown={begin('start')} aria-hidden className="absolute inset-y-0 left-0 w-2 cursor-ew-resize" />
        {width >= 48 && <span className="min-w-[2.5rem] truncate font-medium">{task.name}</span>}
        {shape.milestone && (
          <span data-gantt-milestone-badge className="shrink-0 truncate rounded bg-paper-100/80 px-1 text-[10px] text-ink-700" style={{ maxWidth: Math.max(14, width - 64) }}>
            {width >= 120 ? `[${shape.milestone}]` : '◆'}
          </span>
        )}
        <span onPointerDown={begin('end')} aria-hidden className="absolute inset-y-0 right-0 w-2 cursor-ew-resize" />
      </div>
    )
  }
  const center = x(shape.date) + dayPx / 2 + (preview ? snapped : 0)
  if (shape.kind === 'milestone') {
    return (
      <div
        role="button"
        tabIndex={0}
        data-gantt-milestone={taskKey(task)}
        aria-label={`里程碑 ${shape.milestone} · ${shape.date}`}
        title={`${label}\n里程碑：${shape.milestone} · ${shape.date}`}
        onPointerDown={begin('move')}
        className="absolute z-10 flex cursor-grab touch-none select-none items-center gap-1.5 whitespace-nowrap"
        style={{ left: center - 8, top: ROW / 2 - 8 }}
      >
        <span aria-hidden className="block h-4 w-4 rotate-45 rounded-[2px] bg-accent shadow ring-2 ring-paper-100" />
        <span className="rounded bg-paper-100/90 px-1 text-[10px] font-medium text-ink-800">◆ {shape.milestone}</span>
      </div>
    )
  }
  return (
    <div
      role="button"
      tabIndex={0}
      data-gantt-point={taskKey(task)}
      aria-label={`${label} · ${shape.date}`}
      title={`${label}\n截止 ${shape.date}`}
      onPointerDown={begin('move')}
      className={`absolute z-10 cursor-grab touch-none select-none rounded-full ring-1 ring-inset ${taskTone(task.status)}`}
      style={{ left: center - 6, top: ROW / 2 - 6, width: 12, height: 12 }}
    />
  )
}

function DependencyArrows({
  edges,
  snapshot,
  rowTops,
  x,
  dayPx,
  height
}: {
  edges: ReturnType<typeof scheduleDependencyEdges>
  snapshot: ScheduleSnapshot
  rowTops: Map<string, number>
  x: (iso: string) => number
  dayPx: number
  height: number
}): JSX.Element | null {
  const byId = new Map(snapshot.tasks.map((task) => [task.id, task]))
  const anchor = (task: ScheduleTaskItem, side: 'start' | 'end'): { x: number; y: number } | null => {
    const shape = scheduleTaskShape(task)
    const top = rowTops.get(taskKey(task))
    if (shape.kind === 'undated' || top === undefined) return null
    const y = top + ROW / 2
    if (shape.kind === 'bar') return { x: side === 'end' ? x(shape.end) + dayPx : x(shape.start), y }
    const c = x(shape.date) + dayPx / 2
    return { x: side === 'end' ? c + 8 : c - 8, y }
  }
  const paths = edges.flatMap((edge) => {
    const from = byId.get(edge.from)
    const to = byId.get(edge.to)
    if (!from || !to) return []
    const a = anchor(from, 'end')
    const b = anchor(to, 'start')
    if (!a || !b) return []
    // Forward edges turn down just after the predecessor; backward edges run
    // along the row boundary above the successor instead of boxing back.
    const boundary = b.y + (b.y >= a.y ? -ROW / 2 : ROW / 2)
    const d =
      b.x - a.x >= 20
        ? `M ${a.x} ${a.y} H ${a.x + 10} V ${b.y} H ${b.x - 2}`
        : `M ${a.x} ${a.y} H ${a.x + 8} V ${boundary} H ${b.x - 12} V ${b.y} H ${b.x - 2}`
    return [{ key: `${edge.from}-${edge.to}`, d, edge }]
  })
  if (paths.length === 0) return null
  return (
    <svg
      aria-label="任务依赖"
      data-gantt-dependencies={paths.length}
      className="pointer-events-none absolute top-0 z-[5] overflow-visible"
      style={{ left: LEFT }}
      width={1}
      height={Math.max(1, height)}
    >
      <defs>
        {(['danger', 'warning', 'muted'] as const).map((tone) => (
          <marker key={tone} id={`zn-gantt-arrow-${tone}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0 L8 4 L0 8 z" style={{ fill: ARROW_FILL[tone] }} />
          </marker>
        ))}
      </defs>
      {paths.map(({ key, d, edge }) => (
        <path
          key={key}
          d={d}
          data-gantt-dependency={key}
          fill="none"
          strokeWidth={edge.blocking ? 1.75 : 1.25}
          strokeDasharray={edge.blocking ? undefined : '4 3'}
          className={edge.overdue ? 'stroke-danger' : edge.blocking ? 'stroke-warning' : 'stroke-ink-400'}
          markerEnd={`url(#zn-gantt-arrow-${edge.overdue ? 'danger' : edge.blocking ? 'warning' : 'muted'})`}
        />
      ))}
    </svg>
  )
}
