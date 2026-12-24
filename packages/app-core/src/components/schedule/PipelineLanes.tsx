import { MeetingIcon } from '../sessions/SessionIndicator'
import type { CSSProperties } from 'react'
import type { PipelineDetailDTO, PipelineSliceDetailDTO } from '@zennotes/bridge-contract/pipelines'
import { diffDaysIso } from '@shared/schedule'
import { pipelineDay as day, schedulePipelinePhases } from './pipeline-phase-schedule'
import { vaultNotePath } from './PipelineOverview'

interface Props {
  inspect?:(phase:string,slice?:string)=>void
  pipeline: PipelineDetailDTO
  from: string
  to: string
  today: string
  dayPx: number
  labelWidth: number
  openPath: (path: string) => void
}
const row = 36
const gateLabels = { meeting: '会议排期', completed: '实际完成', due: '计划截止', estimated: '按定额预计' } as const

/** Uses ScheduleGantt's date origin, column width and scroll container. */
export function PipelineLanes({ pipeline, from, to, today, dayPx, labelWidth, openPath, inspect }: Props): JSX.Element {
  const x = (date: string) => diffDaysIso(from, date) * dayPx
  const width = x(to) + dayPx
  const label = 'sticky left-0 z-20 shrink-0 truncate border-r border-paper-300 bg-paper-100 px-3 text-left text-xs'
  function span(start?: string, end?: string): CSSProperties | undefined {
    if (!start || !end || start > end || end < from || start > to) return
    const left = Math.max(0, x(start))
    return { left, width: Math.min(width, x(end) + dayPx) - left }
  }
  function target(slice: PipelineSliceDetailDTO) {
    return vaultNotePath(slice.spec_summary?.path || slice.spec_ref || slice.meeting_summary?.path || slice.deliverables?.[0]) ?? pipeline.path
  }
  const wait = pipeline.external_wait
  const waitSpan = span(day(wait?.submitted_at), day(wait?.resolved_at || wait?.expected_by) ?? today)
  return <section aria-label={`${pipeline.title} 流水线泳道`} className="border-b border-paper-300 text-ink-700">
    {wait && <div className="flex"><span className={label} style={{ width: labelWidth }}>外部等待 · {wait.provider}</span><div className="relative h-7" style={{ width }}>
      {waitSpan && <button onClick={() => openPath(pipeline.path)} title={`${wait.submitted_at} → ${wait.resolved_at || wait.expected_by || '至今'}`} className="absolute top-1 h-5 overflow-hidden rounded bg-warning/25 text-xs" style={{ ...waitSpan, backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 4px, rgb(var(--z-yellow) / .45) 4px 8px)' }}>等待</button>}
    </div></div>}
    {schedulePipelinePhases(pipeline, today).map(({ phase, phaseStart, phaseEnd, gateDay, gateSource }, index) => {
      const gate = phase.join_gate, meeting = phase.meeting_summary
      const verdict = meeting?.verdict || gate?.verdict || 'PENDING'
      const gateLabel = `${gateLabels[gateSource]} ${gateDay}`
      const gateX = gateDay >= from && gateDay <= to ? x(gateDay) + dayPx / 2 : undefined
      const gateId = gate?.meeting_id || gate?.meeting?.meeting_id
      const gatePath = vaultNotePath(meeting?.path || (gateId && `meetings/${gateId}.md`)) ?? pipeline.path
      const phaseSpan = span(phaseStart, phaseEnd)
      const phaseTitle = `${index + 1}. ${phase.title || phase.id} · ${phase.topology}${phase.iterative_loop?.enabled ? ` · 第 ${phase.iterative_loop.current_iteration ?? 1} 轮` : ''}`
      return <details open key={phase.id} className="group border-t border-paper-300">
        <summary className="flex cursor-pointer bg-paper-200 text-xs font-semibold" title={`${phaseTitle} · ${phaseStart} → ${phaseEnd}`}>
          <span className="sticky left-0 z-20 shrink-0 truncate border-r border-paper-300 bg-paper-200 px-2 py-1.5" style={{ width: labelWidth }}>
            <span aria-hidden className="mr-1 inline-block group-open:rotate-90">▸</span><button onClick={e=>{e.preventDefault();inspect?.(phase.id)}}>{phaseTitle}</button>
          </span>
          <span className="relative" style={{ width }}>{phaseSpan && <span className="absolute inset-y-2 rounded bg-accent/60" style={phaseSpan} />}</span>
        </summary>
        <div className="relative">
          {phase.slices.map(slice => {
            const planStart = day(slice.start_date) ?? phaseStart, planEnd = day(slice.due_date) ?? phaseEnd
            const planned = span(planStart, planEnd), actual = span(day(slice.started_at), day(slice.completed_at) ?? today)
            return <div key={slice.id} className="flex border-b border-paper-300/50" style={{ height: row }}>
              <button className={label} style={{ width: labelWidth }} onClick={() => inspect ? inspect(phase.id,slice.id) : openPath(target(slice))}>{slice.title || slice.id} · {slice.kind} {slice.rework_count > 0 && `↻${slice.rework_count}`}</button>
              <div className="relative" style={{ width }}>
                {planned && <button aria-label={`${slice.id} 计划 ${planStart} 至 ${planEnd}`} title={`计划 ${planStart} → ${planEnd}`} onClick={() => inspect ? inspect(phase.id,slice.id) : openPath(target(slice))} className="absolute top-2 h-1.5 rounded bg-ink-400/60" style={planned} />}
                {actual && <button aria-label={`${slice.id} 实际执行`} title={`实际 ${slice.started_at} → ${slice.completed_at || '至今'}`} onClick={() => inspect ? inspect(phase.id,slice.id) : openPath(target(slice))} className="absolute top-4 h-3 rounded bg-accent" style={actual} />}
              </div>
            </div>
          })}
          {gate && <div className="flex" style={{ height: row }}><button className={label} style={{ width: labelWidth }} onClick={() => inspect ? inspect(phase.id) : openPath(gatePath)}><MeetingIcon type={meeting?.meeting_type} /> JoinGate · {verdict} · {gateLabel}</button>
            <div className="relative overflow-hidden" style={{ width }}>{gateX !== undefined && <button aria-label={`JoinGate ${verdict} · ${gateLabel}`} title={`${gateLabel} · ${verdict}`} className="absolute top-2 -translate-x-1/2 text-accent" style={{ left: gateX }} onClick={() => inspect ? inspect(phase.id) : openPath(gatePath)}>{gateSource === 'estimated' ? '◇' : '◆'}</button>}</div>
          </div>}
          {gate && gateX !== undefined && <svg aria-hidden className="pointer-events-none absolute top-0 text-accent/60" style={{ left: labelWidth }} width={width} height={(phase.slices.length + 1) * row}>
            {phase.slices.map((slice, i) => {
              const end = day(slice.completed_at) ?? (slice.started_at ? today : day(slice.due_date) ?? phaseEnd)
              if (!end || end < from || end > to) return null
              return <path key={slice.id} d={`M ${x(end) + dayPx} ${i * row + 22} H ${gateX} V ${phase.slices.length * row + row / 2}`} fill="none" stroke="currentColor" />
            })}
          </svg>}
        </div>
      </details>
    })}
  </section>
}
