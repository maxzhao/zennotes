import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { MeetingIcon } from '../sessions/SessionIndicator'
import { openChatTab, useCronSelection } from '../sessions/navigation'
import { request, query } from './feed'
import { useCleanup } from './ConfirmCleanupDialog'
import { useState } from 'react'
import type {
  CronInput,
  CronValidation,
  MeetingPack,
  CronJob,
  CronList,
  MandateRun,
  RunSummary,
} from '@zennotes/bridge-contract/supervisor'
import DOMPurify from 'dompurify'
import { renderMarkdown } from '../../lib/markdown'
import { LoadMoreBar, usePages, Search, useHistoryFilters } from './LoadMoreBar'
import { CopyButton } from '../CopyButton'
import { RunCleanup, DeleteRun } from './Runs'
import {
  Choices,
  Empty,
  meta,
  projectLabel,
  projectName,
  statusLabel,
  Modal,
  ProjectSelect,
  useItems,
  text,
  TreeSelect,
  usePlane,
  useResource,
  when,
} from './controls'
import { api, enc, post } from './feed'
import {
  CronFields,
  GatePreview,
  GateSummary,
  cronPayload,
  editorDraft,
  unattended,
  type EditorDraft,
} from './CronFields'

export function validCron(expr: string, zone: string) {
  const fields = expr.trim().split(/\s+/)
  if (fields.length !== 5 || !validZone(zone)) return false
  return fields.every((field, i) =>
    field.split(',').every((part) => {
      const m = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(part)
      if (!m || (m[3] && +m[3] < 1)) return false
      if (m[1] === '*') return !m[2]
      const start = +m[1],
        end = +(m[2] ?? m[1])
      return start >= [0, 0, 1, 1, 0][i] && end >= start && end <= [59, 23, 31, 12, 7][i]
    }),
  )
}
function validZone(zone: string) {
  if (!zone || /^[+-]/.test(zone)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}
const recipes = [
  [tr('supervisor.weekdayBriefing'), '0 9 * * 1-5', tr('supervisor.summarizeOngoingTasksRisksAndApprovals')],
  [tr('supervisor.hourlyInspection'), '0 * * * *', tr('supervisor.checkAnomaliesAndReportOnlyActionableChanges')],
  [tr('supervisor.fridayReview'), '0 17 * * 5', tr('supervisor.summarizeThisWeekSCompletedAndPending')],
]
const url = (base: string, id: string) => base + '/cron/' + enc(id)
function values(job: CronJob) {
  const { recent_outcomes, ...config } = job.config
  return { ...config, mode: job.mode, schedule_expr: job.schedule_expr, enabled: job.enabled }
}
async function trial(base: string, id: string) {
  await post(url(base, id) + '/run', { trial: true })
  return tr('supervisor.testSubmittedSeeRunHistory')
}
function Editor({ job }: { job?: CronJob }) {
  useLiveLocale()

  const { project: p, base, data, busy, run, go } = usePlane()
  const [generated, setGenerated] = useState(false)
  const [mode, setMode] = useState(p || job ? 'manual' : 'prompt'),
    [description, setDescription] = useState('')
  const [preview, setPreview] = useState<{ draft: EditorDraft; result: CronValidation }>()
  const [draft, setDraft] = useState(() =>
    editorDraft(
      job
        ? values(job)
        : {
            name: '',
            scope: p ? 'project' : 'global',
            project_id: p?.project_id ?? null,
            checkout: p?.project_root ?? null,
            role: '@orchestrator',
            schedule_expr: '0 9 * * *',
            timezone: 'Asia/Shanghai',
            prompt: '',
            notify_target: 'web',
            silent_ok: true,
            is_draft: true,
            mode: 'auto',
            enabled: false,
          },
    ),
  )
  const owner = p ?? data.fleet.find((item) => item.project_id === draft.project_id)
  const patch = (change: Partial<EditorDraft>) => setDraft((old) => ({ ...old, ...change }))
  const valid =
    draft.schedule_spec.trigger_kind === 'cron'
      ? validCron(draft.schedule_expr, draft.timezone)
      : validZone(draft.timezone)
  const target = draft.target_spec
  const catalog = useItems<MeetingPack>(
    target.session_kind === 'meeting' && owner ? '/meetings/catalog' : '',
    { project_id: owner?.zennotes_slug || owner?.project_id },
  )
  const disabled =
    busy ||
    !valid ||
    (target.session_kind === 'meeting' &&
      (!owner || !catalog.items.some((pack) => pack.type === target.meeting_type && unattended(pack)))) ||
    !draft.name.trim() ||
    !draft.prompt.trim() ||
    !['web', 'telegram', 'wecom'].includes(draft.notify_target) ||
    (!!draft.project_id && !owner?.checkouts.some((c) => c.path === draft.checkout && c.available))
  function save(test: boolean) {
    if (disabled) return
    run(async () => {
      const body = cronPayload(draft, owner, test)
      const saved = await (job ? api(base).updateCron(job.job_id, body) : api(base).createCron(body))
      go('cron', saved.job_id)
      if (!test) return tr('supervisor.scheduledTaskEnabled')
      try {
        return await trial(base, saved.job_id)
      } catch {
        throw Error(tr('supervisor.savedDisabledDraftTestUnconfirmedCheckHistory'))
      }
    })
  }
  return (
    <Modal
      title={job ? tr('supervisor.editScheduledTask') : p ? tr('supervisor.newProjectSchedule') : tr('supervisor.newScheduledTask')}
      close={() => go('cron', job?.job_id)}
    >
      {p && <strong>{tr('supervisor.project')}{projectName(data, p.project_id)}</strong>}
      {generated && mode === 'manual' && (
        <p className="sv-ok" role="status">
          {tr('supervisor.generatedUnsaved')}
        </p>
      )}
      <Choices
        labels={{ prompt: tr('supervisor.generateFromDescription'), recipes: tr('supervisor.recipeLibrary'), manual: tr('supervisor.visualForm') }}
        value={mode}
        onChange={setMode}
      />
      {mode === 'prompt' ? (
        <form
          className="sv-stack"
          onSubmit={(e) => {
            e.preventDefault()
            run(async () => {
              const result = await post<Partial<CronInput>>(base + '/cron/draft', {
                description,
                project_id: draft.project_id,
              })
              setDraft(
                editorDraft({
                  ...draft,
                  schedule_spec: undefined,
                  target_spec: undefined,
                  ...result,
                  project_id: draft.project_id,
                  checkout: draft.checkout,
                }),
              )
              setGenerated(true)
              setMode('manual')
              return ''
            })
          }}
        >
          <textarea
            aria-label={tr('supervisor.shortDescription')}
            placeholder={tr('supervisor.forExampleSendProgressToTelegramAt')}
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <button disabled={busy || !description.trim()}>{busy ? tr('supervisor.generating') : tr('supervisor.generateDraft')}</button>
        </form>
      ) : mode === 'recipes' ? (
        recipes.map(([name, schedule_expr, prompt]) => (
          <button
            key={name}
            onClick={() => {
              setGenerated(false)
              patch({
                name,
                schedule_expr,
                prompt,
                schedule_spec: { ...draft.schedule_spec, trigger_kind: 'cron', cron_expr: schedule_expr },
              })
              setMode('manual')
            }}
          >
            {name} · {schedule_expr}
          </button>
        ))
      ) : (
        <form className="sv-stack" onSubmit={(e) => e.preventDefault()}>
          <label>
            {tr('supervisor.ruleName')}
            <input value={draft.name} onChange={(e) => patch({ name: e.target.value })} />
          </label>
          {!p && (
            <ProjectSelect
              value={draft.project_id ?? ''}
              onChange={(id) =>
                patch({
                  project_id: id || null,
                  checkout: data.fleet.find((p) => p.project_id === id)?.project_root ?? null,
                  target_spec:
                    target.session_kind === 'meeting'
                      ? { session_kind: 'meeting', meeting_type: '' }
                      : target,
                  source_gate: { ...draft.source_gate, selector: { project_id: id || undefined } },
                })
              }
            />
          )}
          <div className="sv-row">
            {owner && (
              <TreeSelect
                project={owner}
                value={draft.checkout ?? ''}
                onChange={(checkout) => patch({ checkout })}
              />
            )}
          </div>
          <CronFields draft={draft} owner={owner} patch={patch} packs={catalog.items} error={catalog.error} />
          {!valid && (
            <p role="alert">
              {draft.schedule_spec.trigger_kind === 'cron'
                ? tr('supervisor.checkFiveFieldLocalExpressionAndIANA')
                : tr('supervisor.checkIANATimeZone')}
            </p>
          )}
          <label>
            {tr('supervisor.instructions')}
            <textarea value={draft.prompt} onChange={(e) => patch({ prompt: e.target.value })} />
          </label>
          <label>
            {tr('supervisor.sendResultsTo')}
            <select value={draft.notify_target} onChange={(e) => patch({ notify_target: e.target.value })}>
              <option value="web">Web</option>
              <option value="telegram">Telegram</option>
              <option value="wecom">{tr('supervisor.wecom')}</option>
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={draft.silent_ok}
              onChange={(e) => patch({ silent_ok: e.target.checked })}
            />
            {tr('supervisor.staySilentIfNormal')}
          </label>
          {preview?.draft === draft && <GatePreview result={preview.result} />}
          <div className="sv-row">
            <button
              type="button"
              disabled={disabled}
              onClick={(e) => {
                if (!e.currentTarget.form?.reportValidity()) return
                setPreview(undefined)
                run(async () => {
                  const result = await api(base).validateCron(cronPayload(draft, owner, false))
                  setPreview({ draft, result })
                  return ''
                })
              }}
            >
              {tr('supervisor.checkSchedule')}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={(e) => e.currentTarget.form?.reportValidity() && save(true)}
            >
              {tr('supervisor.saveDraftAndTest')}
            </button>
            <button
              type="button"
              disabled={disabled}
              className="sv-primary"
              onClick={(e) => e.currentTarget.form?.reportValidity() && save(false)}
            >
              {tr('supervisor.saveAndEnable')}
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}
function History({ job }: { job?: CronJob }) {
  useLiveLocale()

  const { project } = usePlane()
  const history = useHistoryFilters(tr('supervisor.searchReports'), false)
  const page = usePages<RunSummary>('/runs', {
    ...history.params,
    project_id: project?.project_id,
    cron_job_id: job?.job_id,
    source_kind: job ? undefined : 'cron',
    limit: '50',
  })
  const { items, error, data } = page
  const [selected, setSelected] = useState('')
  const r = items.find((r) => r.run_id === selected) ?? items[0]
  const detail = useResource<MandateRun>(page.fresh && r ? '/runs/' + enc(r.run_id) : '')
  const report = text(detail.data?.receipt?.report_md) || r?.summary
  return (
    <div className="sv-grid sv-master">
      <section className="sv-card">
        <h2>{meta(tr('supervisor.runHistory'), job?.config.name)}</h2>
        {history.controls}
        {job && <RunCleanup project={project} job={{ id: job.job_id, name: job.config.name }} />}
        <Empty empty={!items.length} error={error} loading={!data} />
        {items.map((item) => (
          <div key={item.run_id} className="sv-row">
            <button className="sv-list" aria-pressed={item === r} onClick={() => setSelected(item.run_id)}>
              {meta(
                when(item.started_at),
                item.trial && tr('supervisor.testRun'),
                statusLabel(item.status),
                item.has_log && item.log_bytes + (" "+tr('supervisor.bLogs')+""),
              )}
            </button>
            <CopyButton value={item.run_id} label="run_id" />
            <DeleteRun item={item} />
          </div>
        ))}
        <LoadMoreBar page={page} />
      </section>
      <section className="sv-card">
        <div className="sv-row">
          <h2 className="sv-grow">{tr('supervisor.markdownReport')}</h2>
          {r && <CopyButton value={r.run_id} label="run_id" text="run_id" />}
        </div>
        <Empty error={detail.error} loading={!!r} empty={!!r && !detail.data} />
        {detail.data?.log_redacted && <pre>{detail.data.log_redacted}</pre>}
        {report ? (
          <article
            className="sv-report"
            dangerouslySetInnerHTML={{
              __html: DOMPurify.sanitize(renderMarkdown(report), {
                ALLOWED_TAGS: [
                  'p',
                  'ul',
                  'ol',
                  'li',
                  'pre',
                  'code',
                  'h1',
                  'h2',
                  'h3',
                  'blockquote',
                  'strong',
                  'em',
                  'br',
                  'table',
                  'thead',
                  'tr',
                  'td',
                  'th',
                  'tbody',
                ],
                ALLOWED_ATTR: [],
              }),
            }}
          />
        ) : (
          <Empty />
        )}
      </section>
    </div>
  )
}
// Approved legend: skipped=0, success=1, unchanged=2, failure=3.
const states = [tr('supervisor.skip'), tr('supervisor.success'), tr('supervisor.noChanges'), tr('sessions.failed2')]
function Rule({ job: j, reports }: { job: CronJob; reports: () => void }) {
  useLiveLocale()

  const { base, busy, run, go, project, data } = usePlane()
  const cleanup = useCleanup()
  const c = j.config
  const open = () =>
    run(async () => {
      const page = await request<{ items: RunSummary[] }>(
        query(base + '/runs', { project_id: project?.project_id, cron_job_id: j.job_id, limit: '5' }),
      )
      const latest = page.items.find((row) => row.cron_job_id === j.job_id && row.thread_key)
      if (!latest?.thread_key) {
        reports()
        return tr('supervisor.noLinkedSession')
      }
      openChatTab(latest.thread_key, c.name)
      return ''
    })
  return (
    <article className="sv-card" aria-label={c.name}>
      <div className="sv-row">
        <input
          type="checkbox"
          role="switch"
          aria-label={(""+tr('supervisor.enable')+" ") + c.name}
          checked={j.enabled}
          disabled={busy}
          onChange={() =>
            run(async () => {
              await api(base).updateCron(j.job_id, { ...values(j), is_draft: false, enabled: !j.enabled })
              return tr('supervisor.ruleUpdated')
            })
          }
        />
        <button className="sv-link sv-grow min-w-0 truncate text-left" onClick={open}>
          {c.name}
        </button>
        <span>
          {c.recent_outcomes?.slice(-5).map((v, i) => (
            <span key={i} className="sv-dot" data-state={v} title={states[v]} aria-label={states[v]}>
              ●
            </span>
          ))}
        </span>
      </div>
      <small className="truncate" title={when(j.next_run_at)}>
        {c.target_spec?.session_kind === "meeting" && <MeetingIcon type={c.target_spec.meeting_type} />}
        {meta(
          c.is_draft && tr('supervisor.draft'),
          projectName(data, c.project_id),
          j.schedule_expr || tr('supervisor.windowQuota'),
          c.timezone,
          c.target_spec?.session_kind === 'meeting'
            ? c.target_spec.meeting_type
            : c.target_spec?.role_id || c.role,
        )}
      </small>
      <details>
        <summary className="cursor-pointer" aria-label={c.name + (" "+tr('supervisor.operation')+"")}>
          •••
        </summary>
        <div className="sv-row flex-wrap">
          <CopyButton value={j.job_id} label="job_id" text="job_id" />
          <CopyButton value={c.checkout} label="工作树路径" text="checkout" />
          <button disabled={busy} onClick={() => run(() => trial(base, j.job_id))}>
            {tr('supervisor.backgroundTest')}
          </button>
          <button onClick={() => go('newCron', j.job_id)}>{tr('supervisor.editRule')}</button>
          <button onClick={open}>{tr('supervisor.openLatestSession')}</button>
          <button onClick={reports}>{tr('supervisor.pastReports')}</button>
          <RunCleanup project={project} job={{ id: j.job_id, name: c.name }} />
          <button
            disabled={busy}
            onClick={() => cleanup.open({ title: tr('supervisor.deleteScheduledTask'), scope: c.name, path: url('', j.job_id) })}
          >
            {tr('supervisor.deleteRule')}
          </button>
          <GateSummary job={j} />
        </div>
      </details>
      {cleanup.dialog}
    </article>
  )
}
export function Cron() {
  useLiveLocale()

  const { base, data, run, project: p, busy, filter, go } = usePlane()
  const editing = useCronSelection((s) => s.id)
  const [report, setReport] = useState<CronJob>()
  const id = editing ?? ''
  const [q, search] = useState(''),
    [draft, setDraft] = useState('')
  const cleanup = useCleanup()
  const result = usePages<CronJob, CronList>('/cron', {
    project_id: p?.project_id,
    q: q.trim() || filter,
    is_draft: draft,
  })
  const paused = p ? !!data.project_paused[p.project_id] : data.global_paused
  const inScope = (j: CronJob) => !j.read_only && (!p || j.config.project_id === p.project_id)
  const visible = result.items.filter(inScope)
  const selected = visible.find((j) => j.job_id === id)
  const lookup = useResource<CronList>(id && !selected ? '/cron' : '', {
    project_id: p?.project_id,
    q: id,
  })
  const job = selected ?? lookup.data?.items.find((j) => j.job_id === id && inScope(j))
  return (
    <>
      <div className="sv-row">
        <label>
          <input
            type="checkbox"
            role="switch"
            checked={paused}
            disabled={busy}
            onChange={() =>
              run(async () => {
                await post(base + '/control/pause', { paused: !paused, project_id: p?.project_id })
                return tr('supervisor.pauseUpdated')
              })
            }
          />
          {p ? tr('supervisor.pauseProjectSchedules') : tr('supervisor.pauseGlobally')}
        </label>
        <button className="sv-primary" onClick={() => go('newCron')}>
          {tr('supervisor.newScheduledTask2')}
        </button>
      </div>
      <section className="sv-card">
        {cleanup.dialog}
        <div className="sv-row">
          <Search label={tr('supervisor.searchScheduledTasks')} value={q} onChange={search} />
          <Choices
            labels={{ '': tr('supervisor.allRules'), '1': tr('supervisor.draft'), '0': tr('supervisor.notDrafts') }}
            value={draft}
            onChange={setDraft}
          />
          <button
            disabled={busy}
            onClick={() =>
              cleanup.open({
                title: tr('supervisor.clearDisabledDrafts'),
                path: '/cron/cleanup-drafts',
                body: { project_id: p?.project_id },
                scope: meta(p ? projectLabel(p) : tr('sessions.allProjects'), tr('supervisor.allDisabledDrafts')),
              })
            }
          >
            {tr('supervisor.clearDisabledDrafts')}
          </button>
        </div>
        {visible.map((j) => (
          <Rule job={j} key={j.job_id} reports={() => setReport(j)} />
        ))}
        <LoadMoreBar page={result} />
        <Empty empty={!visible.length} loading={!result.data} error={result.error} />
      </section>
      {report && (
        <Modal title={tr('supervisor.pastReports')} close={() => setReport(undefined)}>
          <History key={report.job_id} job={report} />
        </Modal>
      )}
      {id && !job && result.data && (
        <Empty
          loading={result.has_more && !lookup.data}
          error={lookup.error}
          hint={tr('supervisor.ruleOutsideCurrentScopeOrFilters')}
        />
      )}
      {p && (
        <details className="sv-card">
          <summary>{tr('supervisor.globalSchedulesCoveringThisProjectReadOnly')}</summary>
          <Empty
            empty={!result.data?.inherited_global?.length}
            loading={!result.data}
            error={result.error}
            hint={tr('supervisor.noInheritedGlobalSchedules')}
          />
          {result.data?.inherited_global?.map((j) => (
            <div key={j.job_id}>
              <div className="sv-row">
                <span className="sv-grow">{meta(j.config.name, j.schedule_expr)}</span>
                <CopyButton value={j.job_id} label="job_id" />
              </div>
              <GateSummary job={j} />
            </div>
          ))}
        </details>
      )}
      {editing !== null && (!id || job) && <Editor key={id} job={job} />}
    </>
  )
}
