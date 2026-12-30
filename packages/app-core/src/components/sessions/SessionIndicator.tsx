import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useEffect } from 'react'
import { webWorkspace } from '../../lib/web-workspace'
import { sessionDot, type SessionSummary, type SessionWorktreeBadge } from '@shared/web-chat'
import { Glyph, roleGlyph } from '../supervisor/Glyph'
import { useMeetingIcons, useRoleIcons, useSummaries } from './summary'
import './sessions.css'

const labels = {
  get idle() { return tr('sessions.idle') },
  get running() { return tr('sessions.running') },
  get waiting_input() { return tr('sessions.awaitingUserInput') },
  get waiting_ask() { return tr('nav.awaitingApproval') },
  get completed_unread() { return tr('sessions.completedUnread') },
  get failed() { return tr('sessions.failed') },
  get read_only() { return tr('sessions.readOnly') },
}
export function SessionIndicator({
  sessionKey,
  fallback,
  runningOnly = false,
}: {
  sessionKey: string
  fallback?: SessionSummary
  runningOnly?: boolean
}) {
  useLiveLocale()

  const summary = useSummaries((state) => state[sessionKey]) ?? fallback ?? {}
  const state = sessionDot(summary)
  // The session list groups queued work with running work. Tabs show only live execution.
  if (runningOnly && (state !== 'running' || summary.execution_state !== 'running')) return null
  const label =
    state === 'read_only'
      ? summary.action_permissions?.read_only_reason ||
        (summary.locked_by_local_nvim ? tr('sessions.busyInLocalNeovim') : summary.archived ? tr('sessions.archived') : tr('sessions.readOnly'))
      : labels[state]
  return <span className="zn-session-dot" role="img" data-state={state} aria-label={label} title={label} />
}
export function RoleIcon({
  sessionKey,
  role,
  icon,
  size = 14,
  fallback = 'bot',
}: {
  sessionKey?: string
  role?: string | null
  icon?: string
  size?: number
  fallback?: Parameters<typeof roleGlyph>[1]
}) {
  const tabRole = useSummaries((state) => (sessionKey ? state[sessionKey]?.role : undefined))
  const name = (role || tabRole || '').replace(/^@/, '')
  const token = useRoleIcons((icons) => icons.get(name))
  const glyph = roleGlyph(icon || token, fallback)
  return (
    <span
      data-role-icon={glyph}
      title={name ? '@' + name : undefined}
      className="inline-flex shrink-0 align-middle"
    >
      <Glyph name={glyph} size={size} />
    </span>
  )
}

let loading: Promise<void> | undefined
function loadMeetingIcons() {
  const icons = useMeetingIcons.getState()
  if (loading || icons.size || !webWorkspace.apiBase) return
  const id = webWorkspace.projectId
  const path = webWorkspace.apiBase + '/maxa/supervisor/v1/meetings/catalog'
  loading = fetch(id ? path + '?project_id=' + encodeURIComponent(id) : path, { credentials: 'same-origin' })
    .then(async (response) => {
      if (!response.ok) return
      const { items }: { items: { type: string; icon?: string }[] } = await response.json()
      if (Array.isArray(items) && useMeetingIcons.getState() === icons)
        useMeetingIcons.setState(new Map(items.map((p) => [p.type, p.icon || 'users'])), true)
    })
    .catch(() => {
      /* The cached tab token or users glyph still works offline. */
    })
    .finally(() => {
      loading = undefined
    })
}
export function MeetingIcon({
  type,
  icon,
  size = 14,
}: {
  type?: string | null
  icon?: string
  size?: number
}) {
  useLiveLocale()

  const token = useMeetingIcons((icons) => icons.get(type || ''))
  useEffect(() => {
    if (type && !icon && !token) loadMeetingIcons()
  }, [type, icon, token])
  const glyph = roleGlyph(icon || token, 'users')
  return (
    <span data-meeting-icon={glyph} title={type || tr('sessions.meeting')} className="inline-flex shrink-0 align-middle">
      <Glyph name={glyph} size={size} />
    </span>
  )
}

export function SessionIcon({ sessionKey, fallback }: { sessionKey: string; fallback?: SessionSummary }) {
  const summary = useSummaries((s) => s[sessionKey])
  const meta = { ...fallback, ...summary }
  return meta.session_mode === 'meeting' ||
    (!meta.session_mode && (meta.meeting_icon || sessionKey.startsWith('web:meeting:'))) ? (
    <MeetingIcon type={meta.meeting_type} icon={meta.meeting_icon} />
  ) : (
    <RoleIcon role={meta.role || meta.default_role} />
  )
}

export function Generation({
  sessionKey,
  value,
  header,
}: {
  sessionKey?: string
  value?: number
  header?: boolean
}) {
  useLiveLocale()

  const summaryGen =
    useSummaries((s) => (sessionKey ? s[sessionKey]?.handoff_generation : undefined)) ?? 0
  const generation = Math.max(summaryGen, value ?? 0, 1)
  if (!Number.isSafeInteger(generation) || generation < 2) return null
  return (
    <span
      className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-paper-300/70 px-1.5 font-mono text-[11px] text-ink-600"
      title={tr('sessions.sessionGeneration01Handoffs', {0: generation, 1: generation - 1})}
    >
      <Glyph name="history" size={10} />
      <span>{header ? tr('sessions.generation0', {0: generation}) : `G${generation}`}</span>
    </span>
  )
}

export function WorktreeBadge({
  badge,
  compact = false,
}: {
  badge?: SessionWorktreeBadge | null
  compact?: boolean
}) {
  if (!badge) return null
  const iconSize = compact ? 11 : 12
  return (
    <span
      className={compact ? 'zn-session-worktree-badge' : 'zn-chat-chip zn-chat-worktree-chip'}
      data-worktree-badge=""
      data-removed={badge.removed ? 'true' : undefined}
      data-different={badge.isDifferentFromActive ? 'true' : undefined}
      title={badge.title}
      aria-label={badge.title}
    >
      <span className="inline-flex shrink-0 opacity-80">
        <Glyph name="git-branch" size={iconSize} />
      </span>
      <span className="truncate">{badge.label}</span>
    </span>
  )
}
