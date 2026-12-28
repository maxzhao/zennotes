import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import type { Checkout, SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import { confirmApp } from '../../lib/confirm-requests'
import { enc, post } from './feed'
import { CopyButton } from '../CopyButton'
import { meta, projectLabel, usePlane } from './controls'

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
