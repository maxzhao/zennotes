import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { MeetingIcon } from '../sessions/SessionIndicator'
import { AskForm } from '../sessions/AskForm'
import { askKey, settleAsk, useSettled } from '../sessions/summary'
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
import {
  extractPipelineSlug,
  openNoticeTarget,
  openSessionInWorkspace,
  resolveApprovalSessionKey,
  resolveWorkspaceDestination,
} from './notice-target'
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
  cas_writeback: '文档状态回写',
  before_sha256: '修改前校验值 (SHA256)',
  after_sha256: '修改后校验值 (SHA256)',
  pinned_sha256: '基线版本校验值 (SHA256)',
  previous_status: '原状态',
  updated: '是否已更新',
  strikes: '连续失败次数',
  exit_code: '退出码',
  current_node: '当前阶段',
  slug: '工作流标识',
  pipeline_slug: '工作流标识',
  pipeline_ref: '工作流引用',
  blocked_reason: '阻塞原因代码',
  last_external_wait: '暂停前外部等待',
  expected_by: '最晚截止时间',
  next_check_at: '下次复查时间',
  trigger_label: '触发来源',
  last_run_id: '最近运行 ID',
  save_id: '会话存档 ID',
  session_key: '会话键',
  thread_key: '关联会话键',
  mandate_id: '工单 ID',
  request_id: '审批 ID',
  decision_audit_id: '决策审计 ID',
  source_id: '采集源 ID',
  domain_changed: '域名是否变更',
  parser_modified: '解析脚本是否修改',
  tampered_files: '已恢复的受保护文件',
  error_kind: '错误类别',
  diff_summary: '变更差异摘要',
  proposal_id: '提案 ID',
  target_path: '目标文件',
  target_kind: '对象类型',
  target_id: '对象标识',
  base_revision: '基线版本',
  rationale: '提案理由',
  submitted_by: '提交方',
  payload: '配置内容',
  capsules: '关键参数',
}

const BLOCKED_REASON_LABELS: Record<string, string> = {
  node_runtime_3_strike: '连续 3 次执行失败',
  node_no_progress_spin: '连续 3 轮无实质进展',
  external_wait_timeout: '等待外部结果已超截止期',
  IMMUTABLE_HISTORY_MODIFIED: '触发已完成记录防篡改保护',
  total_hops_exceeded: '总流转次数达安全上限',
  node_hops_exceeded: '阶段流转次数达安全上限',
  hop_count: '自动唤醒次数达安全上限',
}

function blockedReasonLabel(raw: unknown): string {
  const value = text(raw)
  if (!value) return ''
  const code = value.split(':', 1)[0]?.trim() ?? value
  return Object.hasOwn(BLOCKED_REASON_LABELS, code) ? BLOCKED_REASON_LABELS[code] : value
}

