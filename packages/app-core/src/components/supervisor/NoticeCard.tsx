import { useState, type ReactNode } from 'react'
import { t as tr } from '@shared/i18n'
import type { ApprovalCard, ApprovalSettlement, NotificationItem } from '@zennotes/bridge-contract/supervisor'
import { webWorkspace } from '../../lib/web-workspace'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { askKey, settleAsk, useSettled } from '../sessions/summary'
import { display, projectName, relativeTime, text, usePlane, when } from './controls'
import { enc, post } from './feed'
import {
  notificationToTarget,
  openNoticeTarget,
  openSessionInWorkspace,
  resolveApprovalSessionKey,
  resolveWorkspaceDestination,
} from './notice-target'

const APPROVAL_TYPE_META: Record<ApprovalCard['kind'], { label: string; colorVar: string }> = {
  risk_gate: { label: '高风险门禁', colorVar: '--z-yellow' },
  radar_upgrade: { label: '采集器修复', colorVar: '--z-yellow' },
  memory_write: { label: '记忆提案', colorVar: '--z-yellow' },
  pipeline_blocked: { label: '流水线阻塞', colorVar: '--z-yellow' },
  takeover: { label: '人工接管', colorVar: '--z-yellow' },
  ask: { label: '助手提问', colorVar: '--z-aqua' },
  meeting_verdict: { label: '会议裁决', colorVar: '--z-purple' },
  config_change: { label: '配置提案', colorVar: '--z-yellow' },
}

const NOTIFICATION_TYPE_META: Record<NotificationItem['kind'], { label: string; colorVar: string }> = {
  daily_report: { label: '昨日汇报', colorVar: '--z-green' },
  run_failed: { label: '定时任务异常', colorVar: '--z-yellow' },
  minutes: { label: '纪要归档', colorVar: '--z-aqua' },
  run_notice: { label: '后台通知', colorVar: '--z-blue' },
}

function NoticeIcon({ kind, colorVar }: { kind: string; colorVar: string }): JSX.Element {
  const style = { color: `rgb(var(${colorVar}))` }
  let path: ReactNode
  if (kind === 'daily_report') {
    path = <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />
  } else if (kind === 'ask') {
    path = <path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4V6Z" />
  } else if (kind === 'meeting_verdict' || kind === 'minutes') {
    path = <path d="M15 20v-1.6C15 14 3 14 3 18.4V20M11 8a3 3 0 1 0-6 0 3 3 0 0 0 6 0M16 5a3 3 0 0 1 0 6M18 14.5q3 .8 3 5" />
  } else if (kind === 'pipeline_blocked') {
    path = <path d="M5.5 8v8M8.5 5.5h4a6 6 0 0 1 6 6V16M8 5.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM8 18.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM21 18.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z" />
  } else if (kind === 'run_failed' || kind === 'risk_gate' || kind === 'radar_upgrade') {
    path = <path d="M12 3 22 20H2L12 3ZM12 10v3.5M12 16.5h.01" />
  } else if (kind === 'memory_write' || kind === 'config_change') {
    path = <path d="M4 7l8-4 8 4-8 4-8-4ZM4 12l8 4 8-4M4 17l8 4 8-4" />
  } else {
    path = <path d="M12 8v4M12 16h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
  }
  return (
    <svg
      aria-hidden="true"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
      style={style}
    >
      {path}
    </svg>
  )
}

function normalizeChoices(prompt: ApprovalCard['prompt']): { id: string; label: string }[] {
  const raw = Array.isArray(prompt.choices) ? prompt.choices.flat() : []
  return raw.flatMap((choice) => {
    if (choice && typeof choice === 'object') {
      const rec = choice as Record<string, unknown>
      const id = text(rec.id) || text(rec.value)
      return id ? [{ id, label: text(rec.label) || text(rec.text) || id }] : []
    }
    const id = text(choice)
    return id ? [{ id, label: id }] : []
  })
}

