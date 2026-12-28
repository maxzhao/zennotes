import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../lib/i18n'
import { localizedTitle } from '@shared/i18n'
import { useI18n } from '../lib/i18n'
import { usePreferences, editPreferences } from '../lib/server-preferences'
import { readPins, rankActivities, movePin } from '../lib/activity-order'
import { useActivityController } from './useActivityController'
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
import { PIPELINE_TAB_PATH } from '@shared/workspace-tools'
import { openApprovals } from './sessions/navigation'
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
import { useActivityBarPrefs, type ActivityBarSize, type ActivityBarStyle } from '../lib/activity-bar-prefs'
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
const POPOVER_LEFT_CLASSES: Record<ActivityBarSize, Record<ActivityBarStyle, string>> = {
  small: { 'icon-text': 'left-[min(64px,calc(100vw-388px))]', compact: 'left-[min(56px,calc(100vw-388px))]', 'icon-only': 'left-[min(48px,calc(100vw-388px))]' },
  medium: { 'icon-text': 'left-[min(76px,calc(100vw-388px))]', compact: 'left-[min(64px,calc(100vw-388px))]', 'icon-only': 'left-[min(56px,calc(100vw-388px))]' },
  large: { 'icon-text': 'left-[min(92px,calc(100vw-388px))]', compact: 'left-[min(78px,calc(100vw-388px))]', 'icon-only': 'left-[min(68px,calc(100vw-388px))]' },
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
      {active && <span aria-hidden="true" className="absolute inset-y-2 left-0 w-1 rounded bg-accent" />}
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
  }, [count, onCount])
  return null
}

