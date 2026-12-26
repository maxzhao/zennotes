import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useCleanup } from './ConfirmCleanupDialog'
import { usePages, LoadMoreBar, Search } from './LoadMoreBar'
import { useState } from 'react'
import type { CollectorPreview, RadarCollector } from '@zennotes/bridge-contract/supervisor'
import { Choices, Empty, meta, Modal, ProjectSelect, projectName, text, useItems, usePlane } from './controls'
import { CopyButton } from '../CopyButton'
import { enc, post, RequestError } from './feed'
const renewal = tr('supervisor.renewExpiredSessionsLocallyInTheHost')
export function Sources() {
  useLiveLocale()

  const { project, filter } = usePlane()
  const [category, setCategory] = useState('github')
  const [q, search] = useState(''),
    [status, setStatus] = useState('')
  const list = usePages<RadarCollector>('/radar/collectors', {
    project_id: project?.project_id,
    status,
    q: q.trim() || filter,
  })
  const items = list.items
  return (
    <>
      <section className="sv-card">
        <h2>{tr('supervisor.addMonitoredSource')}</h2>
        <Choices
          labels={{ github: tr('supervisor.githubRepository'), competitor: tr('supervisor.competitorPages'), social: tr('supervisor.youtubeSocialReadOnly') }}
          value={category}
          onChange={setCategory}
        />
        <Wizard category={category} key={category} collectors={list.items} />
      </section>
      <section className="sv-card">
        <h2>{tr('supervisor.sourceHealth')}</h2>
        <div className="sv-row">
          <Search label={tr('supervisor.searchSources')} value={q} onChange={search} />
          <select aria-label={tr('supervisor.sourceStatus')} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{tr('supervisor.allStatuses')}</option>
            {['active', 'observe', 'degraded', 'quarantined', 'paused'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
        <div className="sv-table">
          <table>
            <thead>
              <tr>
                <th>{tr('supervisor.source')}</th>
                <th>{tr('supervisor.frequency')}</th>
                <th>{tr('supervisor.status')}</th>
                <th>{tr('supervisor.14DayHitRate')}</th>
                <th>{tr('supervisor.operation')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <Collector key={c.source_id} c={c} />
              ))}
            </tbody>
          </table>
        </div>
        <LoadMoreBar page={list} />
        <Empty error={list.error} empty={!items.length} loading={!list.data} />
      </section>
    </>
  )
}
function Wizard({ category, collectors }: { category: string; collectors: RadarCollector[] }) {
  useLiveLocale()

  const { base, project, busy, run } = usePlane()
  const [pid, setPid] = useState(project?.project_id ?? ''),
    [id, setId] = useState(''),
    [interval, setIntervalMinutes] = useState(60),
    [target, setTarget] = useState(''),
    [rubric, setRubric] = useState('')
  const [adapter, setAdapter] = useState(
    category === 'github' ? 'github_rest_etag' : category === 'social' ? 'youtube_rss_api' : 'scrapling_http',
  )
  const [preview, setPreview] = useState<{ key: string; result: CollectorPreview }>()
  const body = {
    project_id: pid || undefined,
    config: {
      id,
      category,
      adapter,
      target: target.trim(),
      schedule: { interval_minutes: interval },
      rubric,
    },
  }
  const url = base + '/radar/collectors',
    key = JSON.stringify(body)
  const sample = preview?.key === key ? preview.result : undefined
  const missing = !id.trim() || !target.trim()
  const duplicate = collectors.some((c) => c.source_id === id)
  function probe() {
    const urlOnly = adapter === 'social_media_cli' || category === 'competitor'
    if (urlOnly || target.includes('://')) {
      let parsed: URL
      try {
        parsed = new URL(target)
      } catch {
        throw Error(tr('supervisor.enterAPublicURL'))
      }
      if (
        !/^https?:$/.test(parsed.protocol) ||
        parsed.username ||
        parsed.password ||
        !/^https?:\/\//.test(target.trim())
      )
        throw Error(tr('supervisor.publicURLsWithoutCredentialsOnly'))
    }
    return post<CollectorPreview>(url + '/preview', body)
  }
  return (
    <div className="sv-grid sv-wide">
      <form
        className="sv-stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (missing) return
          run(async () => {
            setPreview(undefined)
            const result = await probe().catch((error) => {
              if (error instanceof RequestError && error.code)
                throw Error(meta(tr('supervisor.testFetchFailed'), error.message, error.code))
              throw error
            })
            const status = result.http_status
            if (result.ok === false || (status != null && status >= 400)) {
              const reason =
                text(result.error) ||
                text(result.reason) ||
                text(result.message) ||
                text(result.detail) ||
                text(result.error_kind)
              throw Error(
                meta(
                  tr('supervisor.testFetchFailed'),
                  status != null && `HTTP ${status}`,
                  reason || (status == null && tr('supervisor.noErrorDetails')),
                ),
              )
            }
            if (!result.sanitized || !Array.isArray(result.sample_items)) throw Error(tr('supervisor.noSanitizedSample'))
            setPreview({ key, result })
            return ''
          })
        }}
      >
        {project ? (
          <strong>{tr('supervisor.project2')}{project.zennotes_slug}</strong>
        ) : (
          <ProjectSelect value={pid} onChange={setPid} />
        )}
        <div className="sv-row">
          <label>
            source_id
            <input
              required
              pattern="[a-z0-9][a-z0-9_\-]{1,62}"
              value={id}
              onChange={(e) => setId(e.target.value)}
            />
          </label>
          <label>
            {tr('supervisor.intervalMinutes')}
            <input
              required
              type="number"
              min={15}
              max={10080}
              value={interval}
              onChange={(e) => setIntervalMinutes(+e.target.value)}
            />
          </label>
        </div>
        {category === 'social' && (
          <>
            <label>
              {tr('supervisor.readOnlyAdapter')}
              <select aria-label={tr('supervisor.readOnlyAdapter')} value={adapter} onChange={(e) => setAdapter(e.target.value)}>
                <option value="youtube_rss_api">YouTube</option>
                <option value="social_media_cli">{tr('supervisor.publicSocialMedia')}</option>
              </select>
            </label>
            <small>{renewal}</small>
          </>
        )}
        <label>
          {category === 'github'
            ? 'owner/repo'
            : adapter === 'youtube_rss_api'
              ? tr('supervisor.youtubeChannelID')
              : tr('supervisor.publicURL')}
          <input required value={target} onChange={(e) => setTarget(e.target.value)} />
        </label>
        <label>
          {tr('supervisor.filterCriteria')}
          <textarea value={rubric} onChange={(e) => setRubric(e.target.value)} />
        </label>
        <div className="sv-row">
          <button disabled={busy || missing}>{tr('supervisor.testPreview')}</button>
          {missing && <small>{tr('supervisor.enterSourceIdAndTargetThenTest')}</small>}
          <button
            type="button"
            disabled={busy || !sample || duplicate}
            className="sv-primary"
            onClick={() =>
              run(async () => {
                await post(url, body)
                setPreview(undefined)
                return tr('supervisor.sourceCreatedObserve')
              })
            }
          >
            {tr('supervisor.createSource')}
          </button>
          {duplicate && <small>{tr('supervisor.sourceAlreadyExists')}</small>}
        </div>
      </form>
      <aside className="sv-preview" aria-label={tr('supervisor.sanitizedPreview')}>
        <h3>{tr('supervisor.sanitizedPreview')}</h3>
        {sample ? (
          <>
            <p role="status">
              {meta(
                tr('supervisor.testComplete'),
                sample.http_status != null && `HTTP ${sample.http_status}`,
                tr('supervisor.0Items2', {0: sample.item_count}),
                tr('supervisor.deduplicated0', {0: sample.dedup_count}),
              )}
            </p>
            {sample.sample_items.map((item, index) => (
              <pre key={item.dedup_key + index}>{meta(item.title, item.summary)}</pre>
            ))}
          </>
        ) : (
          <small>{tr('supervisor.onlyFetchWhenTesting')}</small>
        )}
      </aside>
    </div>
  )
}
function Collector({ c }: { c: RadarCollector }) {
  useLiveLocale()

  const { base, data, run, busy } = usePlane()
  const [open, setOpen] = useState(false)
  const path = `/radar/collectors/${enc(c.source_id)}`
  const cleanup = useCleanup()
  const fixtures = useItems<{ name: string; content: string }>(open ? path + '/fixtures' : '')
  const stopped = ['paused', 'quarantined'].includes(c.status)
  function act(action: string, body = {}) {
    run(async () => {
      const result = await post<{ status?: string; error_kind?: string }>(base + path + '/' + action, body)
      return `${c.source_id} · ${result.error_kind || result.status || tr('supervisor.requestSubmitted')}`
    })
  }
  return (
    <tr>
      <td>
        <div className="inline-flex items-center gap-1">
          <span>{c.source_id}</span>
          <CopyButton value={c.source_id} label="source_id" />
        </div>
        <small>{meta(c.category, c.target_project && projectName(data, c.target_project))}</small>
      </td>
      <td>{c.interval_minutes} min</td>
      <td>
        {c.status === 'observe' ? `observe (${c.observe_passes}/3)` : c.status}
        <small>{c.last_error_kind}</small>
      </td>
      <td>{c.precision_14d == null ? tr('supervisor.collectingSamples10') : `${(c.precision_14d * 100).toFixed(1)}%`}</td>
      <td>
        <div className="sv-row">
          {!stopped && (
            <button disabled={busy} onClick={() => act('run')}>
              {tr('supervisor.fetchNow')}
            </button>
          )}
          <button disabled={busy} onClick={() => act('status', { status: stopped ? 'observe' : 'paused' })}>
            {stopped ? tr('supervisor.resumeObservation') : tr('supervisor.pause')}
          </button>
          <button onClick={() => setOpen(true)}>{tr('supervisor.sanitizedSnapshot')}</button>
          {['degraded', 'quarantined'].includes(c.status) && (
            <button disabled={busy} onClick={() => act('repair')}>
              {tr('supervisor.startRepair')}
            </button>
          )}
          {c.has_backup && (
            <button disabled={busy} onClick={() => act('status', { status: 'observe', rollback: true })}>
              {tr('supervisor.rollBack')}
            </button>
          )}
          {c.category === 'social' && (
            <details>
              <summary>{tr('supervisor.renewalGuide')}</summary>
              {renewal}
            </details>
          )}
          <button
            disabled={busy}
            onClick={() =>
              cleanup.open({
                title: tr('supervisor.deleteSource'),
                scope: c.source_id + (" "+tr('supervisor.registrationConfigurationAndCache')+""),
                note: tr('supervisor.doesNotAffectMaxaInboxOrMaxa'),
                path,
                collector: true,
              })
            }
          >
            {tr('supervisor.deleteSource')}
          </button>
          {cleanup.dialog}
          {open && (
            <Modal title={tr('supervisor.sanitizedSnapshot')} close={() => setOpen(false)}>
              <Empty empty={!fixtures.items.length} error={fixtures.error} loading={!fixtures.data} />
              {fixtures.items
                .filter((f) => f.name.endsWith('.sanitized'))
                .map((f) => (
                  <pre key={f.name}>
                    {f.name}
                    {'\n'}
                    {f.content}
                  </pre>
                ))}
            </Modal>
          )}
        </div>
      </td>
    </tr>
  )
}