function ConfigChangePreview({ prompt }: { prompt: ApprovalCard['prompt'] }) {
  const diff = prompt.diff_summary
  if (!diff || typeof diff !== 'object' || Array.isArray(diff)) return null
  const rec = diff as Record<string, unknown>
  const before =
    rec.before && typeof rec.before === 'object' && !Array.isArray(rec.before)
      ? (rec.before as Record<string, unknown>)
      : null
  const after =
    rec.after && typeof rec.after === 'object' && !Array.isArray(rec.after)
      ? (rec.after as Record<string, unknown>)
      : null
  if (!before && !after) return null
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
  const changed = keys.filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]))
  if (!changed.length) return null
  return (
    <div className="sv-preview space-y-1.5 rounded-md border border-paper-400 bg-paper-100 p-3 text-xs">
      <strong className="block">配置变更预览（{changed.length} 项）</strong>
      {changed.slice(0, 8).map((k) => (
        <div key={k} className="space-y-0.5 font-mono">
          <div className="text-ink-600">{k}</div>
          {before && k in before && (
            <div className="break-all text-danger">− {JSON.stringify(before[k])}</div>
          )}
          {after && k in after && (
            <div className="break-all text-accent">+ {JSON.stringify(after[k])}</div>
          )}
        </div>
      ))}
      {changed.length > 8 && <small>其余 {changed.length - 8} 项见下方技术细节</small>}
    </div>
  )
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
      add(tr('nav.pipelines'), p.pipeline_title || p.slug || p.pipeline_slug || p.pipeline_ref)
      add(tr('supervisor.node'), [p.current_node, p.node_title].filter(Boolean).join(' '))
      add('触发', p.trigger_label)
      add(tr('supervisor.reason'), blockedReasonLabel(p.blocked_reason || p.reason))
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
    const rawLabel = text(choice?.label) || text(choice?.text)
    return id ? [{ id, label: rawLabel || id, explicit: !!rawLabel }] : []
  })
  // Rollback is the only non-promoting choice on newer upgrade cards.
  const negative =
    (c.kind === 'radar_upgrade' ? choices.find((x) => x.id === 'rollback') : undefined) ??
    choices.find((x) => ['reject', 'decline', 'cancel', 'deny', 'rollback'].includes(x.id))
  const positive = choices.filter((x) => !['reject', 'decline', 'cancel', 'deny', 'rollback'].includes(x.id))
  const ask = c.kind === 'ask'
  const isPipeline = c.kind === 'pipeline_blocked'
  const pipelineSlug = isPipeline ? extractPipelineSlug(prompt) : ''
  const linkedSessionKey = resolveApprovalSessionKey(c, data)
  const linkedMessageId =
    text(prompt.message_id) ||
    text(prompt.source_message_id) ||
    text(prompt.turn_message_id) ||
    undefined
  const { sameWorkspace, crossWorkspaceDestination } = resolveWorkspaceDestination(
    c.project_id,
    data,
    project,
  )
  const handleOpenSession = () => {
    if (!linkedSessionKey) return
    openSessionInWorkspace({
      sessionKey: linkedSessionKey,
      projectId: c.project_id,
      messageId: linkedMessageId,
      requestId: c.request_id,
      data,
      currentProject: project,
      onBeforeNavigate: onOpenSession,
    })
  }
  const handleOpenPipeline = () => {
    openNoticeTarget(
      {
        kind: 'pipeline',
        ref: c.project_id ?? '',
        ...(pipelineSlug ? { query: { slug: pipelineSlug } } : {}),
      },
      { projectId: c.project_id, data, currentProject: project, onBeforeNavigate: onOpenSession },
    )
  }
  const rawLastExternalWait =
    prompt.last_external_wait ??
    (prompt.details && typeof prompt.details === 'object'
      ? (prompt.details as Record<string, unknown>).last_external_wait
      : undefined)
  const lastExternalWait =
    rawLastExternalWait && typeof rawLastExternalWait === 'object' && !Array.isArray(rawLastExternalWait)
      ? (rawLastExternalWait as Record<string, unknown>)
      : null
  const showNegativeButton =
    c.kind === 'takeover' ? !!negative : !choices.length || !!negative
  const hasSpecificNegativeLabel =
    !!negative?.explicit &&
    !['拒绝', 'reject', 'decline', 'deny'].includes(negative.label.trim().toLowerCase())
  const negativeButtonLabel =
    isPipeline
      ? negative?.explicit && !['取消', '取消工单'].includes(negative.label)
        ? negative.label
        : '暂不重试'
      : hasSpecificNegativeLabel
        ? negative!.label
        : tr('supervisor.rejectWithReason')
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
      </div>
      <h2>{(prompt.meeting_type || mandate?.meeting_type) && <MeetingIcon type={prompt.meeting_type || mandate?.meeting_type} />}{title(c)}</h2>
      {(review || isPipeline || linkedSessionKey) && (
        <div className="sv-row flex-wrap gap-1.5">
          {review && <button onClick={review}>{tr('supervisor.reviewDetails')}</button>}
          {isPipeline && (
            <button type="button" data-open-approval-pipeline="" onClick={handleOpenPipeline}>
              定位流水线
            </button>
          )}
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
              {isPipeline ? '打开报错会话' : tr('supervisor.openSession')}
            </button>
          )}
        </div>
      )}
      {summary && summary !== title(c) && <p className="sv-brief">{summary}</p>}
      {c.kind === 'config_change' && prompt.rationale && prompt.rationale !== summary && (
        <p className="sv-brief">{tr('supervisor.proposalReason')}{prompt.rationale}</p>
      )}
      <Pills card={c} meetingType={prompt.meeting_type || mandate?.meeting_type} count={verdicts.length} />
      {isPipeline && lastExternalWait && (
        <div
          role="note"
          className="space-y-1 rounded-md border border-paper-400 bg-paper-100 p-3 text-xs text-ink-800"
        >
          <strong className="block text-ink-900">暂停前正在等待的外部事项（进度完好）</strong>
          {text(lastExternalWait.reason) && <p className="whitespace-pre-wrap">{text(lastExternalWait.reason)}</p>}
          <div className="flex flex-wrap gap-3 text-ink-600">
            {text(lastExternalWait.expected_by) && <span>截止时间：{text(lastExternalWait.expected_by)}</span>}
            {text(lastExternalWait.next_check_at) && <span>原定复查：{text(lastExternalWait.next_check_at)}</span>}
          </div>
        </div>
      )}
      {c.kind === 'risk_gate' && (
        <p className="sv-risk">{tr('supervisor.externalEffectsMayBeIrreversibleVerifyThe')}</p>
      )}
      {c.kind === 'memory_write' && (
        <div className="sv-preview">
          <MemoryChangePreview prompt={prompt} />
        </div>
      )}
      {c.kind === 'radar_upgrade' && (
        <div className="sv-preview">
          <UpgradePreview prompt={prompt} />
        </div>
      )}
      {c.kind === 'config_change' && <ConfigChangePreview prompt={prompt} />}
      {c.kind === 'meeting_verdict' && text(prompt.minutes_path) && (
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
      {c.status === 'settled' || resolved || settled ? (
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
                {showNegativeButton && (
                  <button
                    disabled={busy}
                    className="sv-warn"
                    onClick={() => {
                      if (negative?.id === 'cancel') settle('cancel', note)
                      else reject(true)
                    }}
                  >
                    {negativeButtonLabel}
                  </button>
                )}
                {(choices.length ? positive : [{ id: 'approve', label: '', explicit: false }]).map((x) => (
                  <button
                    disabled={busy}
                    className="sv-primary"
                    key={x.id}
                    onClick={() => settle(x.id, note)}
                  >
                    {x.explicit
                      ? x.label
                      : x.id === 'approve'
                        ? c.kind === 'config_change'
                          ? tr('supervisor.approveAndApply')
                          : tr('supervisor.approveAndResumeNow')
                        : x.id}
                  </button>
                ))}
              </div>
              {isPipeline && (
                <small>
                  继续重试：清零本阶段失败计数并重新运行；{negativeButtonLabel}：仅结束本次后台唤醒，不影响工作流已有进度。
                </small>
              )}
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
            <Modal title={negativeButtonLabel} close={() => reject(false)}>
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
                {hasSpecificNegativeLabel ? `确认${negative!.label}` : tr('supervisor.confirmRejection')}
              </button>
            </Modal>
          )}
        </>
      )}
      {!review && (
        <details className="sv-technical">
          <summary>{tr('supervisor.technicalDetails')}{Object.keys(details).length} {tr('supervisor.items')}</summary>
          <div className="sv-row mb-2 flex-wrap gap-1">
            <CopyButton value={c.request_id} label="request_id" text="request_id" />
            <CopyButton value={c.mandate_id} label="mandate_id" text="mandate_id" />
            <CopyButton value={linkedSessionKey} label="session_key" text="session_key" />
          </div>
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
