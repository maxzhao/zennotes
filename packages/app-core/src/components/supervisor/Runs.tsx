import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { openChatTab } from '../sessions/navigation'
import { usePages, LoadMoreBar, useHistoryFilters } from './LoadMoreBar'
import { useCleanup } from './ConfirmCleanupDialog'
import { useState, type CSSProperties } from 'react'
import {
  PROJECT_CARD_MAX,
  PROJECT_CARD_MIN,
  recordProjectVisit,
  setProjectCardSize,
  sortProjectsByRecent,
  useProjectListPrefs,
} from '../../lib/project-list-prefs'
import type { MandateRun, RunSummary, SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import { confirmApp } from '../../lib/confirm-requests'
import { ProjectPreview } from '../VaultBadge'
import {
  Choices,
  Empty,
  display,
  matches,
  meta,
  ProjectBadge,
  projectLabel,
  statuses,
  statusLabel,
  TreeSelect,
  usePlane,
  useResource,
  when,
} from './controls'
import { enc, post } from './feed'
import { CopyButton } from '../CopyButton'
import { meetingResult, MinutesLink } from '../Meetings'
import { Notes, Phase, Tier, tiers, TreeStatus } from './Governance'
import { usePipelines, type PipelineState } from './pipelines'

function Inspector({
  p,
  path,
  runId,
  pipes,
}: {
  p?: SupervisorProject
  path?: string
  runId?: string
  pipes?: PipelineState | null
}) {
  useLiveLocale()

  const { base, data, run, busy, go } = usePlane()
  const [tab, setTab] = useState('logs')
  const detail = useResource<MandateRun>(runId ? `/runs/${enc(runId)}` : '')
  const r = p && detail.data?.project_id !== p.project_id ? undefined : detail.data
  const checkout = path ?? r?.checkout ?? p?.project_root
  const meeting = meetingResult(r)
  const meetingOwner = p ?? (r?.project_id && r.project_id !== '__global__' ? data.fleet.find((x) => x.project_id === r.project_id) : undefined)
  const diff = useResource<{ diff_text: string; truncated: boolean; changed_files: string[] }>(
    tab === 'diff' && p && checkout ? `/projects/${enc(p.project_id)}/diff` : '',
    { checkout },
  )
  return (
    <aside className="sv-card sv-inspect">
      <h2>{meta(tr('supervisor.checkRuns'), p ? projectLabel(p) : tr('supervisor.globalControl'))}</h2>
      <Choices
        labels={{ logs: tr('supervisor.logsAndOutput'), nodes: tr('supervisor.pipelineNodesAndComments'), diff: tr('supervisor.readOnlyGitDiff') }}
        value={tab}
        onChange={setTab}
      />
      {tab === 'logs' ? (
        <>
          <Empty error={detail.error} loading={!!runId} empty={!r} />
          {r && (
            <>
              <strong>{display(r.summary || tr('supervisor.runHistory2'))}</strong>
              <small>
                {meta(
                  statusLabel(r.status),
                  r.role_id,
                  when(r.started_at),
                  r.duration_ms != null && `${r.duration_ms / 1000}s`,
                )}
              </small>
              <div className="sv-row flex-wrap gap-1">
                <CopyButton value={r.run_id} label="run_id" text="run_id" />
                <CopyButton value={r.mandate_id} label="mandate_id" text="mandate_id" />
                <CopyButton value={r.thread_key} label="thread_key" text="thread_key" />
                <CopyButton value={r.checkout} label="工作树路径" text="checkout" />
              </div>
              {r.blocked_reason && <p className="sv-warn">{meta(tr('supervisor.blocker'), r.blocked_reason)}</p>}
              {(['meeting', 'meeting_schedule'].includes(r.source_kind) || meeting.type) && (
                <section className="sv-stack">
                  <h3>{tr('sessions.multiRoleMeeting')}</h3>
                  <p>{tr('supervisor.meetingType')}{meeting.type || tr('supervisor.notProvided')}</p>
                  <p>{tr('supervisor.finalDecision')}{meeting.verdict || tr('supervisor.noConclusion')}</p>
                  {meeting.minutes && (
                    <>
                      <div className="sv-row gap-1">
                        <code className="min-w-0 truncate">{meeting.minutes}</code>
                        <CopyButton value={meeting.minutes} label="minutes_path" />
                      </div>
                      <MinutesLink path={meeting.minutes} owner={meetingOwner} thread={r.thread_key} />
                    </>
                  )}
                </section>
              )}
              <pre>{r.log_redacted || tr('supervisor.noLogs')}</pre>
              {['failed', 'cancelled', 'waiting_human', 'blocked'].includes(r.status) && (
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await post(`${base}/mandates/${enc(r.mandate_id)}/retry`, {})
                      return tr('supervisor.requeueRequested')
                    })
                  }
                >
                  {tr('supervisor.requeue')}
                </button>
              )}
              <button onClick={() => openChatTab(r.thread_key ?? '')}>
                {p ? tr('supervisor.followUpInProjectChat') : tr('supervisor.followUpInGlobalChat')}
              </button>
            </>
          )}
        </>
      ) : !p ? (
        <p>{tr('supervisor.selectProject')}</p>
      ) : tab === 'nodes' ? (
        <Notes p={p} path={checkout} items={pipes?.items ?? []} />
      ) : (
        <>
          <small>{meta(checkout, tr('supervisor.64KiBLimit'), tr('sessions.readOnly'))}</small>
          <pre>{diff.error || diff.data?.diff_text || (diff.data ? tr('supervisor.noDifference') : tr('supervisor.loading'))}</pre>
          {diff.data?.truncated && <small>{tr('supervisor.truncated')}</small>}
        </>
      )}
    </aside>
  )
}
const scopes = {
  get trials_and_cancelled() { return tr('supervisor.testsAndCancellations') },
  get failed() { return tr('supervisor.failures') },
  get older_than_days() { return tr('supervisor.olderThan7Days2') },
  get all_terminal() { return tr('supervisor.allFinishedRuns') },
}
export function RunCleanup({
  project,
  job,
}: {
  project?: SupervisorProject
  job?: { id: string; name: string }
}) {
  useLiveLocale()

  const cleanup = useCleanup()
  const [scope, select] = useState<keyof typeof scopes>('trials_and_cancelled')
  function preview(value: keyof typeof scopes, clear = false) {
    cleanup.open({
      title: clear ? tr('supervisor.clearThisRuleSReports') : tr('supervisor.batchCleanup'),
      scope: meta(project ? projectLabel(project) : tr('sessions.allProjects'), job?.name, scopes[value], tr('supervisor.allFinishedRunsRegardlessOfFilters')),
      path: '/runs/cleanup',
      body: {
        project_id: project?.project_id,
        cron_job_id: job?.id,
        scope: value,
        older_than_days: value === 'older_than_days' ? 7 : undefined,
      },
    })
  }
  return (
    <div className="sv-row">
      <select
        aria-label={tr('supervisor.runCleanupScope')}
        value={scope}
        onChange={(e) => select(e.target.value as keyof typeof scopes)}
      >
        {Object.entries(scopes).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
      <button onClick={() => preview(scope)}>{tr('supervisor.batchCleanup')}</button>
      {job && <button onClick={() => preview('all_terminal', true)}>{tr('supervisor.clearThisRuleSReports')}</button>}
      {cleanup.dialog}
    </div>
  )
}
export function DeleteRun({ item }: { item: RunSummary }) {
  useLiveLocale()

  const cleanup = useCleanup()
  return ['completed', 'failed', 'cancelled', 'silent'].includes(item.status) ? (
    <>
      <button
        onClick={() =>
          cleanup.open({
            title: tr('supervisor.deleteRun'),
            scope: meta(item.summary || item.run_id, when(item.started_at)),
            path: '/runs/' + enc(item.run_id),
          })
        }
      >
        {tr('supervisor.delete')}
      </button>
      {cleanup.dialog}
    </>
  ) : null
}
function RunRows({
  items,
  selected,
  choose,
}: {
  items: RunSummary[]
  selected?: string
  choose: (id: string) => void
}) {
  useLiveLocale()

  return (
    <div className="sv-table">
      <table>
        <thead>
          <tr>
            <th>{tr('supervisor.timeWorktree')}</th>
            <th>{tr('supervisor.runSource')}</th>
            <th>{tr('supervisor.status')}</th>
            <th>{tr('supervisor.maintenance')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.run_id}>
              <td>
                {when(r.started_at)}
                <div className="flex items-center gap-1">
                  <small className="truncate">{meta(r.checkout)}</small>
                  <CopyButton value={r.checkout} label="工作树路径" />
                </div>
              </td>
              <td>
                <div className="flex items-center gap-1">
                  <button
                    className="sv-link min-w-0 truncate text-left"
                    aria-pressed={selected === r.run_id}
                    onClick={() => choose(r.run_id)}
                  >
                    {display(r.summary || tr('supervisor.runHistory2'))}
                  </button>
                  <CopyButton value={r.run_id} label="run_id" />
                </div>
                <small>{meta(r.source_kind, r.role_id, r.has_log && r.log_bytes + (" "+tr('supervisor.bLogs')+""))}</small>
              </td>
              <td>{statusLabel(r.status)}</td>
              <td>
                <DeleteRun item={r} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
export function Runs({ project: p }: { project: SupervisorProject }) {
  useLiveLocale()

  const { revision, filter, id } = usePlane()
  const pipes = usePipelines([p], revision)
  const [tree, setTree] = useState(''),
    [source, setSource] = useState(''),
    [status, setStatus] = useState(''),
    [selected, choose] = useState(id)
  const history = useHistoryFilters(tr('supervisor.searchRuns'))
  const params = { ...history.params, project_id: p.project_id, checkout: tree, status, limit: '50' }
  const runs = usePages<RunSummary>('/runs', { ...params, source_kind: source })
  const meetings = source === 'meeting'
  const scheduled = usePages<RunSummary>(meetings ? '/runs' : '', {
    ...params,
    source_kind: 'meeting_schedule',
  })
  const combined = meetings
    ? [
        ...runs.items.filter((r) => r.source_kind === 'meeting'),
        ...scheduled.items.filter((r) => r.source_kind === 'meeting_schedule'),
      ].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
    : runs.items
  const items = combined.filter((r) => r.project_id === p.project_id)
  const pages = meetings
    ? {
        items,
        has_more: runs.has_more || scheduled.has_more,
        total_count: runs.total_count + scheduled.total_count,
        loading: runs.loading || scheduled.loading,
        more() {
          if (runs.has_more) runs.more()
          if (scheduled.has_more) scheduled.more()
        },
      }
    : runs
  const direct =
    selected === id && !tree && !source && !status && !filter && !history.params.q && !history.params.days
      ? id
      : ''
  const row = items.find((r) => r.run_id === selected)
  // A deep link can be outside the loaded window, or already deleted. Verify it
  // against the lightweight index instead of issuing a blind detail request.
  const lookup = usePages<RunSummary>(direct && !row && runs.fresh && runs.has_more ? '/runs' : '', {
    project_id: p.project_id,
    q: direct,
  })
  const linked = lookup.fresh ? lookup.items.find((r) => r.run_id === direct) : undefined
  const current = row ?? linked ?? items[0]
  const ready =
    runs.fresh && (!meetings || scheduled.fresh) && !(direct && !row && runs.has_more && !lookup.fresh)
  return (
    <>
      <h1>{tr('supervisor.runsAndWorktrees')}</h1>
      <div className="sv-trees">
        {p.checkouts.map((c) => (
          <article className="sv-card" key={c.path}>
            <TreeStatus tree={c} />
            <button
              aria-pressed={tree === c.path}
              onClick={() => {
                setTree(c.path)
                choose('')
              }}
            >
              {tr('supervisor.inspectWorktree')}
            </button>
          </article>
        ))}
      </div>
      <div className="sv-grid">
        <section className="sv-card">
          <h2>{tr('supervisor.runHistory')}</h2>
          {history.controls}
          <RunCleanup project={p} />
          <div className="sv-row">
            <TreeSelect project={p} all value={tree} onChange={setTree} />
            <label>
              {tr('supervisor.source')}
              <select aria-label={tr('supervisor.source')} value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="">{tr('supervisor.allSources')}</option>
                <option value="meeting">{tr('sessions.multiRoleMeeting')}</option>
                {[
                  ...new Set([
                    'chat',
                    'cron',
                    'auto',
                    'trial',
                    'pipeline_followup',
                    'radar',
                    'telegram',
                    'wecom',
                    source,
                    ...runs.items.map((r) => r.source_kind),
                  ]),
                ]
                  .filter((v) => v && v !== 'meeting' && v !== 'meeting_schedule')
                  .map((value) => (
                    <option key={value}>{value}</option>
                  ))}
              </select>
            </label>
            <label>
              {tr('supervisor.status')}
              <select aria-label={tr('supervisor.status')} value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">{tr('supervisor.allStatuses')}</option>
                {[...new Set([...Object.keys(statuses), status, ...runs.items.map((r) => r.status)])]
                  .filter(Boolean)
                  .map((value) => (
                    <option key={value} value={value}>
                      {statusLabel(value)}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <RunRows items={items} choose={choose} selected={current?.run_id} />
          <LoadMoreBar page={pages} />
          <Empty
            empty={!items.length}
            error={runs.error || scheduled.error}
            loading={!runs.data || (meetings && !scheduled.data)}
          />
        </section>
        <Inspector
          p={p}
          key={tree + (current?.run_id ?? direct)}
          path={tree || current?.checkout || undefined}
          runId={ready ? current?.run_id : undefined}
          pipes={pipes[p.project_id]}
        />
      </div>
    </>
  )
}
export function Fleet() {
  useLiveLocale()

  const { data, base, revision, filter, run, busy, id, switchTo } = usePlane()
  const [tier, setTier] = useState(''),
    [project, setProject] = useState(''),
    [selected, choose] = useState(id),
    [path, setPath] = useState('')
  const [expanded, setExpanded] = useState<boolean>()
  const recent = useProjectListPrefs((s) => s.recent)
  const cardSize = useProjectListPrefs((s) => s.cardSize)
  const projects = sortProjectsByRecent(
    data.fleet.filter(
      (p) =>
        (!tier || tier === p.automation_tier) &&
        matches(filter, p.alias, p.name, p.project_id, p.zennotes_slug, p.project_root, p.automation_tier),
    ),
    recent,
  )
  const pipes = usePipelines(projects, revision)
  const scoped = projects.find((p) => p.project_id === project)
  const mandate = data.active_mandates.find((m) => m.id === id)
  const lookup = usePages<RunSummary>(
    id && !project && !mandate && !data.fleet.some((p) => p.project_id === id) ? '/runs' : '',
    { q: id },
  )
  const linked = lookup.fresh ? lookup.items.find((r) => r.run_id === id || r.mandate_id === id) : undefined
  const target = mandate?.project_id ?? linked?.project_id ?? id
  function card(item: SupervisorProject) {
    const state = pipes[item.project_id]
    const label = projectLabel(item)
    return (
      <article className="sv-card" key={item.project_id}>
        {item.preview_path && (
          <ProjectPreview src={base + item.preview_path} seedName={item.name} className="rounded-lg" />
        )}
        <div className="sv-row">
          <div className="flex flex-[1_1_160px] items-center gap-2">
            <ProjectBadge project={item} size={36} />
            <div className="min-w-0">
              <h2>{label}</h2>
              {label !== display(item.name) && <small>{display(item.name)}</small>}
            </div>
          </div>
          <Tier p={item} />
        </div>
        <div className="sv-row flex-wrap gap-1">
          <small className="sv-grow">
            {meta(
              item.available ? tr('nav.available') : item.availability_error || tr('nav.unavailable'),
              tr('supervisor.active0', {0: item.active_mandates}),
              `DualRoot ${state?.drift ?? '—'}`,
            )}
          </small>
          <CopyButton value={item.project_id} label="project_id" text="ID" />
          <CopyButton value={item.project_root} label="项目路径" text="路径" />
        </div>
        {item.checkouts.map((c) => (
          <div key={c.path}>
            <TreeStatus tree={c} />
            <button
              className="sv-link"
              onClick={() => {
                setProject(item.project_id)
                setPath(c.path)
                choose('')
              }}
            >
              {tr('supervisor.inspect')} {c.label} →
            </button>
          </div>
        ))}
        {state?.items.map((n) => (
          <Phase key={n.slug} p={item} item={n} />
        ))}
        <button
          className="mt-auto"
          disabled={!item.zennotes_slug || !item.available || !item.enabled}
          onClick={() => {
            recordProjectVisit(item.project_id)
            switchTo(item)
          }}
        >
          {tr('supervisor.openWorkbench')}
        </button>
      </article>
    )
  }
  const quiet = projects.filter(
    (item) =>
      item.automation_tier === 'observe' &&
      item.available &&
      item.enabled &&
      !item.open_mandates &&
      item.checkouts.every(
        (c) => c.available && !c.occupancy && c.host_state === 'sleeping',
      ) &&
      !data.needs_you.some((c) => c.project_id === item.project_id) &&
      pipes[item.project_id]?.drift === 'aligned' &&
      !pipes[item.project_id]?.items.some((i) => i.blocked || i.comments),
  )
  const primary = projects.filter((p) => !quiet.includes(p))
  const open =
    expanded ??
    (!!filter ||
      tier === 'observe' ||
      !primary.length ||
      quiet.some((p) => p.project_id === (project || target)))
  const visible = open ? [...primary, ...quiet] : primary
  const p = visible.find((p) => p.project_id === (project || target)) ?? visible[0]
  const checkout = p && p === scoped ? path : ''
  const history = useHistoryFilters(tr('supervisor.searchProjectRuns'), false)
  const runs = usePages<RunSummary>(p ? '/runs' : '', {
    project_id: p?.project_id,
    checkout,
    limit: '50',
    ...history.params,
  })
  const row = runs.items.find((r) => r.run_id === selected || r.mandate_id === selected)
  const list = runs.items.filter((r) => r.project_id === p?.project_id)
  const current =
    list.find((r) => r === row) ??
    (linked &&
    selected === id &&
    linked.project_id === p?.project_id &&
    !history.params.q &&
    !history.params.days
      ? linked
      : list[0])
  return (
    <>
      <h1>{tr('supervisor.projectsAndPipelines')}</h1>
      <div className="sv-row">
        <Choices
          labels={{ '': tr('sessions.all'), ...Object.fromEntries(tiers.map((t) => [t, t])) }}
          value={tier}
          onChange={(value) => {
            setTier(value)
            setExpanded(undefined)
            setProject('')
            setPath('')
            choose('')
          }}
        />
        <label className="sv-row ml-auto text-xs text-ink-500">
          <span>卡片尺寸</span>
          <input
            type="range"
            aria-label="卡片尺寸"
            min={PROJECT_CARD_MIN}
            max={PROJECT_CARD_MAX}
            step={20}
            value={cardSize}
            onChange={(event) => setProjectCardSize(Number(event.target.value))}
          />
          <span className="tabular-nums">{cardSize}px</span>
        </label>
      </div>
      <div className="sv-grid sv-fleet">
        <div className="sv-stack">
          <Empty empty={!projects.length} />
          {!tier && !filter && !!data.unmanaged_candidates.length && (
            <details className="sv-card">
              <summary>{tr('supervisor.unmanaged')} {data.unmanaged_candidates.length}</summary>
              {data.unmanaged_candidates.map((c) => (
                <div className="sv-row" key={c.path}>
                  <code className="sv-grow truncate">{c.path}</code>
                  <CopyButton value={c.path} label="路径" />
                  <button
                    disabled={!c.exists || busy}
                    onClick={async () => {
                      if (
                        await confirmApp({
                          title: tr('supervisor.registerProject'),
                          description: tr('supervisor.0DefaultObserve', {0: c.path}),
                          confirmLabel: tr('supervisor.register'),
                          cancelLabel: tr('sessions.cancel'),
                        })
                      )
                        run(async () => {
                          await post(base + '/projects/register', {
                            project_root: c.path,
                            name: c.name,
                            confirm: true,
                          })
                          return tr('supervisor.projectRegistered')
                        })
                    }}
                  >
                    {tr('supervisor.registerObserve')}
                  </button>
                </div>
              ))}
            </details>
          )}
          {!!primary.length && (
            <div className="zn-project-grid" style={{ '--zn-card-min': `${cardSize}px` } as CSSProperties}>
              {primary.map(card)}
            </div>
          )}
          {!!quiet.length && (
            <details
              open={open}
              onToggle={(e) => {
                if (e.currentTarget.open !== open) setExpanded(e.currentTarget.open)
              }}
            >
              <summary>{tr('supervisor.healthyObserveProjects')} {quiet.length}</summary>
              <div className="zn-project-grid" style={{ '--zn-card-min': `${cardSize}px` } as CSSProperties}>
                {quiet.map(card)}
              </div>
            </details>
          )}
          {p && (
            <section className="sv-card">
              <h3>{meta(tr('supervisor.runHistory'), projectLabel(p))}</h3>
              {history.controls}
              <RunCleanup project={p} />
              <RunRows items={list} selected={current?.run_id} choose={choose} />
              <LoadMoreBar page={runs} />
              <Empty empty={!list.length} error={runs.error} loading={!runs.data} />
            </section>
          )}
        </div>
        {p && (
          <Inspector
            key={p.project_id + checkout + current?.run_id}
            p={p}
            pipes={pipes[p.project_id]}
            path={checkout || current?.checkout || p.project_root}
            runId={runs.fresh ? current?.run_id : undefined}
          />
        )}
      </div>
    </>
  )
}
