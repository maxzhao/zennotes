import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useCleanup } from './ConfirmCleanupDialog'
import { usePages, useHistoryFilters, LoadMoreBar } from './LoadMoreBar'
import { useState } from 'react'
import type {
  ApprovalCard,
  RadarFeedback,
  RadarLead,
  ResearchLaunch,
  SupervisorProject,
} from '@zennotes/bridge-contract/supervisor'
import { Choices, Empty, meta as joinMeta, projectLabel, usePlane } from './controls'
import { CopyButton } from '../CopyButton'
import { Sources } from './Sources'
import { post, RequestError, useRead, type RunAction } from './feed'
import { pipelineBase } from './pipelines'

const badge = 'rounded bg-paper-200 px-2 py-1 text-xs tabular-nums'
const line = 'flex flex-wrap items-center gap-2'
const meta = 'text-xs text-ink-600'

function SourceLink({ title, url }: { title?: string; url?: string }) {
  useLiveLocale()

  const label = title || url || tr('supervisor.untitled')
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className="text-accent underline">
      {label}
    </a>
  ) : (
    <span>{label}</span>
  )
}

export function UpgradePreview({ prompt }: { prompt: ApprovalCard['prompt'] }) {
  useLiveLocale()

  return (
    <div className="space-y-2 text-xs">
      <div className={line}>
        <strong>{prompt.source_id}</strong>
        <CopyButton value={prompt.source_id} label="source_id" />
        <span className={badge}>{joinMeta(tr('supervisor.risk'), prompt.risk_tier)}</span>
      </div>
      {(['collector.yaml', 'parser.py'] as const).map((filename) => {
        const diff =
          filename === 'collector.yaml' ? prompt.diff?.collector_yaml_diff : prompt.diff?.parser_py_diff
        return (
          <div key={filename}>
            <strong className="font-mono">{filename}</strong>
            {diff ? (
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-paper-100 p-2">
                {diff}
              </pre>
            ) : (
              <span className="ml-2">{diff === '' ? tr('supervisor.noChanges2') : tr('supervisor.noDiffAvailable')}</span>
            )}
          </div>
        )
      })}
      <strong className="block">{tr('supervisor.threeObserveRounds')}</strong>
      <ul className="list-inside list-disc space-y-1">
        {prompt.shadow_samples?.map((sample) => (
          <li key={sample.lead_id}>
            <SourceLink title={sample.title} url={sample.url} />
          </li>
        ))}
      </ul>
    </div>
  )
}

interface Controls {
  base: string
  run: RunAction
}

function Report({ path, fleet }: { path: string; fleet: SupervisorProject[] }) {
  useLiveLocale()

  const [open, setOpen] = useState(false)
  const project = fleet.find((p) => path.startsWith(`${p.project_root}/.maxa/research/`))
  const api = project && pipelineBase(project)
  const file = path.split('/').pop()
  if (!api || !file || !/^[\w-]+\.md$/.test(file)) {
    return (
      <div className="inline-flex items-center gap-1">
        <code className={meta}>{path}</code>
        <CopyButton value={path} label="研报路径" />
      </div>
    )
  }
  const url = `${api}/notes/read?${new URLSearchParams({ path: `research/${file}` })}`
  return (
    <div>
      <div className="inline-flex items-center gap-1">
        <button className="text-accent underline" aria-expanded={open} onClick={() => setOpen(!open)}>
          {tr('supervisor.viewReport')} {file}
        </button>
        <CopyButton value={path} label="研报路径" />
      </div>
      {open && <ReportPreview url={url} />}
    </div>
  )
}

function ReportPreview({ url }: { url: string }) {
  useLiveLocale()

  const report = useRead<{ body: string }>(url)
  return (
    <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs">
      {report.error || report.data?.body || tr('supervisor.loading')}
    </pre>
  )
}

