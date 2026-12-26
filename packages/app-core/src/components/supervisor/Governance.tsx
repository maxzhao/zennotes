import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useState } from 'react'
import type { Checkout, SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import type { PipelineDetailDTO } from '@zennotes/bridge-contract/pipelines'
import { confirmApp } from '../../lib/confirm-requests'
import { enc, post, useRead } from './feed'
import { appendNote, pipelineBase, type PipelineState } from './pipelines'
import { CopyButton } from '../CopyButton'
import { meta, newThread, projectLabel, sendMessage, usePlane } from './controls'

export const tiers = ['observe', 'supervised', 'autonomous'] as const
export function Tier({ p }: { p: SupervisorProject }) {
  useLiveLocale()

  const { base, run, busy } = usePlane()
  async function change(next: string) {
    if (
      await confirmApp({
        title: tr('supervisor.changeAutomationLevelFor0', {0: projectLabel(p)}),
        description: tr('supervisor.01ThisChangesBackgroundPermissions', {0: p.automation_tier, 1: next}),
        confirmLabel: tr('supervisor.confirmChange'),
        cancelLabel: tr('sessions.cancel'),
        danger: next === 'autonomous',
      })
    )
      run(async () => {
        await post(`${base}/projects/${enc(p.project_id)}/tier`, {
          automation_tier: next,
          revision: p.registry_revision,
          confirm: true,
        })
        return tr('supervisor.switchedTo0', {0: next})
      })
  }
  return (
    <label>
      {tr('supervisor.automationLevel')}
      <select
        aria-label={tr('supervisor.0AutomationLevel', {0: projectLabel(p)})}
        value={p.automation_tier}
        disabled={busy || !Number.isInteger(p.registry_revision)}
        onChange={(e) => void change(e.target.value)}
      >
        {tiers.map((t) => (
          <option key={t}>{t}</option>
        ))}
      </select>
    </label>
  )
}
export function TreeStatus({ tree: c }: { tree: Checkout }) {
  useLiveLocale()

  const host = { sleeping: tr('nav.sleeping'), starting: tr('nav.starting'), ready: tr('nav.ready'), degraded: tr('nav.error') }[c.host_state]
  const active = c.occupancy
  return (
    <div className="sv-row">
      <strong title={c.path}>{meta(c.label, c.branch)}</strong>
      <CopyButton value={c.path} label="工作树路径" />
      <CopyButton value={c.branch} label="分支名" />
      <small>
        {meta(
          c.available ? `↑${c.ahead} ↓${c.behind} · ${c.dirty ? tr('supervisor.modified') : tr('supervisor.clean')}` : c.error,
          c.responsibility,
        )}
      </small>
      <span className={c.host_state === 'degraded' ? 'sv-warn' : ''}>{tr('supervisor.host')}{host}</span>
      <span>{active ? (active.execution_state === 'waiting_ask' ? tr('nav.awaitingApproval') : tr('nav.running')) + ' · ' + (active.title || tr('sessions.untitledSession')) : tr('sessions.idle')}</span>
    </div>
  )
}
export function StepTrack({ step, total }: { step: number; total: number }) {
  useLiveLocale()

  if (!Number.isInteger(step) || !Number.isInteger(total) || step < 1 || step > total || total > 200)
    return null
  return (
    <div className="sv-row">
      <small>
        {tr('supervisor.phase')} {step}/{total}
      </small>
      <span aria-hidden="true" className="sv-track">
        {Array.from({ length: total }, (_, i) => (
          <i key={i} data-done={i < step} />
        ))}
      </span>
    </div>
  )
}
type Pipe = PipelineState['items'][number]
export function Phase({ p, item, detail = false }: { p: SupervisorProject; item: Pipe; detail?: boolean }) {
  useLiveLocale()

  const { revision } = usePlane()
  const api = pipelineBase(p)
  const { data, error } = useRead<PipelineDetailDTO>(
    api ? `${api}/maxa/pipelines/${enc(item.slug)}` : '',
    revision,
  )
  const phases = data?.phases ?? []
  return (
    <div>
      <div className="inline-flex items-center gap-1">
        <strong>{meta(item.title, item.status, item.phase, tr('supervisor.unresolvedComments0', {0: item.comments ?? '—'}))}</strong>
        <CopyButton value={item.slug} label="pipeline slug" />
      </div>
      <StepTrack step={phases.findIndex((n) => n.id === data?.current_phase_id) + 1} total={phases.length} />
      {detail && (
        <>
          {error && <p role="alert">{error}</p>}
          {phases.map((n) => (
            <p key={n.id}>{meta(n.title, n.status)}</p>
          ))}
          <pre>{data?.human_notes_markdown}</pre>
        </>
      )}
    </div>
  )
}
export function Notes({
  p,
  path,
  items,
  quick = false,
}: {
  p: SupervisorProject
  path?: string | null
  items: Pipe[]
  quick?: boolean
}) {
  useLiveLocale()

  const { base, busy, run } = usePlane()
  const [note, setNote] = useState(''),
    [selected, setSelected] = useState('')
  const item = items.find((n) => n.slug === selected) ?? (!selected ? items[0] : undefined)
  const api = pipelineBase(p)
  function save(wake: boolean) {
    if (!api || !item || !note.trim()) return
    run(async () => {
      await appendNote(api, item.slug, note.trim())
      setNote('')
      if (!wake) return tr('supervisor.noteSaved')
      // The host PATCH is CAS-only. Explicitly route a wake mandate, never repeat the PATCH on failure.
      try {
        const thread = await newThread(
          base,
          p.project_id,
          path ?? undefined,
          '@orchestrator',
          tr('supervisor.pipeline0', {0: item.title}),
        )
        await sendMessage(base, thread.thread_key, {
          text: tr('supervisor.advanceReviewTheLatestHumanNotesBefore'),
          pipeline_slug: item.slug,
          project_id: p.project_id,
          checkout: path ?? undefined,
        })
        return tr('supervisor.savedAndWakeRequested')
      } catch {
        throw Error(tr('supervisor.noteSavedWakeUnconfirmedCheckHistoryDo'))
      }
    })
  }
  return (
    <form
      className="sv-stack"
      onSubmit={(e) => {
        e.preventDefault()
        save(true)
      }}
    >
      <h3>{quick ? tr('supervisor.quickPipelineNote') : tr('supervisor.pipelineNodesAndComments')}</h3>
      {items.length > 1 && (
        <label>
          {tr('nav.pipelines')}
          <select aria-label={tr('nav.pipelines')} value={item?.slug ?? ''} onChange={(e) => setSelected(e.target.value)}>
            {items.map((n) => (
              <option key={n.slug} value={n.slug}>
                {n.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {item && !quick && <Phase p={p} item={item} detail />}
      <textarea
        aria-label={tr('supervisor.humanNotes')}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={item ? tr('supervisor.appendToNotes') : tr('supervisor.noActivePipelines')}
        disabled={!item}
      />
      <div className="sv-row">
        {!quick && (
          <button type="button" disabled={!note.trim() || !item || busy} onClick={() => save(false)}>
            {tr('supervisor.saveNoteOnly')}
          </button>
        )}
        <button
          className="sv-primary"
          disabled={!note.trim() || !item || busy || !p.checkouts.some((c) => c.available && c.path === path)}
        >
          {quick ? tr('supervisor.appendAndWake') : tr('supervisor.saveAndWakePipeline')}
        </button>
      </div>
    </form>
  )
}
