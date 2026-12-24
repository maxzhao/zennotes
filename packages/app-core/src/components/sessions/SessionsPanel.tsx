import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { releaseSide } from './layout'
import { sessionGroup } from '@shared/web-chat'
import { Generation, SessionIcon, SessionIndicator } from './SessionIndicator'
import { useSummaries, summarizePage, summarize } from './summary'
import {
  clearSessionLists,
  mergeSessionPage,
  sessionMembershipChanged,
  setSessionList,
  useSessionLists,
} from './session-list'
import { webWorkspace } from '../../lib/web-workspace'
import { Cron } from '../supervisor/Cron'
import { ServiceScope } from '../supervisor/ServiceScope'
import { useCronSelection } from './navigation'
import { useCallback, useEffect, useState } from 'react'
import type { SessionPage, WebSession } from '@zennotes/bridge-contract/web-chat'
import type { CronList } from '@zennotes/bridge-contract/supervisor'
import { chatTabPath, chatKey } from '@shared/web-chat'
import { findLeaf, allLeaves } from '../../lib/pane-layout'
import { confirmApp } from '../../lib/confirm-requests'
import { useStore } from '../../store'
import { Glyph } from '../supervisor/Glyph'
import { ContextMenu, type ContextMenuItem } from '../ContextMenu'
import { PlusIcon } from '../icons'
import { api, change, enc, post, query, refreshOverview, request, useSupervisor } from '../supervisor/feed'
import { Modal, openHost, PlaneContext, projectName } from '../supervisor/controls'
import { minutesNote, roleTag } from '../Meetings'
import { ThreadForm } from './ThreadForm'
import {
  openChatTab,
  forkSession,
  executionLabels,
  useTreeSelection,
  getSavedTree,
  resolveTree,
  selectTree,
  openScheduleRule,
  useSessionTitles,
  sessionTitle,
  renameSession,
  canEditTitle,
} from './navigation'
import '../supervisor/supervisor.css'
import './sessions.css'

