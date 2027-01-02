import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  addDaysIso,
  addMonthsIso,
  isoDateLocal,
  meetingSlotConflicts,
  meetingTimesAfterDrag,
  parseInstant,
  parseScheduleViewState,
  scheduleConflictMessage,
  type CalendarScale,
  type ScheduleViewState,
} from '@shared/schedule'
import { useTabUiState } from '../../lib/tab-ui-state'
import { findExistingTabLeaf } from '../../lib/workspace-tabs'
import { useStore } from '../../store'
import { resolveWeekStartDay } from '../../lib/week-start'
import { webWorkspace, navigateWorkspace } from '../../lib/web-workspace'
import { replaceExtensionHash } from '../../lib/extension-path'
import { clearScheduleJumpTarget, useScheduleJumpTarget } from '../sessions/navigation'
import { ChevronLeftIcon, ChevronRightIcon } from '../icons'
import { ScheduleCalendar, calendarRange, type CalendarActions } from './ScheduleCalendar'
import { EventForm } from './EventForm'
import { AvailabilityEditor } from './AvailabilityEditor'
import { useScheduleData } from './use-schedule-data'
import { formatClock, formatDayLabel } from './schedule-ui'

const STORAGE_KEY = `zen:schedule-view:${webWorkspace.key}`

function loadViewState(): ScheduleViewState {
  try {
    return parseScheduleViewState(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}'))
  } catch {
    return parseScheduleViewState({})
  }
}

const SCALE_LABELS: Record<CalendarScale, string> = { day: '日', week: '周', month: '月', year: '年' }

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: Record<T, string>
  onChange: (value: T) => void
}): JSX.Element {
  return (
    <div role="radiogroup" aria-label={label} className="flex shrink-0 rounded-md bg-paper-200/80 p-0.5">
      {(Object.keys(options) as T[]).map((key) => (
        <button
          type="button"
          role="radio"
          aria-checked={value === key}
          key={key}
          data-option={key}
          onClick={() => onChange(key)}
          className={`min-w-[32px] rounded px-2 py-1 text-xs ${value === key ? 'bg-paper-100 font-medium text-ink-900 shadow-sm' : 'text-ink-600 hover:text-ink-900'}`}
        >
          {options[key]}
        </button>
      ))}
    </div>
  )
}

