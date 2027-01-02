import { getLocale, t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { clearChatDraft } from './channel'
import { releaseSide } from './layout'
import {
  UNAVAILABLE_CHECKOUT_SENTINEL,
  isCheckoutUnavailable,
  isRunningSession,
  resolveSessionWorktreeBadge,
  sessionGroup,
  type SessionWorktreeBadge,
} from '@shared/web-chat'
import { SessionIcon, SessionIndicator, WorktreeBadge } from './SessionIndicator'
import {
  clearSessionGeneration,
  GenerationChildrenRows,
  GenerationListToggle,
  selectSessionGeneration,
  useActiveGeneration,
  useCachedGenerationTotal,
} from './GenerationControls'
import {
  hasInspectableSource,
  resolveSourceMeta,
  SourceBadge,
  sourceBadgeLabel,
  SourceDetailsModal,
} from './SourceControls'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { openExtensionTarget, openNoticeTarget } from '../supervisor/notice-target'
import { useSummaries, summarizePage, summarize } from './summary'
import {
  clearSessionLists,
  mergeSessionPage,
  sessionMembershipChanged,
  setSessionList,
  useSessionLists,
} from './session-list'
import { webWorkspace } from '../../lib/web-workspace'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  SessionGenerationItem,
  SessionHistory,
  SessionPage,
  WebSession,
} from '@zennotes/bridge-contract/web-chat'
import { chatTabPath, chatKey } from '@shared/web-chat'
import { findLeaf, allLeaves } from '../../lib/pane-layout'
import { confirmApp } from '../../lib/confirm-requests'
import { useStore } from '../../store'
import { Glyph } from '../supervisor/Glyph'
import { ContextMenu, type ContextMenuItem } from '../ContextMenu'
import { PlusIcon } from '../icons'
import { change, enc, post, query, refreshOverview, request, useSupervisor } from '../supervisor/feed'
import { openHost, PlaneContext, projectName } from '../supervisor/controls'
import { minutesNote, roleTag } from '../Meetings'
import { ThreadForm } from './ThreadForm'
import { resolveSessionCopyPayload, sessionIdMenuItem } from './session-id'
import {
  clearSessionListReveal,
  focus,
  openChatSessionAt,
  openChatTab,
  forkSession,
  useSessionListReveal,
  useTreeSelection,
  getSavedTree,
  resolveTree,
  selectTree,
  useSessionTitles,
  sessionTitle,
  renameSession,
  canEditTitle,
} from './navigation'
import { activeSessionCount, extractProjectIdFromSessionKey } from './scope'
import '../supervisor/supervisor.css'
import './sessions.css'

