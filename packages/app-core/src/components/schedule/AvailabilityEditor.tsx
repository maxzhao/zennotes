import { useMemo, useState } from 'react'
import {
  AVAILABILITY_WEEKDAYS,
  AVAILABILITY_WEEKDAY_LABELS as WEEKDAY_LABEL,
  isScheduleVersionConflict,
  normalizeAvailabilityDraft,
  parseScheduleDate,
  validateAvailabilityDraft,
  type AvailabilityConfig,
  type AvailabilityTimeRange,
  type GlobalAvailabilityResponse
} from '@shared/schedule'
import { CloseIcon, PlusIcon } from '../icons'

function clone(config: AvailabilityConfig): AvailabilityConfig {
  return JSON.parse(JSON.stringify(config)) as AvailabilityConfig
}

function TimeInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }): JSX.Element {
  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={label}
      value={value}
      placeholder="HH:MM"
      onChange={(e) => onChange(e.target.value)}
      className="w-[58px] rounded border border-paper-300 bg-paper-100 px-1 py-0.5 text-center text-xs tabular-nums text-ink-800 focus:border-accent focus:outline-none"
    />
  )
}

function RangeList({
  ranges,
  onChange,
  label
}: {
  ranges: AvailabilityTimeRange[]
  onChange: (ranges: AvailabilityTimeRange[]) => void
  label: string
}): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {ranges.map((range, i) => (
        <span key={i} className="flex items-center gap-0.5">
          <TimeInput label={`${label} 开始 ${i + 1}`} value={range.start} onChange={(start) => onChange(ranges.map((r, j) => (j === i ? { ...r, start } : r)))} />
          <span className="text-ink-400">–</span>
          <TimeInput label={`${label} 结束 ${i + 1}`} value={range.end} onChange={(end) => onChange(ranges.map((r, j) => (j === i ? { ...r, end } : r)))} />
          <button type="button" aria-label={`删除 ${label} 时间段 ${i + 1}`} onClick={() => onChange(ranges.filter((_, j) => j !== i))} className="rounded p-0.5 text-ink-400 hover:bg-paper-300/60 hover:text-ink-700">
            <CloseIcon width={12} height={12} />
          </button>
        </span>
      ))}
      <button
        type="button"
        aria-label={`添加 ${label} 时间段`}
        onClick={() => onChange([...ranges, { start: '09:00', end: '12:00' }])}
        className="flex items-center gap-0.5 rounded px-1 py-0.5 text-[11px] text-ink-500 hover:bg-paper-300/60 hover:text-ink-800"
      >
        <PlusIcon width={11} height={11} />
        {ranges.length === 0 ? '添加' : ''}
      </button>
    </div>
  )
}

