import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
import { localizedTitle } from '@shared/i18n'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import type {
  EventFeedItem,
  EventFeedResponse,
  HomeCardRegistration,
  HomeCardSummary,
  HomeSummary,
  NotificationItem,
  NotificationPage,
} from '@zennotes/bridge-contract/supervisor'
import { currentBundleIndex } from '../../bundles'
import { focusEditorNormalMode } from '../../lib/editor-focus'
import { useI18n } from '../../lib/i18n'
import { useGitSummaryStore } from '../../lib/project-git'
import { editPreferences, usePreferences } from '../../lib/server-preferences'
import { resolveFavoriteItems } from '../../lib/vault-layout'
import { navigateWorkspace, webWorkspace } from '../../lib/web-workspace'
import { useStore } from '../../store'
import { activateExtensionHomeCard, useExtensions } from '../ExtensionHost'
import { DocumentTextIcon, PanelLeftIcon, SearchIcon, StarIcon } from '../icons'
import { ThreadForm } from '../sessions/ThreadForm'
import { focus, openApprovals } from '../sessions/navigation'
import { GLOBAL_PROJECT_ID, isGlobalApprovalProjectId } from '../sessions/scope'
import { askKey, useSettled } from '../sessions/summary'
import { ApprovalNoticeCard, NotificationNoticeCard } from '../supervisor/NoticeCard'
import { ServiceScope } from '../supervisor/ServiceScope'
import { projectLabel } from '../supervisor/controls'
import { post, query, refreshOverview, request, useSupervisor } from '../supervisor/feed'
import { openDailyReportNote, openExtensionTarget, openNoticeTarget } from '../supervisor/notice-target'
import {
  HOME_CARD_MAX_CONCURRENCY,
  HOME_CARD_TIMEOUT_MS,
  applyHomeCardsPreference,
  createSemaphore,
  homeCardsPrefKey,
  isSummaryRegistration,
  parseHomeCardsPreference,
  resolveRegisteredHomeCards,
  runWithTimeout,
  type ResolvedHomeCard,
} from './home-cards'

const EVENT_KIND_LABELS: Record<string, string> = {
  pipeline: '流水线',
  daily_report: '晨报',
  report: '晨报',
  minutes: '会议',
  run_failed: '定时任务',
  run_notice: '后台任务',
  cron: '定时任务',
  session: '会话',
}

const PIPELINE_STATUS_LABELS: Record<string, string> = {
  active: '进行中',
  waiting_human: '待人工裁决',
  waiting_external: '等待外部审核',
  external_wait: '等待外部审核',
  blocked: '已阻塞',
}

function formatDateHeader(date: Date, locale: string): string {
  try {
    return date.toLocaleDateString(locale, {
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    })
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

function formatShortTime(value: string): string {
  const ts = Date.parse(value)
  if (!Number.isFinite(ts)) return ''
  const d = new Date(ts)
  const now = new Date()
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  }
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return '昨天'
  }
  return `${d.getMonth() + 1}/${d.getDate()}`
}

