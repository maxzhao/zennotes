import { getLocale, t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import type { Quota } from '@zennotes/bridge-contract/supervisor'
import type { SessionBackendInfo, SessionInfo, SessionUsageInfo, SessionUsageWindow } from '@zennotes/bridge-contract/web-chat'
import { refreshQuota, useSupervisor } from '../supervisor/feed'
import { Glyph } from '../supervisor/Glyph'
import { HoverCard, HoverCardContent } from '../ui/HoverCard'
import { queueCount } from './channel'
import { MeetingIcon, RoleIcon } from './SessionIndicator'
import { useSummaries } from './summary'

const periods = ['5h', 'weekly'] as const

function toResetSec(resetAt?: number | string | null): number | undefined {
  if (typeof resetAt === 'number') {
    if (!Number.isFinite(resetAt) || resetAt <= 0) return undefined
    return resetAt > 1e12 ? resetAt / 1000 : resetAt
  }
  if (typeof resetAt === 'string' && resetAt.trim()) {
    const parsed = Date.parse(resetAt)
    if (Number.isFinite(parsed) && parsed > 0) return parsed / 1000
  }
  return undefined
}

// Mirror Neovim's `maxa.session.status.billing` countdown formatting exactly.
export function formatQuotaCountdown(resetAt?: number | string | null, nowSec = Math.floor(Date.now() / 1000)): string {
  const resetSec = toResetSec(resetAt)
  if (resetSec == null) return ''
  const seconds = Math.max(0, resetSec - nowSec)
  let unit = 60
  let suffix = 'M'
  if (seconds >= 86400) {
    unit = 86400
    suffix = 'D'
  } else if (seconds >= 3600) {
    unit = 3600
    suffix = 'H'
  }
  return `${Math.floor(seconds / unit)}${suffix}`
}

const ANTIGRAVITY_HINT_RE = /^(?:antigravity|agy)(?:$|[-_/])/

export function resolveQuotaDriver(
  backend?: SessionBackendInfo,
  usagePool?: string,
): 'codex' | 'antigravity' | undefined {
  const provider = backend?.provider?.trim().toLowerCase() ?? ''
  const service = backend?.service?.trim().toLowerCase() ?? ''
  const pool = usagePool?.trim().toLowerCase() ?? ''
  if (pool === 'codex') return 'codex'
  if (pool === 'gemini' || pool === '3p') return 'antigravity'
  if (provider) {
    if (provider === 'codex' || provider.includes('codex')) return 'codex'
    if (ANTIGRAVITY_HINT_RE.test(provider)) return 'antigravity'
    return undefined
  }
  if (service) {
    if (service === 'codex' || service.includes('codex')) return 'codex'
    if (ANTIGRAVITY_HINT_RE.test(service)) return 'antigravity'
    return undefined
  }
  const model = backend?.model?.toLowerCase() ?? ''
  if (model.startsWith('gemini') || /^(claude|gpt)/.test(model)) return 'antigravity'
  return undefined
}

// The supervisor cache is available even for sleeping hosts and locked history.
export function supervisorUsage(
  backend: SessionBackendInfo,
  quota?: Quota,
  usagePool?: string,
): SessionUsageInfo | undefined {
  if (!quota) return
  const driver = resolveQuotaDriver(backend, usagePool)
  if (!driver) return
  const model = backend.model?.toLowerCase() ?? ''
  const pool =
    driver === 'codex'
      ? 'codex'
      : model.startsWith('gemini')
        ? 'gemini'
        : /^(claude|gpt)/.test(model)
          ? '3p'
          : undefined
  if (!pool) return
  const id = backend.account || quota.default_account_id
  const account = quota.accounts?.find((a) => (id ? a.account_id === id : a.is_default))
  if (!account && (quota.accounts?.length || (id && id !== quota.default_account_id))) return
  const buckets = (account?.groups ?? quota.groups)?.flatMap((g) => g.buckets)
  const windows = periods.map((window) => {
    const bucket =
      account?.pools?.[pool]?.[window] ??
      (!account ? quota.pools?.[pool]?.[window] : undefined) ??
      buckets?.find(
        (b) => b.id === `${pool}-${window}` || (b.pool === pool && b.window === window),
      )
    return {
      window,
      remainingPercent: bucket?.remaining_percent,
      remainingFraction: bucket?.remaining_fraction,
      resetAt: bucket?.reset_at ?? undefined,
    }
  })
  if (windows.every((w) => w.remainingPercent == null && w.remainingFraction == null)) return
  return { kind: 'acp_windows', pool, windows, stale: account?.stale || quota.stale }
}

function percent(bucket?: SessionUsageWindow) {
  const ratio = bucket?.remainingFraction ?? bucket?.ratio
  return bucket?.remainingPercent ?? bucket?.percent ?? (ratio == null ? undefined : ratio * 100)
}
function tone(value: number | undefined, kind: 'context' | 'balance' | 'remaining') {
  if (value == null) return
  if (kind === 'context') return value >= 80 ? 'danger' : value >= 60 ? 'warn' : undefined
  const [danger, warn] = kind === 'balance' ? [1, 5] : [10, 25]
  return value < danger ? 'danger' : value < warn ? 'warn' : undefined
}
function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${Math.round(bytes)} B`
}

function Usage({ usage }: { usage?: SessionUsageInfo }) {
  useLiveLocale()

  const windows = usage?.kind === 'http_billing' ? undefined : usage?.windows
  const buckets = periods.map((period, i) =>
    Array.isArray(windows)
      ? windows.find((w) => (w.window || w.label) === period) ?? windows.filter((w) => !w.window)[i]
      : windows?.[period],
  )
  const hasReset = buckets.some((b) => toResetSec(b?.resetAt) != null)
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    if (!hasReset) return
    setNowSec(Math.floor(Date.now() / 1000))
    const timer = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 60_000)
    return () => window.clearInterval(timer)
  }, [hasReset])

  if (usage?.kind === 'http_billing') {
    const balance = usage.balanceText || usage.balanceValue
    const remaining = usage.subscriptionRatio == null ? undefined : usage.subscriptionRatio * 100
    const subscription = usage.subscriptionText || (remaining == null ? undefined : `${Math.round(remaining)}%`)
    return (
      <>
        <Glyph name="wallet" size={13} />
        {balance != null && <span data-tone={tone(usage.balanceValue, 'balance')}>{balance}</span>}
        {balance != null && subscription && <span className="opacity-45">·</span>}
        {subscription && <span data-tone={tone(remaining, 'remaining')}>{subscription}</span>}
        {balance == null && !subscription && (usage.loading ? tr('sessions.loadingUsage') : tr('sessions.usage'))}
      </>
    )
  }
  return (
    <>
      {periods.map((period, i) => {
        const bucket = buckets[i]
        const left = percent(bucket)
        const countdown = formatQuotaCountdown(bucket?.resetAt, nowSec)
        const label = countdown || period
        return (
          <span key={period} className="zn-ft-acp-win inline-flex items-center gap-0.5">
            {i > 0 && <span className="opacity-45">·</span>}
            <span data-tone={tone(left, 'remaining')}>
              {label} {left == null ? '—' : `${Math.round(left)}%`}
            </span>
          </span>
        )
      })}
    </>
  )
}

function compactModeCode(mode: string): { code: string; isInsert: boolean } {
  const upper = mode.toUpperCase()
  const isInsert = upper.includes('INSERT')
  const isReadOnly = upper.includes('只读') || upper.includes('READ')
  if (isInsert) {
    const isInterrupt = mode.includes('打断') || upper.includes('INTERRUPT')
    return { code: isInterrupt ? 'I·!' : 'I·Q', isInsert: true }
  }
  if (isReadOnly) return { code: 'RO', isInsert: false }
  return { code: 'N', isInsert: false }
}

export function SessionFooter({
  sessionKey,
  info,
  meeting,
  role,
  roleIcon,
  meetingType,
  meetingIcon,
  mode,
  report,
  onInspectRoster,
  onInspectQueue,
}: {
  sessionKey?: string
  info: SessionInfo
  meeting: boolean
  role?: string | null
  roleIcon?: string
  meetingType?: string | null
  meetingIcon?: string
  mode?: string
  report: (error: unknown) => void
  onInspectRoster?: () => void
  onInspectQueue?: () => void
}) {
  useLiveLocale()

  const { base, overview } = useSupervisor()
  const summary = useSummaries((s) => (sessionKey ? s[sessionKey] : undefined))
  const [refreshing, setRefreshing] = useState(false)
  const [refreshed, setRefreshed] = useState<SessionUsageInfo>()
  const { backend, context, meetingContext } = info
  const effectiveRole = meeting
    ? (role || summary?.role || 'group-manager')
    : (role || summary?.role || undefined)
  const effectiveMeetingType = meetingType ?? summary?.meeting_type
  const effectiveMeetingIcon = meetingIcon ?? summary?.meeting_icon
  const backendIcon = (
    <RoleIcon
      sessionKey={meeting && role ? undefined : sessionKey}
      role={effectiveRole}
      icon={roleIcon}
      fallback={meeting ? 'gavel' : 'bot'}
      size={13}
    />
  )
  const meetingSharedIcon = (
    <MeetingIcon type={effectiveMeetingType} icon={effectiveMeetingIcon} size={13} />
  )
  const acp = backend?.kind === 'acp'
  const isEn = getLocale() === 'en-US'
  const quotaDriver = acp ? resolveQuotaDriver(backend, info.usage?.pool) : undefined
  const activeQuota =
    quotaDriver === 'codex'
      ? overview?.codex_quota
      : quotaDriver === 'antigravity'
        ? overview?.agy_quota
        : undefined
  const usage = acp && (!info.usage || info.usage.stale || refreshed === info.usage)
    ? supervisorUsage(backend, activeQuota, info.usage?.pool) ?? info.usage
    : info.usage
  const serviceLabel = backend?.displayName || backend?.service || backend?.provider || backend?.kind
  const modelLabel = backend?.modelLabel || backend?.model
  const fullLabel = [serviceLabel, modelLabel].filter(Boolean).join(' · ')
  const compactModel = modelLabel || serviceLabel || ''
  const shortModel = compactModel.split(/\s+/).slice(0, 2).join(' ')
  const contextPercent = context?.percent ?? (context?.used != null && context.limit && context.limit > 0
    ? context.used / context.limit * 100 : undefined)
  const meetingPercent =
    meetingContext?.percent ??
    (meetingContext?.usedBytes != null && meetingContext.limitBytes != null && meetingContext.limitBytes > 0
      ? (meetingContext.usedBytes / meetingContext.limitBytes) * 100
      : undefined)
  const meetingFallback = meetingContext?.source === 'fallback_bytes'
  const meetingSourceNote = meetingContext?.source === 'fallback_bytes'
    ? (isEn ? 'fallback byte estimate' : '默认字节上限兜底')
    : meetingContext?.source === 'override_bytes'
      ? (isEn ? 'manual override' : '手动覆盖上限')
      : meetingContext?.thresholdPercent != null
        ? (isEn ? `${meetingContext.thresholdPercent}% manager window` : `主持窗口 ${meetingContext.thresholdPercent}%`)
        : (isEn ? 'triggers handoff_meeting' : '满额触发交接')
  async function refresh() {
    setRefreshing(true)
    try {
      await refreshQuota(base)
      // Prefer the just-published snapshot until the next host usage update.
      setRefreshed(info.usage)
    } catch (error) {
      report(error)
    } finally {
      setRefreshing(false)
    }
  }
  const queuePending = queueCount(info.queue)
  const showCacheTtl = info.cacheTtl != null && info.cacheTtl > 0
  const showQueue = queuePending != null && queuePending > 0
  if (!mode && !fullLabel && !context && !meetingContext && !usage && !showCacheTtl && !showQueue) return null
  const mgrValue = contextPercent == null
    ? `${context?.used ?? '—'} / ${context?.limit ?? '—'}`
    : `${Math.round(contextPercent)}%`
  const mtgValue = meetingPercent == null
    ? `${formatBytes(meetingContext?.usedBytes)} / ${formatBytes(meetingContext?.limitBytes)}`
    : `${meetingFallback ? '~' : ''}${Math.round(meetingPercent)}%`
  const modeInfo = mode ? compactModeCode(mode) : undefined

  const backendRows: Array<[string, string]> = []
  if (serviceLabel) backendRows.push([isEn ? 'Service' : '服务', String(serviceLabel)])
  if (modelLabel) backendRows.push([isEn ? 'Model' : '模型', String(modelLabel)])
  if (backend?.account) backendRows.push([isEn ? 'Account' : '账号', String(backend.account)])
  if (meeting) backendRows.push([isEn ? 'Owner' : '归属', isEn ? 'Group Manager' : '群聊主持'])

  const singleCtxRows: Array<[string, string]> = []
  if (context?.used != null || context?.limit != null) {
    singleCtxRows.push([isEn ? 'Used' : '已用', `${context?.used ?? '—'} Tokens`])
    singleCtxRows.push([isEn ? 'Limit' : '上限', `${context?.limit ?? '—'} Tokens`])
  }
  if (contextPercent != null) singleCtxRows.push([isEn ? 'Usage' : '占比', `${Math.round(contextPercent)}%`])

  const meetingCtxRows: Array<[string, string]> = []
  if (context) {
    meetingCtxRows.push([
      isEn ? 'Manager' : '主持',
      `${context.used ?? '—'} / ${context.limit ?? '—'}${contextPercent != null ? ` (${Math.round(contextPercent)}%)` : ''}`,
    ])
  }
  if (meetingContext) {
    meetingCtxRows.push([
      isEn ? 'Meeting' : '会议',
      `${formatBytes(meetingContext.usedBytes)} / ${formatBytes(meetingContext.limitBytes)} (${mtgValue})`,
    ])
    meetingCtxRows.push([isEn ? 'Source' : '来源', meetingSourceNote])
  }

  const usageRows: Array<[string, string]> = []
  if (usage?.kind === 'http_billing') {
    if (usage.balanceText || usage.balanceValue != null) {
      usageRows.push([isEn ? 'Balance' : '余额', String(usage.balanceText ?? usage.balanceValue)])
    }
    const remaining = usage.subscriptionRatio == null ? undefined : usage.subscriptionRatio * 100
    const subscription = usage.subscriptionText || (remaining == null ? undefined : `${Math.round(remaining)}%`)
    if (subscription) usageRows.push([isEn ? 'Subscription' : '订阅剩余', subscription])
  } else {
    if (backend?.account || usage?.pool) {
      usageRows.push([isEn ? 'Pool' : '账号 / 池', [backend?.account, usage?.pool].filter(Boolean).join(' · ')])
    }
    const windows = usage?.windows
    for (const period of periods) {
      const b = Array.isArray(windows)
        ? windows.find((w) => (w.window || w.label) === period)
        : windows?.[period]
      const left = percent(b)
      const cd = formatQuotaCountdown(b?.resetAt)
      usageRows.push([period, `${left == null ? '—' : `${Math.round(left)}%`}${cd ? ` · ${cd}` : ''}`])
    }
  }

  const meetingCtxTriggerContent = (
    <>
      {context && (
        <span
          className="inline-flex items-center gap-1"
          data-footer-manager-ctx=""
          data-tone={tone(contextPercent, 'context')}
        >
          {backendIcon}
          <span>{mgrValue}</span>
        </span>
      )}
      {context && <span className="opacity-45">·</span>}
      <span
        className="inline-flex items-center gap-1"
        data-footer-meeting-ctx=""
        data-tone={tone(meetingPercent, 'context')}
      >
        {meetingSharedIcon}
        <span>{mtgValue}</span>
      </span>
    </>
  )

  return (
    <div role="status" className="zn-status-bar zn-chat-status overflow-x-auto overflow-y-hidden whitespace-nowrap tabular-nums">
      <div className="zn-chat-status-row">
        {mode && modeInfo && (
          <HoverCard
            content={
              <HoverCardContent
                title={isEn ? 'Vim Mode' : 'Vim 模式'}
                badge={modeInfo.code}
                rows={[[isEn ? 'State' : '状态', mode]]}
                readOnly
              />
            }
          >
            <span className="zn-ft-item zn-ft-mode" data-insert={modeInfo.isInsert ? 'true' : undefined} tabIndex={0}>
              {modeInfo.code}
            </span>
          </HoverCard>
        )}
        {fullLabel && (
          <HoverCard
            content={
              <HoverCardContent
                title={meeting ? (isEn ? 'Manager Backend' : '主持后端') : (isEn ? 'Session Backend' : '会话后端')}
                icon={backendIcon}
                badge={acp ? 'ACP' : backend?.kind?.toUpperCase()}
                rows={backendRows}
                readOnly
              />
            }
          >
            <span className="zn-ft-item" data-footer-backend="" tabIndex={0} aria-label={fullLabel}>
              {backendIcon}
              {shortModel !== compactModel ? (
                <>
                  <span className="zn-chat-ctx-full zn-ft-model">{compactModel}</span>
                  <span className="zn-chat-ctx-compact zn-ft-model">{shortModel}</span>
                </>
              ) : (
                <span className="zn-ft-model">{compactModel}</span>
              )}
            </span>
          </HoverCard>
        )}
        {meeting && meetingContext ? (
          <HoverCard
            content={
              <HoverCardContent
                title={isEn ? 'Context Windows' : '上下文水位'}
                icon={meetingSharedIcon}
                rows={meetingCtxRows}
                actionHint={onInspectRoster ? (isEn ? 'Click to open members' : '点击展开会议成员') : undefined}
                readOnly={!onInspectRoster}
              />
            }
          >
            {onInspectRoster ? (
              <button
                type="button"
                data-meeting-context=""
                className="zn-ft-btn"
                aria-label={isEn ? 'Inspect meeting members' : '查看会议成员'}
                onClick={onInspectRoster}
              >
                {meetingCtxTriggerContent}
              </button>
            ) : (
              <span data-meeting-context="" className="zn-ft-item" tabIndex={0}>
                {meetingCtxTriggerContent}
              </span>
            )}
          </HoverCard>
        ) : (
          context && (
            <HoverCard
              content={
                <HoverCardContent
                  title={isEn ? 'Context Window' : '上下文窗口'}
                  icon={<Glyph name="gauge" size={13} />}
                  badge={contextPercent != null ? `${Math.round(contextPercent)}%` : undefined}
                  badgeTone={tone(contextPercent, 'context')}
                  rows={singleCtxRows}
                  readOnly
                />
              }
            >
              <span className="zn-ft-item" data-tone={tone(contextPercent, 'context')} tabIndex={0}>
                <Glyph name="gauge" size={13} />
                <span>{contextPercent == null ? `${context.used ?? '—'} / ${context.limit ?? '—'}` : `${Math.round(contextPercent)}%`}</span>
              </span>
            </HoverCard>
          )
        )}
        {(usage || acp) && (
          <span className="inline-flex shrink-0 items-center gap-0.5">
            <HoverCard
              content={
                <HoverCardContent
                  title={usage?.kind === 'http_billing' ? (isEn ? 'Billing Usage' : '账单用量') : (isEn ? 'ACP Quota' : 'ACP 配额')}
                  icon={usage?.kind === 'http_billing' ? <Glyph name="wallet" size={13} /> : undefined}
                  badge={usage?.stale ? (isEn ? 'Stale' : '过期') : undefined}
                  badgeTone={usage?.stale ? 'warn' : undefined}
                  rows={usageRows}
                  readOnly={!acp}
                  actionHint={acp ? (isEn ? 'Use refresh icon to update' : '点击右侧图标刷新') : undefined}
                />
              }
            >
              <span className="zn-ft-item" tabIndex={0}>
                <Usage usage={usage} />
                {usage?.stale && (
                  <span
                    className="ml-0.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                    data-stale-dot=""
                    aria-label={tr('sessions.lastKnownUsageMayBeStale')}
                  />
                )}
              </span>
            </HoverCard>
            {acp && (
              <HoverCard
                content={
                  <HoverCardContent
                    title={isEn ? 'Refresh Quota' : '刷新配额'}
                    icon={<Glyph name="refresh" size={13} />}
                    rows={[[isEn ? 'Source' : '通道', 'Supervisor']]}
                    actionHint={isEn ? 'Click to refresh' : '点击立即刷新'}
                  />
                }
              >
                <button
                  type="button"
                  className={`inline-flex h-5 w-5 items-center justify-center rounded text-accent hover:bg-paper-200/80 disabled:opacity-50 ${refreshing ? 'motion-safe:animate-spin' : ''}`}
                  aria-label={tr('sessions.refreshQuota')}
                  disabled={refreshing}
                  onClick={() => void refresh()}
                >
                  <Glyph name="refresh" size={12} />
                </button>
              </HoverCard>
            )}
          </span>
        )}
        {showCacheTtl && (
          <HoverCard
            content={
              <HoverCardContent
                title={isEn ? 'Prompt Cache' : '提示词缓存'}
                icon={<Glyph name="clock" size={13} />}
                rows={[[isEn ? 'TTL' : '剩余 TTL', `${info.cacheTtl}s`]]}
                readOnly
              />
            }
          >
            <span className="zn-ft-item" tabIndex={0}>
              <Glyph name="clock" size={13} />
              <span>{info.cacheTtl}s</span>
            </span>
          </HoverCard>
        )}
        {showQueue && (
          <HoverCard
            content={
              <HoverCardContent
                title={isEn ? 'Queued Messages' : '排队消息'}
                icon={<Glyph name="layers" size={13} />}
                rows={[[isEn ? 'Pending' : '待发送', `${queuePending}`]]}
                actionHint={onInspectQueue ? (isEn ? 'Click to view queue' : '点击展开队列') : undefined}
                readOnly={!onInspectQueue}
              />
            }
          >
            {onInspectQueue ? (
              <button
                type="button"
                className="zn-ft-btn"
                data-footer-queue=""
                aria-label={isEn ? 'Inspect queued messages' : '展开排队消息'}
                onClick={onInspectQueue}
              >
                <Glyph name="layers" size={13} />
                <span>{queuePending}</span>
              </button>
            ) : (
              <span className="zn-ft-item" data-footer-queue="" tabIndex={0}>
                <Glyph name="layers" size={13} />
                <span>{queuePending}</span>
              </span>
            )}
          </HoverCard>
        )}
      </div>
    </div>
  )
}
