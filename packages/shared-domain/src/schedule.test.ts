import { describe, expect, it } from 'vitest'
import {
  availabilityWindows,
  complementIntervals,
  diffDaysIso,
  formatInstant,
  meetingSlotConflicts,
  meetingTimesAfterDrag,
  normalizeAvailabilityDraft,
  validateAvailabilityDraft,
  parseScheduleDate,
  parseScheduleViewState,
  scheduleDependencyEdges,
  scheduleTaskShape,
  taskDatesAfterDrag,
  taskDatesForDrop,
  zonedTimeToEpoch,
  type AvailabilityConfig,
  type ScheduleTaskItem
} from './schedule'

const task = (over: Partial<ScheduleTaskItem>): ScheduleTaskItem => ({
  id: 1, tag: 'master', name: 'T', description: '', status: 'pending', priority: 'medium', dependencies: [],
  updated: '', meta_version: 'v', plan_path: '', todo_path: '', checklist_groups: [], ...over
})

describe('parseScheduleDate', () => {
  it('accepts day and backward-compatible minute precision', () => {
    expect(parseScheduleDate('2026-12-02')).toEqual({ date: '2026-12-02', minutes: null })
    expect(parseScheduleDate('2026-12-02T09:30')).toEqual({ date: '2026-12-02', minutes: 570 })
    expect(parseScheduleDate('2026-02-30')).toBeNull()
    expect(parseScheduleDate('2026-12-02 09:30')).toBeNull()
  })
})

describe('scheduleTaskShape', () => {
  it('distinguishes bars, diamonds, points and undated tasks', () => {
    expect(scheduleTaskShape({ start_date: '2026-12-01', due_date: '2026-12-05', milestone: 'M1' })).toEqual({ kind: 'bar', start: '2026-12-01', end: '2026-12-05', milestone: 'M1' })
    expect(scheduleTaskShape({ due_date: '2026-12-05', milestone: 'M1' })).toEqual({ kind: 'milestone', date: '2026-12-05', milestone: 'M1' })
    expect(scheduleTaskShape({ start_date: '2026-12-05', due_date: '2026-12-05', milestone: 'M1' }).kind).toBe('milestone')
    expect(scheduleTaskShape({ due_date: '2026-12-05' })).toEqual({ kind: 'point', date: '2026-12-05' })
    expect(scheduleTaskShape({})).toEqual({ kind: 'undated' })
  })
})

describe('task drag dates', () => {
  it('moves both dates and clamps edges', () => {
    const t = { start_date: '2026-12-01', due_date: '2026-12-05' }
    expect(taskDatesAfterDrag(t, 'move', 2)).toEqual({ start_date: '2026-12-03', due_date: '2026-12-07' })
    expect(taskDatesAfterDrag(t, 'start', 10)).toEqual({ start_date: '2026-12-05' })
    expect(taskDatesAfterDrag(t, 'end', -1)).toEqual({ due_date: '2026-12-04' })
    expect(taskDatesAfterDrag({ due_date: '2026-12-05', milestone: 'M' }, 'move', -3)).toEqual({ due_date: '2026-12-02' })
    expect(taskDatesAfterDrag({ due_date: '2026-12-05T10:00' }, 'move', 1)).toEqual({ due_date: '2026-12-06T10:00' })
    expect(taskDatesAfterDrag(t, 'move', 0)).toBeNull()
  })
  it('drops undated tasks as a bar or a diamond', () => {
    expect(taskDatesForDrop({}, '2026-12-01')).toEqual({ start_date: '2026-12-01', due_date: '2026-12-03' })
    expect(taskDatesForDrop({ milestone: 'Beta' }, '2026-12-01')).toEqual({ due_date: '2026-12-01' })
  })
})

describe('scheduleDependencyEdges', () => {
  it('keeps same-tag edges and flags open, overdue upstreams', () => {
    const edges = scheduleDependencyEdges([
      task({ id: 1, due_date: '2026-11-20' }),
      task({ id: 2, dependencies: [1, 9] }),
      task({ id: 3, status: 'done' }),
      task({ id: 4, dependencies: [3] })
    ], '2026-11-29')
    expect(edges).toEqual([
      { from: 1, to: 2, blocking: true, overdue: true },
      { from: 3, to: 4, blocking: false, overdue: false }
    ])
  })
})