export function busySession(s: WebSession) {
  return ['queued', 'running', 'waiting_ask'].includes(s.execution_state)
}
export function lockedSession(s: WebSession) {
  return busySession(s) || s.locked_by_local_nvim
}
export function sourceBadge(s: WebSession) {
  if (s.origin_kind === 'cron') return tr('sessions.schedule0', {0: s.cron_name || s.cron_job_id || tr('sessions.inspection')})
  if (s.origin_kind === 'channel') return s.channel === 'wecom' ? tr('sessions.wecom') : 'TG'
  return ''
}
export function SessionRow({
  session: s,
  owner,
  active,
  open,
  menu,
}: {
  session: WebSession
  owner?: string
  active: boolean
  open: () => void
  menu: (x: number, y: number) => void
}) {
  useLiveLocale()

  const title = useSessionTitles((state) => state[s.session_key]) || sessionTitle(s)
  const label = s.locked_by_local_nvim ? tr('sessions.busyInLocalNeovim') : executionLabels[s.execution_state]
  const meeting = s.session_mode === 'meeting',
    badge = sourceBadge(s)
  const mode = meeting
    ? `${s.meeting_type || tr('sessions.meeting')}${s.group_member_count ? (" "+tr('sessions.0Seats', {0: s.group_member_count})+"") : ''}`
    : roleTag(s.role || s.default_role || 'default')
  return (
    <div
      className="zn-session-row"
      data-selected={active}
      onContextMenu={(e) => {
        e.preventDefault()
        menu(e.clientX, e.clientY)
      }}
    >
      <button className="min-w-0 flex-1 text-left" onClick={open} aria-current={active ? 'page' : undefined}>
        <span className="flex items-center gap-2">
          <SessionIndicator sessionKey={s.session_key} fallback={s} />
          <span className="truncate font-medium" title={title}>
            {title}
            <Generation sessionKey={s.session_key} value={s.handoff_generation} />
          </span>
          {(s.locked_by_local_nvim || s.execution_state !== 'idle') && (
            <small className={s.execution_state === 'failed' ? 'text-red-500' : 'text-accent'}>{label}</small>
          )}
        </span>
        <span className="mt-1 flex items-center gap-1 text-xs text-ink-500">
          <span aria-label={meeting ? tr('sessions.meeting') : tr('sessions.chat')} title={meeting ? tr('sessions.meeting') : tr('sessions.chat')}>
            <SessionIcon fallback={s} sessionKey={s.session_key} />
          </span>
          {owner && (
            <span
              className="max-w-[50%] shrink-0 truncate rounded bg-paper-200 px-1 text-ink-700"
              title={owner}
            >
              {owner}
            </span>
          )}
          <span className="truncate">{mode}</span>
          {badge && (
            <span className="truncate rounded bg-paper-300/60 px-1" title={badge}>
              {badge}
            </span>
          )}
        </span>
      </button>
      <button
        aria-label={tr('sessions.moreActionsFor0', {0: title})}
        className="rounded-md px-2 py-1 text-ink-500 hover:bg-paper-300"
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
  const [allProjects, setAllProjects] = useState(global && !!selection.checkout)
  const selectedProject = project ?? data?.fleet.find((p) => p.project_id === selection.projectId)
  const currentTree = resolveTree(selectedProject, selection)?.path
  const [allTrees, setAllTrees] = useState(false)
  const resolvedProjectId = project?.project_id ?? webWorkspace.projectId
  // A cold project feed can still issue a scoped request before the first overview.
  const coldCheckout =
    (global || selection.projectId === resolvedProjectId ? selection.checkout : undefined) ??
    (!global && resolvedProjectId ? getSavedTree(resolvedProjectId) : undefined)
  const checkout = allTrees ? undefined : data ? currentTree : coldCheckout
  const projectId = global
    ? checkout ? selectedProject?.project_id ?? selection.projectId : undefined
    : resolvedProjectId
  const summaries = useSummaries()
  useEffect(() => {
    if (selection.checkout) {
      if (global) setAllProjects(true)
      setAllTrees(false)
      setRules(false)
      choose('all')
      archive(false)
      search('')
    }
  }, [selection, global])
  const [rules, setRules] = useState(false)
  const [origin, choose] = useState('all'),
    [archived, archive] = useState(false),
    [q, search] = useState('')
  const showChannelFilter = global
  const effectiveOrigin = !showChannelFilter && origin === 'channel' ? 'all' : origin
  useEffect(() => {
    if (!showChannelFilter && origin === 'channel') choose('all')
  }, [showChannelFilter, origin])
  const [searchTerm, setSearchTerm] = useState('')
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
    [binding, inspect] = useState<WebSession>()
  const [creating, create] = useState(false),
    [busy, setBusy] = useState(false),
    [problem, fail] = useState('')
  const active = useStore((state) => chatKey(findLeaf(state.paneLayout, state.activePaneId)?.activeTab))
  const {
    page,
    error: listError,
    loading,
    read,
  } = useSessionPages(
    query(base + '/sessions', {
      scope: global && !allProjects ? 'global' : 'project',
      project_id: projectId,
      checkout,
      origin_kind: effectiveOrigin === 'all' ? undefined : effectiveOrigin,
      archived: archived ? '1' : '0',
      q: q.trim() ? searchTerm : '',
      limit: '40',
    }),
  )
  const open = (s: WebSession) => {
    openChatTab(s.session_key, useSessionTitles.getState()[s.session_key] || sessionTitle(s))
    onNavigate?.()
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
    const items: ContextMenuItem[] = [{ label: tr('sessions.open'), onSelect: () => open(s) }]
    const add = (label: string, fn: () => Promise<unknown>, disabled = false, danger = false) =>
      items.push({ label, disabled: busy || disabled, danger, onSelect: () => perform(fn) })
    const manual = s.origin_kind === 'manual',
      channel = s.origin_kind === 'channel'
    if (manual && !s.protected) {
      items.push({ label: tr('sessions.rename'), disabled: !canEditTitle(s), onSelect: () => rename(s) })
      if (s.session_mode === 'meeting') {
        const owner = data?.fleet.find((p) => p.project_id === s.project_id)
        const path = owner && s.minutes_path && minutesNote(s.minutes_path, owner)
        items.push({
          label: tr('sessions.viewMinutes'),
          disabled: !path,
          onSelect: () => {
            if (path) openHost(path)
          },
        })
      } else
        add(
          tr('sessions.forkNewSession'),
          async () => {
            const fork = await forkSession(endpoint)
            openChatTab(fork.session_key, sessionTitle(fork))
            onNavigate?.()
          },
          lockedSession(s),
        )
    } else if (channel) {
      items.push({ label: tr('sessions.channelBindings'), onSelect: () => inspect(s) })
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
        lockedSession(s),
      )
    } else if (s.cron_job_id) {
      const id = s.cron_job_id
      items.push({
        label: tr('sessions.viewSchedule'),
        onSelect: () => {
          setRules(true)
          openScheduleRule(global, id)
        },
      })
      add(tr('sessions.runOnceNow'), () => post(base + '/cron/' + enc(id) + '/run', { trial: true }))
      add(tr('sessions.pauseSchedule'), async () => {
        const jobs = await request<CronList>(
          query(base + '/cron', { project_id: project?.project_id, job_id: id }),
        )
        const j = jobs.items.find((item) => item.job_id === id)
        if (!j) throw Error(tr('sessions.scheduleNotFound'))
        const { recent_outcomes, ...config } = j.config
        await api(base).updateCron(id, {
          ...config,
          mode: j.mode,
          schedule_expr: j.schedule_expr,
          enabled: false,
        })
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
    if (!channel && !s.protected)
      add(
        manual ? tr('sessions.deleteSession') : tr('sessions.clearThisRecord'),
        async () => {
          if (
            !(await confirmApp({
              title: tr('sessions.delete0', {0: s.title || tr('sessions.untitledSession')}),
              description: tr('sessions.permanentlyDeleteChatHistoryAndUploadsThis'),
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
          sessionMembershipChanged(key)
        },
        lockedSession(s),
        true,
      )
    return items
  }
  const sessions = (page?.items ?? [])
    .filter(
      (item) =>
        (effectiveOrigin === 'all' || item.origin_kind === effectiveOrigin) &&
        (!checkout || item.checkout === checkout),
    )
    .map((item) => ({ ...item, ...summaries[item.session_key] }))
  const message = problem || listError || error
  return (
    <section
      aria-label={tr('sessions.sessionList')}
      className="zn-sessions flex min-h-0 flex-1 flex-col gap-2 px-2 text-sm text-ink-900"
    >
      <header className="flex items-center justify-between gap-2 px-1">
        <h2 className="text-base font-semibold">{tr('nav.sessions')}</h2>
        <button
          className="ml-auto rounded p-1 text-ink-500 hover:bg-paper-200"
          aria-label={tr('sessions.refreshSessions')}
          onClick={() => void read()}
        >
          <Glyph name="refresh" size={16} />
        </button>
        <button
          className="text-xs text-ink-500"
          aria-pressed={rules}
          onClick={() => {
            setRules(!rules)
            useCronSelection.setState({ id: null })
          }}
        >
          {rules ? tr('sessions.backToSession') : tr('sessions.schedules')}
        </button>
        {!rules && (
          <button
            disabled={!data || busy}
            className="flex items-center gap-1 rounded-md bg-accent px-2 py-1 text-xs text-paper-50"
            onClick={() => create(true)}
          >
            <PlusIcon width={14} />
            {tr('sessions.new')}
          </button>
        )}
      </header>
      {!rules && global && (
        <label className="flex items-center justify-between px-1 text-xs text-ink-500">
          {tr('sessions.scope')}
          <select
            className="rounded-md border border-paper-300 bg-paper-50 px-2 py-1 text-ink-900"
            aria-label={tr('sessions.sessionScope')}
            value={allProjects ? 'project' : 'global'}
            onChange={(event) => {
              useTreeSelection.setState({ projectId: undefined, checkout: undefined })
              setAllProjects(event.target.value === 'project')
            }}
          >
            <option value="global">{tr('nav.global2')}</option>
            <option value="project">{tr('sessions.allProjects')}</option>
          </select>
        </label>
      )}
      {!rules && selectedProject && (
        <div className="flex items-center gap-1 text-xs">
          {[false, true].map((all) => (
            <button
              key={String(all)}
              aria-pressed={allTrees === all}
              className="shrink-0 rounded px-1 py-1 aria-pressed:bg-accent/15 aria-pressed:text-accent"
              onClick={() => setAllTrees(all)}
            >
              {all ? tr('sessions.allWorktrees') : tr('sessions.currentWorktree')}
            </button>
          ))}
          {!allTrees && (
            <select
              className="min-w-0 flex-1 rounded border border-paper-300 bg-paper-50 p-1"
              aria-label={tr('sessions.sessionWorktree')}
              value={currentTree}
              onChange={(e) => selectTree(selectedProject.project_id, e.target.value)}
            >
              {selectedProject.checkouts
                .filter((tree) => tree.available)
                .map((tree) => (
                  <option value={tree.path} key={tree.path}>
                    {tree.branch || tree.path}
                  </option>
                ))}
            </select>
          )}
        </div>
      )}
      {!rules && (
        <label className="flex items-center gap-1 rounded-md border border-paper-300 bg-paper-50 px-2 py-1.5 focus-within:border-accent">
          <Glyph name="search" size={16} />
          <input
            type="search"
            className="w-full min-w-0 bg-transparent outline-none"
            aria-label={tr('sessions.searchSessions')}
            placeholder={tr('sessions.searchSessions')}
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      )}
      {!rules && (
        <div className="flex gap-1 rounded-lg bg-paper-200 p-1 text-xs">
          {Object.entries({
            all: tr('sessions.all'),
            manual: tr('sessions.manual'),
            cron: tr('sessions.scheduled'),
            ...(showChannelFilter ? { channel: tr('sessions.channel') } : {}),
          }).map(
            ([value, label]) => (
              <button
                key={value}
                aria-pressed={effectiveOrigin === value}
                onClick={() => choose(value)}
                className="flex-1 rounded-md py-1 aria-pressed:bg-paper-50 aria-pressed:shadow-sm"
              >
                {label}
              </button>
            ),
          )}
        </div>
      )}
      {rules ? (
        <div className="sv rounded-lg">
          <div className="sv-stack min-h-0 overflow-auto p-2">
            <ServiceScope>
              <Cron />
            </ServiceScope>
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between px-1 text-xs text-ink-500">
            <select
              className="bg-transparent"
              aria-label={tr('sessions.archiveStatus')}
              value={archived ? '1' : '0'}
              onChange={(e) => archive(e.target.value === '1')}
            >
              <option value="0">{tr('sessions.active')}</option>
              <option value="1">{tr('sessions.archived')}</option>
            </select>
            <span>{page && tr('sessions.0Sessions', {0: page.total_count ?? page.items.length})}</span>
          </div>
          {message && (
            <p role="alert" className="break-words p-2 text-xs text-red-500">
              {message}
            </p>
          )}
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain pb-4">
            {[tr('sessions.running'), tr('nav.awaitingApproval'), tr('sessions.recentSessions')].map((group) => {
              const rows = sessions.filter((s) => sessionGroup(s) === group)
              if (!rows.length) return null
              return (
                <section key={group} aria-label={group}>
                  <h3 className="px-1 py-2 text-xs font-medium text-ink-500">{group}</h3>
                  {rows.map((s) =>
                    s.session_key === edit?.session_key ? (
                      <input
                        key={s.session_key}
                        autoFocus
                        aria-label={tr('sessions.newSessionTitle')}
                        maxLength={120}
                        defaultValue={useSessionTitles.getState()[s.session_key] || sessionTitle(s)}
                        className="w-full rounded border border-accent bg-paper-50 p-2"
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
                      <SessionRow
                        key={s.session_key}
                        session={s}
                        owner={
                          global && allProjects
                            ? data
                              ? projectName(data, s.project_id)
                              : s.project_id
                            : undefined
                        }
                        active={active === s.session_key}
                        open={() => open(s)}
                        menu={(x, y) => menu({ s, x, y })}
                      />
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
      )}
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
            {binding && (
              <Modal title={tr('sessions.channelBindings')} close={() => inspect(undefined)}>
                <p>{binding.channel}</p>
                <pre className="whitespace-pre-wrap break-words">
                  {JSON.stringify(binding.external_ref, null, 2)}
                </pre>
              </Modal>
            )}
          </div>
        </PlaneContext.Provider>
      )}
    </section>
  )
}