export function AvailabilityEditor({
  source,
  onClose,
  onSaved,
  includeProjectNames,
  onIncludeProjectNames
}: {
  source: GlobalAvailabilityResponse
  onClose: () => void
  onSaved: (version: string, availability: AvailabilityConfig) => void
  includeProjectNames: boolean
  onIncludeProjectNames: (value: boolean) => void
}): JSX.Element {
  const [draft, setDraft] = useState(() => clone(source.availability))
  const [baseVersion, setBaseVersion] = useState(source.version)
  const [leadText, setLeadText] = useState(source.availability.reminder_lead_minutes.join(', '))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)
  const [newOverride, setNewOverride] = useState('')
  const zones = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []
    } catch {
      return []
    }
  }, [])
  const update = (fn: (cur: AvailabilityConfig) => void): void => {
    setDraft((cur) => {
      const next = clone(cur)
      fn(next)
      return next
    })
    setError(null)
  }
  const save = async (version: string): Promise<void> => {
    const lead = leadText.split(/[,，\s]+/).filter(Boolean).map(Number)
    const config: AvailabilityConfig = normalizeAvailabilityDraft({ ...draft, reminder_lead_minutes: lead })
    const invalid = validateAvailabilityDraft(config)
    if (invalid) {
      setError(invalid)
      return
    }
    const put = window.zen.putScheduleAvailability
    if (!put) return
    setSaving(true)
    setError(null)
    try {
      const result = await put(version, config)
      setConflict(null)
      setBaseVersion(result.version)
      onSaved(result.version, result.availability)
    } catch (err) {
      if (isScheduleVersionConflict(err)) setConflict(err.version)
      else setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }
  const reloadFromDisk = async (): Promise<void> => {
    const fresh = await window.zen.getScheduleAvailability?.({})
    if (!fresh) return
    setDraft(clone(fresh.availability))
    setLeadText(fresh.availability.reminder_lead_minutes.join(', '))
    setBaseVersion(fresh.version)
    setConflict(null)
  }
  return (
    <aside
      aria-label="可用时间设置"
      className="absolute inset-y-0 right-0 z-40 flex w-[380px] max-w-full flex-col border-l border-paper-300 bg-paper-100 shadow-2xl"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-paper-300 px-4 py-2.5">
        <h2 className="text-sm font-semibold text-ink-900">可用时间设置</h2>
        <span className="text-[11px] text-ink-500">全局 · availability.yaml</span>
        <button type="button" aria-label="关闭可用时间设置" onClick={onClose} className="ml-auto rounded p-1 text-ink-500 hover:bg-paper-300/60 hover:text-ink-800">
          <CloseIcon width={14} height={14} />
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-3 text-xs text-ink-700">
        <label className="block">
          <span className="mb-1 block font-medium text-ink-800">时区</span>
          <input
            list="zn-schedule-zones"
            value={draft.timezone}
            onChange={(e) => update((c) => { c.timezone = e.target.value.trim() })}
            className="w-full rounded border border-paper-300 bg-paper-100 px-2 py-1 text-xs text-ink-800 focus:border-accent focus:outline-none"
          />
          <datalist id="zn-schedule-zones">{zones.map((zone) => <option key={zone} value={zone} />)}</datalist>
        </label>
        <section aria-label="每周可用时间">
          <h3 className="mb-1.5 font-medium text-ink-800">每周可用时间</h3>
          <div className="space-y-1.5">
            {AVAILABILITY_WEEKDAYS.map((day) => (
              <div key={day} className="flex items-start gap-2" data-weekday={day}>
                <span className="w-9 shrink-0 pt-1 text-ink-600">{WEEKDAY_LABEL[day]}</span>
                <RangeList
                  label={WEEKDAY_LABEL[day]}
                  ranges={draft.weekly_hours[day] ?? []}
                  onChange={(ranges) => update((c) => { c.weekly_hours[day] = ranges })}
                />
              </div>
            ))}
          </div>
        </section>
        <section aria-label="专注时段">
          <div className="mb-1.5 flex items-center">
            <h3 className="font-medium text-ink-800">专注时段</h3>
            <button
              type="button"
              onClick={() => update((c) => { c.focus_blocks.push({ days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '09:30', end: '11:00' }) })}
              className="ml-auto flex items-center gap-0.5 rounded px-1 py-0.5 text-[11px] text-ink-500 hover:bg-paper-300/60 hover:text-ink-800"
            >
              <PlusIcon width={11} height={11} /> 添加
            </button>
          </div>
          {draft.focus_blocks.length === 0 && <p className="text-ink-400">暂无</p>}
          <div className="space-y-2">
            {draft.focus_blocks.map((block, i) => (
              <div key={i} className="rounded-md border border-paper-300 p-2">
                <div className="flex flex-wrap gap-1">
                  {AVAILABILITY_WEEKDAYS.map((day) => {
                    const on = block.days.includes(day)
                    return (
                      <button
                        type="button"
                        key={day}
                        aria-pressed={on}
                        onClick={() => update((c) => {
                          const b = c.focus_blocks[i]
                          b.days = on ? b.days.filter((d) => d !== day) : AVAILABILITY_WEEKDAYS.filter((d) => d === day || b.days.includes(d))
                        })}
                        className={`rounded px-1.5 py-0.5 text-[11px] ${on ? 'bg-accent/25 text-ink-900' : 'bg-paper-200 text-ink-500'}`}
                      >
                        {WEEKDAY_LABEL[day].slice(1)}
                      </button>
                    )
                  })}
                </div>
                <div className="mt-1.5 flex items-center gap-1">
                  <TimeInput label={`专注 ${i + 1} 开始`} value={block.start} onChange={(v) => update((c) => { c.focus_blocks[i].start = v })} />
                  <span className="text-ink-400">–</span>
                  <TimeInput label={`专注 ${i + 1} 结束`} value={block.end} onChange={(v) => update((c) => { c.focus_blocks[i].end = v })} />
                  <input
                    aria-label={`专注 ${i + 1} 标签`}
                    value={block.label ?? ''}
                    placeholder="标签"
                    onChange={(e) => update((c) => {
                      const value = e.target.value
                      if (value.trim()) c.focus_blocks[i].label = value
                      else delete c.focus_blocks[i].label
                    })}
                    className="min-w-0 flex-1 rounded border border-paper-300 bg-paper-100 px-1.5 py-0.5 text-xs focus:border-accent focus:outline-none"
                  />
                  <button type="button" aria-label={`删除专注时段 ${i + 1}`} onClick={() => update((c) => { c.focus_blocks.splice(i, 1) })} className="rounded p-0.5 text-ink-400 hover:bg-paper-300/60 hover:text-ink-700">
                    <CloseIcon width={12} height={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
        <section aria-label="日期例外">
          <h3 className="mb-1.5 font-medium text-ink-800">日期例外</h3>
          <div className="space-y-2">
            {Object.entries(draft.date_overrides).sort(([a], [b]) => a.localeCompare(b)).map(([date, override]) => (
              <div key={date} className="rounded-md border border-paper-300 p-2" data-override={date}>
                <div className="flex items-center gap-2">
                  <span className="font-medium tabular-nums text-ink-800">{date}</span>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={override.unavailable === true}
                      onChange={(e) => update((c) => {
                        c.date_overrides[date] = e.target.checked ? { unavailable: true, reason: c.date_overrides[date].reason } : { ranges: [{ start: '09:30', end: '12:00' }], reason: c.date_overrides[date].reason }
                      })}
                    />
                    全天不可用
                  </label>
                  <button type="button" aria-label={`删除日期例外 ${date}`} onClick={() => update((c) => { delete c.date_overrides[date] })} className="ml-auto rounded p-0.5 text-ink-400 hover:bg-paper-300/60 hover:text-ink-700">
                    <CloseIcon width={12} height={12} />
                  </button>
                </div>
                {!override.unavailable && (
                  <div className="mt-1.5">
                    <RangeList label={date} ranges={override.ranges ?? []} onChange={(ranges) => update((c) => { c.date_overrides[date].ranges = ranges })} />
                  </div>
                )}
                <input
                  aria-label={`${date} 原因`}
                  value={override.reason ?? ''}
                  placeholder="原因（可选）"
                  onChange={(e) => update((c) => {
                    const value = e.target.value
                    if (value.trim()) c.date_overrides[date].reason = value
                    else delete c.date_overrides[date].reason
                  })}
                  className="mt-1.5 w-full rounded border border-paper-300 bg-paper-100 px-1.5 py-0.5 text-xs focus:border-accent focus:outline-none"
                />
              </div>
            ))}
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                aria-label="新增日期例外"
                value={newOverride}
                onChange={(e) => setNewOverride(e.target.value)}
                className="rounded border border-paper-300 bg-paper-100 px-1.5 py-0.5 text-xs focus:border-accent focus:outline-none"
              />
              <button
                type="button"
                disabled={!parseScheduleDate(newOverride) || newOverride in draft.date_overrides}
                onClick={() => {
                  update((c) => { c.date_overrides[newOverride] = { unavailable: true } })
                  setNewOverride('')
                }}
                className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-ink-600 hover:bg-paper-300/60 disabled:opacity-40"
              >
                <PlusIcon width={11} height={11} /> 添加例外
              </button>
            </div>
          </div>
        </section>
        <section className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block font-medium text-ink-800">会议缓冲（分钟）</span>
            <input
              type="number"
              min={0}
              max={120}
              value={draft.buffer_minutes}
              onChange={(e) => update((c) => { c.buffer_minutes = Number(e.target.value) })}
              className="w-full rounded border border-paper-300 bg-paper-100 px-2 py-1 text-xs tabular-nums focus:border-accent focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-ink-800">提醒提前（分钟）</span>
            <input
              value={leadText}
              onChange={(e) => { setLeadText(e.target.value); setError(null) }}
              placeholder="15, 5"
              className="w-full rounded border border-paper-300 bg-paper-100 px-2 py-1 text-xs tabular-nums focus:border-accent focus:outline-none"
            />
          </label>
        </section>
        {source.can_include_project_names && (
          <label className="flex items-start gap-2 rounded-md bg-paper-200/60 p-2">
            <input type="checkbox" checked={includeProjectNames} onChange={(e) => onIncludeProjectNames(e.target.checked)} className="mt-0.5" />
            <span>
              在忙碌块上显示其他项目名称
              <span className="block text-[11px] text-ink-500">仅本机单用户模式可用；不会显示会议标题或路径。</span>
            </span>
          </label>
        )}
      </div>
      <footer className="shrink-0 space-y-2 border-t border-paper-300 px-4 py-2.5">
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        {conflict !== null && (
          <div role="alert" className="rounded-md bg-warning/15 p-2 text-xs text-ink-800">
            availability.yaml 已被外部修改。
            <div className="mt-1.5 flex gap-2">
              <button type="button" onClick={() => void reloadFromDisk()} className="rounded bg-paper-300 px-2 py-0.5 hover:bg-paper-400">重新加载</button>
              <button type="button" onClick={() => void save(conflict)} className="rounded bg-danger/80 px-2 py-0.5 text-white hover:bg-danger">覆盖保存</button>
            </div>
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="truncate text-[10px] text-ink-400" title={baseVersion}>{baseVersion ? `版本 ${baseVersion.slice(0, 8)}` : '默认配置'}</span>
          <button type="button" onClick={onClose} className="ml-auto rounded px-3 py-1 text-xs text-ink-600 hover:bg-paper-300/60">取消</button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void save(baseVersion)}
            className="rounded bg-accent px-3 py-1 text-xs font-medium text-white hover:bg-accent/90 disabled:opacity-50"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </footer>
    </aside>
  )
}