describe('meeting drag', () => {
  it('preserves the written offset and enforces a minimum length', () => {
    const meeting = { start_at: '2026-12-02T10:00:00+08:00', end_at: '2026-12-02T11:00:00+08:00' }
    expect(meetingTimesAfterDrag(meeting, 'move', 90)).toEqual({ start_at: '2026-12-02T11:30:00+08:00', end_at: '2026-12-02T12:30:00+08:00' })
    expect(meetingTimesAfterDrag(meeting, 'end', -120)).toEqual({ start_at: '2026-12-02T10:00:00+08:00', end_at: '2026-12-02T10:15:00+08:00' })
    expect(formatInstant(new Date('2026-12-02T02:00:00Z'), -300)).toBe('2026-12-01T21:00:00-05:00')
  })
})

describe('availability windows', () => {
  const config: AvailabilityConfig = {
    version: 1, timezone: 'Asia/Shanghai', buffer_minutes: 10, reminder_lead_minutes: [15],
    weekly_hours: { wed: [{ start: '09:30', end: '12:00' }, { start: '14:00', end: '18:30' }] },
    focus_blocks: [{ days: ['wed'], start: '10:00', end: '11:00', label: 'Deep work' }],
    date_overrides: { '2026-12-03': { unavailable: true, reason: 'Holiday' } }
  }
  it('converts zone wall-clock ranges to instants', () => {
    expect(new Date(zonedTimeToEpoch('2026-12-02', 570, 'Asia/Shanghai')).toISOString()).toBe('2026-12-02T01:30:00.000Z')
    expect(new Date(zonedTimeToEpoch('2026-07-01', 540, 'America/New_York')).toISOString()).toBe('2026-07-01T13:00:00.000Z')
    const from = Date.parse('2026-12-01T16:00:00Z'), to = Date.parse('2026-12-03T16:00:00Z')
    const windows = availabilityWindows(config, from, to)
    expect(windows.working.map(i => new Date(i.start).toISOString())).toEqual(['2026-12-02T01:30:00.000Z', '2026-12-02T06:00:00.000Z'])
    expect(windows.focus).toHaveLength(1)
    expect(windows.unavailable.map(u => u.date)).toContain('2026-12-03')
    expect(complementIntervals(windows.working, from, Date.parse('2026-12-02T16:00:00Z'))).toHaveLength(3)
  })
  it('reports soft conflicts against busy blocks, hours and focus', () => {
    const slot = { start: Date.parse('2026-12-02T02:30:00Z'), end: Date.parse('2026-12-02T04:30:00Z') }
    const conflicts = meetingSlotConflicts(slot, {
      meetingId: 'self', availability: config,
      busy: [
        { start_at: '2026-12-02T11:00:00+08:00', end_at: '2026-12-02T12:00:00+08:00', status: 'busy', is_current_project: false },
        { start_at: '2026-12-02T10:30:00+08:00', end_at: '2026-12-02T12:30:00+08:00', status: 'busy', is_current_project: true, meeting_id: 'self' }
      ]
    })
    expect(conflicts.map(c => c.kind).sort()).toEqual(['busy', 'focus', 'outside-hours'])
  })
})

