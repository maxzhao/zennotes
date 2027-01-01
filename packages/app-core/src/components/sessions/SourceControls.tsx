import { useRef, useState } from 'react'
import { AnchoredPopover } from './AnchoredPopover'
import { getLocale, t as tr } from '@shared/i18n'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import type { SessionOriginInfo, SessionOriginKind, WebSession } from '@zennotes/bridge-contract/web-chat'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { CopyIcon } from '../icons'
import { minutesNote } from '../Meetings'
import { Modal } from '../supervisor/controls'
import { useSupervisor } from '../supervisor/feed'
import { Glyph } from '../supervisor/Glyph'
import { openExtensionTarget, openNoticeTarget } from '../supervisor/notice-target'
import { focus, openChatSessionAt } from './navigation'
import { copySessionIdText } from './session-id'

export interface ResolvedSource {
  kind: SessionOriginKind
  label: string
  typeTitle: string
  copyId?: string
  cronJobId?: string
  cronName?: string
  runId?: string
  schedule?: string
  scheduleId?: string
  pipelineSlug?: string
  pipelineRef?: string
  stageId?: string
  channel?: string
  botName?: string
  chatId?: string
  topicId?: string
  topicTitle?: string
  sourceSaveId?: string
  sourceSessionKey?: string
  sourceTitle?: string
  direction?: string
  minutesPath?: string
  externalRef?: Record<string, unknown>
  rawOrigin?: SessionOriginInfo
}

function asText(val: unknown): string | undefined {
  if (typeof val === 'string') {
    const t = val.trim()
    return t || undefined
  }
  if (typeof val === 'number' && Number.isFinite(val)) return String(val)
  return undefined
}

export function resolveSourceMeta(s: Partial<WebSession>): ResolvedSource {
  const origin = s.origin
  const ext = (origin?.external_ref ?? s.external_ref ?? {}) as Record<string, unknown>
  const flatExt = (s.external_ref ?? {}) as Record<string, unknown>
  const kind: SessionOriginKind = (origin?.kind || s.origin_kind || 'manual') as SessionOriginKind
  const cronJobId = asText(origin?.cron_job_id) || asText(s.cron_job_id)
  const cronName = asText(origin?.cron_name) || asText(s.cron_name)
  const runId = asText(origin?.run_id) || asText(ext.run_id) || asText(flatExt.run_id)
  const schedule = asText(origin?.schedule)
  const scheduleId = asText(origin?.schedule_id)
  const pipelineSlug =
    asText(origin?.pipeline_slug) ||
    asText(ext.pipeline_slug) ||
    asText(flatExt.pipeline_slug) ||
    asText(origin?.pipeline_ref)?.split('#', 1)[0]
  const pipelineRef = asText(origin?.pipeline_ref) || asText(ext.pipeline_ref) || asText(flatExt.pipeline_ref)
  const stageId =
    asText(origin?.stage_id) ||
    asText(ext.stage_id) ||
    asText(flatExt.stage_id) ||
    (pipelineRef?.includes('#') ? pipelineRef.split('#', 2)[1] : undefined)
  const channel = asText(origin?.channel) || asText(s.channel)
  const botName =
    asText(ext.bot_name) ||
    asText(ext.bot_display_name) ||
    asText(ext.bot_username) ||
    asText(flatExt.bot_name)
  const chatId = asText(ext.chat_id) || asText(ext.telegram_chat_id) || asText(flatExt.chat_id)
  const topicId =
    asText(ext.topic_id) ||
    asText(ext.telegram_topic_id) ||
    asText(ext.message_thread_id) ||
    asText(ext.thread_id) ||
    asText(flatExt.topic_id) ||
    asText(flatExt.telegram_topic_id) ||
    asText(flatExt.message_thread_id)
  const topicTitle = asText(ext.topic_title) || asText(ext.topic_name) || asText(flatExt.topic_title)
  const sourceSaveId = asText(origin?.source_save_id) || asText(ext.derived_from_save_id) || asText(flatExt.derived_from_save_id)
  const direction = asText(origin?.direction)
  const rawDerivedSessionKey =
    asText(ext.derived_from_session_key) ||
    asText(flatExt.derived_from_session_key)
  const sourceSessionKey =
    (rawDerivedSessionKey?.startsWith('mandate:') && sourceSaveId
      ? `nvim:${sourceSaveId}`
      : rawDerivedSessionKey) ||
    (asText(flatExt.forked_from)?.includes(':') ? asText(flatExt.forked_from) : undefined) ||
    (direction === 'call_meeting' && sourceSaveId ? `nvim:${sourceSaveId}` : undefined)
  const sourceTitle = asText(origin?.source_title)
  const minutesPath = asText(origin?.minutes_path) || asText(s.minutes_path)

  const isEn = getLocale() === 'en-US'
  let label = ''
  let typeTitle = isEn ? 'Manual' : '手动发起'
  let copyId: string | undefined

  if (kind === 'cron') {
    label = tr('sessions.schedule0', { 0: cronName || cronJobId || tr('sessions.inspection') })
    typeTitle = isEn ? 'Scheduled Task' : '定时任务'
    copyId = cronJobId || runId || scheduleId
  } else if (kind === 'pipeline') {
    label = isEn ? `Pipeline · ${pipelineSlug || 'flow'}` : `流水线 · ${pipelineSlug || '流程'}`
    typeTitle = isEn ? 'Pipeline' : '流水线自动推进'
    copyId = pipelineRef || pipelineSlug
  } else if (kind === 'channel') {
    label = channel === 'wecom' ? tr('sessions.wecom') : 'TG'
    typeTitle = channel === 'wecom' ? (isEn ? 'WeCom Channel' : '企业微信渠道') : isEn ? 'Telegram Channel' : 'Telegram 渠道'
    copyId = topicId || chatId
  } else if (kind === 'derived') {
    if (direction === 'call_meeting') {
      label = isEn ? 'Called by chat' : '由单聊调用'
      typeTitle = isEn ? 'Called Meeting' : '单聊调用会议'
    } else if (direction === 'chat_to_meeting') {
      label = isEn ? 'Promoted' : '由会话升格'
      typeTitle = isEn ? 'Derived Meeting' : '派生会议'
    } else if (direction === 'meeting_to_chat') {
      label = isEn ? 'Derived' : '由会议派生'
      typeTitle = isEn ? 'Derived Session' : '派生会话'
    } else if (flatExt.forked_from) {
      label = isEn ? 'Forked' : '分叉会话'
      typeTitle = isEn ? 'Forked Session' : '分叉会话'
    } else {
      label = isEn ? 'Derived' : '衍生'
      typeTitle = isEn ? 'Derived Session' : '衍生会话'
    }
    copyId = sourceSaveId || sourceSessionKey
  }

  return {
    kind,
    label,
    typeTitle,
    copyId,
    cronJobId,
    cronName,
    runId,
    schedule,
    scheduleId,
    pipelineSlug,
    pipelineRef,
    stageId,
    channel,
    botName,
    chatId,
    topicId,
    topicTitle,
    sourceSaveId,
    sourceSessionKey,
    sourceTitle,
    direction,
    minutesPath,
    externalRef: Object.keys(ext).length ? ext : undefined,
    rawOrigin: origin,
  }
}