export function busySession(s: WebSession) {
  return ['queued', 'running', 'waiting_ask'].includes(s.execution_state)
}
export function lockedSession(s: WebSession) {
  return busySession(s) || s.locked_by_local_nvim
}
export function sourceBadge(s: WebSession) {
  return sourceBadgeLabel(s)
}
export function SessionRow({
  session: s,
  endpoint,
  owner,
  worktreeBadge,
  active,
  expanded = false,
  onToggleExpand,
  open,
  menu,
}: {
  session: WebSession
  endpoint?: string
  owner?: string
  worktreeBadge?: SessionWorktreeBadge | null
  active: boolean
  expanded?: boolean
  onToggleExpand?: () => void
  open: () => void
  menu: (x: number, y: number) => void
}) {
  useLiveLocale()

  const title = useSessionTitles((state) => state[s.session_key]) || sessionTitle(s)
  const summaryGen = useSummaries((state) => state[s.session_key]?.handoff_generation) ?? 0
  const cachedTotal = useCachedGenerationTotal(endpoint || '', s.leaf_save_id)
  const generation = Math.max(summaryGen, s.handoff_generation ?? 0, 1)
  const meeting = s.session_mode === 'meeting',
    badge = sourceBadge(s)
  const mode = meeting
    ? `${s.meeting_type || tr('sessions.meeting')}${s.group_member_count ? (" "+tr('sessions.0Seats', {0: s.group_member_count})+"") : ''}`
    : roleTag(s.role || s.default_role || 'default')
  return (
    <div
      className="zn-session-row"
      data-session-key={s.session_key}
      data-selected={active}
      onContextMenu={(e) => {
        e.preventDefault()
        menu(e.clientX, e.clientY)
      }}
    >
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            onClick={open}
            aria-current={active ? 'page' : undefined}
          >
            <SessionIndicator sessionKey={s.session_key} fallback={s} />
            <span className="truncate font-medium" title={title}>
              {title}
            </span>
          </button>
          {onToggleExpand && (
            <GenerationListToggle
              generation={generation}
              fallbackTotal={endpoint ? cachedTotal : 0}
              expanded={expanded}
              onToggle={onToggleExpand}
            />
          )}
        </div>
        <div className="mt-1 flex min-w-0 items-center gap-1 text-xs text-ink-500">
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-1 text-left"
            onClick={open}
            tabIndex={-1}
          >
            <span aria-label={meeting ? tr('sessions.meeting') : tr('sessions.chat')} title={meeting ? tr('sessions.meeting') : tr('sessions.chat')}>
              <SessionIcon fallback={s} sessionKey={s.session_key} />
            </span>
            {owner && (
              <span
                className="max-w-[50%] shrink-0 truncate rounded bg-paper-200/70 px-1 text-ink-700"
                title={owner}
              >
                {owner}
              </span>
            )}
            <span className="truncate">{mode}</span>
            {worktreeBadge && <WorktreeBadge badge={worktreeBadge} compact />}
            {s.last_run_status === 'failed_attempt' && (
              <span
                data-failed-attempt-badge=""
                className="shrink-0 rounded bg-red-500/15 px-1 text-red-400"
                title={s.last_error || tr('sessions.failedAttempt')}
              >
                {tr('sessions.failedAttempt')}
              </span>
            )}
          </button>
          {badge && <SourceBadge session={s} />}
        </div>
      </div>
      <button
        type="button"
        aria-label={tr('sessions.moreActionsFor0', {0: title})}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-500 [@media(hover:hover)]:hover:bg-paper-200/70 [@media(hover:hover)]:hover:text-ink-900"
        onClick={(e) => {
          const { left, bottom } = e.currentTarget.getBoundingClientRect()
          menu(left, bottom)
        }}
      >
        •••
      </button>
    </div>
  )
}

