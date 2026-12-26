import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { MeetingIcon } from '../sessions/SessionIndicator'
import { AskForm } from '../sessions/AskForm'
import { openChatSessionAt, stashPendingSessionJump } from '../sessions/navigation'
import { isGlobalApprovalProjectId } from '../sessions/scope'
import { askKey, settleAsk, useSettled } from '../sessions/summary'
import { navigateWorkspace, webWorkspace } from '../../lib/web-workspace'
import type { AskQuestion } from '@zennotes/bridge-contract/web-chat'
import { usePages, LoadMoreBar, useHistoryFilters } from './LoadMoreBar'
import { useCleanup } from './ConfirmCleanupDialog'
import { useState } from 'react'
import type { ApprovalCard, ApprovalSettlement } from '@zennotes/bridge-contract/supervisor'
import {
  Choices,
  display,
  Empty,
  matches,
  meta,
  Modal,
  projectLabel,
  projectName,
  projectSearchTerms,
  relativeTime,
  ProjectSelect,
  text,
  usePlane,
  useResource,
  when,
} from './controls'
import { enc, post } from './feed'
import { MinutesLink } from '../Meetings'
import { CopyButton } from '../CopyButton'
import { MemoryChangePreview } from './MemoryPanel'
import { UpgradePreview } from './RadarPanel'
import { StepTrack } from './Governance'
export const kinds = {
  get risk_gate() { return tr('supervisor.highRiskGate') },
  get radar_upgrade() { return tr('supervisor.crawlerRepair') },
  get memory_write() { return tr('supervisor.memoryWrite') },
  get pipeline_blocked() { return tr('supervisor.pipelineCheckpoint') },
  get takeover() { return tr('supervisor.manualTakeover') },
  get ask() { return tr('supervisor.assistantQuestion') },
  get meeting_verdict() { return tr('supervisor.meetingDecision') },
  get config_change() { return tr('supervisor.configurationProposal') },
}
export function title(c: ApprovalCard) {
  return display(text(c.prompt.title) || text(c.prompt.question) || text(c.prompt.message) || kinds[c.kind])
}
export function Approvals() {
  useLiveLocale()

  const { project, filter, id, data } = usePlane()
  const [status, setStatus] = useState('pending'),
    [kind, setKind] = useState(id === 'memory_write' ? id : ''),
    [selected, setSelected] = useState(id)
  const history = useHistoryFilters(tr('supervisor.searchProcessedApprovals'))
  const cleanup = useCleanup()
  const [age, setAge] = useState('7')
  const settled = useSettled()
  const result = usePages<ApprovalCard>(
    '/approvals',
    {
      project_id: project?.project_id,
      status,
      kind,
      ...(status === 'settled' ? history.params : {}),
    },
    false,
    status === 'settled' ? settled : undefined,
  )
  const cards = result.items.filter(
    (c) =>
      c.status === status &&
      (status !== 'pending' || !settled.has(askKey(c.request_id))) &&
      Object.hasOwn(kinds, c.kind) &&
      (!project || c.project_id === project.project_id) &&
      (!kind || kind === c.kind) &&
      matches(
        status === 'settled' ? '' : filter,
        title(c),
        ...projectSearchTerms(data, c.project_id),
        kinds[c.kind],
        c.prompt.summary,
      ),
  )
  const card = cards.find((c) => c.request_id === selected) ?? cards[0]
  return (
    <>
      <div className="sv-row">
        <h1 className="sv-grow">{project ? tr('supervisor.pendingForProject') : tr('supervisor.myApprovals')}</h1>
        <Choices labels={{ pending: tr('supervisor.pending'), settled: tr('supervisor.processed') }} value={status} onChange={setStatus} />
      </div>
      <Choices labels={{ '': tr('sessions.all'), ...kinds }} value={kind} onChange={setKind} />
      {cleanup.dialog}
      {status === 'pending' ? (
        <div className="sv-row">
          {(['pending', 'all'] as const).map((scope) => {
            const label = scope === 'pending' ? tr('supervisor.clearPending') : tr('supervisor.clearAllApprovals')
            return (
              <button key={scope} onClick={() => cleanup.open({
                title: label,
                scope: meta(
                  project ? projectLabel(project) : tr('sessions.allProjects'),
                  scope === 'pending' ? tr('supervisor.allPendingApprovals') : tr('supervisor.allPendingAndProcessedApprovals'),
                  tr('supervisor.ignoresListFilters'),
                ),
                path: '/approvals/cleanup',
                body: { status_scope: scope, project_id: project?.project_id },
              })}>
                {label}
              </button>
            )
          })}
        </div>
      ) : (
        <div className="sv-row">
          {history.controls}
          <select aria-label={tr('supervisor.approvalCleanupScope')} value={age} onChange={(e) => setAge(e.target.value)}>
            <option value="7">{tr('supervisor.olderThan7Days')}</option>
            <option value="">{tr('supervisor.allProcessed')}</option>
          </select>
          <button
            onClick={() =>
              cleanup.open({
                title: tr('supervisor.clearProcessedRecords'),
                scope: meta(
                  project ? projectLabel(project) : tr('sessions.allProjects'),
                  age ? tr('supervisor.allProcessedApprovalsOver7DaysOld') : tr('supervisor.allProcessedApprovals'),
                  tr('supervisor.ignoresListFilters'),
                ),
                path: '/approvals/cleanup',
                body: { status_scope: 'settled', project_id: project?.project_id, older_than_days: age ? 7 : undefined },
              })
            }
          >
            {tr('supervisor.clearProcessedRecords')}
          </button>
        </div>
      )}
      <div className="sv-grid sv-master sv-approvals">
        <div className="sv-stack">
          <Empty error={result.error} loading={!result.data} empty={!cards.length} />
          {cards.map((c) => (
            <div key={c.request_id}>
              <button className="sv-list" aria-pressed={c === card} onClick={() => setSelected(c.request_id)}>
                <small>{meta(projectName(data, c.project_id), kinds[c.kind])}</small>
                <strong>{c.prompt?.meeting_type && <MeetingIcon type={c.prompt.meeting_type} />}{title(c)}</strong>
                <small>{when(c.created_at)}</small>
              </button>
              <div className="sv-row mt-0.5 justify-end gap-1">
                <CopyButton value={c.request_id} label="request_id" text="ID" />
                {c.status === 'settled' && (
                  <button
                    onClick={() =>
                      cleanup.open({
                        title: tr('supervisor.deleteRecord'),
                        scope: meta(title(c), when(c.created_at)),
                        path: '/approvals/' + enc(c.request_id),
                      })
                    }
                  >
                    {tr('supervisor.deleteRecord')}
                  </button>
                )}
              </div>
            </div>
          ))}
          <LoadMoreBar page={result} />
        </div>
        {card && <Detail key={card.request_id} card={card} />}
      </div>
    </>
  )
}
const fields: Record<string, string> = {
  get confidence() { return tr('supervisor.confidence') },
  get probability() { return tr('supervisor.probability') },
  get score() { return tr('supervisor.score') },
  get reason() { return tr('supervisor.reason') },
  get context() { return tr('sessions.context') },
  get scope() { return tr('sessions.scope') },
  get diff() { return tr('supervisor.change') },
  get raw_excerpt() { return tr('supervisor.excerpt') },
  get channel() { return tr('supervisor.channel') },
  get source() { return tr('supervisor.source') },
  get risk() { return tr('supervisor.risk') },
  get risk_tier() { return tr('supervisor.riskLevel') },
  get action() { return tr('supervisor.operation') },
  get text() { return tr('sessions.reply') },
  get choice_id() { return tr('supervisor.handling') },
  get values() { return tr('supervisor.options') },
  get project_id() { return tr('nav.projects2') },
  get target_project() { return tr('supervisor.targetProject') },
  get candidates() { return tr('supervisor.candidateProject') },
  get actor_id() { return tr('supervisor.handler') },
}
function Fields({ value }: { value: unknown }) {
  useLiveLocale()

  const { data } = usePlane()
  if (Array.isArray(value))
    return (
      <ul>
        {value.map((item, i) => (
          <li key={i}>
            <Fields value={item} />
          </li>
        ))}
      </ul>
    )
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(
      ([, v]) => v != null && v !== '' && (!Array.isArray(v) || v.length),
    )
    return entries.length ? (
      <dl className="sv-fields">
        {entries.map(([key, v]) => (
          <div key={key}>
            <dt>{Object.hasOwn(fields, key) ? fields[key] : key.replaceAll('_', ' ')}</dt>
            <dd>
              <Fields value={v} />
            </dd>
          </div>
        ))}
      </dl>
    ) : null
  }
  if (typeof value === 'number' && value > 0 && value < 1) return `${Math.round(value * 100)}%`
  if (typeof value === 'boolean') return value ? tr('supervisor.yes') : tr('supervisor.no')
  if (typeof value === 'string') {
    if (data.fleet.some((p) => p.project_id === value)) return projectName(data, value)
    return display(value)
  }
  return value == null ? null : String(value)
}
const actions: Record<string, string> = {
  get create() { return tr('sessions.new') },
  get update() { return tr('supervisor.edit') },
  get toggle() { return tr('supervisor.enableOrDisable') },
  get delete() { return tr('supervisor.delete') },
  get upsert() { return tr('supervisor.createOrEdit') },
  get update_meta() { return tr('supervisor.editRouting') },
  get deep_research() { return tr('supervisor.deepResearch') },
}
function Pills({ card, meetingType, count }: { card: ApprovalCard; meetingType?: string; count: number }) {
  useLiveLocale()

  const p = card.prompt
  const pills: string[] = []
  function add(label: string, value: unknown) {
    if (label && (text(value) || typeof value === 'number')) pills.push(`${label}：${value}`)
  }
  switch (card.kind) {
    case 'config_change': {
      const action = text(p.action).split('.').pop() || ''
      add(tr('supervisor.action'), Object.hasOwn(actions, action) ? actions[action] : action)
      add(tr('supervisor.object'), [p.target_kind, p.target_id].filter(Boolean).join('/'))
      if (p.payload?.purge_leads === true) add(tr('supervisor.clearHistoricalLeads'), tr('supervisor.yes'))
      if (Array.isArray(p.capsules)) for (const item of p.capsules) add(text(item?.label), item?.value)
      break
    }
    case 'pipeline_blocked':
      add(tr('nav.pipelines'), p.slug || p.pipeline_slug || p.pipeline_ref)
      add(tr('supervisor.node'), p.current_node)
      add(tr('supervisor.reason'), p.blocked_reason || p.reason)
      break
    case 'meeting_verdict':
      add(tr('sessions.meeting'), meetingType)
      add(tr('supervisor.validOptions'), count)
      break
    default:
      add(tr('supervisor.operation'), p.action || p.operation || p.tool)
      add(tr('supervisor.target'), p.target || p.target_project)
      add(tr('supervisor.riskLevel'), p.risk_tier || p.risk_level || p.risk)
  }
  return pills.length ? (
    <div className="sv-row">
      {[...new Set(pills)].slice(0, 4).map((item) => (
        <span key={item} className="sv-pill" title={item}>
          {item}
        </span>
      ))}
    </div>
  ) : null
}
export function Detail({
  card: c,
  review,
  onOpenSession,
}: {
  card: ApprovalCard
  review?: () => void
  onOpenSession?: () => void
}) {
  useLiveLocale()

  const { base, data, project, run, busy } = usePlane()
  const [pid, setPid] = useState('')
  const inbox =
    c.kind === 'ask' &&
    !c.mandate_id &&
    !c.prompt.mode &&
    !/^(worker|local)_ask:/.test(c.request_id) &&
    !(Array.isArray(c.prompt.choices) && c.prompt.choices.length)
  const [note, setNote] = useState(''),
    [reason, setReason] = useState(''),
    [rejecting, reject] = useState(false)
  const prompt = c.prompt
  const meeting = c.kind === 'meeting_verdict'
  const mandate = meeting ? data.active_mandates.find((m) => m.id === c.mandate_id)?.value : undefined
  const settled = useSettled((ids) => ids.has(askKey(c.request_id)))
  const [resolved, setResolved] = useState(false)
  const [showRaw, setShowRaw] = useState(false)
  const verdicts = Array.isArray(prompt.verdicts)
    ? [...new Set(prompt.verdicts.filter((v) => typeof v === 'string' && v.trim()))]
    : []
  const choices = (Array.isArray(prompt.choices) ? prompt.choices.flat() : []).flatMap((choice) => {
    const id = text(choice?.id) || text(choice?.value) || text(choice)
    return id ? [{ id, label: text(choice?.label) || text(choice?.text) || id }] : []
  })
  // Rollback is the only non-promoting choice on newer upgrade cards.
  const negative =
    (c.kind === 'radar_upgrade' ? choices.find((x) => x.id === 'rollback') : undefined) ??
    choices.find((x) => ['reject', 'decline', 'cancel', 'deny', 'rollback'].includes(x.id))
  const positive = choices.filter((x) => !['reject', 'decline', 'cancel', 'deny', 'rollback'].includes(x.id))
  const ask = c.kind === 'ask'
  const compact =
    review &&
    !meeting &&
    !ask &&
    (!['risk_gate', 'memory_write', 'config_change', 'radar_upgrade'].includes(c.kind) ||
      JSON.stringify(prompt).length > 1600)
  const linkedSessionKey =
    text(prompt.session_key) || text(prompt.thread_key) || text(mandate?.thread_key)
  const linkedMessageId =
    text(prompt.message_id) ||
    text(prompt.source_message_id) ||
    text(prompt.turn_message_id) ||
    undefined
  const isGlobalCard = isGlobalApprovalProjectId(c.project_id)
  const targetProject = !isGlobalCard
    ? data.fleet.find((p) => p.project_id === c.project_id)
    : undefined
  const sameWorkspace =
    webWorkspace.mode === 'legacy'
      ? true
      : webWorkspace.scope === 'global'
        ? isGlobalCard
        : !isGlobalCard &&
          !!c.project_id &&
          (c.project_id === webWorkspace.projectId || c.project_id === project?.project_id)
  const crossWorkspaceDestination = sameWorkspace
    ? ''
    : isGlobalCard
      ? webWorkspace.globalURL
      : targetProject?.zennotes_slug
        ? `${webWorkspace.deploymentBase}/p/${encodeURIComponent(targetProject.zennotes_slug)}/`
        : ''
  const handleOpenSession = () => {
    if (!linkedSessionKey) return
    if (sameWorkspace) {
      onOpenSession?.()
      openChatSessionAt(linkedSessionKey, {
        messageId: linkedMessageId,
        requestId: c.request_id,
      })
      return
    }
    if (!crossWorkspaceDestination) return
    stashPendingSessionJump(crossWorkspaceDestination, {
      sessionKey: linkedSessionKey,
      messageId: linkedMessageId,
      requestId: c.request_id,
    })
    onOpenSession?.()
    void navigateWorkspace(crossWorkspaceDestination)
  }
  const summary = text(prompt.summary) || text(prompt.text) || text(prompt.body)
  const context = meeting
    ? {
        ...prompt,
        pipeline_ref: prompt.pipeline_ref ?? mandate?.pipeline_ref ?? mandate?.pipeline_slug,
        schedule: prompt.schedule ?? mandate?.schedule,
      }
    : prompt
  const details = Object.fromEntries(
    Object.entries(context).filter(
      ([k]) =>
        ![
          'title',
          'question',
          'message',
          'summary',
          'text',
          'choices',
          'phase_index',
          'phase_count',
        ].includes(k),
    ),
  )
  function settle(choice_id: string | null, value: string, values: string[] | null = null) {
    run(async () => {
      const result = await post<ApprovalSettlement>(`${base}/approvals/${enc(c.request_id)}/resolve`, {
        actor_id: 'zennotes-web',
        channel: 'web',
        choice_id,
        values,
        text: value.trim() || null,
      })
      reject(false)
      if (result.settled || result.already_settled) {
        setResolved(true)
        settleAsk(c.request_id)
      }
      if (result.already_settled) return tr('supervisor.handledBy0', {0: result.settled_by_channel ?? tr('supervisor.otherChannel')})
      if (!result.settled) throw Error(tr('supervisor.couldNotConfirmResult'))
      return tr('supervisor.processed')
    })
  }
  return (
    <article className="sv-card sv-decision">
      <div className="sv-row flex-wrap gap-1">
        <small className="sv-grow" title={when(c.created_at)}>
          {meta(kinds[c.kind], projectName(data, c.project_id), relativeTime(c.created_at))}
        </small>
        <CopyButton value={c.request_id} label="request_id" text="request_id" />
        <CopyButton value={c.mandate_id} label="mandate_id" text="mandate_id" />
        <CopyButton
          value={text(prompt.session_key) || text(prompt.thread_key) || text(mandate?.thread_key)}
          label="session_key"
          text="session_key"
        />
      </div>
      <h2>{(prompt.meeting_type || mandate?.meeting_type) && <MeetingIcon type={prompt.meeting_type || mandate?.meeting_type} />}{title(c)}</h2>
      {(review || linkedSessionKey) && (
        <div className="sv-row flex-wrap gap-1.5">
          {review && <button onClick={review}>{tr('supervisor.reviewDetails')}</button>}
          {linkedSessionKey && (
            <button
              type="button"
              data-open-approval-session=""
              disabled={!sameWorkspace && !crossWorkspaceDestination}
              title={
                !sameWorkspace && !crossWorkspaceDestination
                  ? tr('supervisor.openSessionUnavailable')
                  : tr('supervisor.openSessionHint')
              }
              onClick={handleOpenSession}
            >
              {tr('supervisor.openSession')}
            </button>
          )}
        </div>
      )}
      {summary && summary !== title(c) && <p className="sv-brief">{summary}</p>}
      {c.kind === 'config_change' && prompt.rationale && prompt.rationale !== summary && (
        <p className="sv-brief">{tr('supervisor.proposalReason')}{prompt.rationale}</p>
      )}
      <Pills card={c} meetingType={prompt.meeting_type || mandate?.meeting_type} count={verdicts.length} />
      {c.kind === 'risk_gate' && (
        <p className="sv-risk">{tr('supervisor.externalEffectsMayBeIrreversibleVerifyThe')}</p>
      )}
      {!compact && c.kind === 'memory_write' && (
        <div className="sv-preview">
          <MemoryChangePreview prompt={prompt} />
        </div>
      )}
      {!compact && c.kind === 'radar_upgrade' && (
        <div className="sv-preview">
          <UpgradePreview prompt={prompt} />
        </div>
      )}
      {!compact && c.kind === 'meeting_verdict' && text(prompt.minutes_path) && (
        <MinutesLink
          path={text(prompt.minutes_path)}
          owner={c.project_id === '__global__' ? undefined : data.fleet.find((x) => x.project_id === c.project_id)}
          thread={text(prompt.thread_key)}
        />
      )}
      {typeof prompt.phase_count === 'number' &&
        prompt.phase_count > 1 &&
        typeof prompt.phase_index === 'number' && (
          <StepTrack step={prompt.phase_index} total={prompt.phase_count} />
        )}
      {compact ? null : c.status === 'settled' || resolved || settled ? (
        <>
          <small>{tr('supervisor.processedReadOnly')} {when(c.settled_at)}</small>
          <Fields value={c.resolution} />
        </>
      ) : (
        <>
          {ask || meeting ? (
            <AskForm
              key={c.request_id}
              id={c.request_id}
              disabled={busy}
              question={{
                id: c.request_id,
                message: text(prompt.message) || text(prompt.question) || '',
                mode: prompt.mode === 'batch' ? 'batch' : choices.length ? 'choice' : 'input',
                choices: [choices.map(({ id, label }) => ({ value: id, label }))],
                questions: Array.isArray(prompt.questions) ? (prompt.questions as AskQuestion[]) : undefined,
              }}
              verdicts={meeting ? verdicts : undefined}
              onAnswer={(answer) => {
                if ('answers' in answer) settle(null, JSON.stringify(answer))
                else if ('selected' in answer) settle(answer.selected, answer.guidance || '')
                else settle(null, answer.text)
              }}
            />
          ) : (
            <>
              {!review && (
                <label>
                  {tr('sessions.additionalInstructionsOptional')}
                  <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} />
                </label>
              )}
              <div className="sv-row">
                {(!choices.length || negative) && (
                  <button disabled={busy} className="sv-warn" onClick={() => reject(true)}>
                    {tr('supervisor.rejectWithReason')}
                  </button>
                )}
                {(choices.length ? positive : [{ id: 'approve', label: '' }]).map((x) => (
                  <button
                    disabled={busy}
                    className="sv-primary"
                    key={x.id}
                    onClick={() => settle(x.id, note)}
                  >
                    {x.id === 'approve'
                      ? c.kind === 'config_change'
                        ? tr('supervisor.approveAndApply')
                        : tr('supervisor.approveAndResumeNow')
                      : x.label}
                  </button>
                ))}
              </div>
            </>
          )}
          {inbox && (
            <div className="sv-row">
              <ProjectSelect global={false} label={tr('supervisor.fileInProject')} value={pid} onChange={setPid} />
              <button
                disabled={busy || !data.fleet.some((p) => p.project_id === pid && p.available && p.enabled)}
                onClick={() => settle('reassign', '', [pid])}
              >
                {tr('supervisor.confirmFiling')}
              </button>
              <button disabled={busy} onClick={() => settle('dismiss', '')}>
                {tr('supervisor.ignoreClose')}
              </button>
            </div>
          )}
          {rejecting && (
            <Modal title={tr('supervisor.rejectWithReason')} close={() => reject(false)}>
              <label>
                {tr('supervisor.rejectionReason')}
                <textarea maxLength={4000} value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
              <button
                disabled={busy || !reason.trim()}
                onClick={() =>
                  settle(negative?.id ?? (c.kind === 'radar_upgrade' ? 'rollback' : 'reject'), reason)
                }
              >
                {tr('supervisor.confirmRejection')}
              </button>
            </Modal>
          )}
        </>
      )}
      {!review && (
        <details className="sv-technical">
          <summary>{tr('supervisor.technicalDetails')}{Object.keys(details).length} {tr('supervisor.items')}</summary>
          <Fields value={details} />
          <details onToggle={(event) => setShowRaw(event.currentTarget.open)}>
            <summary>{tr('supervisor.fullJSON')}</summary>
            {showRaw && <pre>{JSON.stringify(c, null, 2)}</pre>}
          </details>
        </details>
      )}
    </article>
  )
}
