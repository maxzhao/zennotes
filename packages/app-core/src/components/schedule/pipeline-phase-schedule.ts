import type { PipelineDetailDTO } from '@zennotes/bridge-contract/pipelines'
import { addDaysIso, isoDateLocal, parseInstant, parseScheduleDate } from '@shared/schedule'

export function pipelineDay(value?: string): string | undefined {
  if (!value) return
  if (value.length === 10) return parseScheduleDate(value)?.date
  const instant = parseInstant(value)
  return instant ? isoDateLocal(instant) : undefined
}

/** Schedule requests and the chart use the same inclusive date extent. */
export function pipelineTimelineRange(pipeline: PipelineDetailDTO, today: string): { from: string; to: string } | undefined {
  let from: string | undefined, to: string | undefined
  const include = (date?: string) => {
    if (!date) return
    if (!from || date < from) from = date
    if (!to || date > to) to = date
  }
  for (const { phase, phaseStart, phaseEnd, gateDay } of schedulePipelinePhases(pipeline, today)) {
    include(phaseStart); include(phaseEnd); include(gateDay)
    for (const slice of phase.slices) {
      include(pipelineDay(slice.start_date)); include(pipelineDay(slice.due_date))
      include(pipelineDay(slice.started_at)); include(pipelineDay(slice.completed_at) ?? (slice.started_at ? today : undefined))
    }
  }
  const wait = pipeline.external_wait
  if (wait) { include(pipelineDay(wait.submitted_at)); include(pipelineDay(wait.resolved_at || wait.expected_by) ?? today) }
  return from && to ? { from, to } : undefined
}

/** Inclusive local calendar days. Only the phase end advances the cursor, not its gate meeting. */
export function schedulePipelinePhases(pipeline: Pick<PipelineDetailDTO, 'phases' | 'appetite' | 'created'>, today: string) {
  let cursor = pipelineDay(pipeline.appetite?.started_at) ?? pipelineDay(pipeline.created) ?? today
  return pipeline.phases.map(phase => {
    const phaseStart = pipelineDay(phase.started_at) ?? cursor
    const duration = Math.max(1, phase.appetite_days ?? 1)
    const completed = pipelineDay(phase.completed_at), due = pipelineDay(phase.due_at)
    const phaseEnd = completed ?? due ?? addDaysIso(phaseStart, duration - 1)
    const meeting = pipelineDay(phase.meeting_summary?.start_at)
    const gateDay = meeting ?? phaseEnd
    const gateSource = meeting ? 'meeting' : completed ? 'completed' : due ? 'due' : 'estimated'
    cursor = addDaysIso(phaseEnd, 1)
    return { phase, phaseStart, phaseEnd, gateDay, gateSource } as const
  })
}
