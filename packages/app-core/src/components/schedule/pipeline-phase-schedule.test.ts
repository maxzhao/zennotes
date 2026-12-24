import { describe, expect, it } from 'vitest'
import type { PipelinePhaseDetailDTO } from '@zennotes/bridge-contract/pipelines'
import { schedulePipelinePhases } from './pipeline-phase-schedule'

function phase(id: string, fields: Partial<PipelinePhaseDetailDTO> = {}): PipelinePhaseDetailDTO {
  return { id, title: id, status: 'pending', topology: 'trunk', slices: [], ...fields }
}

describe('schedulePipelinePhases', () => {
  it('places each pending phase after the previous inclusive budget, in declaration order', () => {
    const phases = [7, 14, 21, 10, 14].map((appetite_days, i) => phase(String(i), { appetite_days }))
    phases[0] = { ...phases[0], status: 'active', started_at: '2026-01-01' }
    const result = schedulePipelinePhases({ created: '2025-12-15', phases }, '2026-02-01')
    expect(result.map(p => [p.phaseStart, p.phaseEnd])).toEqual([
      ['2026-01-01', '2026-01-07'], ['2026-01-08', '2026-01-21'], ['2026-01-22', '2026-02-11'],
      ['2026-02-12', '2026-02-21'], ['2026-02-22', '2026-03-07']
    ])
    for (const p of result) {
      expect(p.gateDay).toBe(p.phaseEnd)
      expect(p.gateSource).toBe('estimated')
    }
  })

  it('anchors to explicit ends without letting a separate meeting move the next phase', () => {
    const phases = [
      phase('one', { completed_at: '2026-04-03', due_at: '2026-04-06' }),
      phase('two', { due_at: '2026-04-08' }),
      phase('three', { appetite_days: 0, meeting_summary: {
        meeting_id: 'review', path: 'meetings/review.md', status: 'scheduled', start_at: '2026-04-20', end_at: '2026-04-20'
      } }), phase('four')
    ]
    const result = schedulePipelinePhases({ phases, created: '2026-03-25', appetite: {
      started_at: '2026-04-01', circuit_breaker_tripped: false
    } }, '2026-05-01')
    expect(result.map(p => [p.phaseStart, p.phaseEnd, p.gateDay, p.gateSource])).toEqual([
      ['2026-04-01', '2026-04-03', '2026-04-03', 'completed'],
      ['2026-04-04', '2026-04-08', '2026-04-08', 'due'],
      ['2026-04-09', '2026-04-09', '2026-04-20', 'meeting'],
      ['2026-04-10', '2026-04-10', '2026-04-10', 'estimated']
    ])
  })

  it('seeds undated phases from creation, then today when creation is absent', () => {
    const phases = [phase('pending')]
    expect(schedulePipelinePhases({ phases, created: '2026-03-01' }, '2026-03-10')[0].phaseStart).toBe('2026-03-01')
    expect(schedulePipelinePhases({ phases, created: '' }, '2026-03-10')[0].phaseStart).toBe('2026-03-10')
  })
})