function Lead({ base, run, lead, fleet }: Controls & { lead: RadarLead; fleet: SupervisorProject[] }) {
  useLiveLocale()

  const url = `${base}/radar/leads/${encodeURIComponent(lead.id)}`
  const [launch, setLaunch] = useState<ResearchLaunch>()
  const researchId = lead.deep_research_id || launch?.deep_research_id
  const { busy, project, data } = usePlane()
  const cleanup = useCleanup()
  const [receipt, setReceipt] = useState<{ msg: string; path: string } | null>(null)
  const quota = data.agy_quota?.deep_research
  const capped = quota && (quota.monthly_used >= quota.monthly_limit || quota.daily_used >= quota.daily_limit)
  function feedback(verdict: RadarFeedback) {
    run(async () => {
      const result = await post<{ threshold_tightened: boolean }>(`${url}/feedback`, { verdict })
      return tr('supervisor.feedbackSent01', {0: verdict, 1: result.threshold_tightened ? ' '+tr('supervisor.thresholdTightened') : ''})
    })
  }
  function research() {
    run(async () => {
      try {
        const result = await post<ResearchLaunch>(`${url}/deep-research`, {})
        setLaunch(result)
        return `Deep Research · ${result.status}`
      } catch (error) {
        if (error instanceof RequestError && error.status === 429)
          throw new Error(tr('supervisor.deepResearchMonthlyLimitReached429'))
        throw error
      }
    })
  }
  return (
    <li className="sv-card">
      <Score lead={lead} />
      <div className={line}>
        <span className={meta}>{joinMeta(lead.source_id, lead.status)}</span>
        <CopyButton value={lead.id} label="lead_id" text="lead_id" />
        <CopyButton value={lead.source_id} label="source_id" />
        <SourceLink title={lead.payload.title} url={lead.payload.url} />
      </div>
      {typeof lead.payload.summary === 'string' && <p>{lead.payload.summary}</p>}
      <div className={line}>
        {(['useful', 'noise'] as const).map((verdict) => (
          <button
            disabled={busy}
            key={verdict}
            aria-pressed={lead.user_feedback === verdict}
            onClick={() => feedback(verdict)}
          >
            {verdict === 'useful' ? tr('supervisor.useful') : tr('supervisor.noise')}
          </button>
        ))}
        <button
          disabled={busy}
          onClick={() =>
            run(async () => {
              const result = await post<{ written_path: string; duplicate: boolean }>(url + '/inbox', {
                project_id: project?.project_id,
              })
              const msg = (result.duplicate ? (""+tr('supervisor.existing')+" ") : (""+tr('supervisor.recorded')+" ")) + result.written_path
              setReceipt({ msg, path: result.written_path })
              return msg
            })
          }
        >
          {project ? (""+tr('supervisor.collect')+" ") + project.zennotes_slug + '/.maxa/inbox/' : tr('supervisor.sendToInbox')}
        </button>
        {researchId ? (
          <span className={`${meta} inline-flex items-center gap-1`}>
            <span>Deep Research · {lead.deep_research_status || launch?.status || '—'} · {researchId}</span>
            <CopyButton value={researchId} label="deep_research_id" />
          </span>
        ) : (
          <button disabled={busy || capped} onClick={research}>
            {capped ? tr('supervisor.deepResearchQuotaExhausted') : tr('supervisor.startDeepResearch')}
          </button>
        )}
      </div>
      <div className="sv-row">
        <button
          disabled={busy}
          title={tr('supervisor.keep14DaysOfBacktests')}
          onClick={() =>
            run(async () => {
              await post(url + '/archive', { archived: !lead.archived })
              return lead.archived ? tr('supervisor.unarchived') : tr('supervisor.archivedKeeping14DaysOfBacktests')
            })
          }
        >
          {lead.archived ? tr('sessions.unarchive') : tr('supervisor.archiveAndHide')}
        </button>
        <details>
          <summary>{tr('nav.more')}</summary>
          <button
            disabled={busy}
            onClick={() =>
              cleanup.open({
                title: tr('supervisor.permanentlyDelete'),
                scope: lead.payload.title || lead.id,
                path: '/radar/leads/' + encodeURIComponent(lead.id),
                note: tr('supervisor.leavesMaxaInboxAndMaxaResearchUnchanged'),
              })
            }
          >
            {tr('supervisor.permanentlyDelete')}
          </button>
        </details>
        {cleanup.dialog}
      </div>
      {receipt && (
        <div className="inline-flex items-center gap-1">
          <code>{receipt.msg}</code>
          <CopyButton value={receipt.path} label="入箱路径" />
        </div>
      )}
      {lead.deep_research_report_path && <Report path={lead.deep_research_report_path} fleet={fleet} />}
    </li>
  )
}