export function ScheduleView(): JSX.Element {
  if (webWorkspace.scope !== 'global') return <p className="p-4">请在全局工作区打开日程。</p>
  return <CalendarView />
}
function CalendarView() {
  const [view, setView] = useState<ScheduleViewState>(() => ({ ...loadViewState(), mode: 'calendar' }))
  const [project, selectProject] = useTabUiState<string>('schedule.project', '')
  const [creating, create] = useTabUiState<boolean>('schedule.creating', false)
  const [selectedState, setSelectedState] = useTabUiState<import('@shared/schedule').ScheduleMeetingItem | null>('schedule.selected', null)
  const selected = selectedState ?? undefined
  const inspect = useCallback(
    (item?: import('@shared/schedule').ScheduleMeetingItem) => setSelectedState(item ?? null),
    [setSelectedState],
  )
  const [editorOpen, setEditorOpen] = useTabUiState<boolean>('schedule.editorOpen', false)
  const weekStartPref = useStore((s) => s.calendarWeekStart)
  const weekStart = resolveWeekStartDay(weekStartPref)
  const today = isoDateLocal(new Date())
  const anchor = view.anchor || today
  const jumpTarget = useScheduleJumpTarget((s) => s.target)

  useEffect(() => {
    if (!jumpTarget) return
    if (jumpTarget.date) {
      setView((cur) => ({ ...cur, anchor: jumpTarget.date! }))
    }
    if (jumpTarget.project) {
      selectProject(jumpTarget.project)
    }
    if (jumpTarget.create) {
      create(true)
      if (typeof location !== 'undefined' && location.hash.startsWith('#schedule')) {
        replaceExtensionHash('#schedule')
      }
    }
    if (!jumpTarget.booking) {
      clearScheduleJumpTarget(jumpTarget.nonce)
    }
  }, [jumpTarget])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(view))
    } catch {
      /* storage disabled */
    }
  }, [view])
  const patchView = useCallback(
    (patch: Partial<ScheduleViewState>) => setView((cur) => ({ ...cur, ...patch })),
    [],
  )

  const range = calendarRange(view.scale, anchor, weekStart)
  const data = useScheduleData({
    project,
    tag: '',
    from: range.from,
    to: range.to,
    includeProjectNames: view.includeProjectNames,
  })
  const { snapshot, availability, notice, setNotice, patchMeeting, patchTask } = data

  useEffect(() => {
    if (!notice || notice.tone === 'danger') return
    const timer = setTimeout(() => setNotice(null), 6000)
    return () => clearTimeout(timer)
  }, [notice, setNotice])

  const openPath = useCallback((path: string) => {
    const state = useStore.getState()
    const existing = findExistingTabLeaf(state.paneLayout, path, state.activePaneId)
    void state.openNoteInPane(existing?.id ?? state.activePaneId, path)
  }, [])

  const step = (direction: -1 | 1): void => {
    let next = anchor

    if (view.scale === 'day') next = addDaysIso(anchor, direction)
    else if (view.scale === 'week') next = addDaysIso(anchor, 7 * direction)
    else if (view.scale === 'month') next = addMonthsIso(anchor, direction)
    else next = addMonthsIso(anchor, 12 * direction)

    patchView({ anchor: next })
  }

  const actions: CalendarActions = useMemo(
    () => ({
      openMeeting: (meeting) => {
        const path = meeting.minutes_ref?.replace(/^\.maxa\//, '')
        if (
          meeting.status !== 'completed' ||
          !path ||
          !/^meetings\/.+\.md$/.test(path) ||
          path.includes('..')
        )
          return inspect(meeting)
        const slug = meeting.project_slug
        if (!slug || slug === 'global') return openPath(path)
        void navigateWorkspace(
          webWorkspace.deploymentBase + '/p/' + slug + '/?open=' + encodeURIComponent(path),
        ).catch((err) => setNotice({ tone: 'danger', text: err.message }))
      },
      navigate: (scale, nextAnchor) => patchView({ mode: 'calendar', scale, anchor: nextAnchor }),
      moveTask: (task, patch) => {
        const text = [
          patch.start_date && `开始 ${patch.start_date}`,
          patch.due_date && `截止 ${patch.due_date}`,
        ]
          .filter(Boolean)
          .join('，')
        void patchTask(task, patch, `任务 #${task.id} 已更新：${text}`)
      },
      moveMeeting: (meeting, edge, deltaMinutes) => {
        const times = meetingTimesAfterDrag(meeting, edge, deltaMinutes)
        if (!times) return
        const start = parseInstant(times.start_at)!
        const end = parseInstant(times.end_at)!
        const conflicts = meetingSlotConflicts(
          { start: start.getTime(), end: end.getTime() },
          {
            meetingId: meeting.meeting_id,
            busy: availability?.busy_blocks ?? [],
            availability: availability?.availability,
          },
        )
        const when = `${formatDayLabel(isoDateLocal(start), { month: 'numeric', day: 'numeric' })} ${formatClock(start)}–${formatClock(end)}`
        void patchMeeting(
          meeting,
          times,
          conflicts.length
            ? { tone: 'warning', text: `会议已改到 ${when}；注意冲突：${scheduleConflictMessage(conflicts)}` }
            : { tone: 'info', text: `会议已改到 ${when}` },
        )
      },
    }),
    [availability, openPath, patchMeeting, patchTask, patchView, setNotice],
  )

  const rangeLabel = (() => {
    if (view.mode === 'calendar') {
      if (view.scale === 'day')
        return formatDayLabel(anchor, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })
      if (view.scale === 'week')
        return `${formatDayLabel(range.from, { month: 'long', day: 'numeric' })} – ${formatDayLabel(range.to, { month: 'long', day: 'numeric' })}`
      if (view.scale === 'month') return formatDayLabel(anchor, { year: 'numeric', month: 'long' })
      return `${anchor.slice(0, 4)} 年`
    }
    return `${formatDayLabel(range.from, { year: 'numeric', month: 'short', day: 'numeric' })} – ${formatDayLabel(range.to, { month: 'short', day: 'numeric' })}`
  })()

  if (!data.supported) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-sm text-ink-500">
        当前运行环境没有连接 Maxa 日程服务（znserver）。
      </div>
    )
  }

  return (
    <div
      className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-paper-100"
      data-schedule-view
      data-mode={view.mode}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-paper-300 px-3 py-2">
        <Segmented<CalendarScale>
          label="日历范围"
          value={view.scale}
          options={SCALE_LABELS}
          onChange={(scale) => patchView({ scale })}
        />
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="上一段"
            onClick={() => step(-1)}
            className="flex h-7 w-7 items-center justify-center rounded text-ink-600 hover:bg-paper-200"
          >
            <ChevronLeftIcon width={14} height={14} />
          </button>
          <button
            type="button"
            onClick={() => {
              patchView({ anchor: '' })
            }}
            className="h-7 rounded px-2 text-xs text-ink-700 hover:bg-paper-200"
          >
            今天
          </button>
          <button
            type="button"
            aria-label="下一段"
            onClick={() => step(1)}
            className="flex h-7 w-7 items-center justify-center rounded text-ink-600 hover:bg-paper-200"
          >
            <ChevronRightIcon width={14} height={14} />
          </button>
        </div>
        <h2
          className="min-w-0 grow basis-20 truncate text-sm font-semibold text-ink-900"
          title={rangeLabel}
          data-schedule-range
        >
          {rangeLabel}
        </h2>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {window.zen.createScheduleEvent && (
            <button className="rounded bg-accent px-2 py-1 text-xs text-white" onClick={() => create(true)}>
              新建日程
            </button>
          )}
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-700">
            <input
              type="checkbox"
              checked={view.overlay}
              onChange={(e) => patchView({ overlay: e.target.checked })}
            />
            显示全局忙闲
          </label>
          <button
            type="button"
            aria-expanded={editorOpen}
            disabled={!availability}
            onClick={() => setEditorOpen((v) => !v)}
            className="h-7 rounded border border-paper-300 px-2 text-xs text-ink-700 hover:bg-paper-200 disabled:opacity-50"
          >
            可用时间设置
          </button>
          <button
            type="button"
            aria-label="刷新日程"
            onClick={() => {
              void data.reload()
            }}
            className={`flex h-7 w-7 items-center justify-center rounded text-ink-600 hover:bg-paper-200 ${data.loading ? 'animate-spin' : ''}`}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden
            >
              <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
            </svg>
          </button>
        </div>
      </div>
      <nav
        aria-label="项目相关性"
        className="flex shrink-0 gap-1 overflow-x-auto border-b border-paper-300 px-3 py-2 text-xs"
      >
        {[
          { slug: '', name: '全部' },
          { slug: 'global', name: '个人 / 全局' },
          ...(snapshot?.project_options ?? []).filter((p) => p.slug && p.slug !== 'global'),
        ].map((p) => (
          <button
            key={p.slug}
            aria-pressed={project === p.slug}
            onClick={() => selectProject(p.slug)}
            className="shrink-0 rounded-full px-3 py-1 hover:bg-paper-200 aria-pressed:bg-accent/15 aria-pressed:text-accent"
          >
            {p.name}
          </button>
        ))}
      </nav>
      {(creating || selected) && (
        <EventForm
          anchor={anchor}
          project={project}
          options={snapshot?.project_options ?? []}
          event={selected}
          close={() => {
            create(false)
            inspect(undefined)
          }}
          saved={(message) => {
            setNotice({ tone: 'info', text: message })
            void data.reload()
          }}
        />
      )}
      {notice && (
        <div
          role={notice.tone === 'danger' ? 'alert' : 'status'}
          data-schedule-notice={notice.tone}
          className={`flex shrink-0 items-center gap-2 px-3 py-1.5 text-xs ${notice.tone === 'danger' ? 'bg-danger/15 text-ink-900' : notice.tone === 'warning' ? 'bg-warning/20 text-ink-900' : 'bg-accent/12 text-ink-800'}`}
        >
          <span className="min-w-0 flex-1">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-ink-500 hover:text-ink-800"
            aria-label="关闭提示"
          >
            ×
          </button>
        </div>
      )}
      {data.availabilityError && view.overlay && (
        <div className="shrink-0 bg-warning/15 px-3 py-1 text-[11px] text-ink-700">
          全局忙闲不可用：{data.availabilityError}
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {snapshot ? (
          <ScheduleCalendar
            scale={view.scale}
            anchor={anchor}
            today={today}
            weekStart={weekStart}
            snapshot={snapshot}
            availability={availability}
            overlay={view.overlay}
            actions={actions}
          />
        ) : (
          <div role="status" className="p-4 text-sm">
            {data.error ? '无法加载日程：' + data.error : '正在加载日程…'}
          </div>
        )}
        {editorOpen && availability && (
          <AvailabilityEditor
            source={availability}
            includeProjectNames={view.includeProjectNames}
            onIncludeProjectNames={(includeProjectNames) => patchView({ includeProjectNames })}
            onClose={() => setEditorOpen(false)}
            onSaved={(version, saved) => {
              data.setAvailability((cur) => (cur ? { ...cur, version, availability: saved } : cur))
              setNotice({ tone: 'info', text: '可用时间已保存' })
              setEditorOpen(false)
              void data.reload()
            }}
          />
        )}
      </div>
    </div>
  )
}
