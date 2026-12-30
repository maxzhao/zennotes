import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import type { Quota } from '@zennotes/bridge-contract/supervisor'
import type { SessionBackendInfo, SessionInfo, SessionUsageInfo, SessionUsageWindow } from '@zennotes/bridge-contract/web-chat'
import { refreshQuota, useSupervisor } from '../supervisor/feed'
import { queueCount } from './channel'

const periods = ['5h', 'weekly'] as const

// Mirror Neovim's `maxa.session.status.billing` countdown formatting exactly.
export function formatQuotaCountdown(resetAt?: number | null, nowSec = Math.floor(Date.now() / 1000)): string {
  if (typeof resetAt !== 'number' || !Number.isFinite(resetAt) || resetAt <= 0) return ''
  const resetSec = resetAt > 1e12 ? resetAt / 1000 : resetAt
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

// The supervisor cache is available even for sleeping hosts and locked history.
export function supervisorUsage(backend: SessionBackendInfo, quota?: Quota): SessionUsageInfo | undefined {
  const model = backend.model?.toLowerCase() ?? ''
  const pool = model.startsWith('gemini') ? 'gemini' : /^(claude|gpt)/.test(model) ? '3p' : undefined
  if (!pool || !quota) return
  const id = backend.account || quota.default_account_id
  const account = quota.accounts?.find((a) => id ? a.account_id === id : a.is_default)
  if (!account && (quota.accounts?.length || (id && id !== quota.default_account_id))) return
  const buckets = (account?.groups ?? quota.groups)?.flatMap((g) => g.buckets)
  const windows = periods.map((window) => {
    const bucket = account?.pools?.[pool]?.[window] ?? buckets?.find(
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

function Usage({ usage }: { usage?: SessionUsageInfo }) {
  useLiveLocale()

  const windows = usage?.kind === 'http_billing' ? undefined : usage?.windows
  const buckets = periods.map((period, i) =>
    Array.isArray(windows)
      ? windows.find((w) => (w.window || w.label) === period) ?? windows.filter((w) => !w.window)[i]
      : windows?.[period],
  )
  const hasReset = buckets.some((b) => typeof b?.resetAt === 'number' && Number.isFinite(b.resetAt) && b.resetAt > 0)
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
    return <>
      {balance != null && <span data-tone={tone(usage.balanceValue, 'balance')}>{tr('sessions.balance')} {balance}</span>}
      {balance != null && subscription && ' · '}
      {subscription && <span data-tone={tone(remaining, 'remaining')}>{tr('sessions.subscription')} {subscription}</span>}
      {balance == null && !subscription && (usage.loading ? tr('sessions.loadingUsage') : tr('sessions.usage'))}
    </>
  }
  return periods.map((period, i) => {
    const bucket = buckets[i]
    const left = percent(bucket)
    const countdown = formatQuotaCountdown(bucket?.resetAt, nowSec)
    const label = countdown || period
    return <span key={period}>{i > 0 && ' · '}<span data-tone={tone(left, 'remaining')} title={countdown ? `${period} · ${countdown}` : undefined}>
      {label} {left == null ? '—' : `${Math.round(left)}%`}
    </span></span>
  })
}

export function SessionFooter({ info, meeting, mode, report }: {
  info: SessionInfo
  meeting: boolean
  mode?: string
  report: (error: unknown) => void
}) {
  useLiveLocale()

  const { base, overview } = useSupervisor()
  const [refreshing, setRefreshing] = useState(false)
  const [refreshed, setRefreshed] = useState<SessionUsageInfo>()
  const { backend, context } = info
  const acp = backend?.kind === 'acp'
  const usage = acp && (!info.usage || info.usage.stale || refreshed === info.usage)
    ? supervisorUsage(backend, overview?.agy_quota) ?? info.usage
    : info.usage
  const label = [backend?.displayName || backend?.service || backend?.provider || backend?.kind,
    backend?.modelLabel || backend?.model].filter(Boolean).join(' · ')
  const contextPercent = context?.percent ?? (context?.used != null && context.limit && context.limit > 0
    ? context.used / context.limit * 100 : undefined)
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
  if (!mode && !label && !context && !usage && info.cacheTtl == null && queuePending == null) return null
  return (
    <div role="status" className="zn-status-bar zn-chat-status overflow-x-auto overflow-y-hidden whitespace-nowrap tabular-nums">
      {mode && <span className="font-mono text-ink-400">{mode}</span>}
      {label && <span title={meeting
        ? tr('sessions.groupManagerServiceModelAndUsageSee') : label}>
        {meeting && (""+tr('sessions.manager')+" ")}{label}
      </span>}
      {context && <span data-tone={tone(contextPercent, 'context')}>
        {tr('sessions.context')} {contextPercent == null ? `${context.used ?? '—'} / ${context.limit ?? '—'} Tokens` : `${Math.round(contextPercent)}%`}
      </span>}
      {(usage || acp) && <span>
        <Usage usage={usage} />
        {usage?.stale && <small title={tr('sessions.lastKnownUsageMayBeStale')}>{tr('sessions.old')}</small>}
        {acp && <button type="button" className="ml-1 inline-flex h-6 w-6 items-center justify-center align-middle text-accent disabled:opacity-50"
          title={tr('sessions.refreshQuotaFromSupervisorWithoutWakingNeovim')} aria-label={tr('sessions.refreshQuota')} disabled={refreshing}
          onClick={() => void refresh()}>{refreshing ? '…' : '↻'}</button>}
      </span>}
      {info.cacheTtl != null && <span>{tr('sessions.cache')} {info.cacheTtl}s</span>}
      {queuePending != null && <span>{tr('sessions.queue')} {queuePending}</span>}
    </div>
  )
}
