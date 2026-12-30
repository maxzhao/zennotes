import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../lib/i18n'
import { localizedTitle } from '@shared/i18n'
import { useI18n } from '../lib/i18n'
import { usePreferences, editPreferences } from '../lib/server-preferences'
import { readPins, rankActivities, movePin } from '../lib/activity-order'
import { useActivityController, type Activity } from './useActivityController'
import { focusEditorNormalMode } from '../lib/editor-focus'
import { useStore } from '../store'
import { Glyph } from './supervisor/Glyph'
import { closeKnowledgeForExternalNavigation } from '../lib/knowledge-panel'
import {
  lazy,
  Suspense,
  useId,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { updateLeaf } from '../lib/pane-layout'
import { useActivityDrag } from '../lib/use-activity-drag'
import { openApprovals, type ApprovalsCenterTab } from './sessions/navigation'
import { createPortal } from 'react-dom'
import './supervisor/supervisor.css'
import { useSupervisor } from './supervisor/feed'
import { useExtensions, extensionIconURL } from './ExtensionHost'
import { globalExtensionTabPath } from '../lib/extension-path'
import { webWorkspace } from '../lib/web-workspace'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { VaultBadge } from './VaultBadge'
import { DocumentIcon, SettingsIcon } from './icons'
import { appUpdateBadgeLabel, useAppUpdateState } from '../lib/app-update-state'
import {
  activityBarThickness,
  useActivityBarBadges,
  useActivityBarPeek,
  useActivityBarPrefs,
  type ActivityBarPosition,
  type ActivityBarSize,
  type ActivityBarStyle,
} from '../lib/activity-bar-prefs'
import { ContextMenu } from './ContextMenu'
import { toggleWorktreeBar, useWorktreeBarCollapsed } from './WorktreeSwitcher'

const RAIL_WIDTH_CLASSES: Record<ActivityBarSize, Record<ActivityBarStyle, string>> = {
  small: { 'icon-text': 'w-[60px]', compact: 'w-[52px]', 'icon-only': 'w-[44px]' },
  medium: { 'icon-text': 'w-[72px]', compact: 'w-[60px]', 'icon-only': 'w-[52px]' },
  large: { 'icon-text': 'w-[88px]', compact: 'w-[74px]', 'icon-only': 'w-[64px]' },
}
const ITEM_CLASSES: Record<ActivityBarSize, Record<ActivityBarStyle, string>> = {
  small: {
    'icon-only': 'px-0.5 py-2',
    compact: 'gap-0.5 px-0.5 py-1 text-[9px] leading-tight',
    'icon-text': 'gap-0.5 px-0.5 py-1.5 text-[10px] leading-tight',
  },
  medium: {
    'icon-only': 'px-1 py-2.5',
    compact: 'gap-0.5 px-0.5 py-1.5 text-[10px] leading-tight',
    'icon-text': 'gap-1 px-1 py-2 text-xs leading-tight',
  },
  large: {
    'icon-only': 'px-1 py-3',
    compact: 'gap-1 px-1 py-2 text-xs leading-tight',
    'icon-text': 'gap-1.5 px-1.5 py-2.5 text-sm leading-tight',
  },
}
const ICON_SLOT_CLASSES: Record<ActivityBarSize, { normal: string; compact: string }> = {
  small: { normal: 'h-[22px] w-[22px] text-base', compact: 'h-5 w-5 text-sm' },
  medium: { normal: 'h-7 w-7 text-lg', compact: 'h-6 w-6 text-base' },
  large: { normal: 'h-8 w-8 text-xl', compact: 'h-7 w-7 text-lg' },
}
const FALLBACK_ITEM_HEIGHT: Record<ActivityBarSize, Record<ActivityBarStyle, number>> = {
  small: { 'icon-only': 48, compact: 48, 'icon-text': 54 },
  medium: { 'icon-only': 52, compact: 55, 'icon-text': 68 },
  large: { 'icon-only': 64, compact: 68, 'icon-text': 80 },
}
const ICON_PIXEL_SIZE: Record<ActivityBarSize, number> = { small: 18, medium: 24, large: 28 }
const BELL_FONT_SIZE: Record<ActivityBarSize, number> = { small: 20, medium: 26, large: 30 }
const BADGE_PIXEL_SIZE: Record<ActivityBarSize, number> = { small: 22, medium: 28, large: 34 }

function computeFloatingPopoverStyle(
  trigger: HTMLElement | null,
  position: ActivityBarPosition,
  size: ActivityBarSize,
  style: ActivityBarStyle,
  panelWidth: number,
): React.CSSProperties {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const thick = activityBarThickness(size, style, position)
  const clampedW = Math.min(panelWidth, Math.max(180, vw - 16))
  const rect = trigger?.getBoundingClientRect()
  if (position === 'right') {
    const rightAnchor = rect ? rect.left - 6 : vw - thick - 6
    const left = Math.max(8, Math.min(vw - clampedW - 8, rightAnchor - clampedW))
    const top = Math.max(8, Math.min(vh - 160, rect ? rect.top : 64))
    return { left, top }
  }
  if (position === 'bottom') {
    const left = Math.max(8, Math.min(vw - clampedW - 8, rect ? rect.left : 10))
    const bottom = Math.max(8, rect ? vh - rect.top + 6 : thick + 8)
    return { left, bottom, top: 'auto' }
  }
  const leftAnchor = rect ? rect.right + 6 : thick + 6
  const left = Math.max(8, Math.min(vw - clampedW - 8, leftAnchor))
  const top = Math.max(8, Math.min(vh - 160, rect ? rect.top : 64))
  return { left, top }
}
import { useWebFullscreen } from '../lib/web-fullscreen'
import { isProjectTerminalSupported, useProjectTerminal } from '../lib/project-terminal-state'
import {
  formatGitSummaryTooltip,
  useExtensionViewBadges,
  useGitSummaryStore,
  useGitSummarySync,
  type ExtensionViewBadge,
} from '../lib/project-git'
import { useWorktree } from './sessions/workbench'

const pickup = 'scale-95 ring-2 ring-inset ring-accent/60'

export function ActivityItem({
  label,
  title = label,
  directory = false,
  popup,
  active,
  accessibleName = title,
  disabled,
  badge,
  children,
  onClick,
  onContextMenu,
  dragging,
}: {
  label: string
  title?: string
  popup?: { id: string; expanded: boolean }
  directory?: boolean
  active?: boolean
  accessibleName?: string
  disabled?: boolean
  badge?: ReactNode
  children: ReactNode
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void
  dragging?: boolean
  onContextMenu?: (event: MouseEvent<HTMLButtonElement>) => void
}): JSX.Element {
  const barStyle = useActivityBarPrefs((s) => s.style)
  const barSize = useActivityBarPrefs((s) => s.size)
  const iconOnly = barStyle === 'icon-only'
  const compact = barStyle === 'compact'
  return (
    <button
      type="button"
      title={title}
      aria-expanded={directory ? active : popup?.expanded}
      aria-controls={popup?.id}
      aria-haspopup={popup ? 'dialog' : undefined}
      aria-label={accessibleName}
      disabled={disabled}
      aria-current={active ? 'page' : undefined}
      data-dragging={dragging || undefined}
      onClick={onClick}
      onContextMenu={onContextMenu}
      className={`zn-activity-item relative flex w-full shrink-0 flex-col items-center justify-center rounded-lg disabled:cursor-not-allowed ${dragging ? pickup : ''} ${
        ITEM_CLASSES[barSize][barStyle]
      } ${active ? 'bg-paper-300/70 text-ink-900' : 'text-ink-600 [@media(hover:hover)]:hover:bg-paper-200/70'}`}
    >
      {active && <span aria-hidden="true" className="zn-activity-active-bar absolute inset-y-2 left-0 w-1 rounded bg-accent" />}
      <span
        aria-hidden="true"
        className={`zn-activity-icon flex shrink-0 items-center justify-center leading-none ${compact ? ICON_SLOT_CLASSES[barSize].compact : ICON_SLOT_CLASSES[barSize].normal}`}
      >
        {children}
      </span>
      {badge}
      {!iconOnly && <span className="w-full truncate whitespace-nowrap text-center leading-tight">{label}</span>}
    </button>
  )
}
export function ExtensionGlyph({ url, fallback }: { url: string; fallback: string }): JSX.Element {
  const [loadedURL, setLoadedURL] = useState('')
  useEffect(() => {
    let current = true
    const image = new Image()
    image.onload = () => {
      if (current) setLoadedURL(url)
    }
    image.onerror = () => {
      if (current) setLoadedURL('')
    }
    image.src = url
    return () => {
      current = false
    }
  }, [url])
  return loadedURL === url ? (
    <span
      className="zn-extension-glyph bg-current"
      style={{
        maskImage: `url("${url}")`,
        WebkitMaskImage: `url("${url}")`,
        maskSize: 'contain',
        WebkitMaskSize: 'contain',
        maskRepeat: 'no-repeat',
        WebkitMaskRepeat: 'no-repeat',
        maskPosition: 'center',
        WebkitMaskPosition: 'center',
        maskMode: 'alpha',
      }}
    />
  ) : (
    <span className="zn-extension-glyph flex items-center justify-center leading-none">{fallback}</span>
  )
}
const calendarIcon = (
  <svg
    aria-hidden="true"
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
    <path d="M3.5 9.5h17M8 3v4M16 3v4M7.5 13.5h3M7.5 17h6" />
  </svg>
)

const QuickApprovals = lazy(() => import('./supervisor/QuickApprovals'))
const TerminalPopoverContent = lazy(() =>
  import('./ProjectTerminal').then((m) => ({ default: m.TerminalPopoverContent })),
)
import type { SupervisorOverview } from '@zennotes/bridge-contract/supervisor'
import type { SessionSummary } from '@shared/web-chat'
import { useWorkspaceNotices } from './sessions/desktop'
import {
  collectScopedHostOccupancies,
  isGlobalApprovalProjectId,
  matchesSessionSummaryScope,
  resolveAllowedProjects,
  type WorkspaceActivityScope,
} from './sessions/scope'
import { askKey, useSettled, useSummaries } from './sessions/summary'

const EXECUTING_MANDATE_STATUSES = new Set(['queued', 'running', 'repairing'])

export function formatActivityBadge(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return ''
  return count > 99 ? '99+' : String(Math.floor(count))
}

export function activeSessionCount(
  overview?: Pick<SupervisorOverview, 'active_mandates' | 'fleet' | 'global_host'>,
  summaries?: Record<string, SessionSummary>,
  scope?: WorkspaceActivityScope,
): number {
  const isGlobal = scope?.global ?? true
  const allowedProjects = resolveAllowedProjects(overview, scope)
  const settled = new Set<string>()
  const active = new Set<string>()
  for (const [key, summary] of Object.entries(summaries ?? {})) {
    if (!key) continue
    if (!matchesSessionSummaryScope(key, summary.project_id, allowedProjects, isGlobal)) continue
    if (summary.execution_state === 'running' || summary.execution_state === 'queued') {
      active.add(key)
    } else if (summary.execution_state) {
      settled.add(key)
    }
  }
  for (const occ of collectScopedHostOccupancies(overview, allowedProjects, isGlobal)) {
    if (
      occ.session_key &&
      (occ.execution_state === 'running' || occ.execution_state === 'queued') &&
      !settled.has(occ.session_key)
    ) {
      active.add(occ.session_key)
    }
  }
  for (const mandate of overview?.active_mandates ?? []) {
    if (!EXECUTING_MANDATE_STATUSES.has(mandate.status)) continue
    if (!allowedProjects.has(mandate.project_id)) continue
    const key = mandate.value?.thread_key || `mandate:${mandate.id}`
    if (!settled.has(key)) active.add(key)
  }
  return active.size
}

function SessionsCountTracker({ onCount }: { onCount: (count: number) => void }) {
  const { overview, global } = useSupervisor()
  const summaries = useSummaries()
  const projectIds = !global
    ? [overview?.fleet[0]?.project_id, webWorkspace.projectId].filter((id): id is string => !!id)
    : undefined
  const count = activeSessionCount(overview, summaries, {
    global,
    projectIds,
  })
  useEffect(() => {
    onCount(count)
    useActivityBarBadges.setState({ runningSessions: count })
  }, [count, onCount])
  return null
}

function GitSummaryTracker() {
  const { project, tree } = useWorktree()
  useGitSummarySync(project ? tree?.path : undefined)
  const gitSummary = useGitSummaryStore((s) => s.summary)
  useEffect(() => {
    useActivityBarBadges.setState({
      gitTotalCount: gitSummary?.badge.total_count ?? 0,
      gitHasConflicts: !!gitSummary?.badge.has_conflicts,
      gitTooltip: gitSummary ? formatGitSummaryTooltip(gitSummary) : undefined,
    })
  }, [gitSummary])
  return null
}

function renderExtensionBadge(badge?: ExtensionViewBadge): ReactNode {
  if (!badge || badge.count <= 0) return undefined
  const label = formatActivityBadge(badge.count)
  if (!label) return undefined
  const tone = badge.tone ?? 'accent'
  const toneClass =
    tone === 'danger'
      ? 'bg-red-600 text-white'
      : tone === 'neutral'
        ? 'bg-ink-600 text-paper-50'
        : 'bg-accent text-paper-50'
  return (
    <span
      aria-hidden="true"
      data-extension-view-badge=""
      data-badge-tone={tone}
      className={`pointer-events-none absolute right-0.5 top-0.5 inline-flex h-4 min-w-4 max-w-[calc(100%-4px)] items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none tabular-nums ring-2 ring-paper-100 ${toneClass}`}
    >
      {label}
    </span>
  )
}
export function Notifications({
  controller,
  onOpen,
}: {
  controller: ReturnType<typeof useActivityController>
  onOpen?: () => void
}) {
  useLiveLocale()

  const { notifications: expanded, setNotifications: setExpanded } = controller
  const barStyle = useActivityBarPrefs((s) => s.style)
  const barSize = useActivityBarPrefs((s) => s.size)
  const barPosition = useActivityBarPrefs((s) => s.position)
  useWorkspaceNotices()
  const { overview, global } = useSupervisor()
  const settled = useSettled()
  const pendingCount = global
    ? (overview?.needs_you ?? []).filter(
        (c) =>
          c.status === 'pending' &&
          isGlobalApprovalProjectId(c.project_id) &&
          !settled.has(askKey(c.request_id)),
      ).length
    : Math.max(
        0,
        (overview?.needs_you_count ?? 0) -
          (overview?.needs_you.filter((c) => settled.has(askKey(c.request_id))).length ?? 0),
      )
  const unreadCount = Math.max(0, overview?.unread_notifications_count ?? 0)
  const count = pendingCount + unreadCount
  const otherPending = global
    ? (overview?.needs_you ?? []).some(
        (c) =>
          c.status === 'pending' &&
          !isGlobalApprovalProjectId(c.project_id) &&
          !settled.has(askKey(c.request_id)),
      )
    : !!overview?.other_pending_count
  const otherUnread = (overview?.other_unread_notifications_count ?? 0) > 0
  const other = otherPending || otherUnread
  useEffect(() => {
    useActivityBarBadges.setState({
      pendingCount,
      unreadCount,
      otherPending,
      otherUnread,
    })
  }, [pendingCount, unreadCount, otherPending, otherUnread])
  const popover = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const prevCountRef = useRef<number | null>(null)
  const id = useId()
  useEffect(() => {
    const panel = popover.current!
    if (typeof panel.showPopover === 'function') {
      if (expanded) panel.showPopover()
      else if (panel.matches(':popover-open')) panel.hidePopover()
    }
  }, [expanded])
  // Auto-hide only when settling drains the popover's pending count (> 0 -> 0);
  // manually opening an empty popover must stay open so the user can inspect it.
  useEffect(() => {
    if (!expanded) {
      prevCountRef.current = null
      return
    }
    if (prevCountRef.current !== null && prevCountRef.current > 0 && count === 0) {
      const panel = popover.current
      if (panel && typeof panel.hidePopover === 'function' && panel.matches(':popover-open')) {
        panel.hidePopover()
      }
      setExpanded(false)
      prevCountRef.current = null
      return
    }
    prevCountRef.current = count
  }, [expanded, count, setExpanded])
  useEffect(() => {
    if (!expanded) return
    const panel = popover.current!
    panel.focus()
    const closePopover = () => {
      if (typeof panel.hidePopover === 'function' && panel.matches(':popover-open')) {
        panel.hidePopover()
      }
      setExpanded(false)
    }
    function outside(e: Event) {
      if (!panel.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) closePopover()
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        closePopover()
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [expanded])
  function closePopoverOnly() {
    if (
      popover.current &&
      typeof popover.current.hidePopover === 'function' &&
      popover.current.matches(':popover-open')
    ) {
      popover.current.hidePopover()
    }
    setExpanded(false)
  }
  function show(requestId = '', all = false, tab?: ApprovalsCenterTab) {
    closePopoverOnly()
    if (location.hash.startsWith('#ext/'))
      history.replaceState(history.state, '', location.pathname + location.search)
    openApprovals(requestId, all, tab)
    closeKnowledgeForExternalNavigation()
    onOpen?.()
  }
  return (
    <>
      <ActivityItem
        label={tr('nav.notifications')}
        active={controller.activeActivityId === 'notifications'}
        popup={{ id, expanded }}
        accessibleName={
          count
            ? pendingCount > 0 && unreadCount > 0
              ? `${tr('nav.notifications')} · ${pendingCount} 项待拍板，${unreadCount} 条未读通知`
              : pendingCount > 0
                ? '' + tr('nav.notifications2') + ' ' + pendingCount + (' ' + tr('nav.waitingForApproval') + '')
                : `${tr('nav.notifications')} · ${unreadCount} 条未读通知`
            : other
              ? otherPending
                ? tr('nav.notificationsOtherProjectsNeedApproval')
                : `${tr('nav.notifications')} · 其他项目有未读通知`
              : tr('nav.notifications')
        }
        onClick={(e) => {
          trigger.current = e.currentTarget
          controller.toggleActivity('notifications')
        }}
      >
        <span style={{ fontFamily: 'Symbols Nerd Font Mono', fontSize: BELL_FONT_SIZE[barSize], lineHeight: 1 }}>{'\uf0f3'}</span>
        {count > 0 ? (
          <span className="absolute right-1 top-1 min-w-4 rounded-full bg-accent px-1 text-[11px] font-semibold leading-4 text-paper-50">
            {count}
          </span>
        ) : (
          other && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-accent" />
        )}
      </ActivityItem>
      {createPortal(
        <div
          {...{ popover: 'manual' }}
          ref={popover}
          id={id}
          tabIndex={-1}
          role="dialog"
          data-activity-popover=""
          aria-label={tr('nav.quickApprovals')}
          className="fixed inset-auto z-[100] m-0 w-[380px] max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-paper-300 bg-paper-100 text-ink-900 shadow-xl outline-none"
          style={{
            ...computeFloatingPopoverStyle(trigger.current, barPosition, barSize, barStyle, 380),
            ...(!expanded && typeof HTMLElement.prototype.showPopover !== 'function'
              ? { display: 'none' }
              : {}),
          }}
        >
          {expanded && (
            <Suspense fallback={<p role="status">{tr('nav.loadingNotifications')}</p>}>
              <QuickApprovals show={show} onOpenSession={closePopoverOnly} />
            </Suspense>
          )}
        </div>,
        document.body,
      )}
    </>
  )
}
function TerminalPopover({
  controller,
  triggerRef,
}: {
  controller: ReturnType<typeof useActivityController>
  triggerRef: { current: HTMLButtonElement | null }
}) {
  const expanded = controller.terminalOpen
  const barStyle = useActivityBarPrefs((s) => s.style)
  const barSize = useActivityBarPrefs((s) => s.size)
  const barPosition = useActivityBarPrefs((s) => s.position)
  const popover = useRef<HTMLDivElement>(null)
  const id = useId()

  useEffect(() => {
    const panel = popover.current
    if (!panel || typeof panel.showPopover !== 'function') return
    if (expanded) panel.showPopover()
    else if (panel.matches(':popover-open')) panel.hidePopover()
  }, [expanded])

  useEffect(() => {
    if (!expanded) return
    const panel = popover.current!
    const closePopover = () => {
      if (typeof panel.hidePopover === 'function' && panel.matches(':popover-open')) {
        panel.hidePopover()
      }
      useProjectTerminal.getState().setOpen(false)
    }
    const outside = (e: Event) => {
      const target = e.target as Node | null
      if (!target) return
      // Keep popover alive while interacting with nested create/rename/delete dialogs.
      if (target instanceof Element && target.closest('dialog[open]')) return
      if (!panel.contains(target) && !triggerRef.current?.contains(target)) {
        closePopover()
      }
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (document.querySelector('dialog[open]')) return
      e.preventDefault()
      closePopover()
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [expanded, triggerRef])

  if (!expanded && typeof HTMLElement.prototype.showPopover !== 'function') {
    return null
  }
  return createPortal(
    <div
      {...{ popover: 'manual' }}
      ref={popover}
      id={id}
      tabIndex={-1}
      role="dialog"
      aria-label={tr('nav.neovimInstances')}
      data-terminal-popover=""
      data-activity-popover=""
      className="fixed inset-auto z-[100] m-0 w-[min(780px,calc(100vw-88px))] max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-paper-300 bg-paper-100 text-ink-900 shadow-xl outline-none"
      style={{
        ...computeFloatingPopoverStyle(triggerRef.current, barPosition, barSize, barStyle, 780),
        ...(!expanded && typeof HTMLElement.prototype.showPopover !== 'function'
          ? { display: 'none' }
          : {}),
      }}
    >
      {expanded && (
        <Suspense fallback={<p role="status" className="p-4 text-xs text-ink-500">{tr('supervisor.loading')}</p>}>
          <TerminalPopoverContent
            onClose={() => {
              const panel = popover.current
              if (panel && typeof panel.hidePopover === 'function' && panel.matches(':popover-open')) {
                panel.hidePopover()
              }
              useProjectTerminal.getState().setOpen(false)
            }}
          />
        </Suspense>
      )}
    </div>,
    document.body,
  )
}

export function ActivityBar({
  directorySessions,
  projectName,
  projectSeedName,
  projectIconUrl,
  canOpenProjectMenu,
  openProjectMenu,
}: {
  directorySessions?: [boolean, (open: boolean) => void]
  projectName: string
  projectSeedName?: string
  projectIconUrl?: string | null
  canOpenProjectMenu: boolean
  openProjectMenu: (event: MouseEvent<HTMLElement>) => void
}): JSX.Element {
  const multiProject = webWorkspace.mode === 'multi-project'
  const global = multiProject && webWorkspace.scope === 'global'
  const { locale, t } = useI18n()
  const isWeb = window.zen?.getAppInfo().runtime === 'web'
  const [runningSessions, setRunningSessions] = useState(0)
  const sessionsActive = isWeb ? runningSessions : 0
  const sessionBadgeLabel = formatActivityBadge(sessionsActive)
  const terminalConnected = useProjectTerminal((s) => s.connected)
  const terminalTriggerRef = useRef<HTMLButtonElement | null>(null)
  const extensions = useExtensions((s) => s.extensions)
  const singletons = useExtensions((s) => s.globalExtensions)
  const viewBadges = useExtensionViewBadges((s) => s.badges)
  const gitSummary = useGitSummaryStore((s) => s.summary)
  const barStyle = useActivityBarPrefs((s) => s.style)
  const barSize = useActivityBarPrefs((s) => s.size)
  const barPosition = useActivityBarPrefs((s) => s.position)
  const barHidden = useActivityBarPrefs((s) => s.hidden)
  const setBarPosition = useActivityBarPrefs((s) => s.setPosition)
  const setBarHidden = useActivityBarPrefs((s) => s.setHidden)
  const isPeeking = useActivityBarPeek((s) => s.peeking)
  const setPeeking = useActivityBarPeek((s) => s.setPeeking)
  const badgeSnapshot = useActivityBarBadges()
  const isBottom = barPosition === 'bottom'
  const isRight = barPosition === 'right'
  const barThickness = activityBarThickness(barSize, barStyle, barPosition)
  const iconPx = ICON_PIXEL_SIZE[barSize]
  const webFullscreen = useWebFullscreen()
  const update = useAppUpdateState()
  const badge = appUpdateBadgeLabel(update)
  const worktreeBarCollapsed = useWorktreeBarCollapsed((s) => s.collapsed)
  const [projectCtxMenu, setProjectCtxMenu] = useState<{ x: number; y: number } | null>(null)
  const navRef = useRef<HTMLElement>(null)
  const edgeRef = useRef<HTMLDivElement>(null)
  const edgeArmedRef = useRef(true)
  const focusRafRef = useRef<number>()
  const openTimerRef = useRef<ReturnType<typeof setTimeout>>()
  const closeTimerRef = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => {
    useActivityBarBadges.setState({ updateBadge: badge ?? undefined })
  }, [badge])
  const all: {
    canonicalId: string
    action: string
    label: string
    title?: string
    accessibleName?: string
    badge?: ReactNode
    icon: ReactNode
    order: number
  }[] = []
  const paths: string[] = []
  const sidebarExtensionIds: (`ext:${string}/${string}`)[] = []
  if (!directorySessions)
    all.push({
      canonicalId: 'builtin:knowledge',
      action: 'knowledge',
      label: tr('nav.library'),
      order: 10,
      icon: (
        <svg
          aria-hidden="true"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 5.5C9 3.5 5.5 3.5 2.5 4.5v15c3-1 6.5-1 9.5 1 3-2 6.5-2 9.5-1v-15c-3-1-6.5-1-9.5 1Z" />
          <path d="M12 5.5v15" />
        </svg>
      ),
    })
  if (isWeb)
    all.push({
      canonicalId: 'builtin:sessions',
      action: 'sessions',
      label: tr('nav.sessions'),
      title: sessionsActive > 0 ? `${tr('nav.sessions')} · ${sessionsActive} 个会话执行中` : tr('nav.sessions'),
      accessibleName:
        sessionsActive > 0 ? `${tr('nav.sessions')}（${sessionsActive} 个执行中）` : tr('nav.sessions'),
      badge: sessionBadgeLabel ? (
        <span
          aria-hidden="true"
          data-session-activity-badge=""
          className="pointer-events-none absolute right-0.5 top-0.5 inline-flex h-4 min-w-4 max-w-[calc(100%-4px)] items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-semibold leading-none tabular-nums text-white ring-2 ring-paper-100"
        >
          {sessionBadgeLabel}
        </span>
      ) : undefined,
      order: 20,
      icon: <Glyph name="chat" size={iconPx} />,
    })
  if (global && typeof window.zen?.getSchedule === 'function') {
    paths.push(SCHEDULE_TAB_PATH)
    all.push({
      canonicalId: 'builtin:schedule',
      action: SCHEDULE_TAB_PATH,
      label: tr('nav.schedule'),
      order: 30,
      icon: calendarIcon,
    })
  }
  if (isProjectTerminalSupported())
    all.push({
      canonicalId: 'builtin:terminal',
      action: 'terminal',
      label: tr('nav.terminal'),
      title: terminalConnected ? tr('nav.neovimInstancesConnected') : tr('nav.neovimInstances'),
      order: 50,
      icon: (
        <>
          {' '}
          <svg
            aria-hidden="true"
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="4" width="18" height="16" rx="2.5" />
            <path d="M7.5 9.5 11 12.5 7.5 15.5" />
            <path d="M13 15.5h3.5" />
          </svg>
          {terminalConnected && (
            <span
              aria-hidden="true"
              className="absolute right-2 top-2 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-paper-100"
            />
          )}
        </>
      ),
    })
  for (const ext of [...extensions, ...(global ? [] : singletons)]) {
    if (ext.error) continue
    for (const view of ext.views ?? []) {
      if (view.slot === 'workbench') continue
      const singleton = ext.scope === 'singleton' || (!global && singletons.includes(ext))
      const localPath = `ext:${ext.name}/${view.id}` as const
      const isSidebar = view.slot === 'sidebar' && !singleton && !directorySessions
      const canonicalId = singleton ? globalExtensionTabPath(ext.name, view.id) : localPath
      const action = singletons.includes(ext) && !global ? canonicalId : localPath
      const label = localizedTitle(view, locale)
      if (isSidebar) sidebarExtensionIds.push(localPath)
      else paths.push(action)
      const derivedGitBadge: ExtensionViewBadge | undefined =
        !singleton && localPath === 'ext:project-admin/git' && gitSummary
          ? {
              count: gitSummary.badge.total_count,
              tone: gitSummary.badge.has_conflicts ? 'danger' : 'accent',
              tooltip: formatGitSummaryTooltip(gitSummary),
            }
          : undefined
      const effectiveBadge = (!singleton ? viewBadges[localPath] : undefined) ?? derivedGitBadge
      const baseTitle =
        label +
        ' · ' +
        (localizedTitle(ext, locale) || ext.name) +
        (singleton ? ' ' + tr('nav.global') + '' : '')
      const fullTitle = effectiveBadge?.tooltip ? `${baseTitle} · ${effectiveBadge.tooltip}` : baseTitle
      all.push({
        canonicalId,
        action,
        label,
        title: fullTitle,
        accessibleName:
          effectiveBadge && effectiveBadge.count > 0
            ? `${label}（${effectiveBadge.tooltip || `${effectiveBadge.count} 项变更`}）`
            : fullTitle,
        badge: renderExtensionBadge(effectiveBadge),
        order: view.order ?? ext.order ?? 1000,
        icon: <ExtensionGlyph url={extensionIconURL(ext, view.id)} fallback={Array.from(label)[0] || ''} />,
      })
    }
  }
  const controller = useActivityController(paths, directorySessions, sidebarExtensionIds)
  const { bind } = controller
  const workbenchRef = useRef<(action: string) => void>(() => {})
  workbenchRef.current = (action: string) => {
    switch (action) {
      case 'notifications':
        controller.toggleActivity('notifications')
        break
      case 'approvals':
        if (location.hash.startsWith('#ext/'))
          history.replaceState(history.state, '', location.pathname + location.search)
        openApprovals()
        closeKnowledgeForExternalNavigation()
        break
      case 'home':
        controller.setNotifications(false)
        useProjectTerminal.getState().setOpen(false)
        useStore.setState((cur) => ({
          projectDirectoryOpen: false,
          settingsOpen: false,
          paneLayout:
            updateLeaf(cur.paneLayout, cur.activePaneId, (l) => ({ ...l, activeTab: null })) ??
            cur.paneLayout,
        }))
        closeKnowledgeForExternalNavigation()
        if (location.hash.startsWith('#ext/'))
          history.replaceState(history.state, '', location.pathname + location.search)
        break
      case 'projects':
        if (multiProject) controller.toggleActivity('directory')
        break
      case 'schedule':
        if (global && typeof window.zen?.getSchedule === 'function')
          controller.toggleActivity(SCHEDULE_TAB_PATH, 'builtin:schedule')
        break
      case 'pipelines': {
        const pipeExt = extensions.find(
          (e) => e.name === 'pipeline-admin' && !e.error && e.views?.some((v) => v.id === 'pipelines'),
        )
        if (pipeExt) controller.toggleActivity('ext:pipeline-admin/pipelines')
        break
      }
      case 'terminal':
        if (isProjectTerminalSupported()) controller.toggleActivity('terminal')
        break
      case 'sessions':
        if (isWeb) controller.toggleActivity('sessions')
        break
    }
  }
  useEffect(() => {
    const onWorkbench = (event: Event) => {
      const action = (event as CustomEvent<{ action?: string }>).detail?.action
      if (action) workbenchRef.current(action)
    }
    window.addEventListener('zen:leader-workbench', onWorkbench)
    return () => window.removeEventListener('zen:leader-workbench', onWorkbench)
  }, [])
  const prefs = usePreferences((s) => s.global)
  const pins = readPins(prefs.pinnedActivityIds)
  const { pinned, unpinned, recent } = rankActivities(
    all,
    pins,
    (prefs.activityMruTimestamps ?? {}) as Record<string, number>,
  )
  const [menu, setMenu] = useState<{ id?: string; bottom: number; left: number } | null>(null)
  const save = (pinnedActivityIds: string[]) => {
    setMenu(null)
    editPreferences({ pinnedActivityIds }, 'global')
  }
  const drag = useActivityDrag(pins, save, isBottom ? 'horizontal' : 'vertical')
  const middle = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  const [above, setAbove] = useState(false)
  const [below, setBelow] = useState(false)
  const updateOverflow = useCallback(() => {
    const el = middle.current
    if (!el) return
    if (isBottom) {
      setAbove(el.scrollLeft > 1)
      setBelow(el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
    } else {
      setAbove(el.scrollTop > 1)
      setBelow(el.scrollTop + el.clientHeight < el.scrollHeight - 1)
    }
  }, [isBottom])
  useLayoutEffect(() => {
    const el = middle.current
    if (!el) return
    const measure = (extent: number) => {
      const firstRect = el.firstElementChild?.getBoundingClientRect()
      const itemExtent = isBottom
        ? firstRect?.width || 56
        : firstRect?.height || FALLBACK_ITEM_HEIGHT[barSize][barStyle]
      const slots = Math.floor(extent / itemExtent)
      setMore(slots <= 3)
      updateOverflow()
    }
    const extent = isBottom ? el.clientWidth : el.clientHeight
    if (extent) measure(extent)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === el) measure(isBottom ? entry.contentRect.width : entry.contentRect.height)
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [barStyle, barSize, barPosition, isBottom, locale, updateOverflow])
  useLayoutEffect(updateOverflow, [more, unpinned.length, isBottom, updateOverflow])
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const popupId = useId()
  const show = (e: MouseEvent<HTMLElement>, id?: string) => {
    e.preventDefault()
    trigger.current = e.currentTarget
    const r = e.currentTarget.getBoundingClientRect()
    const menuWidth = id ? 140 : 288
    const left =
      barPosition === 'right'
        ? Math.max(8, r.left - menuWidth - 6)
        : barPosition === 'bottom'
          ? Math.max(8, Math.min(innerWidth - menuWidth - 8, r.left))
          : Math.max(8, Math.min(innerWidth - menuWidth - 8, r.right + 6))
    const bottom =
      barPosition === 'bottom'
        ? Math.max(8, innerHeight - r.top + 6)
        : Math.max(8, Math.min(innerHeight - 260, innerHeight - r.bottom))
    setMenu(menu && menu.id === id ? null : { id, left, bottom })
  }
  const isPointerBeyondThreshold = useCallback(
    (e: { clientX: number; clientY: number }) => {
      const threshold = 24
      const rect = edgeRef.current?.getBoundingClientRect()
      const hasRect = !!rect && (rect.width > 0 || rect.height > 0)
      if (barPosition === 'left') {
        return (hasRect ? e.clientX - rect.left : e.clientX) > threshold
      }
      if (barPosition === 'right') {
        const edgeRight = hasRect ? rect.right : window.innerWidth
        return edgeRight - e.clientX > threshold
      }
      const edgeBottom = hasRect ? rect.bottom : window.innerHeight
      return edgeBottom - e.clientY > threshold
    },
    [barPosition],
  )
  const isLocked = useCallback(() => {
    if (controller.notifications || controller.terminalOpen || menu || projectCtxMenu || drag.active)
      return true
    try {
      if (navRef.current?.querySelector?.(':focus-visible')) return true
    } catch {
      // Older DOM implementations without :focus-visible support stay unlocked.
    }
    if (typeof document !== 'undefined') {
      if (document.querySelector('dialog[open]')) return true
      if (document.querySelector('[data-anchored-popover]')) return true
    }
    return false
  }, [controller.notifications, controller.terminalOpen, menu, projectCtxMenu, drag.active])
  const dismissPeek = useCallback(
    (kind: Activity['kind'], opened: boolean) => {
      clearTimeout(openTimerRef.current)
      clearTimeout(closeTimerRef.current)
      edgeArmedRef.current = false
      setPeeking(false)
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null
      if (
        activeEl instanceof HTMLElement &&
        (navRef.current?.contains(activeEl) || panel.current?.contains(activeEl))
      ) {
        activeEl.blur()
      }
      if (kind === 'sidebar') {
        if (opened) {
          if (focusRafRef.current != null) cancelAnimationFrame(focusRafRef.current)
          focusRafRef.current = requestAnimationFrame(() => {
            focusRafRef.current = undefined
            document.querySelector<HTMLElement>('[data-zen-sidebar]')?.focus({ preventScroll: true })
          })
        } else {
          focusEditorNormalMode()
        }
      }
    },
    [setPeeking],
  )
  const schedulePeekOpen = useCallback(() => {
    if (!barHidden || !edgeArmedRef.current) return
    clearTimeout(closeTimerRef.current)
    clearTimeout(openTimerRef.current)
    openTimerRef.current = setTimeout(() => setPeeking(true), 120)
  }, [barHidden, setPeeking])
  const schedulePeekClose = useCallback(() => {
    if (!barHidden) return
    clearTimeout(openTimerRef.current)
    clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      if (!isLocked()) setPeeking(false)
    }, 220)
  }, [barHidden, isLocked, setPeeking])
  useEffect(() => {
    edgeArmedRef.current = true
    if (!barHidden) {
      clearTimeout(openTimerRef.current)
      clearTimeout(closeTimerRef.current)
      setPeeking(false)
    }
  }, [barHidden, barPosition, setPeeking])
  useEffect(() => {
    if (!barHidden) return
    const reArm = (e: { clientX: number; clientY: number }) => {
      if (!edgeArmedRef.current && isPointerBeyondThreshold(e)) {
        edgeArmedRef.current = true
      }
    }
    document.addEventListener('pointermove', reArm)
    document.addEventListener('mousemove', reArm)
    return () => {
      document.removeEventListener('pointermove', reArm)
      document.removeEventListener('mousemove', reArm)
    }
  }, [barHidden, isPointerBeyondThreshold])
  useEffect(() => {
    if (barHidden && (controller.notifications || controller.terminalOpen || menu || projectCtxMenu || drag.active)) {
      clearTimeout(closeTimerRef.current)
      setPeeking(true)
    }
  }, [barHidden, controller.notifications, controller.terminalOpen, menu, projectCtxMenu, drag.active, setPeeking])
  useEffect(() => {
    const el = navRef.current
    if (!el) return
    if (barHidden && !isPeeking) el.setAttribute('inert', '')
    else el.removeAttribute('inert')
  }, [barHidden, isPeeking])
  useEffect(() => {
    if (!barHidden || !isPeeking) return
    const onPointerDown = (e: Event) => {
      const target = e.target as Node | null
      if (!target) return
      if (navRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[data-activity-popover],[data-activity-bar-restore],[data-anchored-popover],dialog[open]'))
        return
      if (!isLocked()) setPeeking(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isLocked()) setPeeking(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [barHidden, isPeeking, isLocked, setPeeking])
  useEffect(() => {
    return () => {
      clearTimeout(openTimerRef.current)
      clearTimeout(closeTimerRef.current)
      if (focusRafRef.current != null) cancelAnimationFrame(focusRafRef.current)
    }
  }, [])
  useEffect(() => {
    if (!menu) return
    if (!menu.id && !more) {
      setMenu(null)
      return
    }
    panel.current?.querySelector('button')?.focus()
    const outside = (e: Event) => {
      if (!panel.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node))
        setMenu(null)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu(null)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [menu, more])
  const gridOpen = more && !!menu && !menu.id
  const hiddenActive = unpinned.some((item) => item.action === controller.activeActivityId)
  const contextItem = menu?.id ? all.find((item) => item.canonicalId === menu.id) : null
  const runActivityAction = (action: string, canonicalId?: string, fromOverflowMenu = false) => {
    const result = controller.toggleActivity(action, canonicalId)
    const shouldDismiss = barHidden && isPeeking && !!result && result.kind !== 'popover'
    if (fromOverflowMenu && !shouldDismiss) trigger.current?.focus()
    setMenu(null)
    if (shouldDismiss && result) dismissPeek(result.kind, result.opened)
  }
  const choose = (item: (typeof all)[number]) => {
    runActivityAction(item.action, item.canonicalId, !!menu)
  }
  const row = (item: (typeof all)[number]) => {
    const id = item.canonicalId
    const before = drag.drop?.kind === 'pin' && drag.drop.before === id
    const dragging = drag.active === id
    const unpinning = dragging && drag.drop?.kind === 'unpin'
    return (
      <div
        key={id}
        data-activity-id={id}
        className={`relative shrink-0 touch-none select-none ${isBottom ? 'pr-1' : 'pb-1'}`}
        data-unpin={unpinning || undefined}
        style={{ opacity: unpinning ? 0.35 : 1 }}
      >
        {before && (
          <div
            className={
              isBottom
                ? 'absolute inset-y-1 left-0 w-0.5 bg-accent'
                : 'absolute inset-x-1 top-0 h-0.5 bg-accent'
            }
          />
        )}
        <ActivityItem
          label={item.label}
          title={item.title}
          accessibleName={item.accessibleName}
          badge={item.badge}
          active={item.action === controller.activeActivityId}
          dragging={dragging}
          onClick={(e) => {
            if (item.action === 'terminal') terminalTriggerRef.current = e.currentTarget
            choose(item)
          }}
          onContextMenu={(e) => {
            if (drag.active) e.preventDefault()
            else show(e, id)
          }}
        >
          {item.icon}
        </ActivityItem>
      </div>
    )
  }
  const widthClass = isBottom ? 'w-full' : RAIL_WIDTH_CLASSES[barSize][barStyle]
  const borderClass = isBottom
    ? 'border-t border-paper-300'
    : isRight
      ? 'border-l border-paper-300'
      : 'border-r border-paper-300'
  const hiddenTransform = isBottom
    ? 'translate-y-full'
    : isRight
      ? 'translate-x-full'
      : '-translate-x-full'
  const peekShadow = isBottom
    ? '0 -12px 30px -12px rgba(0,0,0,0.65)'
    : isRight
      ? '-12px 0 30px -12px rgba(0,0,0,0.65)'
      : '12px 0 30px -12px rgba(0,0,0,0.65)'
  const hiddenAnchorClass = isBottom
    ? 'inset-x-0 bottom-0'
    : isRight
      ? 'inset-y-0 right-0'
      : 'inset-y-0 left-0'
  const collapseIcon = barHidden
    ? 'pin'
    : isRight
      ? 'panel-right-collapse'
      : isBottom
        ? 'panel-bottom-close'
        : 'panel-left-close'
  const collapseLabel = barHidden ? '固定菜单栏' : '收起菜单栏'
  const edgeGlow = badgeSnapshot.gitHasConflicts
    ? 'danger'
    : badgeSnapshot.pendingCount + badgeSnapshot.unreadCount > 0 ||
        badgeSnapshot.otherPending ||
        badgeSnapshot.otherUnread
      ? 'accent'
      : undefined
  const navStyle: React.CSSProperties = {
    ...(isBottom ? { height: barThickness } : { width: barThickness }),
    ...(barHidden && isPeeking ? { boxShadow: peekShadow } : {}),
  }

  return (
    <>
      {barHidden && (
        <div
          ref={edgeRef}
          aria-hidden="true"
          data-activity-edge-zone=""
          data-position={barPosition}
          data-glow={edgeGlow}
          className="zn-activity-edge-zone"
          onMouseEnter={schedulePeekOpen}
          onMouseLeave={(e) => {
            clearTimeout(openTimerRef.current)
            if (!edgeArmedRef.current && isPointerBeyondThreshold(e.nativeEvent)) {
              edgeArmedRef.current = true
            }
          }}
        />
      )}
      <nav
        ref={navRef}
        aria-label={global ? tr('nav.globalNavigation') : tr('nav.clientNavigation')}
        aria-hidden={barHidden && !isPeeking ? true : undefined}
        data-activity-bar-style={barStyle}
        data-size={barSize}
        data-position={barPosition}
        data-hidden={barHidden ? 'true' : undefined}
        data-peeking={barHidden && isPeeking ? 'true' : undefined}
        style={navStyle}
        onMouseEnter={() => clearTimeout(closeTimerRef.current)}
        onMouseLeave={schedulePeekClose}
        onContextMenu={(e) => {
          if (e.target !== e.currentTarget) return
          if (isWeb) {
            e.preventDefault()
            setProjectCtxMenu({ x: e.clientX, y: e.clientY })
          }
        }}
        {...drag.handlers}
        className={`zn-activity-bar glass-sidebar flex shrink-0 overflow-visible transition-transform duration-150 ${
          barHidden ? `absolute ${hiddenAnchorClass} z-[45] ${isPeeking ? 'translate-x-0 translate-y-0 pointer-events-auto' : `${hiddenTransform} pointer-events-none`}` : 'relative z-[35]'
        } ${isBottom ? 'flex-row items-center gap-1.5 px-2 py-1' : 'h-full flex-col gap-2 px-1 py-2'} ${widthClass} ${borderClass} ${drag.active ? 'cursor-grabbing' : ''}`}
      >
        <div className={isBottom ? 'flex shrink-0 flex-row items-center gap-1' : 'contents'}>
          <ActivityItem
            label={global ? tr('nav.global2') : projectName}
            title={global ? tr('nav.globalWorkspace') : projectName}
            directory={multiProject}
            active={multiProject && controller.activeActivityId === 'directory'}
            onClick={multiProject ? () => runActivityAction('directory') : canOpenProjectMenu ? openProjectMenu : undefined}
            onContextMenu={(e) => {
              if (!multiProject && canOpenProjectMenu) {
                openProjectMenu(e)
                return
              }
              if (isWeb) {
                e.preventDefault()
                setProjectCtxMenu({ x: e.clientX, y: e.clientY })
              }
            }}
          >
            <VaultBadge
              name={global ? tr('nav.global2') : projectName}
              seedName={projectSeedName}
              iconUrl={projectIconUrl}
              size={BADGE_PIXEL_SIZE[barSize]}
            />
          </ActivityItem>
          {isWeb && <SessionsCountTracker onCount={setRunningSessions} />}
          {isWeb && !directorySessions && <GitSummaryTracker />}
          {isWeb && <Notifications controller={controller} />}
          {isProjectTerminalSupported() && (
            <TerminalPopover controller={controller} triggerRef={terminalTriggerRef} />
          )}
        </div>
        {projectCtxMenu && (
          <ContextMenu
            x={projectCtxMenu.x}
            y={projectCtxMenu.y}
            items={[
              {
                label: `${barHidden ? '显示' : '隐藏'}菜单栏`,
                onSelect: () => setBarHidden(!barHidden),
              },
              { kind: 'separator' },
              ...(['left', 'right', 'bottom'] as const).map((pos) => ({
                label: `${barPosition === pos ? '✓ ' : ''}停靠：${pos === 'left' ? '左侧' : pos === 'right' ? '右侧' : '底部'}`,
                onSelect: () => setBarPosition(pos),
              })),
              { kind: 'separator' },
              {
                label: `${worktreeBarCollapsed ? '显示' : '隐藏'}${webWorkspace.scope === 'global' ? '全局状态栏' : '工作树栏'}`,
                onSelect: () => toggleWorktreeBar(),
              },
            ]}
            onClose={() => setProjectCtxMenu(null)}
          />
        )}
        {pinned.length > 0 && (
          <div
            aria-hidden="true"
            className={isBottom ? 'my-1 w-px self-stretch shrink-0 bg-paper-300' : 'mx-2 h-px shrink-0 bg-paper-300'}
          />
        )}
        <div
          data-zone="pinned"
          data-activity-scroll
          className={`zn-activity-extensions relative min-h-0 ${
            isBottom ? 'flex shrink-0 flex-row items-center overflow-x-auto overflow-y-hidden' : 'overflow-y-auto'
          }`}
        >
          {pinned.map(row)}
          {!pinned.length && drag.active && (
            <div className={isBottom ? 'w-8 h-8 rounded border border-dashed border-accent' : 'h-8 rounded border border-dashed border-accent'} />
          )}
          {drag.drop?.kind === 'pin' && drag.drop.before === null && (
            <div className={isBottom ? 'absolute inset-y-1 right-0 w-0.5 bg-accent' : 'absolute inset-x-1 bottom-0 h-0.5 bg-accent'} />
          )}
        </div>
        {isBottom ? (
          <div aria-hidden="true" className="my-1 w-px self-stretch shrink-0 bg-ink-900/20" />
        ) : (
          <hr className="mx-1 shrink-0 border-ink-900/20" />
        )}
        <div className={`relative flex-1 ${isBottom ? 'min-w-16 h-full' : 'min-h-16'}`}>
          <div
            ref={middle}
            data-zone="middle"
            data-activity-scroll={!more || undefined}
            onScroll={updateOverflow}
            className={`zn-activity-extensions absolute inset-0 ${
              isBottom
                ? `flex flex-row items-center ${more ? 'overflow-hidden' : 'touch-none overflow-x-auto overflow-y-hidden overscroll-contain'}`
                : `${more ? 'overflow-hidden' : 'touch-none overflow-y-auto overscroll-contain'}`
            }`}
          >
            {more ? (
              <div className={isBottom ? 'pr-1' : 'pb-1'}>
                <ActivityItem
                  label={tr('nav.more')}
                  popup={{ id: popupId, expanded: gridOpen }}
                  active={hiddenActive && !gridOpen}
                  onClick={(e) => show(e)}
                >
                  ···
                </ActivityItem>
              </div>
            ) : unpinned.map(row)}
          </div>
          {!more && above && (
            <div
              aria-hidden="true"
              data-overflow="top"
              className={
                isBottom
                  ? 'pointer-events-none absolute inset-y-1 left-0 w-2 bg-gradient-to-r from-ink-900/25 to-transparent'
                  : 'pointer-events-none absolute inset-x-1 top-0 h-1 bg-gradient-to-b from-ink-900/25 to-transparent'
              }
            />
          )}
          {!more && below && (
            <div
              aria-hidden="true"
              data-overflow="bottom"
              className={
                isBottom
                  ? 'pointer-events-none absolute inset-y-1 right-0 w-2 bg-gradient-to-l from-ink-900/25 to-transparent'
                  : 'pointer-events-none absolute inset-x-1 bottom-0 h-1 bg-gradient-to-t from-ink-900/25 to-transparent'
              }
            />
          )}
        </div>
        {isBottom ? (
          <div aria-hidden="true" className="my-1 w-px self-stretch shrink-0 bg-ink-900/20" />
        ) : (
          <hr className="mx-1 shrink-0 border-ink-900/20" />
        )}
        {menu && (gridOpen || contextItem) &&
          createPortal(
            <div
              id={popupId}
              ref={panel}
              role="dialog"
              data-activity-popover=""
              aria-label={contextItem?.label ?? t('nav.more')}
              data-activity-scroll={gridOpen || undefined}
              className={`fixed z-[120] max-w-[75vw] overflow-y-auto rounded-lg border border-paper-300 bg-paper-100 p-1 text-sm text-ink-900 shadow-xl ${gridOpen ? 'grid w-72 touch-none select-none grid-cols-3 gap-1 overscroll-contain' : ''}`}
              style={{ left: menu.left, bottom: menu.bottom, maxHeight: innerHeight - menu.bottom - 8 }}
            >
              {contextItem ? (
                <button
                  type="button"
                  className="rounded p-2 hover:bg-paper-200"
                  onClick={() => save(movePin(pins, contextItem.canonicalId, pins.includes(contextItem.canonicalId) ? undefined : null))}
                >
                  {pins.includes(contextItem.canonicalId) ? t('nav.unpin') : t('nav.pin')}
                </button>
              ) : recent.filter((item) => !pins.includes(item.canonicalId)).map((item) => (
                <button
                  key={item.canonicalId}
                  data-activity-id={item.canonicalId}
                  data-dragging={drag.active === item.canonicalId || undefined}
                  type="button"
                  title={item.title ?? item.label}
                  aria-label={item.accessibleName ?? item.title ?? item.label}
                  aria-current={item.action === controller.activeActivityId ? 'page' : undefined}
                  onClick={() => choose(item)}
                  onContextMenu={(e) => e.preventDefault()}
                  className={`relative flex min-w-0 flex-col items-center gap-1 rounded-lg px-1 py-2 hover:bg-paper-200 aria-[current=page]:bg-paper-200 aria-[current=page]:text-accent ${drag.active === item.canonicalId ? pickup : ''}`}
                >
                  <span aria-hidden="true" className="zn-activity-icon relative flex h-6 w-6 items-center justify-center">
                    {item.icon}
                  </span>
                  {item.badge}
                  <span className="w-full truncate text-center text-xs">{item.label}</span>
                </button>
              ))}
            </div>,
            document.body,
          )}
        <div data-zone="bottom" className={`flex shrink-0 gap-1 ${isBottom ? 'flex-row items-center' : 'flex-col'}`}>
        {window.zen?.getAppInfo().runtime === 'web' && (
          <ActivityItem
            label={webFullscreen.isFullscreen ? tr('nav.exit') : tr('nav.fullScreen')}
            title={
              webFullscreen.isFullscreen
                ? tr('nav.exitFullScreenHoldEscOrClick')
                : tr('nav.toggleFullScreenF11')
            }
            disabled={!webFullscreen.supported}
            onClick={() => void webFullscreen.toggle()}
          >
            {webFullscreen.isFullscreen ? (
              <svg
                aria-hidden="true"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M8 3v3a2 2 0 0 1-2 2H3" />
                <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
                <path d="M3 16h3a2 2 0 0 1 2 2v3" />
                <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
              </svg>
            ) : (
              <svg
                aria-hidden="true"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M8 3H5a2 2 0 0 0-2 2v3" />
                <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
                <path d="M3 16v3a2 2 0 0 0 2 2h3" />
                <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
              </svg>
            )}
          </ActivityItem>
        )}
        <ActivityItem
          label={tr('nav.settings')}
          title={badge ? tr('nav.settings0', { 0: badge }) : tr('nav.settings')}
          active={bind('settings').active}
          onClick={() => runActivityAction('settings')}
        >
          <SettingsIcon />
          {badge && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent" />}
        </ActivityItem>
      </div>
      <button
        type="button"
        data-activity-bar-collapse=""
        data-activity-bar-pinned={!barHidden ? 'true' : undefined}
        aria-label={collapseLabel}
        title={collapseLabel}
        onClick={() => {
          if (barHidden) {
            setBarHidden(false)
            setPeeking(false)
          } else {
            setBarHidden(true)
            setPeeking(false)
            controller.setNotifications(false)
            useProjectTerminal.getState().setOpen(false)
            setMenu(null)
          }
        }}
        className={`zn-activity-corner-pill inline-flex items-center justify-center rounded-full border shadow-md ${
          barHidden
            ? 'border-accent/60 bg-paper-100 text-accent'
            : 'border-paper-300 bg-paper-50 text-ink-700 hover:border-accent/60 hover:text-accent'
        }`}
      >
        <Glyph name={collapseIcon} size={12} />
      </button>
    </nav>
    </>
  )
}