function useSessionPages(url: string) {
  const workspace = webWorkspace.key ?? webWorkspace.workspaceBase
  const list = useSessionLists((s) => (s.workspace === workspace ? s.lists.get(url) : undefined))
  const read = useCallback(
    async (more = false) => {
      const cache = useSessionLists.getState()
      const entry = cache.lists.get(url)
      if (!url || cache.workspace !== workspace || entry?.pending) return
      const cursor = more ? entry?.page?.next_cursor : undefined
      if (more && (!entry?.page?.has_more || !cursor)) return
      const pending = new AbortController()
      const previous = useSessionTitles.getState()
      const before = useSummaries.getState()
      setSessionList(url, { ...entry, pending, stale: false, error: undefined })
      try {
        const data = await request<SessionPage>(cursor ? url + '&cursor=' + enc(cursor) : url, {
          signal: pending.signal,
        })
        const current = useSessionLists.getState().lists.get(url)
        if (current?.pending !== pending) return
        // A membership change during this request queues one fresh head read.
        if (current.stale) {
          setSessionList(url, { ...current, pending: undefined })
          return
        }
        const next = mergeSessionPage(current, data, cursor)
        summarizePage(data.items, before)
        const latest = useSessionTitles.getState()
        const titles: Record<string, string> = {}
        for (const item of data.items) {
          const key = item.session_key
          const title = sessionTitle(item)
          if (latest[key] === previous[key] && title !== latest[key]) titles[key] = title
        }
        if (Object.keys(titles).length) useSessionTitles.setState(titles)
        setSessionList(url, next)
      } catch (e) {
        const current = useSessionLists.getState().lists.get(url)
        if (current?.pending === pending)
          setSessionList(url, { ...current, pending: undefined, error: String(e) })
      }
    },
    [url, workspace],
  )
  useEffect(() => {
    if (useSessionLists.getState().workspace !== workspace) clearSessionLists(workspace)
    if (!url) return
    void read()
    const poll = setInterval(() => {
      if (!document.hidden) void read()
    }, 30_000)
    // The cache owns requests so remounts and StrictMode can share an in-flight GET.
    return () => clearInterval(poll)
  }, [read, url, workspace])
  useEffect(() => {
    if (list?.stale && !list.pending) void read()
  }, [list?.stale, list?.pending, read])
  return { page: list?.page, error: list?.error, loading: !!list?.pending, read }
}
export function SessionsPanel({ onNavigate }: { onNavigate?: () => void }) {
  useLiveLocale()

  const { global, base, overview: data, error } = useSupervisor()
  const project = global ? undefined : data?.fleet[0]
  const selection = useTreeSelection()
  const [scopeFilter, setScopeFilter] = useState<'global' | 'projects' | 'all'>(
    global && selection.checkout ? 'projects' : 'global',
  )
  const selectedProject = project ?? data?.fleet.find((p) => p.project_id === selection.projectId)
  const currentTree = resolveTree(selectedProject, selection)?.path
  const unavailableCount = selectedProject?.unavailable_checkout_session_count ?? 0
  const [allTrees, setAllTrees] = useState(false)
  const [showUnavailable, setShowUnavailable] = useState(false)
  const resolvedProjectId = project?.project_id ?? webWorkspace.projectId
  // A cold project feed can still issue a scoped request before the first overview.
  const coldCheckout =
    (global || selection.projectId === resolvedProjectId ? selection.checkout : undefined) ??
    (!global && resolvedProjectId ? getSavedTree(resolvedProjectId) : undefined)
  const checkout =
    global && scopeFilter !== 'projects'
      ? undefined
      : allTrees
        ? undefined
        : showUnavailable
          ? UNAVAILABLE_CHECKOUT_SENTINEL
          : data
            ? currentTree
            : coldCheckout
  const projectId = global
    ? scopeFilter === 'projects' && checkout
      ? selectedProject?.project_id ?? selection.projectId
      : undefined
    : resolvedProjectId
  const summaries = useSummaries()
  useEffect(() => {
    if (selection.checkout) {
      if (global) setScopeFilter('projects')
      setAllTrees(false)
      setShowUnavailable(false)
      choose('all')
      archive(false)
      search('')
    }
  }, [selection, global])
  const [origin, choose] = useState('all'),
    [archived, archive] = useState(false),
    [runningOnly, setRunningOnly] = useState(false),
    [q, search] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [pinnedSession, setPinnedSession] = useState<WebSession | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const fetchedRevealNonceRef = useRef<number | null>(null)
  const revealTarget = useSessionListReveal((s) => s.target)
  const badgeRunningCount = activeSessionCount(data, summaries, {
    global,
    projectIds: !global && resolvedProjectId ? [resolvedProjectId] : undefined,
  })
  const toggleRunningOnly = () => {
    setRunningOnly((prev) => {
      const next = !prev
      if (next) {
        archive(false)
        if (selectedProject) {
          setAllTrees(true)
          setShowUnavailable(false)
        }
      }
      return next
    })
  }
  useEffect(() => {
    if (!q.trim()) {
      setSearchTerm('')
      return
    }
    const timer = setTimeout(() => setSearchTerm(q.trim()), 160)
    return () => clearTimeout(timer)
  }, [q])
  const [popup, menu] = useState<{ s: WebSession; x: number; y: number }>(),
    [edit, rename] = useState<WebSession>(),
    [binding, inspect] = useState<WebSession>(),
    [expandedGens, setExpandedGens] = useState<ReadonlySet<string>>(() => new Set())
  const activeGenerations = useActiveGeneration((s) => s.bySession)
  const [creating, create] = useState(false),
    [busy, setBusy] = useState(false),
    [problem, fail] = useState('')
  useEffect(() => {
    const onNew = () => {
      if (data && !busy) create(true)
    }
    window.addEventListener('zen:sessions-new', onNew)
    return () => window.removeEventListener('zen:sessions-new', onNew)
  }, [data, busy])
  const active = useStore((state) => chatKey(findLeaf(state.paneLayout, state.activePaneId)?.activeTab))
  const {
    page,
    error: listError,
    loading,
    read,
  } = useSessionPages(
    query(base + '/sessions', {
      scope: global ? scopeFilter : 'project',
      project_id: projectId,
      checkout,
      origin_kind: origin === 'all' ? undefined : origin,
      archived: archived ? '1' : '0',
      running_only: runningOnly ? 'true' : undefined,
      q: q.trim() ? searchTerm : '',
      limit: '40',
    }),
  )
  useEffect(() => {
    if (!revealTarget) return
    choose('all')
    search('')
    setSearchTerm('')
    const targetProjectId =
      revealTarget.projectId || extractProjectIdFromSessionKey(revealTarget.sessionKey)
    if (global) {
      if (targetProjectId === '__global__' && scopeFilter === 'projects') {
        setScopeFilter('global')
      } else if (targetProjectId && targetProjectId !== '__global__' && scopeFilter === 'global') {
        setScopeFilter(revealTarget.checkout ? 'all' : 'projects')
      }
    } else if (selectedProject && revealTarget.checkout) {
      const isAvail = selectedProject.checkouts.some(
        (tree) => tree.available && tree.path === revealTarget.checkout,
      )
      if (!isAvail) {
        setAllTrees(false)
        setShowUnavailable(true)
      } else if (!allTrees && currentTree !== revealTarget.checkout) {
        selectTree(selectedProject.project_id, revealTarget.checkout)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealTarget?.nonce])
  const open = (s: WebSession) => {
    clearSessionGeneration(s.session_key)
    openChatTab(s.session_key, useSessionTitles.getState()[s.session_key] || sessionTitle(s))
    onNavigate?.()
  }
  const openGeneration = (s: WebSession, g: SessionGenerationItem) => {
    selectSessionGeneration(s.session_key, g.is_latest ? undefined : g.save_id)
    openChatTab(s.session_key, useSessionTitles.getState()[s.session_key] || sessionTitle(s))
    onNavigate?.()
  }
  const toggleGenExpand = (key: string) => {
    setExpandedGens((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  async function perform(fn: () => Promise<unknown>) {
    if (busy || data?.store_quarantined) return
    setBusy(true)
    fail('')
    try {
      await fn()
      refreshOverview()
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  function actions(s: WebSession): ContextMenuItem[] {
    const key = s.session_key,
      endpoint = base + '/sessions/' + enc(key)
    const items: ContextMenuItem[] = [
      { label: tr('sessions.open'), onSelect: () => open(s) },
      sessionIdMenuItem(resolveSessionCopyPayload(key, { leafSaveId: s.leaf_save_id })),
    ]
    const add = (label: string, fn: () => Promise<unknown>, disabled = false, danger = false) =>
      items.push({ label, disabled: busy || disabled, danger, onSelect: () => perform(fn) })
    const manual = s.origin_kind === 'manual',
      channel = s.origin_kind === 'channel'
    if (manual && !s.protected) {
      items.push({ label: tr('sessions.rename'), disabled: !canEditTitle(s), onSelect: () => rename(s) })
      if (s.session_mode === 'meeting' || s.is_group) {
        const isGlobal = !s.project_id || s.project_id === '__global__'
        const owner = isGlobal ? undefined : data?.fleet.find((p) => p.project_id === s.project_id)
        const canOpenHere = isGlobal ? global : !!owner && project?.project_id === owner.project_id
        const path = (isGlobal || owner) && s.minutes_path ? minutesNote(s.minutes_path, owner) : undefined
        items.push({
          label: tr('sessions.viewMinutes'),
          disabled: !path || !canOpenHere,
          onSelect: () => {
            if (path && canOpenHere) openHost(path)
          },
        })
      } else {
        const owner =
          s.project_id && s.project_id !== '__global__'
            ? data?.fleet.find((p) => p.project_id === s.project_id)
            : undefined
        const primaryCheckout =
          owner?.checkouts.find((tree) => tree.is_primary && tree.available)?.path ||
          owner?.checkouts.find((tree) => tree.available)?.path
        const unavailable = isCheckoutUnavailable(s)
        add(
          unavailable ? '分叉到主工作树继续' : tr('sessions.forkNewSession'),
          async () => {
            const fork = await forkSession(
              endpoint,
              undefined,
              unavailable && primaryCheckout ? { targetCheckout: primaryCheckout } : undefined,
            )
            openChatTab(fork.session_key, sessionTitle(fork))
            onNavigate?.()
          },
          lockedSession(s) || (unavailable && !primaryCheckout),
        )
      }
    } else if (channel) {
      add(
        tr('sessions.resetSessionContext'),
        async () => {
          if (
            await confirmApp({
              title: tr('sessions.resetSessionContext2'),
              description: tr('sessions.futureMessagesWillUseANewSession'),
              confirmLabel: tr('sessions.reset'),
            })
          ) {
            await post(endpoint + '/reset', { confirm: true })
            sessionMembershipChanged()
          }
        },
        lockedSession(s) || isCheckoutUnavailable(s),
      )
    }
    const srcMeta = resolveSourceMeta(s)
    if (hasInspectableSource(s)) {
      items.push({ label: '查看来源详情', onSelect: () => inspect(s) })
    }
    if (srcMeta.kind === 'cron') {
      items.push({
        label: '打开定时任务',
        onSelect: () => {
          const qs: Record<string, string> = {}
          if (srcMeta.cronJobId) {
            qs.job = srcMeta.cronJobId
            qs.job_id = srcMeta.cronJobId
          }
          if (srcMeta.runId) qs.run = srcMeta.runId
          if (!openExtensionTarget('supervisor-admin', 'cron', Object.keys(qs).length ? qs : undefined)) {
            focus(SCHEDULE_TAB_PATH)
          }
        },
      })
    }
    if (srcMeta.pipelineSlug) {
      const slug = srcMeta.pipelineSlug
      const ref = srcMeta.pipelineRef || slug
      items.push({
        label: '打开流水线',
        onSelect: () =>
          openNoticeTarget(
            { kind: 'pipeline', ref, query: { slug } },
            { projectId: s.project_id, data, currentProject: project },
          ),
      })
    }
    if (srcMeta.sourceSessionKey) {
      const sourceKey = srcMeta.sourceSessionKey
      items.push({
        label: '打开来源会话',
        onSelect: () => openChatSessionAt(sourceKey, { title: srcMeta.sourceTitle }),
      })
    }
    if (busySession(s) && s.action_permissions?.can_cancel)
      add(tr('sessions.stopRun'), () => post(endpoint + '/cancel', { mode: 'hard' }))
    add(
      s.archived ? tr('sessions.unarchive') : tr('sessions.archive'),
      async () => {
        await change(endpoint, 'PATCH', { archived: !s.archived })
        summarize(key, { archived: !s.archived })
        sessionMembershipChanged(key, !s.archived)
        window.dispatchEvent(new CustomEvent('zn:session-refresh', { detail: key }))
      },
      lockedSession(s),
    )
    if (s.protected) {
      items.push({
        label: tr('sessions.deleteSession'),
        hint: tr('sessions.boundToProjectTopic'),
        disabled: true,
        danger: true,
      })
    } else {
      add(
        manual || channel ? tr('sessions.deleteSession') : tr('sessions.clearThisRecord'),
        async () => {
          if (
            !(await confirmApp({
              title: tr('sessions.delete0', {0: s.title || tr('sessions.untitledSession')}),
              description: channel
                ? tr('sessions.permanentlyDeleteChannelHistoryAndUploads')
                : tr('sessions.permanentlyDeleteChatHistoryAndUploadsThis'),
              confirmLabel: tr('sessions.deletePermanently'),
              danger: true,
            }))
          )
            return
          // Removing the last tab disposes its channel and cancels retries.
          const state = useStore.getState(),
            path = chatTabPath(key)
          for (const leaf of allLeaves(state.paneLayout))
            if (leaf.tabs.includes(path)) await state.closeTabInPane(leaf.id, path)
          releaseSide(key)
          await change(endpoint + '?confirm=true', 'DELETE')
          clearChatDraft(key)
          sessionMembershipChanged(key)
        },
        lockedSession(s),
        true,
      )
    }
    return items
  }
  const mergedPageItems = (page?.items ?? []).map((item) => ({
    ...item,
    ...summaries[item.session_key],
  }))
  const candidateItems =
    pinnedSession && !mergedPageItems.some((item) => item.session_key === pinnedSession.session_key)
      ? [{ ...pinnedSession, ...summaries[pinnedSession.session_key] }, ...mergedPageItems]
      : mergedPageItems
  const sessions = candidateItems.filter((item) => {
    if (origin !== 'all' && item.origin_kind !== origin) return false
    if (runningOnly && !isRunningSession(item)) return false
    if (archived ? item.archived !== true : item.archived === true) return false
    if (checkout) {
      if (checkout === UNAVAILABLE_CHECKOUT_SENTINEL) {
        if (
          !isCheckoutUnavailable(item) &&
          !(selectedProject && !selectedProject.checkouts.some((tree) => tree.available && tree.path === item.checkout))
        ) {
          return false
        }
      } else if (item.checkout !== checkout) {
        return false
      }
    }
    return true
  })
  useEffect(() => {
    if (!revealTarget) return
    const container = listRef.current
    if (container) {
      const rows = container.querySelectorAll<HTMLElement>('.zn-session-row[data-session-key]')
      for (const row of rows) {
        if (row.dataset.sessionKey === revealTarget.sessionKey) {
          row.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
          row.classList.remove('zn-flash-ring')
          void row.offsetWidth
          row.classList.add('zn-flash-ring')
          window.setTimeout(() => row.classList.remove('zn-flash-ring'), 2400)
          clearSessionListReveal(revealTarget.nonce)
          return
        }
      }
    }
    if (loading || !base || fetchedRevealNonceRef.current === revealTarget.nonce) return
    fetchedRevealNonceRef.current = revealTarget.nonce
    const targetNonce = revealTarget.nonce
    const targetKey = revealTarget.sessionKey
    void request<SessionHistory>(`${base}/sessions/${enc(targetKey)}`)
      .then((res) => {
        if (useSessionListReveal.getState().target?.nonce !== targetNonce) return
        const found = res?.session
        if (!found) {
          clearSessionListReveal(targetNonce)
          return
        }
        if (found.archived && !archived) archive(true)
        if (runningOnly && !isRunningSession({ ...found, ...summaries[found.session_key] })) {
          setRunningOnly(false)
        }
        if (!global && selectedProject && found.checkout && !allTrees && found.checkout !== currentTree) {
          const isAvail = selectedProject.checkouts.some(
            (tree) => tree.available && tree.path === found.checkout,
          )
          if (isAvail) selectTree(selectedProject.project_id, found.checkout)
          else setShowUnavailable(true)
        }
        setPinnedSession(found)
      })
      .catch(() => {
        if (useSessionListReveal.getState().target?.nonce === targetNonce) {
          clearSessionListReveal(targetNonce)
        }
      })
  }, [
    allTrees,
    archived,
    base,
    currentTree,
    global,
    loading,
    revealTarget,
    runningOnly,
    selectedProject,
    sessions,
    summaries,
  ])
  const message = problem || listError || error
  return (
    <section
      aria-label={tr('sessions.sessionList')}
      className="zn-sessions flex min-h-0 flex-1 flex-col text-sm text-ink-900"
    >
      <header className="flex shrink-0 items-center gap-1 px-3 pb-2">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{tr('nav.sessions')}</h2>
        <button
          type="button"
          className="zn-panel-header-button flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-600 [@media(hover:hover)]:hover:bg-paper-200/70"
          aria-label={tr('sessions.refreshSessions')}
          title={tr('sessions.refreshSessions')}
          onClick={() => void read()}
        >
          <Glyph name="refresh" size={16} />
        </button>
        <button
          type="button"
          disabled={!data || busy}
          aria-label={tr('sessions.new')}
          title={tr('sessions.new')}
          className="zn-panel-header-button flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-ink-600 [@media(hover:hover)]:hover:bg-paper-200/70 disabled:cursor-not-allowed disabled:opacity-40"
          onClick={() => create(true)}
        >
          <PlusIcon width={14} height={14} />
          <span>{tr('sessions.new')}</span>
        </button>
      </header>
      <div className="shrink-0 px-3">
        <label className="flex h-9 w-full items-center gap-2 rounded-lg border border-paper-300 bg-transparent px-2.5 text-sm text-ink-600 focus-within:border-accent focus-within:text-ink-900">
          <Glyph name="search" size={16} />
          <input
            type="search"
            className="w-full min-w-0 bg-transparent text-ink-900 placeholder:text-ink-500 outline-none"
            aria-label={tr('sessions.searchSessions')}
            placeholder={tr('sessions.searchSessions')}
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      </div>
      {global && (
        <label className="mx-3 mt-2 flex shrink-0 items-center justify-between gap-2 text-xs text-ink-500">
          <span>{tr('sessions.scope')}</span>
          <select
            className="rounded-lg border border-paper-300 bg-transparent px-2 py-1 text-xs text-ink-900 outline-none focus:border-accent"
            aria-label={tr('sessions.sessionScope')}
            value={scopeFilter}
            onChange={(event) => {
              const next = event.target.value
              useTreeSelection.setState({ projectId: undefined, checkout: undefined })
              if (next === 'global' || next === 'projects' || next === 'all') setScopeFilter(next)
            }}
          >
            <option value="global">{tr('sessions.scopeGlobalOnly')}</option>
            <option value="projects">{tr('sessions.scopeProjectsOnly')}</option>
            <option value="all">{tr('sessions.scopeAll')}</option>
          </select>
        </label>
      )}
      {selectedProject && (
        <div className="mx-3 mt-2 flex shrink-0 items-center gap-1 text-xs">
          {[false, true].map((all) => (
            <button
              key={String(all)}
              type="button"
              aria-pressed={allTrees === all}
              className="shrink-0 rounded-md px-2 py-1 text-ink-600 [@media(hover:hover)]:hover:bg-paper-200/70 aria-pressed:bg-paper-300/70 aria-pressed:font-medium aria-pressed:text-ink-900"
              onClick={() => setAllTrees(all)}
            >
              {all ? tr('sessions.allWorktrees') : tr('sessions.currentWorktree')}
            </button>
          ))}
          {!allTrees && (
            <select
              className="min-w-0 flex-1 rounded-lg border border-paper-300 bg-transparent px-2 py-1 text-xs text-ink-900 outline-none focus:border-accent"
              aria-label={tr('sessions.sessionWorktree')}
              value={showUnavailable ? UNAVAILABLE_CHECKOUT_SENTINEL : currentTree}
              onChange={(e) => {
                const value = e.target.value
                if (value === UNAVAILABLE_CHECKOUT_SENTINEL) {
                  setShowUnavailable(true)
                } else {
                  setShowUnavailable(false)
                  selectTree(selectedProject.project_id, value)
                }
              }}
            >
              {selectedProject.checkouts
                .filter((tree) => tree.available)
                .map((tree) => (
                  <option value={tree.path} key={tree.path}>
                    {tree.branch || tree.path}
                  </option>
                ))}
              {(unavailableCount > 0 || showUnavailable) && (
                <option value={UNAVAILABLE_CHECKOUT_SENTINEL}>
                  {`其他（已移除工作树 · ${unavailableCount}）`}
                </option>
              )}
            </select>
          )}
        </div>
      )}
      <>
          <div className="mx-3 mt-2 flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-0.5 text-xs text-ink-500">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-sessions-running-filter=""
                aria-pressed={runningOnly}
                onClick={toggleRunningOnly}
                title={
                  global && scopeFilter !== 'global'
                    ? '运行角标仅统计全局会话，当前筛选包含项目会话'
                    : tr('sessions.running')
                }
                className="inline-flex shrink-0 items-center gap-1 rounded border border-paper-300/80 bg-transparent px-1.5 py-0.5 text-ink-600 outline-none hover:text-ink-900 aria-pressed:border-accent aria-pressed:bg-accent/10 aria-pressed:font-medium aria-pressed:text-accent"
              >
                <span>{tr('sessions.running')}</span>
                <span data-sessions-running-count="" className="tabular-nums">
                  {global && scopeFilter !== 'global' && runningOnly
                    ? (page?.total_count ?? sessions.length)
                    : badgeRunningCount}
                </span>
              </button>
              <select
                className="bg-transparent text-ink-600 outline-none hover:text-ink-900"
                aria-label={tr('sessions.archiveStatus')}
                value={archived ? '1' : '0'}
                onChange={(e) => {
                  const nextArchived = e.target.value === '1'
                  archive(nextArchived)
                  if (nextArchived) setRunningOnly(false)
                }}
              >
                <option value="0">{tr('sessions.active')}</option>
                <option value="1">{tr('sessions.archived')}</option>
              </select>
              <select
                className="min-w-0 rounded border border-paper-300/80 bg-transparent px-1.5 py-0.5 text-ink-600 outline-none hover:text-ink-900 focus:border-accent"
                aria-label={getLocale() === 'en-US' ? 'Origin filter' : '来源筛选'}
                value={origin}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="all">{`${getLocale() === 'en-US' ? 'Origin' : '来源'}: ${tr('sessions.all')}`}</option>
                <option value="manual">{tr('sessions.manual')}</option>
                <option value="cron">{tr('sessions.scheduled')}</option>
                <option value="channel">{tr('sessions.channel')}</option>
                <option value="pipeline">{getLocale() === 'en-US' ? 'Pipeline' : '流水线'}</option>
                <option value="derived">{getLocale() === 'en-US' ? 'Derived' : '衍生'}</option>
              </select>
            </div>
            <span className="shrink-0">{page && tr('sessions.0Sessions', {0: page.total_count ?? page.items.length})}</span>
          </div>
          {global && scopeFilter !== 'global' && runningOnly && (
            <div className="mx-3 mt-1 flex items-center justify-between gap-2 rounded bg-paper-200/60 px-2 py-1 text-[11px] text-ink-600">
              <span>运行角标仅统计全局会话</span>
              <button
                type="button"
                className="shrink-0 text-accent hover:underline"
                onClick={() => setScopeFilter('global')}
              >
                切回仅全局
              </button>
            </div>
          )}
          {message && (
            <p role="alert" className="mx-3 mt-1 break-words rounded-lg px-2 py-1.5 text-xs text-red-500">
              {message}
            </p>
          )}
          <div
            ref={listRef}
            className="zn-sidebar-scroll mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3"
            style={{ scrollbarGutter: 'stable' }}
          >
            {(
              [
                ['running', tr('sessions.running')],
                ['awaiting_approval', tr('nav.awaitingApproval')],
                ['recent', tr('sessions.recentSessions')],
              ] as const
            ).map(([groupKey, groupLabel]) => {
              const rows = sessions.filter((s) => sessionGroup(s) === groupKey)
              if (!rows.length) return null
              return (
                <section key={groupKey} aria-label={groupLabel}>
                  <h3 className="px-2 pb-1 pt-2 text-xs font-medium text-ink-500">{groupLabel}</h3>
                  {rows.map((s) =>
                    s.session_key === edit?.session_key ? (
                      <input
                        key={s.session_key}
                        autoFocus
                        aria-label={tr('sessions.newSessionTitle')}
                        maxLength={120}
                        defaultValue={useSessionTitles.getState()[s.session_key] || sessionTitle(s)}
                        className="w-full rounded-lg border border-accent bg-transparent px-2 py-1.5 text-sm text-ink-900 outline-none"
                        onBlur={() => rename(undefined)}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return
                          if (e.key === 'Escape') rename(undefined)
                          const title = e.currentTarget.value.trim()
                          if (e.key === 'Enter' && title)
                            void perform(async () => {
                              await renameSession(
                                base + '/sessions/' + enc(s.session_key),
                                s.session_key,
                                title,
                              )
                              rename(undefined)
                            })
                        }}
                      />
                    ) : (
                      (() => {
                        const rowProject = s.project_id
                          ? data?.fleet.find((p) => p.project_id === s.project_id)
                          : undefined
                        const rawBadge = resolveSessionWorktreeBadge(s, rowProject, currentTree)
                        const rowBadge =
                          rawBadge &&
                          (allTrees || showUnavailable || rawBadge.removed || isCheckoutUnavailable(s))
                            ? rawBadge
                            : null
                        const isExpanded = expandedGens.has(s.session_key)
                        const sessionEndpoint = base + '/sessions/' + enc(s.session_key)
                        return (
                          <div key={s.session_key}>
                            <SessionRow
                              session={s}
                              endpoint={sessionEndpoint}
                              owner={
                                global && scopeFilter !== 'global'
                                  ? data
                                    ? projectName(data, s.project_id)
                                    : s.project_id
                                  : undefined
                              }
                              worktreeBadge={rowBadge}
                              active={active === s.session_key && !activeGenerations[s.session_key]}
                              expanded={isExpanded}
                              onToggleExpand={() => toggleGenExpand(s.session_key)}
                              open={() => open(s)}
                              menu={(x, y) => menu({ s, x, y })}
                            />
                            {isExpanded && (
                              <GenerationChildrenRows
                                sessionKey={s.session_key}
                                endpoint={sessionEndpoint}
                                leafSaveId={s.leaf_save_id}
                                activeSaveId={active === s.session_key ? activeGenerations[s.session_key] : undefined}
                                onOpenGeneration={(g) => openGeneration(s, g)}
                              />
                            )}
                          </div>
                        )
                      })()
                    ),
                  )}
                </section>
              )
            })}
            {!message && !sessions.length && (
              <p className="p-4 text-center text-xs text-ink-400">
                {!page ? tr('sessions.loading') : q ? tr('sessions.noMatchingSessions') : tr('sessions.noSessions')}
              </p>
            )}
            {page?.has_more && (
              <button className="w-full p-3 text-accent" disabled={loading} onClick={() => void read(true)}>
                {tr('sessions.loadMore')}
              </button>
            )}
          </div>
          {popup && (
            <ContextMenu x={popup.x} y={popup.y} items={actions(popup.s)} onClose={() => menu(undefined)} />
          )}
      </>
      {data && (creating || binding) && (
        <PlaneContext.Provider
          value={{
            base,
            project,
            data,
            id: '',
            filter: '',
            revision: 0,
            busy,
            error: problem,
            run: (fn) => void perform(fn),
            go: () => {},
            switchTo: () => {},
          }}
        >
          <div className="sv zn-session-modal">
            {creating && (
              <ThreadForm
                initial={currentTree ? selectedProject : undefined}
                checkout={currentTree}
                close={() => create(false)}
              />
            )}
            {binding && <SourceDetailsModal session={binding} onClose={() => inspect(undefined)} />}
          </div>
        </PlaneContext.Provider>
      )}
    </section>
  )
}