export function relevance(lead: RadarLead) {
  const value = lead.score?.is_relevant_prob ?? lead.score?.confidence
  return typeof value === 'number' && value >= 0 && value <= 1 ? value : undefined
}

export function Score({ lead }: { lead: RadarLead }) {
  useLiveLocale()

  const probability = relevance(lead)
  return (
    <span className="sv-warn">
      {tr('supervisor.impact')} {String(lead.score?.impact_score ?? '—')}　{tr('supervisor.relevance')}{' '}
      {probability == null ? '—' : `${Math.round(probability * 100)}%`}
    </span>
  )
}
export function RadarPanel() {
  useLiveLocale()

  const { project, route, go } = usePlane()
  return (
    <>
      <div className="sv-row">
        <h1 className="sv-grow">{project ? tr('supervisor.projectRadar') : tr('supervisor.signalRadar')}</h1>
        <Choices
          labels={{ radar: tr('supervisor.intelligenceFeed'), sources: tr('supervisor.manageSources') }}
          value={route ?? 'radar'}
          onChange={(v) => go(v === 'radar' ? 'radar' : 'sources')}
        />
      </div>
      {route === 'sources' ? <Sources /> : <Leads />}
    </>
  )
}
function Leads() {
  useLiveLocale()

  const { project, base, run, data, id } = usePlane()
  const [shadow, setShadow] = useState('0'),
    [category, setCategory] = useState('')
  const cleanup = useCleanup()
  const history = useHistoryFilters(tr('supervisor.searchLeads'))
  const [noise, showNoise] = useState(false),
    [archived, setArchived] = useState('0')
  const results = usePages<RadarLead>('/radar/leads', {
    ...history.params,
    archived,
    hide_noise: noise ? '0' : '1',
    project_id: project?.project_id,
    shadow,
    category,
    limit: '50',
  })
  const items = results.items.slice().sort((a, b) => Number(b.id === id) - Number(a.id === id))
  return (
    <>
      {cleanup.dialog}
      {history.controls}
      <div className="sv-row">
        <Choices labels={{ '0': tr('sessions.active'), '1': tr('sessions.archived') }} value={archived} onChange={setArchived} />
        <label>
          <input type="checkbox" checked={noise} onChange={(e) => showNoise(e.target.checked)} />
          {tr('supervisor.showNoise')}
        </label>
        <button
          onClick={() =>
            cleanup.open({
              title: tr('supervisor.archiveNoiseAndFiledLeads'),
              scope: joinMeta(project ? projectLabel(project) : tr('sessions.allProjects'), tr('supervisor.allNoiseAndFiledLeadsIncludingShadow')),
              path: '/radar/leads/archive-batch',
              archive: true,
              body: { project_id: project?.project_id, scope: 'noise_and_inbox' },
            })
          }
        >
          {tr('supervisor.archiveNoiseAndFiledLeads')}
        </button>
      </div>
      <div className="sv-row sv-filters">
        <div className="sv-row">
          <small>{tr('supervisor.source')}</small>
          <Choices
            labels={{ '': tr('sessions.all'), github: 'GitHub', competitor: tr('supervisor.competitorPages'), social: tr('supervisor.social') }}
            value={category}
            onChange={setCategory}
          />
        </div>
        <div className="sv-row">
          <small>{tr('supervisor.mode')}</small>
          <Choices
            labels={{ '0': tr('supervisor.liveLeads'), '1': tr('supervisor.shadowSamplesObserve'), all: tr('supervisor.includeShadowSamples') }}
            value={shadow}
            onChange={setShadow}
          />
        </div>
      </div>
      <Empty empty={!items.length} loading={!results.data} error={results.error} />
      <ul className="sv-stack">
        {items.map((lead) => (
          <Lead key={lead.id} lead={lead} base={base} run={run} fleet={data.fleet} />
        ))}
      </ul>
      <LoadMoreBar page={results} />
    </>
  )
}