describe('buffer-aware slot conflicts', () => {
  const config: AvailabilityConfig = {
    version: 1, timezone: 'UTC', buffer_minutes: 15, reminder_lead_minutes: [15],
    weekly_hours: { wed: [{ start: '00:00', end: '24:00' }] }, focus_blocks: [], date_overrides: {}
  }
  const busy = [{ start_at: '2026-12-02T10:00:00Z', end_at: '2026-12-02T11:00:00Z', status: 'busy', is_current_project: false }]
  const slot = (start: string, end: string) => ({ start: Date.parse(start), end: Date.parse(end) })
  it('flags a slot inside the buffer as a buffer conflict, not a busy overlap', () => {
    expect(meetingSlotConflicts(slot('2026-12-02T11:10:00Z', '2026-12-02T12:00:00Z'), { busy, availability: config }))
      .toEqual([{ kind: 'buffer', label: '与「其他项目忙碌」间隔不足 15 分钟' }])
    expect(meetingSlotConflicts(slot('2026-12-02T09:00:00Z', '2026-12-02T09:50:00Z'), { busy, availability: config }).map(c => c.kind)).toEqual(['buffer'])
  })
  it('accepts a slot exactly one buffer away and ignores the buffer without availability', () => {
    expect(meetingSlotConflicts(slot('2026-12-02T11:15:00Z', '2026-12-02T12:00:00Z'), { busy, availability: config })).toEqual([])
    expect(meetingSlotConflicts(slot('2026-12-02T11:10:00Z', '2026-12-02T12:00:00Z'), { busy })).toEqual([])
    expect(meetingSlotConflicts(slot('2026-12-02T10:30:00Z', '2026-12-02T12:00:00Z'), { busy, availability: config }).map(c => c.kind)).toEqual(['busy'])
  })
})

describe('availability draft', () => {
  const base: AvailabilityConfig = {
    version: 1, timezone: 'Asia/Shanghai', buffer_minutes: 10, reminder_lead_minutes: [15, 5],
    weekly_hours: { mon: [{ start: '09:30', end: '12:00' }] },
    focus_blocks: [{ days: ['mon'], start: '10:00', end: '11:00', label: '   ' }, { days: ['tue'], start: '14:00', end: '15:00', label: 'Deep work' }],
    date_overrides: { '2026-12-03': { unavailable: true, reason: ' ' }, '2026-12-04': { unavailable: true, reason: 'Holiday' } }
  }
  it('omits blank focus labels and override reasons', () => {
    const normalized = normalizeAvailabilityDraft(base)
    expect(normalized.focus_blocks[0]).toEqual({ days: ['mon'], start: '10:00', end: '11:00' })
    expect('label' in normalized.focus_blocks[0]).toBe(false)
    expect(normalized.focus_blocks[1].label).toBe('Deep work')
    expect(normalized.date_overrides['2026-12-03']).toEqual({ unavailable: true })
    expect(normalized.date_overrides['2026-12-04'].reason).toBe('Holiday')
    expect(base.focus_blocks[0].label).toBe('   ')
  })
  it('requires unique positive integer reminder leads', () => {
    expect(validateAvailabilityDraft(base)).toBeNull()
    expect(validateAvailabilityDraft({ ...base, reminder_lead_minutes: [15, 0] })).toBe('提醒提前量需为正整数（分钟）')
    expect(validateAvailabilityDraft({ ...base, reminder_lead_minutes: [1.5] })).toBe('提醒提前量需为正整数（分钟）')
    expect(validateAvailabilityDraft({ ...base, reminder_lead_minutes: [Number.NaN] })).toBe('提醒提前量需为正整数（分钟）')
    expect(validateAvailabilityDraft({ ...base, reminder_lead_minutes: [15, 5, 15] })).toBe('提醒提前量不能重复')
    expect(validateAvailabilityDraft({ ...base, reminder_lead_minutes: [] })).toBeNull()
  })
  it('still rejects invalid ranges, zones and buffers', () => {
    expect(validateAvailabilityDraft({ ...base, timezone: 'Mars/Base' })).toMatch(/时区无效/)
    expect(validateAvailabilityDraft({ ...base, weekly_hours: { mon: [{ start: '12:00', end: '09:00' }] } })).toMatch(/结束时间必须晚于开始时间/)
    expect(validateAvailabilityDraft({ ...base, buffer_minutes: 121 })).toBe('缓冲时间需为 0–120 分钟')
  })
})

describe('view state', () => {
  it('falls back per field', () => {
    expect(parseScheduleViewState({ mode: 'gantt', scale: 'decade', tag: '../x', anchor: '2026-12-02' })).toMatchObject({ mode: 'gantt', scale: 'week', tag: '', anchor: '2026-12-02' })
    expect(diffDaysIso('2026-03-28', '2026-03-30')).toBe(2)
  })
})