function GitSummaryTracker() {
  const { project, tree } = useWorktree()
  useGitSummarySync(project ? tree?.path : undefined)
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
  useWorkspaceNotices()
  const { overview, global } = useSupervisor()
  const settled = useSettled()
  const count = global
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
  const other = !global && !!overview?.other_pending_count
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
  function show(requestId = '', all = false) {
    closePopoverOnly()
    if (location.hash.startsWith('#ext/'))
      history.replaceState(history.state, '', location.pathname + location.search)
    openApprovals(requestId, all)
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
            ? '' + tr('nav.notifications2') + ' ' + count + (' ' + tr('nav.waitingForApproval') + '')
            : other
              ? tr('nav.notificationsOtherProjectsNeedApproval')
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
          aria-label={tr('nav.quickApprovals')}
          className={`fixed inset-auto ${POPOVER_LEFT_CLASSES[barSize][barStyle]} top-16 z-[100] m-0 w-[380px] max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-paper-300 bg-paper-100 text-ink-900 shadow-xl outline-none max-[464px]:left-2`}
          style={
            !expanded && typeof HTMLElement.prototype.showPopover !== 'function'
              ? { display: 'none' }
              : undefined
          }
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
      className={`fixed inset-auto ${POPOVER_LEFT_CLASSES[barSize][barStyle]} top-16 z-[100] m-0 w-[min(780px,calc(100vw-88px))] max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-paper-300 bg-paper-100 text-ink-900 shadow-xl outline-none max-[464px]:left-2`}
      style={
        !expanded && typeof HTMLElement.prototype.showPopover !== 'function'
          ? { display: 'none' }
          : undefined
      }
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

function usePipelineDiscovery() {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    if (!window.zen?.getHostWorkspace || window.zen.getAppInfo().runtime !== 'web') return
    let revision = 0
    const read = () => {
      const current = ++revision
      void window.zen
        .getHostWorkspace?.()
        .then((info) => {
          if (current === revision) setAvailable(info.has_pipelines === true)
        })
        .catch(() => {
          /* keep the last known state until the next resync */
        })
    }
    read()
    const off = window.zen.onVaultChange?.((e) => {
      if (e.scope === 'resync' || e.scope === 'folder' || /(?:^|\/)pipelines(?:\/|$)/.test(e.path)) read()
    })
    window.addEventListener('focus', read)
    return () => {
      revision++
      off?.()
      window.removeEventListener('focus', read)
    }
  }, [])
  return available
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
  const available = usePipelineDiscovery()
  const terminalConnected = useProjectTerminal((s) => s.connected)
  const terminalTriggerRef = useRef<HTMLButtonElement | null>(null)
  const extensions = useExtensions((s) => s.extensions)
  const singletons = useExtensions((s) => s.globalExtensions)
  const viewBadges = useExtensionViewBadges((s) => s.badges)
  const gitSummary = useGitSummaryStore((s) => s.summary)
  const barStyle = useActivityBarPrefs((s) => s.style)
  const barSize = useActivityBarPrefs((s) => s.size)
  const iconPx = ICON_PIXEL_SIZE[barSize]
  const webFullscreen = useWebFullscreen()
  const update = useAppUpdateState()
  const badge = appUpdateBadgeLabel(update)
  const worktreeBarCollapsed = useWorktreeBarCollapsed((s) => s.collapsed)
  const [projectCtxMenu, setProjectCtxMenu] = useState<{ x: number; y: number } | null>(null)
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
  if (available) {
    paths.push(PIPELINE_TAB_PATH)
    all.push({
      canonicalId: 'builtin:pipelines',
      action: PIPELINE_TAB_PATH,
      label: tr('nav.pipelines'),
      order: 40,
      icon: <Glyph name="layers" size={iconPx} />,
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
      case 'pipelines':
        if (available) controller.toggleActivity(PIPELINE_TAB_PATH, 'builtin:pipelines')
        break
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
  const drag = useActivityDrag(pins, save)
  const middle = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  const [above, setAbove] = useState(false)
  const [below, setBelow] = useState(false)
  const updateOverflow = useCallback(() => {
    const { scrollTop, clientHeight, scrollHeight } = middle.current!
    setAbove(scrollTop > 1)
    setBelow(scrollTop + clientHeight < scrollHeight - 1)
  }, [])
  useLayoutEffect(() => {
    const el = middle.current!
    const measure = (middleHeight: number) => {
      // Both modes use the same row wrapper, including its trailing spacing.
      const itemHeight = el.firstElementChild?.getBoundingClientRect().height ||
        FALLBACK_ITEM_HEIGHT[barSize][barStyle]
      const slots = Math.floor(middleHeight / itemHeight)
      setMore(slots <= 3)
      updateOverflow()
    }
    if (el.clientHeight) measure(el.clientHeight)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) if (entry.target === el) measure(entry.contentRect.height)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [barStyle, barSize, locale, updateOverflow])
  useLayoutEffect(updateOverflow, [more, unpinned.length, updateOverflow])
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const popupId = useId()
  const show = (e: MouseEvent<HTMLElement>, id?: string) => {
    e.preventDefault()
    trigger.current = e.currentTarget
    const r = e.currentTarget.getBoundingClientRect()
    setMenu(
      menu && menu.id === id
        ? null
        : { id, left: r.right + 6, bottom: Math.max(8, Math.min(innerHeight - 260, innerHeight - r.bottom)) },
    )
  }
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
  const choose = (item: (typeof all)[number]) => {
    if (menu) trigger.current?.focus()
    setMenu(null)
    controller.toggleActivity(item.action, item.canonicalId)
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
        className="relative touch-none select-none pb-1"
        data-unpin={unpinning || undefined}
        style={{ opacity: unpinning ? 0.35 : 1 }}
      >
        {before && <div className="absolute inset-x-1 top-0 h-0.5 bg-accent" />}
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
  const widthClass = RAIL_WIDTH_CLASSES[barSize][barStyle]
  return (
    <nav
      aria-label={global ? tr('nav.globalNavigation') : tr('nav.clientNavigation')}
      data-activity-bar-style={barStyle}
      data-size={barSize}
      {...drag.handlers}
      className={`zn-activity-bar glass-sidebar z-30 flex h-full ${widthClass} shrink-0 flex-col gap-2 border-r border-paper-300 px-1 py-2 transition-[width] duration-150 ${drag.active ? 'cursor-grabbing' : ''}`}
    >
      <ActivityItem
        label={global ? tr('nav.global2') : projectName}
        title={global ? tr('nav.globalWorkspace') : projectName}
        directory={multiProject}
        active={multiProject && controller.activeActivityId === 'directory'}
        onClick={multiProject ? bind('directory').onClick : canOpenProjectMenu ? openProjectMenu : undefined}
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
      {projectCtxMenu && (
        <ContextMenu
          x={projectCtxMenu.x}
          y={projectCtxMenu.y}
          items={[
            {
              label: `${worktreeBarCollapsed ? '显示' : '隐藏'}${webWorkspace.scope === 'global' ? '全局状态栏' : '工作树栏'}`,
              onSelect: () => toggleWorktreeBar(),
            },
          ]}
          onClose={() => setProjectCtxMenu(null)}
        />
      )}
      {isWeb && <SessionsCountTracker onCount={setRunningSessions} />}
      {isWeb && !directorySessions && <GitSummaryTracker />}
      {isWeb && <Notifications controller={controller} />}
      {isProjectTerminalSupported() && (
        <TerminalPopover controller={controller} triggerRef={terminalTriggerRef} />
      )}
      {pinned.length > 0 && <div aria-hidden="true" className="mx-2 h-px shrink-0 bg-paper-300" />}
      <div data-zone="pinned" data-activity-scroll className="zn-activity-extensions relative min-h-0 overflow-y-auto">
        {pinned.map(row)}
        {!pinned.length && drag.active && (
          <div className="h-8 rounded border border-dashed border-accent" />
        )}
        {drag.drop?.kind === 'pin' && drag.drop.before === null && (
          <div className="absolute inset-x-1 bottom-0 h-0.5 bg-accent" />
        )}
      </div>
      <hr className="mx-1 shrink-0 border-ink-900/20" />
      <div className="relative min-h-16 flex-1">
        <div
          ref={middle}
          data-zone="middle"
          data-activity-scroll={!more || undefined}
          onScroll={updateOverflow}
          className={`zn-activity-extensions absolute inset-0 ${more ? 'overflow-hidden' : 'touch-none overflow-y-auto overscroll-contain'}`}
        >
          {more ? (
            <div className="pb-1">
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
          <div aria-hidden="true" data-overflow="top" className="pointer-events-none absolute inset-x-1 top-0 h-1 bg-gradient-to-b from-ink-900/25 to-transparent" />
        )}
        {!more && below && (
          <div aria-hidden="true" data-overflow="bottom" className="pointer-events-none absolute inset-x-1 bottom-0 h-1 bg-gradient-to-t from-ink-900/25 to-transparent" />
        )}
      </div>
      <hr className="mx-1 shrink-0 border-ink-900/20" />
      {menu && (gridOpen || contextItem) &&
        createPortal(
          <div
            id={popupId}
            ref={panel}
            role="dialog"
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
      <div data-zone="bottom" className="flex shrink-0 flex-col gap-1">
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
          {...bind('settings')}
        >
          <SettingsIcon />
          {badge && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent" />}
        </ActivityItem>
      </div>
    </nav>
  )
}