function verdictLabel(verdict: string): string {
  const upper = verdict.toUpperCase()
  if (upper === 'APPROVE' || upper === 'APPROVE_SPEC' || upper === 'PASS' || upper === 'OK') return '通过'
  if (upper === 'REVISE' || upper === 'REVISE_SPEC' || upper === 'CHANGES_REQUESTED') return '退回'
  if (upper === 'REJECT' || upper === 'REJECT_SPEC' || upper === 'DENY') return '驳回'
  return verdict
}

function isRejectVerdict(verdict: string): boolean {
  return /reject|revise|deny|cancel|rollback|退回|驳回|拒绝/i.test(verdict)
}

export function ApprovalNoticeCard({
  card,
  embedded = false,
  onReview,
  onOpenSession,
}: {
  card: ApprovalCard
  embedded?: boolean
  onReview?: () => void
  onOpenSession?: () => void
}): JSX.Element {
  useLiveLocale()
  const { base, data, project, run, busy } = usePlane()
  const settled = useSettled((ids) => ids.has(askKey(card.request_id)))
  const [resolved, setResolved] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const prompt = card.prompt
  const choices = normalizeChoices(prompt)
  const verdicts = Array.isArray(prompt.verdicts)
    ? [...new Set(prompt.verdicts.filter((v): v is string => typeof v === 'string' && v.trim().length > 0))]
    : []
  const isAsk = card.kind === 'ask'
  const isMeeting = card.kind === 'meeting_verdict'
  const isPipeline = card.kind === 'pipeline_blocked'
  const isBatchAsk = isAsk && prompt.mode === 'batch'
  const isDone = card.status === 'settled' || resolved || settled

  const [selectedChoice, setSelectedChoice] = useState(() => choices[0]?.id ?? '')
  const [inputReply, setInputReply] = useState('')

  const metaInfo = APPROVAL_TYPE_META[card.kind] ?? { label: card.kind, colorVar: '--z-yellow' }
  const ownerLabel = projectName(data, card.project_id)
  const cardTitle = display(text(prompt.title) || text(prompt.question) || text(prompt.message) || metaInfo.label)
  const cardBody = display(text(prompt.summary) || text(prompt.text) || text(prompt.body) || (isAsk ? text(prompt.message) || text(prompt.question) : '') || text(prompt.rationale))
  const linkedSessionKey = resolveApprovalSessionKey(card, data)
  const linkedMessageId =
    text(prompt.message_id) || text(prompt.source_message_id) || text(prompt.turn_message_id) || undefined
  const { sameWorkspace, crossWorkspaceDestination } = resolveWorkspaceDestination(card.project_id, data, project)

  const negativeChoice =
    (card.kind === 'radar_upgrade' ? choices.find((x) => x.id === 'rollback') : undefined) ??
    choices.find((x) => ['reject', 'decline', 'cancel', 'deny', 'rollback'].includes(x.id))
  const positiveChoices = choices.filter((x) => !['reject', 'decline', 'cancel', 'deny', 'rollback'].includes(x.id))

  const settle = (choice_id: string | null, value: string, values: string[] | null = null) => {
    run(async () => {
      const result = await post<ApprovalSettlement>(`${base}/approvals/${enc(card.request_id)}/resolve`, {
        actor_id: 'zennotes-web',
        channel: 'web',
        choice_id,
        values,
        text: value.trim() || null,
      })
      setRejecting(false)
      if (result.settled || result.already_settled) {
        setResolved(true)
        settleAsk(card.request_id)
      }
      if (result.already_settled) {
        return tr('supervisor.handledBy0', { 0: result.settled_by_channel ?? tr('supervisor.otherChannel') })
      }
      if (!result.settled) throw Error(tr('supervisor.couldNotConfirmResult'))
      return tr('supervisor.processed')
    })
  }

  const jumpToSession = () => {
    if (!linkedSessionKey) {
      onReview?.()
      return
    }
    openSessionInWorkspace({
      sessionKey: linkedSessionKey,
      projectId: card.project_id,
      messageId: linkedMessageId,
      requestId: card.request_id,
      data,
      currentProject: project,
      onBeforeNavigate: onOpenSession,
    })
  }

  let sourceLabel = '查看详情'
  let onSourceClick: () => void = () => onReview?.()
  if (isAsk) {
    sourceLabel = '前往会话填写'
    onSourceClick = jumpToSession
  } else if (isMeeting) {
    sourceLabel = '查看纪要'
    onSourceClick = () => {
      const minutesPath = text(prompt.minutes_path)
      if (minutesPath) {
        openNoticeTarget(
          { kind: 'minutes', ref: minutesPath },
          { projectId: card.project_id, data, currentProject: project, onBeforeNavigate: onOpenSession },
        )
      } else if (linkedSessionKey) {
        jumpToSession()
      } else {
        onReview?.()
      }
    }
  } else if (isPipeline) {
    sourceLabel = '定位流水线'
    onSourceClick = () =>
      openNoticeTarget(
        { kind: 'pipeline', ref: card.project_id ?? '' },
        { projectId: card.project_id, data, currentProject: project, onBeforeNavigate: onOpenSession },
      )
  } else if (card.kind === 'memory_write' || card.kind === 'radar_upgrade' || card.kind === 'config_change') {
    sourceLabel = '查看 Diff'
    onSourceClick = () => onReview?.()
  } else if (linkedSessionKey && (sameWorkspace || crossWorkspaceDestination)) {
    sourceLabel = '查看会话'
    onSourceClick = jumpToSession
  }

  const surfaceClass = embedded
    ? 'border-paper-300 bg-paper-50'
    : 'border-paper-300 bg-paper-100'

  return (
    <article
      data-notice-card=""
      data-message="pending"
      data-kind={card.kind}
      data-request-id={card.request_id}
      className={`flex flex-col gap-2 rounded-lg border p-3 text-ink-900 ${surfaceClass}`}
    >
      {/* Part 1: Meta header */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-1.5 font-medium text-ink-700">
          <NoticeIcon kind={card.kind} colorVar={metaInfo.colorVar} />
          <span className="truncate">
            {ownerLabel} · {metaInfo.label}
          </span>
        </div>
        <span className="shrink-0 tabular-nums text-ink-500" title={when(card.created_at)}>
          {relativeTime(card.created_at)}
        </span>
      </div>

      {/* Part 2: Title + concise clamped body / ask controls */}
      <div className="space-y-1.5">
        <h3 className="text-[13.5px] font-semibold leading-snug text-ink-900 line-clamp-2">{cardTitle}</h3>
        {isAsk && !isBatchAsk && choices.length > 0 ? (
          <div className="space-y-1.5">
            <div className="flex flex-wrap gap-1.5">
              {choices.map((opt) => {
                const active = selectedChoice === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    disabled={busy || isDone}
                    onClick={() => setSelectedChoice(opt.id)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'border-accent bg-accent text-paper-100'
                        : 'border-paper-400 bg-paper-200 text-ink-800 hover:bg-paper-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
            <p className="text-[11px] text-ink-500">也可以在会话中输入其他回复。</p>
          </div>
        ) : isAsk && !isBatchAsk ? (
          <div className="space-y-1.5">
            {cardBody && cardBody !== cardTitle && (
              <p className="line-clamp-2 text-[12.5px] leading-relaxed text-ink-700">{cardBody}</p>
            )}
            <input
              type="text"
              aria-label={cardTitle}
              placeholder="输入回复内容…"
              value={inputReply}
              disabled={busy || isDone}
              onChange={(e) => setInputReply(e.target.value)}
              className="w-full rounded-md border border-paper-400 bg-paper-100 px-2.5 py-1.5 text-xs text-ink-900 placeholder:text-ink-500 focus:border-accent focus:outline-none"
            />
          </div>
        ) : (
          cardBody &&
          cardBody !== cardTitle && (
            <p className="line-clamp-3 text-[12.5px] leading-relaxed text-ink-700">{cardBody}</p>
          )
        )}
      </div>

      {/* Inline reject reason drawer */}
      {rejecting && !isDone && (
        <div className="flex flex-col gap-1.5 rounded-md border border-paper-400 bg-paper-200/70 p-2">
          <input
            type="text"
            aria-label={tr('supervisor.rejectionReason')}
            placeholder="填写驳回原因…"
            maxLength={4000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded border border-paper-400 bg-paper-100 px-2 py-1 text-xs text-ink-900 placeholder:text-ink-500 focus:border-accent focus:outline-none"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => setRejecting(false)}
              className="rounded border border-paper-400 bg-paper-100 px-2 py-1 text-xs text-ink-700 hover:bg-paper-300"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy || !reason.trim()}
              onClick={() =>
                settle(negativeChoice?.id ?? (card.kind === 'radar_upgrade' ? 'rollback' : 'reject'), reason)
              }
              className="rounded bg-danger px-2 py-1 text-xs font-medium text-paper-100 disabled:opacity-50"
            >
              确认驳回
            </button>
          </div>
        </div>
      )}

      {/* Part 3: Always-visible action footer */}
      {isDone ? (
        <div
          role="status"
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-success"
          style={{ backgroundColor: 'rgb(var(--z-green) / 0.14)' }}
        >
          <span>✓</span>
          <span>已处理</span>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            data-notice-source=""
            onClick={onSourceClick}
            className="inline-flex min-w-0 items-center gap-1 truncate text-xs font-medium text-accent hover:underline"
          >
            <span className="truncate">{sourceLabel}</span>
            <span aria-hidden="true" className="shrink-0">↗</span>
          </button>
          <div className="flex shrink-0 items-center gap-1.5">
            {isAsk ? (
              isBatchAsk ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={jumpToSession}
                  className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-paper-100 hover:opacity-90 disabled:opacity-50"
                >
                  去填写
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy || (choices.length > 0 ? !selectedChoice : !inputReply.trim())}
                  onClick={() =>
                    choices.length > 0 ? settle(selectedChoice, '') : settle(null, inputReply)
                  }
                  className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-paper-100 hover:opacity-90 disabled:opacity-50"
                >
                  发送
                </button>
              )
            ) : isMeeting && verdicts.length > 0 ? (
              verdicts.slice(0, 2).map((v) => {
                const neg = isRejectVerdict(v)
                return (
                  <button
                    key={v}
                    type="button"
                    disabled={busy}
                    onClick={() => settle(v, '')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
                      neg
                        ? 'border border-paper-400 bg-paper-200 text-ink-800 hover:bg-paper-300'
                        : 'bg-accent text-paper-100 hover:opacity-90'
                    }`}
                  >
                    {verdictLabel(v)}
                  </button>
                )
              })
            ) : isPipeline ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => settle(negativeChoice?.id ?? 'cancel', '')}
                  className="rounded-md border border-paper-400 bg-paper-200 px-2.5 py-1 text-xs font-medium text-ink-800 hover:bg-paper-300 disabled:opacity-50"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => settle(positiveChoices[0]?.id ?? 'approve', '')}
                  className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-paper-100 hover:opacity-90 disabled:opacity-50"
                >
                  继续重试
                </button>
              </>
            ) : (
              <>
                {(!choices.length || negativeChoice) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setRejecting(true)}
                    className="rounded-md border border-paper-400 bg-paper-200 px-2.5 py-1 text-xs font-medium text-ink-800 hover:bg-paper-300 disabled:opacity-50"
                  >
                    驳回
                  </button>
                )}
                {(choices.length ? positiveChoices : [{ id: 'approve', label: '批准' }])
                  .slice(0, 1)
                  .map((x) => (
                    <button
                      key={x.id}
                      type="button"
                      disabled={busy}
                      onClick={() => settle(x.id, '')}
                      className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-paper-100 hover:opacity-90 disabled:opacity-50"
                    >
                      {x.id === 'approve' ? '批准' : x.label}
                    </button>
                  ))}
              </>
            )}
          </div>
        </div>
      )}
    </article>
  )
}

export function NotificationNoticeCard({
  item,
  embedded = false,
  onMarkedRead,
  onOpenTarget,
}: {
  item: NotificationItem
  embedded?: boolean
  onMarkedRead?: (id: string) => void
  onOpenTarget?: () => void
}): JSX.Element {
  useLiveLocale()
  const { base, data, project, run, busy } = usePlane()
  const [readDone, setReadDone] = useState(item.status === 'read')
  const metaInfo = NOTIFICATION_TYPE_META[item.kind] ?? { label: item.kind, colorVar: '--z-blue' }
  const ownerLabel = projectName(data, item.project_id)
  const retryMandateId = text(item.action_spec?.retry_mandate_id)
  const hostBase = `${webWorkspace.hostApiBase}/maxa/supervisor/v1`
  const target = notificationToTarget(item)

  const sourceLabel =
    item.kind === 'daily_report'
      ? '查看汇报'
      : item.kind === 'run_failed'
        ? '查看日志'
        : item.kind === 'minutes'
          ? '查看纪要'
          : '查看会话'

  const markRead = () => {
    run(async () => {
      await post(`${base}/notifications/${enc(item.notification_id)}/read`, {})
      setReadDone(true)
      onMarkedRead?.(item.notification_id)
      return '已标为已读'
    })
  }

  const retryRun = () => {
    if (!retryMandateId) return
    run(async () => {
      await post(`${base}/mandates/${enc(retryMandateId)}/retry`, {})
      return tr('supervisor.requeueRequested')
    })
  }

  const surfaceClass = embedded
    ? 'border-paper-300 bg-paper-50'
    : 'border-paper-300 bg-paper-100'

  return (
    <article
      data-notice-card=""
      data-message={readDone ? 'read' : 'unread'}
      data-kind={item.kind}
      data-notification-id={item.notification_id}
      className={`flex flex-col gap-2 rounded-lg border p-3 text-ink-900 ${surfaceClass}`}
    >
      {/* Part 1: Meta header */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-1.5 font-medium text-ink-700">
          <NoticeIcon kind={item.kind} colorVar={metaInfo.colorVar} />
          <span className="truncate">
            {ownerLabel} · {metaInfo.label}
          </span>
        </div>
        <span className="shrink-0 tabular-nums text-ink-500" title={when(item.updated_at)}>
          {relativeTime(item.updated_at)}
        </span>
      </div>

      {/* Part 2: Title + clamped summary */}
      <div className="space-y-1">
        <h3 className="text-[13.5px] font-semibold leading-snug text-ink-900 line-clamp-2">{item.title}</h3>
        {(item.summary || item.body) && (
          <p className="line-clamp-3 text-[12.5px] leading-relaxed text-ink-700">
            {item.summary || item.body}
          </p>
        )}
      </div>

      {/* Part 3: Always-visible action footer */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          data-notice-source=""
          onClick={() =>
            openNoticeTarget(target, {
              projectId: item.project_id,
              dedupKey: item.dedup_key,
              data,
              currentProject: project,
              hostBase,
              onBeforeNavigate: () => {
                if (item.kind === 'daily_report') {
                  setReadDone(true)
                  onMarkedRead?.(item.notification_id)
                }
                onOpenTarget?.()
              },
            })
          }
          className="inline-flex min-w-0 items-center gap-1 truncate text-xs font-medium text-accent hover:underline"
        >
          <span className="truncate">{sourceLabel}</span>
          <span aria-hidden="true" className="shrink-0">↗</span>
        </button>
        <div className="flex shrink-0 items-center gap-1.5">
          {!readDone ? (
            <button
              type="button"
              disabled={busy}
              onClick={markRead}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
                item.kind === 'run_failed' && retryMandateId
                  ? 'border border-paper-400 bg-paper-200 text-ink-800 hover:bg-paper-300'
                  : 'bg-accent text-paper-100 hover:opacity-90'
              }`}
            >
              标为已读
            </button>
          ) : (
            <span className="text-[11px] text-ink-500">已读</span>
          )}
          {item.kind === 'run_failed' && retryMandateId && (
            <button
              type="button"
              disabled={busy}
              onClick={retryRun}
              className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-paper-100 hover:opacity-90 disabled:opacity-50"
            >
              重新执行
            </button>
          )}
        </div>
      </div>
    </article>
  )
}
