import { useState, type ReactNode } from 'react'
import { getLocale, t as tr } from '@shared/i18n'
import type {
  ApprovalCard,
  ApprovalSettlement,
  NotificationItem,
  SupervisorOverview,
} from '@zennotes/bridge-contract/supervisor'
import { webWorkspace } from '../../lib/web-workspace'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { askKey, settleAsk, useSettled } from '../sessions/summary'
import { display, projectName, relativeTime, text, usePlane, when } from './controls'
import { enc, post } from './feed'
import {
  extractPipelineSlug,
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

function noticeOwnerLabel(data: SupervisorOverview, projectId?: string | null): string {
  if (!projectId || projectId === '__global__') return getLocale() === 'en-US' ? 'Global' : '全局'
  return projectName(data, projectId)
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
  } else if (kind === 'takeover') {
    path = <path d="M12 3l8 3v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-3ZM12 8v4M12 16h.01" />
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

const VERDICT_LABELS: Record<string, string> = {
  APPROVE: '通过',
  PASS: '通过',
  OK: '通过',
  APPROVE_SPEC: '通过规格',
  REVISE_SPEC: '修订规格',
  REJECT_SPEC: '驳回规格',
  GO_PROMOTE: '准予发版',
  GO: '准予发版',
  SHIP: '准予发版',
  RELEASE: '准予发版',
  GO_WITH_CONDITIONS: '有条件放行',
  CONDITIONAL_GO: '有条件放行',
  PUSH_STAGING_ONLY: '仅推预发',
  HOLD_FIX_BLOCKERS: '暂停修阻塞项',
  NO_GO: '暂缓发版',
  HOLD: '暂缓发版',
  DEFER: '暂缓发版',
  FIX_BLOCKERS: '修完阻塞项再审',
  BLOCKED: '修完阻塞项再审',
  REVISE: '退回',
  CHANGES_REQUESTED: '退回',
  REJECT: '驳回',
  DENY: '驳回',
  GO_BUILD: '立项开发',
  WATCH_TEST_LANDING: '观察落地页',
  APPROVE_PLAN: '通过排期',
  CUT_SCOPE: '削减范围',
  SHIP_READY: '可发布',
  DEFER_NON_BLOCKERS: '延后非阻塞项',
  PROCEED_WITH_GUARDRAILS: '加护栏推进',
  REDESIGN_REQUIRED: '需重新设计',
  ABORT: '中止',
  GREENLIGHT: '立项放行',
  REWORK_CONCEPT: '概念返工',
  KILL_CONCEPT: '终止概念',
  ITERATE_PROTOTYPE: '迭代原型',
  PIVOT_MECHANIC: '调整核心机制',
  LOCK_DESIGN: '锁定设计',
  APPROVE_ASSETS: '通过资产',
  REVISE_ASSETS: '修订资产',
  REDO: '重做',
  LOCK_PROPOSAL: '锁定方案',
  ITERATE_PROPOSAL: '继续迭代方案',
  DROP_PROPOSAL: '放弃方案',
}

export function verdictLabel(verdict: string): string {
  const upper = verdict.trim().toUpperCase()
  return Object.hasOwn(VERDICT_LABELS, upper) ? VERDICT_LABELS[upper] : verdict
}

export function isRejectVerdict(verdict: string): boolean {
  return /reject|revise|rework|redo|deny|cancel|rollback|no_go|hold|defer|fix_blockers|blocked|redesign|abort|kill|drop|cut_scope|pivot|退回|驳回|拒绝|暂缓|暂停|阻塞|回滚|取消|重做|返工|中止|终止|放弃|削减|裁剪|延期|延后|调整/i.test(
    verdict,
  )
}

function formatReceipt(
  kind: ApprovalCard['kind'],
  choiceId: string | null,
  choiceLabel?: string,
): string {
  if (kind === 'ask') return choiceLabel ? `已发送：${choiceLabel}` : '已发送回复'
  if (kind === 'meeting_verdict') {
    if (choiceId && isRejectVerdict(choiceId)) return '已退回讨论'
    return '已通过裁决'
  }
  if (kind === 'pipeline_blocked') {
    if (choiceId === 'cancel' || choiceId === 'reject') return '已暂不重试'
    return '正在重新查询'
  }
  if (choiceId === 'rollback') return '已回滚上一版本'
  if (choiceId === 'acknowledge') return '已知晓'
  if (choiceId === 'approve') {
    if (kind === 'memory_write') return '已批准提案'
    if (kind === 'radar_upgrade') return '已批准上线'
    if (kind === 'risk_gate') return '已批准执行'
    if (kind === 'config_change') return '已批准并应用'
    return '已批准'
  }
  if (choiceId === 'cancel') return kind === 'takeover' ? '已取消本次任务' : '已取消'
  if (choiceId && ['reject', 'decline', 'deny'].includes(choiceId)) {
    if (kind === 'memory_write') return '已驳回提案'
    return '已驳回'
  }
  return choiceLabel ? `已处理：${choiceLabel}` : '已处理'
}

function handleCardSurfaceClick(
  event: React.MouseEvent<HTMLElement>,
  onOpenDetail?: () => void,
): void {
  if (!onOpenDetail) return
  const target = event.target instanceof Element ? event.target : null
  if (
    target?.closest(
      'button, a, input, textarea, select, label, summary, [role="button"], [data-notice-source]',
    )
  ) {
    return
  }
  const selection = typeof window !== 'undefined' ? window.getSelection?.() : null
  if (selection && selection.toString().length > 0) return
  onOpenDetail()
}

export function ApprovalNoticeCard({
  card,
  embedded = false,
  onReview,
  onOpenDetail,
  onOpenSession,
}: {
  card: ApprovalCard
  embedded?: boolean
  onReview?: () => void
  onOpenDetail?: () => void
  onOpenSession?: () => void
}): JSX.Element {
  useLiveLocale()
  const { base, data, project, run, busy } = usePlane()
  const settled = useSettled((ids) => ids.has(askKey(card.request_id)))
  const [resolved, setResolved] = useState(false)
  const [receiptText, setReceiptText] = useState('已处理')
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
  const batchQuestions =
    isBatchAsk && Array.isArray(prompt.questions)
      ? (prompt.questions as { message?: unknown; question?: unknown }[])
      : []
  const firstBatchPrompt =
    text(batchQuestions[0]?.message) || text(batchQuestions[0]?.question)
  const isDone = card.status === 'settled' || resolved || settled

  const [selectedChoice, setSelectedChoice] = useState(() => choices[0]?.id ?? '')
  const [inputReply, setInputReply] = useState('')

  const metaInfo = APPROVAL_TYPE_META[card.kind] ?? { label: card.kind, colorVar: '--z-yellow' }
  const ownerLabel = noticeOwnerLabel(data, card.project_id)
  const cardTitle = display(text(prompt.title) || text(prompt.question) || text(prompt.message) || metaInfo.label)
  const cardBody = display(
    text(prompt.summary) ||
      text(prompt.text) ||
      text(prompt.body) ||
      (isAsk ? text(prompt.message) || text(prompt.question) : '') ||
      text(prompt.rationale),
  )
  const linkedSessionKey = resolveApprovalSessionKey(card, data)
  const linkedMessageId =
    text(prompt.message_id) || text(prompt.source_message_id) || text(prompt.turn_message_id) || undefined
  const pipelineSlug = isPipeline ? extractPipelineSlug(prompt) : ''
  const tamperedFiles =
    card.kind === 'risk_gate' && Array.isArray(prompt.tampered_files)
      ? prompt.tampered_files.filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
      : []
  const { sameWorkspace, crossWorkspaceDestination } = resolveWorkspaceDestination(card.project_id, data, project)
  const canJumpSession = !!linkedSessionKey && (sameWorkspace || !!crossWorkspaceDestination)

  const negativeChoice =
    (card.kind === 'radar_upgrade' ? choices.find((x) => x.id === 'rollback') : undefined) ??
    choices.find((x) => ['reject', 'decline', 'cancel', 'deny', 'rollback'].includes(x.id))
  const positiveChoices = choices.filter((x) => !['reject', 'decline', 'cancel', 'deny', 'rollback'].includes(x.id))
  const negativeLabel =
    card.kind === 'radar_upgrade'
      ? negativeChoice?.label || '回滚'
      : isPipeline
        ? negativeChoice?.label && !['取消', '取消工单'].includes(negativeChoice.label)
          ? negativeChoice.label
          : '暂不重试'
        : negativeChoice?.label || '驳回'
  const showRejectButton =
    card.kind === 'takeover' ? !!negativeChoice : !choices.length || !!negativeChoice

  const settle = (
    choice_id: string | null,
    value: string,
    values: string[] | null = null,
    choiceLabel?: string,
  ) => {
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
        setReceiptText(formatReceipt(card.kind, choice_id, choiceLabel))
        setResolved(true)
        settleAsk(card.request_id)
      }
      if (result.already_settled) {
        return tr('supervisor.handledBy0', { 0: result.settled_by_channel ?? tr('supervisor.otherChannel') })
      }
      if (!result.settled) throw Error(tr('supervisor.couldNotConfirmResult'))
      return formatReceipt(card.kind, choice_id, choiceLabel)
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
    if (canJumpSession) {
      sourceLabel = '前往会话填写'
      onSourceClick = jumpToSession
    } else {
      sourceLabel = '查看详情'
      onSourceClick = () => onReview?.()
    }
  } else if (isMeeting) {
    const minutesPath = text(prompt.minutes_path)
    if (minutesPath) {
      sourceLabel = '查看纪要'
      onSourceClick = () =>
        openNoticeTarget(
          { kind: 'minutes', ref: minutesPath },
          { projectId: card.project_id, data, currentProject: project, onBeforeNavigate: onOpenSession },
        )
    } else if (canJumpSession) {
      sourceLabel = '查看会话'
      onSourceClick = jumpToSession
    } else {
      sourceLabel = '查看详情'
      onSourceClick = () => onReview?.()
    }
  } else if (isPipeline) {
    if (canJumpSession) {
      sourceLabel = '查看报错会话'
      onSourceClick = jumpToSession
    } else {
      sourceLabel = '定位流水线'
      onSourceClick = () =>
        openNoticeTarget(
          {
            kind: 'pipeline',
            ref: card.project_id ?? '',
            ...(pipelineSlug ? { query: { slug: pipelineSlug } } : {}),
          },
          { projectId: card.project_id, data, currentProject: project, onBeforeNavigate: onOpenSession },
        )
    }
  } else if (card.kind === 'memory_write' || card.kind === 'radar_upgrade' || card.kind === 'config_change') {
    sourceLabel = '查看 Diff'
    onSourceClick = () => onReview?.()
  } else if (canJumpSession) {
    sourceLabel = '查看会话'
    onSourceClick = jumpToSession
  }

  const surfaceClass = embedded
    ? 'border-paper-400 bg-paper-100'
    : 'border-paper-400 bg-paper-200'

  const openDetail = onOpenDetail ?? onReview
  return (
    <article
      data-notice-card=""
      data-message="pending"
      data-kind={card.kind}
      data-request-id={card.request_id}
      onClick={(e) => handleCardSurfaceClick(e, openDetail)}
      className={`flex flex-col gap-2 rounded-[10px] border p-3 text-ink-900 ${openDetail ? 'cursor-pointer transition-colors hover:border-accent/60' : ''} ${surfaceClass}`}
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
        <h3 className="line-clamp-1 text-[13.5px] font-semibold leading-snug text-ink-900" title={cardTitle}>
          {cardTitle}
        </h3>
        {isBatchAsk ? (
          <div className="space-y-1">
            {batchQuestions.length > 0 && (
              <p className="text-[11px] font-medium text-ink-500">共 {batchQuestions.length} 项问题待确认</p>
            )}
            {(firstBatchPrompt || (cardBody && cardBody !== cardTitle)) && (
              <p className="line-clamp-2 text-[12.5px] leading-relaxed text-ink-700">
                {firstBatchPrompt || cardBody}
              </p>
            )}
          </div>
        ) : isAsk && choices.length > 0 ? (
          <div className="space-y-1.5">
            {cardBody && cardBody !== cardTitle && (
              <p className="line-clamp-2 text-[12.5px] leading-relaxed text-ink-700">{cardBody}</p>
            )}
            <div className={choices.length <= 4 ? 'grid grid-cols-2 gap-1.5' : 'flex flex-wrap gap-1.5'}>
              {choices.map((opt) => {
                const active = selectedChoice === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    disabled={busy || isDone}
                    onClick={() => setSelectedChoice(opt.id)}
                    className={`truncate rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'border-accent bg-accent text-paper-100'
                        : 'border-paper-400 bg-paper-100 text-ink-800 hover:bg-paper-300'
                    }`}
                    title={opt.label}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
            {canJumpSession && <p className="text-[11px] text-ink-500">也可以在会话中输入其他回复。</p>}
          </div>
        ) : isAsk ? (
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
          <>
            {cardBody && cardBody !== cardTitle && (
              <p className="line-clamp-2 text-[12.5px] leading-relaxed text-ink-700">{cardBody}</p>
            )}
            {tamperedFiles.length > 0 && (
              <p className="line-clamp-1 text-[11.5px] text-ink-600" title={tamperedFiles.join(', ')}>
                已自动恢复：{tamperedFiles.join('、')}
              </p>
            )}
          </>
        )}
      </div>

      {/* Inline reject reason drawer */}
      {rejecting && !isDone && (
        <div className="flex flex-col gap-1.5 rounded-md border border-paper-400 bg-paper-100 p-2">
          <input
            type="text"
            aria-label={tr('supervisor.rejectionReason')}
            placeholder={`填写${negativeLabel}原因…`}
            maxLength={4000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded border border-paper-400 bg-paper-50 px-2 py-1 text-xs text-ink-900 placeholder:text-ink-500 focus:border-accent focus:outline-none"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => setRejecting(false)}
              className="rounded border border-paper-400 bg-paper-200 px-2 py-1 text-xs text-ink-700 hover:bg-paper-300"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy || !reason.trim()}
              onClick={() =>
                settle(
                  negativeChoice?.id ?? (card.kind === 'radar_upgrade' ? 'rollback' : 'reject'),
                  reason,
                  null,
                  negativeLabel,
                )
              }
              className="rounded bg-danger px-2 py-1 text-xs font-medium text-paper-100 disabled:opacity-50"
            >
              确认{negativeLabel}
            </button>
          </div>
        </div>
      )}

      {/* Part 3: Always-visible action footer */}
      {isDone ? (
        <div
          role="status"
          className="flex items-center gap-1.5 rounded-[7px] px-2 py-1 text-xs font-medium text-success"
          style={{ backgroundColor: 'rgb(var(--z-green) / 0.14)' }}
        >
          <span>✓</span>
          <span>{receiptText}</span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            data-notice-source=""
            onClick={onSourceClick}
            className="inline-flex min-w-0 items-center gap-1 truncate text-xs font-medium text-accent hover:underline"
          >
            <span className="truncate">{sourceLabel}</span>
            <span aria-hidden="true" className="shrink-0">↗</span>
          </button>
          <div className="flex max-w-full flex-wrap items-center justify-end gap-1.5">
            {isAsk ? (
              isBatchAsk ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={jumpToSession}
                  className="rounded-[7px] bg-accent px-2.5 py-1 text-xs font-medium text-paper-100 hover:opacity-90 disabled:opacity-50"
                >
                  去填写
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy || (choices.length > 0 ? !selectedChoice : !inputReply.trim())}
                  onClick={() => {
                    if (choices.length > 0) {
                      const picked = choices.find((c) => c.id === selectedChoice)
                      settle(selectedChoice, '', null, picked?.label)
                    } else {
                      settle(null, inputReply)
                    }
                  }}
                  className="rounded-[7px] bg-accent px-2.5 py-1 text-xs font-medium text-paper-100 hover:opacity-90 disabled:opacity-50"
                >
                  发送
                </button>
              )
            ) : isMeeting && verdicts.length > 0 ? (
              verdicts.map((v) => {
                const neg = isRejectVerdict(v)
                const choiceMatch = choices.find((c) => c.id === v)
                const hasCustomLabel =
                  !!choiceMatch?.label &&
                  choiceMatch.label.trim().toUpperCase() !== v.trim().toUpperCase()
                const label = hasCustomLabel ? choiceMatch!.label : verdictLabel(v)
                return (
                  <button
                    key={v}
                    type="button"
                    disabled={busy}
                    onClick={() => settle(v, '', null, label)}
                    className={`rounded-[7px] px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
                      neg
                        ? 'border border-paper-400 bg-paper-100 text-ink-800 hover:bg-paper-300'
                        : 'bg-accent text-paper-100 hover:opacity-90'
                    }`}
                  >
                    {label}
                  </button>
                )
              })
            ) : isPipeline ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => settle(negativeChoice?.id ?? 'cancel', '', null, negativeLabel)}
                  className="rounded-[7px] border border-paper-400 bg-paper-100 px-2.5 py-1 text-xs font-medium text-ink-800 hover:bg-paper-300 disabled:opacity-50"
                >
                  {negativeLabel}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    settle(
                      positiveChoices[0]?.id ?? 'retry',
                      '',
                      null,
                      positiveChoices[0]?.label || '继续重试',
                    )
                  }
                  className="rounded-[7px] bg-accent px-2.5 py-1 text-xs font-medium text-paper-100 hover:opacity-90 disabled:opacity-50"
                >
                  {positiveChoices[0]?.label || '继续重试'}
                </button>
              </>
            ) : (
              <>
                {showRejectButton && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (negativeChoice?.id === 'cancel') settle('cancel', '', null, negativeLabel)
                      else setRejecting(true)
                    }}
                    className="rounded-[7px] border border-paper-400 bg-paper-100 px-2.5 py-1 text-xs font-medium text-ink-800 hover:bg-paper-300 disabled:opacity-50"
                  >
                    {negativeLabel}
                  </button>
                )}
                {(choices.length ? positiveChoices : [{ id: 'approve', label: '批准' }])
                  .slice(0, 1)
                  .map((x) => (
                    <button
                      key={x.id}
                      type="button"
                      disabled={busy}
                      onClick={() => settle(x.id, '', null, x.label)}
                      className="rounded-[7px] bg-accent px-2.5 py-1 text-xs font-medium text-paper-100 hover:opacity-90 disabled:opacity-50"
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

export function NotificationDetailContent({
  item,
  onMarkedRead,
  onOpenTarget,
}: {
  item: NotificationItem
  onMarkedRead?: (id: string) => void
  onOpenTarget?: () => void
}): JSX.Element {
  useLiveLocale()
  const { base, data, project, run, busy } = usePlane()
  const [readDone, setReadDone] = useState(item.status === 'read')
  const [receiptText, setReceiptText] = useState<string | null>(null)
  const metaInfo = NOTIFICATION_TYPE_META[item.kind] ?? { label: item.kind, colorVar: '--z-blue' }
  const ownerLabel = noticeOwnerLabel(data, item.project_id)
  const retryMandateId = text(item.action_spec?.retry_mandate_id)
  const hostBase = `${webWorkspace.hostApiBase}/maxa/supervisor/v1`
  const target = notificationToTarget(item)
  const sref = item.source_ref ?? {}
  const hasNotePath = !!text(sref.note_path)
  const hasSessionKey = !!text(sref.session_key)
  const sourceLabel =
    item.kind === 'daily_report'
      ? '查看汇报'
      : item.kind === 'run_failed'
        ? '查看日志'
        : item.kind === 'minutes'
          ? hasNotePath
            ? '查看纪要'
            : hasSessionKey
              ? '查看会话'
              : ''
          : text(sref.target_kind) === 'cron_run'
            ? '查看日志'
            : hasSessionKey
              ? '查看会话'
              : ''
  const refEntries = Object.entries(sref).filter(
    ([, value]) => typeof value === 'string' && value.trim().length > 0,
  ) as [string, string][]
  const fullBody = item.body?.trim() || ''
  const summaryText = item.summary?.trim() || ''
  const showSummary = !!summaryText && summaryText !== fullBody

  const markRead = () => {
    run(async () => {
      await post(`${base}/notifications/${enc(item.notification_id)}/read`, {})
      setReadDone(true)
      setReceiptText('已标为已读')
      onMarkedRead?.(item.notification_id)
      return '已标为已读'
    })
  }

  const retryRun = () => {
    if (!retryMandateId) return
    run(async () => {
      await post(`${base}/mandates/${enc(retryMandateId)}/retry`, {})
      setReceiptText('已新建执行实例')
      return tr('supervisor.requeueRequested')
    })
  }

  return (
    <article
      data-notice-detail=""
      data-kind={item.kind}
      data-notification-id={item.notification_id}
      className="flex flex-col gap-4 text-ink-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-600">
        <div className="flex min-w-0 items-center gap-1.5 font-medium">
          <NoticeIcon kind={item.kind} colorVar={metaInfo.colorVar} />
          <span>
            {ownerLabel} · {metaInfo.label}
          </span>
        </div>
        <span className="tabular-nums text-ink-500" title={when(item.updated_at)}>
          {when(item.updated_at)}（{relativeTime(item.updated_at)}）
        </span>
      </div>

      <h2 className="break-words text-base font-semibold leading-snug text-ink-900">
        {item.title}
      </h2>

      {showSummary && (
        <p className="whitespace-pre-wrap break-words rounded-lg border border-paper-300 bg-paper-200/60 p-3 text-xs leading-relaxed text-ink-800">
          {summaryText}
        </p>
      )}

      {fullBody && (
        <div className="max-h-[45dvh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-paper-300 bg-paper-100 p-3 text-[13px] leading-relaxed text-ink-900">
          {fullBody}
        </div>
      )}

      {!showSummary && !fullBody && (
        <p className="text-xs text-ink-500">暂无正文内容</p>
      )}

      {refEntries.length > 0 && (
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 rounded-lg border border-paper-300 bg-paper-200/40 p-3 text-xs">
          {refEntries.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="font-mono text-ink-500">{key}</dt>
              <dd className="break-all font-mono text-ink-800">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-paper-300 pt-3">
        {sourceLabel ? (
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
            className="inline-flex items-center gap-1 rounded-md border border-paper-400 bg-paper-200 px-3 py-1.5 text-xs font-medium text-accent hover:bg-paper-300"
          >
            <span>{sourceLabel}</span>
            <span aria-hidden="true">↗</span>
          </button>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center gap-2">
          {receiptText && (
            <span
              role="status"
              className="rounded-md px-2 py-1 text-xs font-medium text-success"
              style={{ backgroundColor: 'rgb(var(--z-green) / 0.14)' }}
            >
              ✓ {receiptText}
            </span>
          )}
          {!readDone ? (
            <button
              type="button"
              disabled={busy}
              onClick={markRead}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                item.kind === 'run_failed' && retryMandateId
                  ? 'border border-paper-400 bg-paper-200 text-ink-800 hover:bg-paper-300'
                  : 'bg-accent text-paper-100 hover:opacity-90'
              }`}
            >
              标为已读
            </button>
          ) : (
            <span className="text-xs text-ink-500">已读</span>
          )}
          {item.kind === 'run_failed' && retryMandateId && (
            <button
              type="button"
              disabled={busy}
              onClick={retryRun}
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-paper-100 hover:opacity-90 disabled:opacity-50"
            >
              重新执行
            </button>
          )}
        </div>
      </div>
    </article>
  )
}

export function NotificationNoticeCard({
  item,
  embedded = false,
  onMarkedRead,
  onOpenDetail,
  onOpenTarget,
}: {
  item: NotificationItem
  embedded?: boolean
  onMarkedRead?: (id: string) => void
  onOpenDetail?: () => void
  onOpenTarget?: () => void
}): JSX.Element {
  useLiveLocale()
  const { base, data, project, run, busy } = usePlane()
  const [readDone, setReadDone] = useState(item.status === 'read')
  const [receiptText, setReceiptText] = useState<string | null>(null)
  const metaInfo = NOTIFICATION_TYPE_META[item.kind] ?? { label: item.kind, colorVar: '--z-blue' }
  const ownerLabel = noticeOwnerLabel(data, item.project_id)
  const retryMandateId = text(item.action_spec?.retry_mandate_id)
  const hostBase = `${webWorkspace.hostApiBase}/maxa/supervisor/v1`
  const target = notificationToTarget(item)

  const sref = item.source_ref ?? {}
  const hasNotePath = !!text(sref.note_path)
  const hasSessionKey = !!text(sref.session_key)
  const sourceLabel =
    item.kind === 'daily_report'
      ? '查看汇报'
      : item.kind === 'run_failed'
        ? '查看日志'
        : item.kind === 'minutes'
          ? hasNotePath
            ? '查看纪要'
            : hasSessionKey
              ? '查看会话'
              : '查看详情'
          : text(sref.target_kind) === 'cron_run'
            ? '查看日志'
            : hasSessionKey
              ? '查看会话'
              : '查看详情'

  const markRead = () => {
    run(async () => {
      await post(`${base}/notifications/${enc(item.notification_id)}/read`, {})
      setReadDone(true)
      setReceiptText('已标为已读')
      onMarkedRead?.(item.notification_id)
      return '已标为已读'
    })
  }

  const retryRun = () => {
    if (!retryMandateId) return
    run(async () => {
      await post(`${base}/mandates/${enc(retryMandateId)}/retry`, {})
      setReceiptText('已新建执行实例')
      return tr('supervisor.requeueRequested')
    })
  }

  const surfaceClass = embedded
    ? 'border-paper-400 bg-paper-100'
    : 'border-paper-400 bg-paper-200'

  return (
    <article
      data-notice-card=""
      data-message={readDone ? 'read' : 'unread'}
      data-kind={item.kind}
      data-notification-id={item.notification_id}
      onClick={(e) => handleCardSurfaceClick(e, onOpenDetail)}
      className={`flex flex-col gap-2 rounded-[10px] border p-3 text-ink-900 ${onOpenDetail ? 'cursor-pointer transition-colors hover:border-accent/60' : ''} ${surfaceClass}`}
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
        <h3 className="line-clamp-1 text-[13.5px] font-semibold leading-snug text-ink-900" title={item.title}>
          {item.title}
        </h3>
        {(item.summary || item.body) && (
          <p
            className={`${item.kind === 'daily_report' ? 'line-clamp-3' : 'line-clamp-2'} text-[12.5px] leading-relaxed text-ink-700`}
          >
            {item.summary || item.body}
          </p>
        )}
      </div>

      {/* Part 3: Always-visible action footer */}
      {receiptText ? (
        <div
          role="status"
          className="flex items-center gap-1.5 rounded-[7px] px-2 py-1 text-xs font-medium text-success"
          style={{ backgroundColor: 'rgb(var(--z-green) / 0.14)' }}
        >
          <span>✓</span>
          <span>{receiptText}</span>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            data-notice-source=""
            onClick={() => {
              if (sourceLabel === '查看详情' && onOpenDetail) {
                onOpenDetail()
                return
              }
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
            }}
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
                className={`rounded-[7px] px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
                  item.kind === 'run_failed' && retryMandateId
                    ? 'border border-paper-400 bg-paper-100 text-ink-800 hover:bg-paper-300'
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
                className="rounded-[7px] bg-accent px-2.5 py-1 text-xs font-medium text-paper-100 hover:opacity-90 disabled:opacity-50"
              >
                重新执行
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  )
}