export function sourceBadgeLabel(s: Partial<WebSession>): string {
  return resolveSourceMeta(s).label
}

export function hasInspectableSource(s: Partial<WebSession>): boolean {
  const m = resolveSourceMeta(s)
  return (
    m.kind !== 'manual' ||
    !!m.cronJobId ||
    !!m.pipelineSlug ||
    !!m.pipelineRef ||
    !!m.sourceSaveId ||
    !!m.sourceSessionKey ||
    !!m.minutesPath ||
    !!m.externalRef
  )
}

function sourceGlyph(kind: SessionOriginKind) {
  switch (kind) {
    case 'cron':
      return 'clock' as const
    case 'pipeline':
      return 'layers' as const
    case 'channel':
      return 'messages-square' as const
    case 'derived':
      return 'network' as const
    default:
      return 'chat' as const
  }
}

export function SourceDetailsBody({
  session,
  onClose,
}: {
  session: WebSession
  onClose?: () => void
}) {
  useLiveLocale()
  const isEn = getLocale() === 'en-US'
  const { overview, global } = useSupervisor()
  const currentProject = global ? undefined : overview?.fleet[0]
  const owner =
    session.project_id && session.project_id !== '__global__'
      ? overview?.fleet.find((p) => p.project_id === session.project_id)
      : undefined
  const m = resolveSourceMeta(session)
  const kv: [string, string][] = []

  if (m.cronJobId) kv.push([isEn ? 'Job ID' : '定时任务 ID', m.cronJobId])
  if (m.cronName) kv.push([isEn ? 'Job Name' : '任务名称', m.cronName])
  if (m.runId) kv.push([isEn ? 'Run ID' : '运行 ID', m.runId])
  if (m.schedule) kv.push([isEn ? 'Schedule' : '触发规则', m.schedule])
  if (m.scheduleId) kv.push([isEn ? 'Schedule ID' : '预约单 ID', m.scheduleId])

  if (m.pipelineSlug) kv.push([isEn ? 'Pipeline' : '流水线 Slug', m.pipelineSlug])
  if (m.stageId) kv.push([isEn ? 'Stage' : '阶段 / 节点', m.stageId])
  if (m.pipelineRef && m.pipelineRef !== m.pipelineSlug) kv.push(['pipeline_ref', m.pipelineRef])

  if (m.kind === 'channel' && m.channel) kv.push([isEn ? 'Channel' : '渠道', m.channel])
  if (m.botName) kv.push(['Bot', m.botName])
  if (m.chatId) kv.push(['chat_id', m.chatId])
  if (m.topicId) kv.push(['topic_id', m.topicId])
  if (m.topicTitle) kv.push([isEn ? 'Topic' : '话题名称', m.topicTitle])
  if (m.kind === 'channel') {
    kv.push([
      isEn ? 'Protection' : '保护状态',
      session.protected ? tr('sessions.bindingProtectionActive') : tr('sessions.bindingProtectionNone'),
    ])
  }

  if (m.direction) kv.push([isEn ? 'Direction' : '派生方向', m.direction])
  if (m.sourceTitle) kv.push([isEn ? 'Source Title' : '来源标题', m.sourceTitle])
  if (m.sourceSaveId) kv.push(['source_save_id', m.sourceSaveId])
  if (m.sourceSessionKey) kv.push(['source_session_key', m.sourceSessionKey])
  if (m.minutesPath) kv.push([isEn ? 'Minutes' : '会议纪要', m.minutesPath])

  const validMinutes = m.minutesPath ? minutesNote(m.minutesPath, owner) : undefined
  const canOpenCron = m.kind === 'cron'
  const canOpenPipeline = !!m.pipelineSlug
  const canOpenSourceSession = !!m.sourceSessionKey
  const canOpenMinutes = !!validMinutes

  const handleOpenCron = () => {
    const query: Record<string, string> = {}
    if (m.cronJobId) {
      query.job = m.cronJobId
      query.job_id = m.cronJobId
    }
    if (m.runId) query.run = m.runId
    if (openExtensionTarget('supervisor-admin', 'cron', Object.keys(query).length ? query : undefined, onClose)) {
      return
    }
    onClose?.()
    focus(SCHEDULE_TAB_PATH)
  }

  const handleOpenPipeline = () => {
    if (!m.pipelineSlug) return
    openNoticeTarget(
      {
        kind: 'pipeline',
        ref: m.pipelineRef || m.pipelineSlug,
        query: { slug: m.pipelineSlug },
      },
      { projectId: session.project_id, data: overview, currentProject, onBeforeNavigate: onClose },
    )
  }

  const handleOpenMinutes = () => {
    if (!m.minutesPath) return
    openNoticeTarget(
      { kind: 'minutes', ref: m.minutesPath },
      { projectId: session.project_id, data: overview, currentProject, onBeforeNavigate: onClose },
    )
  }

  const handleOpenSourceSession = () => {
    if (!m.sourceSessionKey) return
    onClose?.()
    openChatSessionAt(m.sourceSessionKey, { title: m.sourceTitle })
  }

  const hasActions = canOpenCron || canOpenPipeline || canOpenSourceSession || canOpenMinutes || !!m.topicId

  return (
    <div className="flex flex-col gap-2.5 text-xs text-ink-800">
      <div className="flex items-center justify-between gap-2 border-b border-paper-300/80 pb-2">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-ink-900">
          <Glyph name={sourceGlyph(m.kind)} size={14} />
          <span className="truncate">{m.typeTitle}</span>
        </span>
        {m.copyId && (
          <button
            type="button"
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-ink-600 hover:bg-paper-200 hover:text-ink-900"
            title={`${isEn ? 'Copy ID' : '复制 ID'}: ${m.copyId}`}
            onClick={() => void copySessionIdText(m.copyId!)}
          >
            <CopyIcon width={12} height={12} aria-hidden="true" />
            <span>{isEn ? 'Copy ID' : '复制 ID'}</span>
          </button>
        )}
      </div>

      {kv.length > 0 ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
          {kv.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-500">{k}</dt>
              <dd className="min-w-0 break-all font-mono text-[11px] text-ink-900">{v}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-ink-500">{isEn ? 'No extra origin metadata recorded.' : '未记录额外来源元数据。'}</p>
      )}

      {m.externalRef && (
        <details className="rounded-lg border border-paper-300/80 bg-paper-50/70 p-2">
          <summary className="cursor-pointer select-none text-[11px] text-ink-600">
            {isEn ? 'Raw external_ref JSON' : '原始绑定 JSON'}
          </summary>
          <pre className="mt-1.5 max-h-36 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-ink-700">
            {JSON.stringify(m.externalRef, null, 2)}
          </pre>
        </details>
      )}

      {hasActions && (
        <div className="flex flex-wrap gap-1.5 border-t border-paper-300/80 pt-2">
          {canOpenCron && (
            <button
              type="button"
              className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-medium text-paper-50 hover:opacity-90"
              onClick={handleOpenCron}
            >
              {isEn ? 'Open scheduled task →' : '打开定时任务 →'}
            </button>
          )}
          {canOpenPipeline && (
            <button
              type="button"
              className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-medium text-paper-50 hover:opacity-90"
              onClick={handleOpenPipeline}
            >
              {isEn ? 'Open pipeline workbench →' : '打开流水线工作台 →'}
            </button>
          )}
          {canOpenSourceSession && (
            <button
              type="button"
              className="rounded-lg border border-paper-300 bg-paper-50 px-2.5 py-1 text-[11px] font-medium text-ink-800 hover:bg-paper-200"
              onClick={handleOpenSourceSession}
            >
              {m.direction === 'call_meeting'
                ? isEn
                  ? 'Return to parent chat →'
                  : '返回父单聊 →'
                : isEn
                  ? 'Open source session →'
                  : '打开来源会话 →'}
            </button>
          )}
          {canOpenMinutes && (
            <button
              type="button"
              className="rounded-lg border border-paper-300 bg-paper-50 px-2.5 py-1 text-[11px] font-medium text-ink-800 hover:bg-paper-200"
              onClick={handleOpenMinutes}
            >
              {isEn ? 'View minutes →' : '查看会议纪要 →'}
            </button>
          )}
          {m.kind === 'channel' && !canOpenSourceSession && !canOpenMinutes && m.topicId && (
            <button
              type="button"
              className="rounded-lg border border-paper-300 bg-paper-50 px-2.5 py-1 text-[11px] font-medium text-ink-800 hover:bg-paper-200"
              onClick={() => void copySessionIdText(m.topicId!)}
            >
              {isEn ? 'Copy topic ID' : '复制话题 ID'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function SourceDetailsModal({ session, onClose }: { session: WebSession; onClose: () => void }) {
  useLiveLocale()
  const isEn = getLocale() === 'en-US'
  return (
    <Modal title={isEn ? 'Session origin' : '会话来源详情'} close={onClose}>
      <SourceDetailsBody session={session} onClose={onClose} />
    </Modal>
  )
}

export function SourceBadge({
  session,
  header = false,
}: {
  session: WebSession
  header?: boolean
}) {
  useLiveLocale()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const m = resolveSourceMeta(session)
  const isNarrow = typeof window !== 'undefined' && window.innerWidth < 560

  if (!m.label) return null

  return (
    <span className="relative inline-flex max-w-full shrink-0">
      <button
        ref={triggerRef}
        type="button"
        data-source-badge={m.kind}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`${m.typeTitle}: ${m.label}`}
        onClick={(e) => {
          e.stopPropagation()
          setOpen((prev) => !prev)
        }}
        className={
          header
            ? 'zn-chat-chip cursor-pointer gap-1 hover:bg-paper-300/70 hover:text-ink-900'
            : 'max-w-full truncate rounded bg-paper-300/55 px-1 text-left text-xs text-ink-700 hover:bg-paper-300 hover:text-ink-900'
        }
      >
        {header && <Glyph name={sourceGlyph(m.kind)} size={11} />}
        <span className="truncate">{m.label}</span>
      </button>
      {open &&
        (isNarrow ? (
          <div className="sv zn-session-modal">
            <SourceDetailsModal session={session} onClose={() => setOpen(false)} />
          </div>
        ) : (
          <AnchoredPopover
            anchorRef={triggerRef}
            open={open}
            onClose={() => setOpen(false)}
            ariaLabel={m.typeTitle}
            width={300}
            maxHeight={420}
            className="overflow-y-auto overscroll-contain p-3"
          >
            <SourceDetailsBody session={session} onClose={() => setOpen(false)} />
          </AnchoredPopover>
        ))}
    </span>
  )
}