export class HomeCardErrorBoundary extends Component<
  { title: string; onRetry: () => void; children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    if (this.state.error) {
      return (
        <div role="alert" className="flex items-center justify-between gap-2 text-xs text-danger">
          <span className="truncate">
            {this.props.title}加载失败：{this.state.error.message}
          </span>
          <button
            type="button"
            onClick={() => {
              this.setState({ error: null })
              this.props.onRetry()
            }}
            className="shrink-0 rounded border border-paper-400 bg-paper-200 px-2 py-0.5 text-ink-800 hover:bg-paper-300"
          >
            重试
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

interface CardRuntimeState {
  loading: boolean
  error: string | null
  summary: HomeCardSummary | null
  Component: ComponentType<{
    workspace: 'global' | 'project'
    openTargetView: (q?: Record<string, string>) => void
  }> | null
  pollIntervalMs?: number
}

interface PipelineStripInfo {
  slug?: string
  title: string
  phase: string
  status: string
  doneSteps: number
  totalSteps: number
  nextCheckAt?: string | null
}

function badgeToneClass(tone?: 'accent' | 'danger' | 'neutral'): string {
  if (tone === 'danger') return 'text-danger'
  if (tone === 'accent') return 'text-accent'
  return 'text-ink-600'
}

function badgeToneStyle(tone?: 'accent' | 'danger' | 'neutral'): { backgroundColor: string } {
  if (tone === 'danger') return { backgroundColor: 'rgb(var(--z-red) / 0.14)' }
  if (tone === 'accent') return { backgroundColor: 'rgb(var(--z-accent) / 0.14)' }
  return { backgroundColor: 'rgb(var(--z-aqua) / 0.12)' }
}

export function MaxaHomeDashboard({
  sidebarOpen,
  onShowSidebar: _onShowSidebar,
}: {
  sidebarOpen: boolean
  onShowSidebar: () => void
}): JSX.Element {
  const { locale } = useI18n()
  const workspace: 'global' | 'project' =
    webWorkspace.mode === 'multi-project' && webWorkspace.scope === 'project' ? 'project' : 'global'
  const isGlobal = workspace === 'global'
  const prefKey = homeCardsPrefKey(workspace)
  const prefScope = isGlobal ? 'global' : 'project'

  const { base, overview } = useSupervisor()
  const settled = useSettled()
  const extensions = useExtensions((s) => s.extensions)
  const globalExtensions = useExtensions((s) => s.globalExtensions)
  const extensionsLoaded = useExtensions((s) => s.loaded)
  const prefRaw = usePreferences((s) => s.effective[prefKey])
  const gitSummary = useGitSummaryStore((s) => s.summary)
  const bundleIndex = useStore(currentBundleIndex)
  const notes = useStore((s) => s.notes)
  const folders = useStore((s) => s.folders)
  const vaultSettings = useStore((s) => s.vaultSettings)
  const selectNote = useStore((s) => s.selectNote)
  const setSearchOpen = useStore((s) => s.setSearchOpen)

  const [homeSummary, setHomeSummary] = useState<HomeSummary | null>(null)
  const [reportMarkedRead, setReportMarkedRead] = useState(false)
  const markedReadKeyRef = useRef<string | null>(null)
  const summaryReqSeqRef = useRef(0)
  const [events, setEvents] = useState<EventFeedItem[]>([])
  const [timelineTab, setTimelineTab] = useState<'pending' | 'unread'>('pending')
  const [timelineIndex, setTimelineIndex] = useState(0)
  const [unreadList, setUnreadList] = useState<NotificationItem[] | null>(null)
  const [dismissedNotifIds, setDismissedNotifIds] = useState<ReadonlySet<string>>(() => new Set())
  const [createMode, setCreateMode] = useState<'chat' | 'meeting' | null>(null)
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [scheduleToday, setScheduleToday] = useState<{ count: number; nextTime?: string; nextTitle?: string } | null>(null)
  const [pipelineInfo, setPipelineInfo] = useState<PipelineStripInfo | null>(null)

  const [cardStates, setCardStates] = useState<Record<string, CardRuntimeState>>({})
  const [cardRetryNonce, setCardRetryNonce] = useState<Record<string, number>>({})
  const semaphoreRef = useRef(createSemaphore(HOME_CARD_MAX_CONCURRENCY))
  const regsRef = useRef<Map<string, HomeCardRegistration>>(new Map())

  const currentProject = !isGlobal ? overview?.fleet[0] : undefined
  const projectId = !isGlobal ? (currentProject?.project_id ?? webWorkspace.projectId ?? null) : null
  const hostBase = `${webWorkspace.hostApiBase}/maxa/supervisor/v1`

  const registeredCards = useMemo(
    () => resolveRegisteredHomeCards(extensions, globalExtensions, workspace),
    [extensions, globalExtensions, workspace],
  )
  const parsedPref = useMemo(() => parseHomeCardsPreference(prefRaw), [prefRaw])
  const { ordered: orderedCards, hiddenSet, visible: visibleCards } = useMemo(
    () => applyHomeCardsPreference(registeredCards, parsedPref),
    [registeredCards, parsedPref],
  )

  const openNoteAndFocus = useCallback(
    (path: string) => {
      void selectNote(path).then(() => focusEditorNormalMode())
    },
    [selectNote],
  )

  const openSessionsSidebar = useCallback(() => {
    useStore.setState({ sidebarPanel: 'sessions', sidebarOpen: true, projectDirectoryOpen: false })
  }, [])

  // Fetch /v1/home/summary and /v1/events/feed
  useEffect(() => {
    if (!overview) return
    let active = true
    const seq = ++summaryReqSeqRef.current
    void request<HomeSummary>(query(base + '/home/summary', projectId ? { project_id: projectId } : {}))
      .then((res) => {
        if (!active || seq !== summaryReqSeqRef.current) return
        setHomeSummary(res)
        if (
          res.scope !== 'global' ||
          !res.report ||
          res.report.read ||
          res.report.dedup_key !== markedReadKeyRef.current
        ) {
          markedReadKeyRef.current = null
          setReportMarkedRead(false)
        }
      })
      .catch(() => {})
    void request<EventFeedResponse>(
      query(base + '/events/feed', {
        ...(projectId ? { project_id: projectId } : { scope: 'all' }),
        limit: '3',
      }),
    )
      .then((res) => {
        if (active && Array.isArray(res.items)) setEvents(res.items.slice(0, 3))
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [base, projectId, overview?.registry_revision, overview?.unread_notifications_count])

  // Fetch unread notifications for embedded Plan A right card
  useEffect(() => {
    if (!overview || timelineTab !== 'unread') return
    let active = true
    void request<NotificationPage>(
      query(base + '/notifications', {
        ...(isGlobal ? { scope: 'global' } : { project_id: projectId }),
        status: 'unread',
        limit: '5',
      }),
    )
      .then((res) => {
        if (active && Array.isArray(res.items)) setUnreadList(res.items)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [base, isGlobal, projectId, timelineTab, overview?.unread_notifications_count])

  // Fetch today schedule summary (global only)
  useEffect(() => {
    if (!isGlobal || typeof window.zen?.getSchedule !== 'function') return
    let active = true
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
    void window.zen
      .getSchedule({ from: today, to: today })
      .then((res) => {
        if (!active) return
        const meetings = (res.meetings ?? []).filter((m) => m.status !== 'cancelled')
        const tasks = (res.tasks ?? []).filter(
          (t) => t.status !== 'done' && t.status !== 'cancelled' && t.due_date?.startsWith(today),
        )
        const sortedMeetings = meetings
          .slice()
          .sort((a, b) => String(a.start_at ?? '').localeCompare(String(b.start_at ?? '')))
        const nextMeeting = sortedMeetings[0]
        setScheduleToday({
          count: sortedMeetings.length + tasks.length,
          nextTime: nextMeeting?.start_at ? formatShortTime(nextMeeting.start_at) : undefined,
          nextTitle: nextMeeting?.displayTitle || nextMeeting?.title || tasks[0]?.name || undefined,
        })
      })
      .catch(() => {
        if (active) setScheduleToday(null)
      })
    return () => {
      active = false
    }
  }, [isGlobal])

  // Fetch active pipeline strip via pipeline-admin extension service (project only)
  const hasPipelineExtension = useMemo(
    () => extensions.some((e) => e.name === 'pipeline-admin' && !e.error && e.views?.some((v) => v.id === 'workbench')),
    [extensions],
  )
  useEffect(() => {
    if (isGlobal || !hasPipelineExtension) {
      setPipelineInfo(null)
      return
    }
    let active = true
    void request<{
      active_tracks?: Array<{
        title?: string
        slug?: string
        status?: string
        current_node?: string
        progress?: { phases_done?: number; phases_total?: number }
        phases?: Array<{ state?: string }>
        external_wait?: { next_check_at?: string }
      }>
    }>(`${webWorkspace.apiBase}/ext/pipeline-admin/svc/pipelines?scope=active`)
      .then((res) => {
        if (!active) return
        const top = (res.active_tracks ?? []).find(
          (item) => item.status && !['completed', 'cancelled', 'archived', 'done'].includes(item.status),
        )
        if (!top) {
          setPipelineInfo(null)
          return
        }
        const phases = Array.isArray(top.phases) ? top.phases : []
        const totalSteps = top.progress?.phases_total || phases.length || 6
        const doneSteps =
          typeof top.progress?.phases_done === 'number'
            ? top.progress.phases_done
            : phases.filter((p) => p.state === 'DONE').length
        setPipelineInfo({
          slug: top.slug,
          title: top.title || top.slug || '流水线',
          phase: top.current_node || '',
          status: top.status || 'active',
          doneSteps,
          totalSteps,
          nextCheckAt: top.external_wait?.next_check_at ?? null,
        })
      })
      .catch(() => {
        if (active) setPipelineInfo(null)
      })
    return () => {
      active = false
    }
  }, [isGlobal, hasPipelineExtension, currentProject?.project_id])

  const loadSingleCard = useCallback(
    async (card: ResolvedHomeCard, outerSignal: AbortSignal) => {
      const key = card.key
      setCardStates((prev) => ({
        ...prev,
        [key]: {
          loading: true,
          error: null,
          summary: prev[key]?.summary ?? null,
          Component: prev[key]?.Component ?? null,
          pollIntervalMs: prev[key]?.pollIntervalMs,
        },
      }))
      try {
        const result = await semaphoreRef.current(async () => {
          const reg = await activateExtensionHomeCard(card.extension, card.manifest.id)
          if (!reg) return null
          regsRef.current.set(key, reg)
          if (!isSummaryRegistration(reg)) {
            return { mode: 'component' as const, reg, summary: null }
          }
          const summary = await runWithTimeout(
            (signal) =>
              reg.load({
                workspace,
                signal,
                gitSummary: useGitSummaryStore.getState().summary,
                bundleIndex: currentBundleIndex(useStore.getState()),
              }),
            HOME_CARD_TIMEOUT_MS,
            outerSignal,
          )
          return { mode: 'summary' as const, reg, summary }
        })
        if (outerSignal.aborted) return
        if (!result) {
          setCardStates((prev) => ({
            ...prev,
            [key]: {
              loading: false,
              error: '扩展未导出该首页卡片',
              summary: null,
              Component: null,
            },
          }))
          return
        }
        if (result.mode === 'summary') {
          setCardStates((prev) => ({
            ...prev,
            [key]: {
              loading: false,
              error: null,
              summary: result.summary,
              Component: null,
              pollIntervalMs: result.reg.pollIntervalMs,
            },
          }))
        } else {
          const Comp = result.reg.Component as ComponentType<{
            workspace: 'global' | 'project'
            openTargetView: (q?: Record<string, string>) => void
          }>
          setCardStates((prev) => ({
            ...prev,
            [key]: {
              loading: false,
              error: null,
              summary: null,
              Component: Comp,
            },
          }))
        }
      } catch (err) {
        if (outerSignal.aborted) return
        setCardStates((prev) => ({
          ...prev,
          [key]: {
            loading: false,
            error: err instanceof Error ? err.message : String(err),
            summary: prev[key]?.summary ?? null,
            Component: null,
          },
        }))
      }
    },
    [workspace],
  )

  // Activate and load strictly visible home cards (zero import/CSS/service wake for hidden or undeclared).
  const visibleKeysSig = visibleCards.map((c) => `${c.key}@${cardRetryNonce[c.key] ?? 0}`).join('|')
  useEffect(() => {
    if (!extensionsLoaded || visibleCards.length === 0) return
    const controller = new AbortController()
    for (const card of visibleCards) {
      void loadSingleCard(card, controller.signal)
    }
    return () => controller.abort()
  }, [extensionsLoaded, visibleKeysSig, loadSingleCard])

  // Refresh in-memory host-backed summary cards (git, apps) without extra subprocess calls.
  useEffect(() => {
    for (const card of visibleCards) {
      const reg = regsRef.current.get(card.key)
      if (!reg || !isSummaryRegistration(reg)) continue
      if (card.extension.name !== 'project-admin') continue
      const controller = new AbortController()
      void runWithTimeout(
        (signal) => reg.load({ workspace, signal, gitSummary, bundleIndex }),
        HOME_CARD_TIMEOUT_MS,
        controller.signal,
      )
        .then((summary) => {
          if (!controller.signal.aborted) {
            setCardStates((prev) => ({
              ...prev,
              [card.key]: { ...prev[card.key], loading: false, error: null, summary, Component: null },
            }))
          }
        })
        .catch(() => {})
    }
  }, [gitSummary])

  useEffect(() => {
    for (const card of visibleCards) {
      const reg = regsRef.current.get(card.key)
      if (!reg || !isSummaryRegistration(reg)) continue
      if (card.extension.name !== 'zenbundle') continue
      const controller = new AbortController()
      void runWithTimeout(
        (signal) => reg.load({ workspace, signal, gitSummary, bundleIndex }),
        HOME_CARD_TIMEOUT_MS,
        controller.signal,
      )
        .then((summary) => {
          if (!controller.signal.aborted) {
            setCardStates((prev) => ({
              ...prev,
              [card.key]: { ...prev[card.key], loading: false, error: null, summary, Component: null },
            }))
          }
        })
        .catch(() => {})
    }
  }, [bundleIndex])

  // Poll cards declaring pollIntervalMs, pausing while document.hidden is true.
  const pollKeySig = visibleCards
    .map((c) => `${c.key}:${cardStates[c.key]?.pollIntervalMs ?? 0}`)
    .join('|')
  useEffect(() => {
    const timers: ReturnType<typeof setInterval>[] = []
    const controller = new AbortController()
    for (const card of visibleCards) {
      const intervalMs = cardStates[card.key]?.pollIntervalMs
      if (!intervalMs || intervalMs < 1000) continue
      const tick = () => {
        if (typeof document !== 'undefined' && document.hidden) return
        void loadSingleCard(card, controller.signal)
      }
      timers.push(setInterval(tick, intervalMs))
    }
    return () => {
      controller.abort()
      timers.forEach((t) => clearInterval(t))
    }
  }, [pollKeySig, loadSingleCard])

  // Pending & unread items for Zone A right card
  const pendingCards = useMemo(() => {
    const raw = (overview?.needs_you ?? []).filter(
      (c) => c.status === 'pending' && !settled.has(askKey(c.request_id)),
    )
    return (isGlobal ? raw.filter((c) => isGlobalApprovalProjectId(c.project_id)) : raw).sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    )
  }, [overview?.needs_you, settled, isGlobal])

  const rawSnapshotUnread = useMemo(
    () =>
      (overview?.unread_notifications ?? []).filter(
        (n) => n.status === 'unread' && (!isGlobal || isGlobalApprovalProjectId(n.project_id)),
      ),
    [overview?.unread_notifications, isGlobal],
  )

  useEffect(() => {
    const snapshotIds = new Set(rawSnapshotUnread.map((n) => n.notification_id))
    setDismissedNotifIds((prev) => {
      if (prev.size === 0) return prev
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (snapshotIds.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [rawSnapshotUnread])

  const unreadNotifications = useMemo(() => {
    const raw = unreadList ?? rawSnapshotUnread
    return raw.filter(
      (n) =>
        n.status === 'unread' &&
        (!isGlobal || isGlobalApprovalProjectId(n.project_id)) &&
        !dismissedNotifIds.has(n.notification_id),
    )
  }, [unreadList, rawSnapshotUnread, isGlobal, dismissedNotifIds])

  const activeListLen = timelineTab === 'pending' ? pendingCards.length : unreadNotifications.length
  const safeIndex = activeListLen > 0 ? Math.min(timelineIndex, activeListLen - 1) : 0
  const activePendingCard = timelineTab === 'pending' ? pendingCards[safeIndex] : undefined
  const activeUnreadItem = timelineTab === 'unread' ? unreadNotifications[safeIndex] : undefined
  const dismissedInSnapshotCount = rawSnapshotUnread.filter((n) =>
    dismissedNotifIds.has(n.notification_id),
  ).length
  const unreadTotalCount = Math.max(
    unreadNotifications.length,
    Math.max(
      0,
      (overview?.unread_notifications_count ?? rawSnapshotUnread.length) - dismissedInSnapshotCount,
    ),
  )

  const autoHiddenKeys = useMemo(() => {
    const set = new Set<string>()
    for (const card of visibleCards) {
      const st = cardStates[card.key]
      if (st?.summary?.empty && st.summary.hideWhenEmpty) set.add(card.key)
    }
    return set
  }, [visibleCards, cardStates])

  const renderedCards = useMemo(
    () => visibleCards.filter((card) => !autoHiddenKeys.has(card.key)),
    [visibleCards, autoHiddenKeys],
  )

  // Bottom docs chips: favorites first, then recent notes (3-5 items)
  const docChips = useMemo(() => {
    const seen = new Set<string>()
    const out: Array<{ path: string; title: string; isFavorite: boolean }> = []
    for (const fav of resolveFavoriteItems(vaultSettings.favorites, notes, folders)) {
      if (fav.kind !== 'note' || seen.has(fav.path)) continue
      seen.add(fav.path)
      out.push({ path: fav.path, title: fav.title || fav.path, isFavorite: true })
      if (out.length >= 5) return out
    }
    const recent = notes
      .filter((n) => n.folder !== 'trash' && n.folder !== 'archive' && !seen.has(n.path))
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
    for (const n of recent) {
      seen.add(n.path)
      out.push({ path: n.path, title: n.displayTitle || n.title || n.path, isFavorite: false })
      if (out.length >= 5) break
    }
    return out
  }, [vaultSettings.favorites, notes, folders])

  const updatePref = (order: string[], hidden: string[]) => {
    editPreferences({ [prefKey]: { order, hidden } }, prefScope)
  }

  const moveCard = (key: string, delta: -1 | 1) => {
    const keys = orderedCards.map((c) => c.key)
    const idx = keys.indexOf(key)
    const target = idx + delta
    if (idx < 0 || target < 0 || target >= keys.length) return
    const next = keys.slice()
    const [item] = next.splice(idx, 1)
    next.splice(target, 0, item)
    updatePref(next, [...hiddenSet])
  }

  const toggleCardVisibility = (key: string) => {
    const nextHidden = new Set(hiddenSet)
    if (nextHidden.has(key)) nextHidden.delete(key)
    else nextHidden.add(key)
    updatePref(
      orderedCards.map((c) => c.key),
      [...nextHidden],
    )
  }

  const resetCardPrefs = () => {
    editPreferences({ [prefKey]: null }, prefScope)
  }

  const markCurrentReportRead = () => {
    if (homeSummary?.scope !== 'global' || !homeSummary.report) return
    const report = homeSummary.report
    markedReadKeyRef.current = report.dedup_key
    summaryReqSeqRef.current += 1
    setReportMarkedRead(true)
    void post(base + '/notifications/read', {
      note_path: report.note_path,
      dedup_key: report.dedup_key,
      project_id: GLOBAL_PROJECT_ID,
    })
      .then(() => {
        setHomeSummary((prev) =>
          prev?.scope === 'global' && prev.report?.dedup_key === report.dedup_key
            ? { ...prev, report: { ...prev.report, read: true } }
            : prev,
        )
        refreshOverview()
      })
      .catch(() => {
        if (markedReadKeyRef.current === report.dedup_key) {
          markedReadKeyRef.current = null
          setReportMarkedRead(false)
        }
      })
  }

  const globalReport = homeSummary?.scope === 'global' ? homeSummary.report : null
  const isReportRead = reportMarkedRead || Boolean(globalReport?.read)
  const fleetActive =
    homeSummary?.scope === 'global'
      ? homeSummary.fleet_summary.active_projects
      : (overview?.fleet.filter((p) => p.enabled && (p.active_mandates > 0 || p.open_mandates > 0)).length ?? 0)
  const fleetEnabled =
    homeSummary?.scope === 'global'
      ? homeSummary.fleet_summary.enabled_projects
      : (overview?.fleet.filter((p) => p.enabled).length ?? 0)
  const activeProjectTags = (overview?.fleet ?? [])
    .filter((p) => p.enabled && (p.active_mandates > 0 || p.open_mandates > 0))
    .slice(0, 2)

  return (
    <div
      data-home-nav
      data-maxa-home-dashboard=""
      data-workspace={workspace}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-paper-100 text-ink-900 outline-none"
    >
      <div
        className={`flex w-full flex-col gap-3 px-4 py-3 ${sidebarOpen ? '' : 'mx-auto max-w-[916px]'}`}
      >
        {/* Top compact toolbar (no duplicate project title or WorktreeSwitcher) */}
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h1 className="text-[15px] font-semibold text-ink-900">工作台</h1>
            <span className="text-xs text-ink-500">{formatDateHeader(new Date(), locale)}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setCreateMode('chat')}
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper-100 transition-opacity hover:opacity-90"
            >
              + 新建会话
            </button>
            <button
              type="button"
              onClick={() => setCreateMode('meeting')}
              className="rounded-md border border-paper-400 bg-paper-50 px-3 py-1.5 text-xs font-medium text-ink-800 hover:bg-paper-200"
            >
              发起会议
            </button>
            <button
              type="button"
              onClick={() => setPrefsOpen(true)}
              className="rounded-md border border-paper-400 bg-paper-50 px-3 py-1.5 text-xs font-medium text-ink-800 hover:bg-paper-200"
            >
              定制面板
            </button>
          </div>
        </header>

        {/* Zone A: Summary & Notifications/Recent Events */}
        <section className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {/* Left card: Daily Report (global) or Project Digest (project) */}
          <article
            data-home-zone="summary"
            className="flex min-h-[268px] flex-col rounded-xl border border-paper-300 bg-paper-50 p-4"
          >
            {isGlobal ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <h2 className="text-[15px] font-semibold text-ink-900">昨日汇报</h2>
                    {globalReport && (
                      <span className="font-mono text-xs text-ink-500">{globalReport.date}</span>
                    )}
                    {globalReport && !isReportRead && (
                      <span
                        aria-label="未读汇报"
                        className="h-2 w-2 shrink-0 rounded-full bg-accent"
                      />
                    )}
                  </div>
                  {globalReport && !globalReport.is_today && (
                    <span
                      className="shrink-0 rounded px-2 py-0.5 text-[11px] font-medium text-warning"
                      style={{ backgroundColor: 'rgb(var(--z-yellow) / 0.16)' }}
                    >
                      今日未生成 · 上期
                    </span>
                  )}
                </div>
                <div className="mt-2.5 flex-1 space-y-2.5">
                  {globalReport ? (
                    <>
                      <p className="line-clamp-3 text-[13px] leading-relaxed text-ink-800">
                        {globalReport.tldr || globalReport.title}
                      </p>
                      <div className="border-t border-paper-300 pt-2 text-xs">
                        {(['昨日进展', '关键决策', '今日衔接'] as const).map((label, idx) =>
                          globalReport.sections[idx] ? (
                            <div key={label} className="flex items-baseline gap-3 py-1">
                              <span className="w-14 shrink-0 text-ink-500">{label}</span>
                              <span className="min-w-0 truncate text-ink-900">
                                {globalReport.sections[idx]}
                              </span>
                            </div>
                          ) : null,
                        )}
                      </div>
                    </>
                  ) : (
                    <p className="py-6 text-xs text-ink-500">暂无每日汇报</p>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-paper-300 pt-3">
                  {globalReport && (
                    <button
                      type="button"
                      onClick={() => {
                        markedReadKeyRef.current = globalReport.dedup_key
                        summaryReqSeqRef.current += 1
                        setReportMarkedRead(true)
                        openDailyReportNote(globalReport.note_path, {
                          dedupKey: globalReport.dedup_key,
                          hostBase,
                        })
                      }}
                      className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper-100 hover:opacity-90"
                    >
                      查看完整汇报
                    </button>
                  )}
                  {globalReport && !isReportRead && (
                    <button
                      type="button"
                      onClick={markCurrentReportRead}
                      className="rounded-md border border-paper-400 bg-paper-200 px-2.5 py-1.5 text-xs font-medium text-ink-800 hover:bg-paper-300"
                    >
                      标为已读
                    </button>
                  )}
                  {homeSummary?.scope === 'global' && (
                    <button
                      type="button"
                      onClick={() => openApprovals('memory_write', true)}
                      className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-ink-800 hover:bg-paper-200"
                    >
                      <span>待批记忆提案</span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-warning"
                        style={{ backgroundColor: 'rgb(var(--z-yellow) / 0.16)' }}
                      >
                        {homeSummary.pending_memory_proposals}
                      </span>
                      <span aria-hidden="true" className="text-ink-500">›</span>
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                {homeSummary?.scope === 'project' && homeSummary.digest ? (
                  <>
                    <div className="flex items-center gap-2">
                      <h2 className="text-[15px] font-semibold text-ink-900">项目昨日动态</h2>
                      <span className="font-mono text-xs text-ink-500">
                        {homeSummary.digest.window_date}
                      </span>
                    </div>
                    <div className="mt-2.5 flex-1 space-y-2.5">
                      <p className="line-clamp-3 text-[13px] leading-relaxed text-ink-800">
                        {homeSummary.digest.summary}
                      </p>
                      <div className="border-t border-paper-300 pt-2 text-xs">
                        {(
                          [
                            ['已完成', homeSummary.digest.completed[0]],
                            ['关键决策', homeSummary.digest.decisions[0]],
                            ['待跟进', homeSummary.digest.open_items[0]],
                          ] as const
                        ).map(([label, val]) =>
                          val ? (
                            <div key={label} className="flex items-baseline gap-3 py-1">
                              <span className="w-14 shrink-0 text-ink-500">{label}</span>
                              <span className="min-w-0 truncate text-ink-900">{val}</span>
                            </div>
                          ) : null,
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[15px] font-semibold text-ink-900">项目昨日动态</h2>
                      <span
                        className="rounded px-2 py-0.5 text-[11px] font-medium text-warning"
                        style={{ backgroundColor: 'rgb(var(--z-yellow) / 0.16)' }}
                      >
                        最近会话回顾
                      </span>
                    </div>
                    <div className="mt-2.5 flex-1 space-y-2.5">
                      <p className="text-[13px] leading-relaxed text-ink-700">
                        昨日无会话增量，暂无新的项目摘要。
                      </p>
                      <div className="border-t border-paper-300 pt-2 text-xs">
                        <div className="flex items-baseline gap-3 py-1">
                          <span className="w-16 shrink-0 text-ink-500">当前分支</span>
                          <span className="min-w-0 truncate font-mono text-ink-900">
                            {(homeSummary?.scope === 'project' && homeSummary.fallback.active_branch) ||
                              gitSummary?.code?.branch ||
                              '—'}
                          </span>
                        </div>
                        <div className="flex items-baseline gap-3 py-1">
                          <span className="w-16 shrink-0 text-ink-500">最近主会话</span>
                          <span className="min-w-0 truncate text-ink-900">
                            {(homeSummary?.scope === 'project' &&
                              homeSummary.fallback.latest_main_session?.title) ||
                              '暂无会话'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-paper-300 pt-3">
                  <button
                    type="button"
                    onClick={openSessionsSidebar}
                    className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper-100 hover:opacity-90"
                  >
                    打开项目会话
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const path =
                        homeSummary?.scope === 'project'
                          ? homeSummary.fallback.global_report_note_path
                          : null
                      if (path) {
                        openDailyReportNote(path, { hostBase })
                      } else {
                        void navigateWorkspace(webWorkspace.globalURL)
                      }
                    }}
                    className="rounded-md border border-paper-400 bg-paper-200 px-3 py-1.5 text-xs font-medium text-ink-800 hover:bg-paper-300"
                  >
                    查看全局晨报
                  </button>
                </div>
              </>
            )}
          </article>

          {/* Right card: Embedded Plan A dual-tab + 3 Recent Events */}
          <article
            data-home-zone="timeline"
            className="flex min-h-[268px] flex-col gap-2 rounded-xl border border-paper-300 bg-paper-50 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="首页通知分类"
                className="grid flex-1 grid-cols-2 gap-0.5 rounded-lg border border-paper-400 bg-paper-200 p-0.5 text-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={timelineTab === 'pending'}
                  onClick={() => {
                    setTimelineTab('pending')
                    setTimelineIndex(0)
                  }}
                  className={`rounded-md px-2 py-1 font-medium transition-colors ${
                    timelineTab === 'pending'
                      ? 'bg-accent font-semibold text-paper-100'
                      : 'text-ink-600 hover:text-ink-900'
                  }`}
                >
                  待处理 ({pendingCards.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={timelineTab === 'unread'}
                  onClick={() => {
                    setTimelineTab('unread')
                    setTimelineIndex(0)
                  }}
                  className={`rounded-md px-2 py-1 font-medium transition-colors ${
                    timelineTab === 'unread'
                      ? 'bg-accent font-semibold text-paper-100'
                      : 'text-ink-600 hover:text-ink-900'
                  }`}
                >
                  未读通知 ({unreadTotalCount})
                </button>
              </div>
              {activeListLen > 1 && (
                <div className="flex shrink-0 items-center gap-1 text-xs text-ink-600">
                  <button
                    type="button"
                    aria-label="上一条"
                    disabled={safeIndex <= 0}
                    onClick={() => setTimelineIndex((i) => Math.max(0, i - 1))}
                    className="rounded border border-paper-400 px-1.5 py-0.5 hover:bg-paper-200 disabled:opacity-40"
                  >
                    ‹
                  </button>
                  <span className="tabular-nums">
                    {safeIndex + 1} / {activeListLen}
                  </span>
                  <button
                    type="button"
                    aria-label="下一条"
                    disabled={safeIndex >= activeListLen - 1}
                    onClick={() => setTimelineIndex((i) => Math.min(activeListLen - 1, i + 1))}
                    className="rounded border border-paper-400 px-1.5 py-0.5 hover:bg-paper-200 disabled:opacity-40"
                  >
                    ›
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => openApprovals('', isGlobal)}
                className="shrink-0 text-xs font-medium text-accent hover:underline"
              >
                审批与通知
              </button>
            </div>

            <div className="min-h-[112px]">
              <ServiceScope fallback={<p className="py-6 text-center text-xs text-ink-500">暂无消息</p>}>
                {activePendingCard ? (
                  <ApprovalNoticeCard
                    key={activePendingCard.request_id}
                    card={activePendingCard}
                    embedded
                    onReview={() => openApprovals(activePendingCard.request_id, isGlobal)}
                  />
                ) : activeUnreadItem ? (
                  <NotificationNoticeCard
                    key={activeUnreadItem.notification_id}
                    item={activeUnreadItem}
                    embedded
                    onMarkedRead={(id) => {
                      setDismissedNotifIds((prev) => {
                        const next = new Set(prev)
                        next.add(id)
                        return next
                      })
                      setUnreadList((prev) => (prev ? prev.filter((n) => n.notification_id !== id) : prev))
                      refreshOverview()
                    }}
                  />
                ) : (
                  <p className="py-8 text-center text-xs text-ink-500">暂无消息</p>
                )}
              </ServiceScope>
            </div>

            <div className="mt-auto border-t border-paper-300 pt-2">
              <div className="mb-1 text-xs font-semibold text-ink-900">最近事件</div>
              {events.length === 0 ? (
                <p className="py-1 text-xs text-ink-500">暂无最近事件</p>
              ) : (
                <ul className="space-y-0.5">
                  {events.map((ev) => (
                    <li key={ev.event_id}>
                      <button
                        type="button"
                        data-home-event-target={ev.target.kind}
                        onClick={() =>
                          openNoticeTarget(ev.target, {
                            projectId: ev.project_id,
                            data: overview,
                            currentProject,
                            hostBase,
                          })
                        }
                        className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-paper-200"
                      >
                        <span className="w-12 shrink-0 tabular-nums text-ink-500">
                          {formatShortTime(ev.occurred_at)}
                        </span>
                        <span className="w-14 shrink-0 truncate text-ink-500">
                          {EVENT_KIND_LABELS[ev.kind] ?? ev.kind}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-ink-800">{ev.title}</span>
                        <span aria-hidden="true" className="shrink-0 text-ink-500">›</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </article>
        </section>

        {/* Compact Status / Pipeline Strip */}
        {isGlobal ? (
          <section
            data-home-zone="activity"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-paper-300 bg-paper-50 px-3 py-2 text-xs"
          >
            <button
              type="button"
              onClick={() => useStore.setState({ projectDirectoryOpen: true })}
              className="flex min-w-0 flex-wrap items-center gap-2 text-left hover:text-accent"
            >
              <span className="font-medium text-ink-900">
                活跃项目 {fleetActive} / 共 {fleetEnabled} 个
              </span>
              {activeProjectTags.map((proj) => (
                <span
                  key={proj.project_id}
                  className="rounded px-2 py-0.5 text-[11px] font-medium text-success"
                  style={{ backgroundColor: 'rgb(var(--z-green) / 0.14)' }}
                >
                  {projectLabel(proj)}
                </span>
              ))}
            </button>
            {typeof window.zen?.getSchedule === 'function' && (
              <button
                type="button"
                onClick={() => focus(SCHEDULE_TAB_PATH)}
                className="flex min-w-0 items-center gap-2 border-l border-paper-300 pl-3 text-left hover:text-accent"
              >
                <span className="font-medium text-ink-900">今日日程</span>
                {scheduleToday?.nextTime && (
                  <span className="font-mono text-accent">{scheduleToday.nextTime}</span>
                )}
                {scheduleToday?.nextTitle && (
                  <span className="max-w-[180px] truncate text-ink-800">{scheduleToday.nextTitle}</span>
                )}
                <span className="text-ink-500">共 {scheduleToday?.count ?? 0} 项</span>
                <span aria-hidden="true" className="text-ink-500">›</span>
              </button>
            )}
          </section>
        ) : (
          pipelineInfo && (
            <section
              data-home-zone="activity"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-paper-300 bg-paper-50 px-3 py-2 text-xs"
            >
              <button
                type="button"
                onClick={() => {
                  if (!openExtensionTarget('pipeline-admin', 'workbench', pipelineInfo.slug ? { slug: pipelineInfo.slug } : undefined)) {
                    openApprovals('', false)
                  }
                }}
                className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5 text-left"
              >
                <span className="font-semibold text-ink-900">{pipelineInfo.title}</span>
                <span
                  className="rounded px-2 py-0.5 text-[11px] font-medium text-warning"
                  style={{ backgroundColor: 'rgb(var(--z-yellow) / 0.16)' }}
                >
                  {pipelineInfo.phase ? `${pipelineInfo.phase} · ` : ''}
                  {PIPELINE_STATUS_LABELS[pipelineInfo.status] ?? pipelineInfo.status}
                </span>
                <div className="flex items-center gap-1" aria-hidden="true">
                  {Array.from({ length: pipelineInfo.totalSteps }, (_, idx) => (
                    <span
                      key={idx}
                      className="h-1.5 w-6 rounded-full"
                      style={{
                        backgroundColor:
                          idx < pipelineInfo.doneSteps
                            ? 'rgb(var(--z-green))'
                            : idx === pipelineInfo.doneSteps
                              ? 'rgb(var(--z-yellow))'
                              : 'rgb(var(--z-bg-3))',
                      }}
                    />
                  ))}
                </div>
                <span className="tabular-nums text-ink-500">
                  {pipelineInfo.doneSteps} / {pipelineInfo.totalSteps}
                </span>
                {pipelineInfo.nextCheckAt && (
                  <span className="text-ink-700">
                    下次检查 {formatShortTime(pipelineInfo.nextCheckAt)}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!openExtensionTarget('pipeline-admin', 'workbench', pipelineInfo.slug ? { slug: pipelineInfo.slug } : undefined)) {
                    openApprovals('', false)
                  }
                }}
                className="shrink-0 font-medium text-accent hover:underline"
              >
                查看流水线 ›
              </button>
            </section>
          )
        )}

        {/* Zone B: Extension home_cards 2-column equal-height grid */}
        {renderedCards.length > 0 && (
          <section
            data-home-zone="extensions"
            className="grid grid-cols-1 gap-3 lg:grid-cols-2"
          >
            {renderedCards.map((card) => {
              const st = cardStates[card.key]
              const title = localizedTitle(card.manifest, locale) || card.manifest.title
              const openTargetView = (q?: Record<string, string>) => {
                openExtensionTarget(card.extension.name, card.manifest.target_view, q)
              }
              const retryCard = () =>
                setCardRetryNonce((prev) => ({ ...prev, [card.key]: (prev[card.key] ?? 0) + 1 }))
              return (
                <article
                  key={card.key}
                  data-home-card={card.key}
                  className="flex min-h-[126px] flex-col rounded-xl border border-paper-300 bg-paper-50 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <h3 className="truncate text-[13.5px] font-semibold text-ink-900">{title}</h3>
                      {st?.summary?.badge && (
                        <span
                          className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-medium ${badgeToneClass(st.summary.badge.tone)}`}
                          style={badgeToneStyle(st.summary.badge.tone)}
                        >
                          {st.summary.badge.label}
                          {st.summary.badge.count != null ? ` ${st.summary.badge.count}` : ''}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label={`打开${title}`}
                      onClick={() => openTargetView()}
                      className="shrink-0 rounded p-1 text-xs text-ink-500 hover:bg-paper-200 hover:text-ink-900"
                    >
                      ↗
                    </button>
                  </div>
                  <div className="mt-2 flex-1">
                    <HomeCardErrorBoundary title={title} onRetry={retryCard}>
                      {st?.error ? (
                        <div
                          role="alert"
                          className="flex items-center justify-between gap-2 py-2 text-xs text-danger"
                        >
                          <span className="truncate">{st.error}</span>
                          <button
                            type="button"
                            onClick={retryCard}
                            className="shrink-0 rounded border border-paper-400 bg-paper-200 px-2 py-0.5 text-ink-800 hover:bg-paper-300"
                          >
                            重试
                          </button>
                        </div>
                      ) : st?.Component ? (
                        <div className="max-h-[220px] overflow-auto">
                          <st.Component workspace={workspace} openTargetView={openTargetView} />
                        </div>
                      ) : st?.loading && !st.summary ? (
                        <p className="py-3 text-xs text-ink-500">加载中…</p>
                      ) : st?.summary ? (
                        <div className="flex flex-col gap-1.5">
                          {Array.isArray(st.summary.metrics) && st.summary.metrics.length > 0 && (
                            <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 pb-1.5 text-xs">
                              {st.summary.metrics.map((m) => (
                                <div key={m.label} className="inline-flex items-baseline gap-1.5">
                                  <span className="text-ink-500">{m.label}</span>
                                  <span className="font-semibold tabular-nums text-ink-900">
                                    {m.value}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                          {Array.isArray(st.summary.items) && st.summary.items.length > 0 && (
                            <ul className="border-t border-paper-300 pt-1">
                              {st.summary.items.slice(0, 3).map((item) => (
                                <li key={item.id}>
                                  <button
                                    type="button"
                                    onClick={() => openTargetView(item.targetQuery)}
                                    className="flex w-full items-center justify-between gap-2 rounded px-1 py-1 text-left text-xs hover:bg-paper-200"
                                  >
                                    <span className="min-w-0 flex-1 truncate text-ink-800">
                                      {item.title}
                                    </span>
                                    {item.meta && (
                                      <span className="shrink-0 text-[11px] font-medium text-ink-500">
                                        {item.meta}
                                      </span>
                                    )}
                                    <span aria-hidden="true" className="shrink-0 text-ink-500">›</span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ) : (
                        <p className="py-3 text-xs text-ink-500">暂无数据</p>
                      )}
                    </HomeCardErrorBoundary>
                  </div>
                </article>
              )
            })}
          </section>
        )}

        {/* Zone C: Bottom single-row knowledge docs bar */}
        <footer
          data-home-zone="docs"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-paper-300 bg-paper-50 px-3 py-1.5 text-xs"
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <span className="shrink-0 pr-1 font-semibold text-ink-900">最近与收藏</span>
            {docChips.map((chip) => (
              <button
                key={chip.path}
                type="button"
                data-home-note-path={chip.path}
                onClick={() => openNoteAndFocus(chip.path)}
                className="inline-flex max-w-[160px] items-center gap-1 rounded-md px-2 py-1 text-ink-800 hover:bg-paper-200"
              >
                {chip.isFavorite ? (
                  <StarIcon width={12} height={12} className="shrink-0 text-warning" />
                ) : (
                  <DocumentTextIcon width={12} height={12} className="shrink-0 text-ink-500" />
                )}
                <span className="truncate">{chip.title}</span>
              </button>
            ))}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                useStore.setState({
                  sidebarPanel: 'knowledge',
                  sidebarOpen: true,
                  projectDirectoryOpen: false,
                  focusedPanel: 'sidebar',
                })
              }}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-ink-800 hover:bg-paper-200"
            >
              <PanelLeftIcon width={14} height={14} />
              <span>打开知识库</span>
            </button>
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-ink-800 hover:bg-paper-200"
            >
              <SearchIcon width={13} height={13} />
              <span>快速搜索</span>
              <span className="font-mono text-[11px] text-ink-500">Ctrl+P</span>
            </button>
          </div>
        </footer>
      </div>

      {/* Create session / meeting modal */}
      {createMode && (
        <div className="sv sv-themed">
          <ServiceScope host={isGlobal}>
            <ThreadForm
              initialMode={createMode}
              initial={currentProject}
              close={() => setCreateMode(null)}
            />
          </ServiceScope>
        </div>
      )}

      {/* Customize home cards modal */}
      {prefsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="定制面板"
          className="fixed inset-0 z-modal flex items-center justify-center bg-black/55 p-4"
        >
          <div className="flex w-full max-w-[430px] flex-col rounded-xl border border-paper-300 bg-paper-50 text-ink-900">
            <div className="flex items-center justify-between border-b border-paper-300 px-4 py-3">
              <h2 className="text-[15px] font-semibold">定制面板</h2>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setPrefsOpen(false)}
                className="rounded px-2 py-1 text-sm text-ink-600 hover:bg-paper-200"
              >
                ×
              </button>
            </div>
            <ul className="divide-y divide-paper-300/60 px-2 py-2">
              {orderedCards.length === 0 ? (
                <li className="px-2 py-4 text-center text-xs text-ink-500">当前工作区无可用扩展卡片</li>
              ) : (
                orderedCards.map((card, idx) => {
                  const title = localizedTitle(card.manifest, locale) || card.manifest.title
                  const shown = !hiddenSet.has(card.key)
                  const isAutoHidden = shown && autoHiddenKeys.has(card.key)
                  return (
                    <li
                      key={card.key}
                      data-pref-card={card.key}
                      className="flex items-center justify-between gap-2 px-2 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium text-ink-900">{title}</span>
                        {isAutoHidden && (
                          <span className="shrink-0 text-[11px] text-ink-500">
                            暂无数据 · 自动隐藏
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          aria-label={`上移${title}`}
                          disabled={idx === 0}
                          onClick={() => moveCard(card.key, -1)}
                          className="rounded border border-paper-400 px-1.5 py-0.5 hover:bg-paper-200 disabled:opacity-40"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          aria-label={`下移${title}`}
                          disabled={idx === orderedCards.length - 1}
                          onClick={() => moveCard(card.key, 1)}
                          className="rounded border border-paper-400 px-1.5 py-0.5 hover:bg-paper-200 disabled:opacity-40"
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          aria-label={`显示${title}`}
                          aria-pressed={shown}
                          onClick={() => toggleCardVisibility(card.key)}
                          className={`ml-1 h-5 w-9 rounded-full border transition-colors ${
                            shown
                              ? 'border-accent bg-accent'
                              : 'border-paper-400 bg-paper-300'
                          }`}
                        >
                          <span
                            className={`block h-3.5 w-3.5 rounded-full bg-paper-100 transition-transform ${
                              shown ? 'translate-x-4' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                      </div>
                    </li>
                  )
                })
              )}
            </ul>
            <div className="flex items-center justify-between border-t border-paper-300 px-4 py-3">
              <button
                type="button"
                onClick={resetCardPrefs}
                className="rounded-md border border-paper-400 bg-paper-200 px-3 py-1.5 text-xs font-medium text-ink-800 hover:bg-paper-300"
              >
                恢复默认
              </button>
              <button
                type="button"
                onClick={() => setPrefsOpen(false)}
                className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper-100 hover:opacity-90"
              >
                完成
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
