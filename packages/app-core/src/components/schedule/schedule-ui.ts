import type { ScheduleTaskItem } from '@shared/schedule'

export const HOUR_PX = 44
export const DAY_MINUTES = 24 * 60
export const SNAP_MINUTES = 15

export const WEEKDAY_SHORT = ['日', '一', '二', '三', '四', '五', '六']

export const TASK_STATUS_LABELS: Record<string, string> = {
  pending: '待办',
  'in-progress': '进行中',
  review: '评审',
  done: '完成',
  deferred: '延后',
  cancelled: '取消'
}

export const MEETING_STATUS_LABELS: Record<string, string> = {
  scheduled: '已排期',
  in_progress: '进行中',
  completed: '已结束',
  cancelled: '已取消'
}

/** Tailwind classes per TaskAdmin status: bar fill + text. */
export function taskTone(status: string): string {
  switch (status) {
    case 'done':
      return 'bg-success/25 text-ink-800 ring-success/50'
    case 'in-progress':
      return 'bg-accent/30 text-ink-900 ring-accent/60'
    case 'review':
      return 'bg-[rgb(var(--z-aqua)/0.28)] text-ink-900 ring-[rgb(var(--z-aqua)/0.6)]'
    case 'deferred':
    case 'cancelled':
      return 'bg-paper-300/70 text-ink-500 ring-paper-400 line-through'
    default:
      return 'bg-[rgb(var(--z-blue)/0.24)] text-ink-900 ring-[rgb(var(--z-blue)/0.55)]'
  }
}

export function meetingTone(status: string): string {
  switch (status) {
    case 'in_progress':
      return 'border-l-warning bg-warning/20 text-ink-900'
    case 'completed':
      return 'border-l-success bg-success/15 text-ink-700'
    case 'cancelled':
      return 'border-l-ink-400 bg-paper-300/60 text-ink-500 line-through'
    default:
      return 'border-l-accent bg-accent/20 text-ink-900'
  }
}

export function formatClock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function taskKey(task: Pick<ScheduleTaskItem, 'tag' | 'id'>): string {
  return `${task.tag}/task_${String(task.id).padStart(3, '0')}`
}

/** `related_tasks` entries name tasks as `<tag>/task_NNN` (or `<tag>/<id>`). */
export function relatedTaskKeys(related: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const raw of related) {
    const match = raw.trim().match(/^([A-Za-z0-9_-]+)\/(?:task_)?(\d+)$/)
    if (match) out.add(`${match[1]}/task_${String(Number(match[2])).padStart(3, '0')}`)
  }
  return out
}

export function formatDayLabel(iso: string, options: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('zh-CN', options)
}
