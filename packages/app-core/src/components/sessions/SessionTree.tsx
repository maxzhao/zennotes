import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTabUiState } from '../../lib/tab-ui-state'
import { seatLabels, seatStatus } from '@shared/session-activity'
import type { MeetingSeat, SessionTreeNode } from '@zennotes/bridge-contract/web-chat'
import { ContextMenu } from '../ContextMenu'
import { CloseIcon, CopyIcon, PlusIcon } from '../icons'
import { useSupervisor } from '../supervisor/feed'
import { Generation, MeetingIcon, RoleIcon } from './SessionIndicator'
import { openChatTab } from './navigation'
import { copyMenuItem } from '../../lib/copy-item'
import { copySessionIdText, resolveChildCopyPayload, sessionIdMenuItem } from './session-id'
import { useManagerRoles, useRoleCatalog } from './summary'
import {
  clampRosterWidth,
  DEFAULT_ROSTER_WIDTH,
  ROSTER_WIDTH_MAX,
  ROSTER_WIDTH_MIN,
  toggleRoster,
  useChatLayout,
  type RosterUiState,
} from './layout'
import { activeNode, canCancel, liveExecution, mergeTreeNode, type SessionChannel } from './channel'

export function useTreePanel(key: string, meeting: boolean) {
  const header = useRef<HTMLElement>(null)
  const [drawer, setDrawer] = useState(true)
  const [rosterState, setRosterState] = useTabUiState<RosterUiState>('session.roster', {
    open: false,
    manual: false,
  })
  const rosterStateRef = useRef(rosterState)
  rosterStateRef.current = rosterState
  const layoutOpen = useChatLayout((s) => s.roster[key] ?? false)
  const open = rosterState.manual ? rosterState.open : layoutOpen
  useLayoutEffect(() => {
    if (!meeting) return
    if (rosterState.manual && useChatLayout.getState().roster[key] !== rosterState.open) {
      useChatLayout.setState((s) => ({ roster: { ...s.roster, [key]: rosterState.open } }))
    }
  }, [key, meeting, rosterState.manual, rosterState.open])
  useLayoutEffect(() => {
    const node = header.current
    if (!meeting || !node) return
    let wide: boolean | undefined
    const measure = () => {
      const next = node.clientWidth >= 760
      if (next === wide) return
      wide = next
      setDrawer(!wide)
      if (rosterStateRef.current.manual) return
      setRosterState({ open: next, manual: false })
      useChatLayout.setState((s) => ({ roster: { ...s.roster, [key]: next } }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [key, meeting, setRosterState])
  return { header, open: meeting && open, drawer }
}

function roleId(role: string) {
  return role.trim().replace(/^@/, '')
}

function MemberDialog({
  seats,
  remove,
  close,
  confirm,
}: {
  seats: MeetingSeat[]
  remove?: MeetingSeat
  close: () => void
  confirm: (command: '/invite' | '/kick', args: string[]) => void
}) {
  useLiveLocale()

  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [aliases, setAliases] = useState<Record<string, string>>({})
  const { overview } = useSupervisor()
  const roleCatalog = useRoleCatalog()
  const loading = roleCatalog === undefined && !overview?.roles_catalog
  const excluded = new Set(useManagerRoles())
  const activeRoles = new Set<string>()
  for (const seat of seats) if (seat.seatKind !== 'departed') activeRoles.add(roleId(seat.role))
  const roles = new Map<string, string>()
  for (const role of roleCatalog ?? overview?.roles_catalog ?? []) {
    const id = roleId(role.role_id)
    if (id && !excluded.has(id) && !role.tags?.includes('groupmanager'))
      roles.set(id, role.display_name || id)
  }
  // A live seat update can make a checked role ineligible before confirmation.
  const invites = selected.filter((id) => roles.has(id))
  const title = remove ? tr('sessions.removeMember') : tr('sessions.addMember')
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="zn-member-dialog"
      aria-label={title}
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <h2 className="text-base font-semibold">{title}</h2>
      {remove ? (
        <p>{tr('sessions.remove2')}{remove.alias || remove.displayName || remove.role}{tr('sessions.fromTheMeeting')}</p>
      ) : roles.size ? (
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {Array.from(roles, ([id, name]) => {
            const checked = selected.includes(id)
            const inMeeting = activeRoles.has(id)
            return (
              <div key={id} className="rounded-lg px-2 py-0.5 hover:bg-paper-200">
                <label className="flex min-h-11 cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0 accent-accent"
                    value={id}
                    checked={checked}
                    onChange={(e) =>
                      setSelected(e.target.checked ? [...selected, id] : selected.filter((r) => r !== id))
                    }
                  />
                  <RoleIcon role={id} size={18} />
                  <span className="min-w-0 flex-1 truncate">
                    {name} <span className="text-xs text-ink-500">@{id}</span>
                    {inMeeting && (
                      <span className="ml-1.5 text-[11px] text-ink-500">
                        ({tr('sessions.alreadyInMeeting')})
                      </span>
                    )}
                  </span>
                </label>
                {checked && (
                  <input
                    type="text"
                    className="mb-2 ml-7 w-[calc(100%-1.75rem)] rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-xs text-ink-900 outline-none focus:border-accent"
                    aria-label={`${id} ${tr('sessions.memberAlias')}`}
                    placeholder={tr('sessions.memberAliasPlaceholder')}
                    maxLength={40}
                    value={aliases[id] ?? ''}
                    onChange={(e) => setAliases((prev) => ({ ...prev, [id]: e.target.value }))}
                  />
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <p className="text-ink-500">{loading ? tr('sessions.loadingRoles') : tr('sessions.noRolesAvailable')}</p>
      )}
      <footer className="flex justify-end gap-2">
        <button type="button" className="rounded-lg px-4 py-2 hover:bg-paper-200" onClick={close}>
          {tr('sessions.cancel')}
        </button>
        <button
          type="button"
          className={`rounded-lg px-4 py-2 text-white disabled:opacity-50 ${remove ? 'bg-red-600' : 'bg-accent'}`}
          disabled={!remove && !invites.length}
          onClick={() => {
            if (remove) {
              confirm('/kick', [remove.memberId || roleId(remove.role)])
            } else {
              confirm(
                '/invite',
                invites.map((id) => {
                  const alias = aliases[id]?.trim()
                  return alias ? (/[\s,]/.test(alias) ? `${id}:"${alias.replace(/"/g, '')}"` : `${id}:${alias}`) : id
                }),
              )
            }
          }}
        >
          {remove ? tr('sessions.confirmRemoval') : tr('sessions.confirmAddition')}
        </button>
      </footer>
    </dialog>
  )
}

import { useStore } from 'zustand'
import { ChildPreview } from './ChildPreview'

export function treeNodes(seats: MeetingSeat[], tree: SessionTreeNode[]) {
  const nodes = new Map<string, SessionTreeNode>()
  for (const seat of seats) {
    const nodeId = seat.nodeId || seat.memberId || (seat.seatKind === 'manager' ? 'seat:mgr' : 'seat:' + roleId(seat.role))
    nodes.set(nodeId, { ...seat, nodeId, kind: seat.seatKind })
  }
  for (const n of tree) {
    nodes.set(n.nodeId, mergeTreeNode(nodes.get(n.nodeId), n))
  }
  return [...nodes.values()].filter(
    (n) => !(n.kind === 'subagent' && (n.ephemeral || !n.childSaveId) && !activeNode(n)),
  )
}

export function SessionTree({
  channel,
  seats: legacy,
  insert,
  drawer,
  writable,
  meeting = true,
  previewNodeId,
  onSelectPreview,
  treeOverride,
}: {
  channel: SessionChannel
  seats: MeetingSeat[]
  insert: (mention: string) => void
  drawer: boolean
  writable: boolean
  meeting?: boolean
  previewNodeId?: string
  onSelectPreview?: (nodeId: string | undefined) => void
  treeOverride?: SessionTreeNode[]
}) {
  useLiveLocale()

  const storeTree = useStore(channel.state, (s) => s.tree)
  const tree = treeOverride ?? storeTree
  const online = useStore(channel.state, (s) => s.network === 'online')
  const idle = useStore(channel.state, (s) => s.session?.execution_state === 'idle' && !liveExecution(s) && !s.ask)
  const cancel = useStore(channel.state, canCancel)
  const rosterWidth = useChatLayout((s) => s.rosterWidth)
  const [dragWidth, setDragWidth] = useState<number>()
  const width = dragWidth ?? rosterWidth
  const nodes = treeNodes(legacy, tree)
  const seats = nodes.flatMap((n) =>
    n.kind === 'subagent' || n.kind === 'meeting' ? [] : [{ ...n, seatKind: n.kind }],
  )
  const [dialog, setDialog] = useState<'invite' | { kickNodeId: string }>()
  useEffect(() => {
    const onDialog = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionKey?: string; action?: 'invite' | 'kick' }>).detail
      if (!detail || detail.sessionKey !== channel.key || !meeting || !idle || !writable) return
      if (detail.action === 'invite') {
        setDialog('invite')
      } else if (detail.action === 'kick') {
        const removable = seats.find((s) => s.seatKind === 'member' && s.canRemove !== false)
        if (removable) setDialog({ kickNodeId: removable.nodeId })
      }
    }
    window.addEventListener('zen:roster-dialog', onDialog)
    return () => window.removeEventListener('zen:roster-dialog', onDialog)
  }, [channel.key, meeting, idle, writable, seats])
  function persistWidth(value: number) {
    const clamped = clampRosterWidth(value)
    setDragWidth(undefined)
    useChatLayout.setState({ rosterWidth: clamped })
  }
  const [busy, setBusy] = useState(false)
  const [foldedIds, setFoldedIds] = useTabUiState<string[]>('session.treeFolded', [])
  const folded = useMemo(() => new Set(foldedIds), [foldedIds])
  const fold = (updater: (old: Set<string>) => Set<string>) => {
    setFoldedIds((prev) => Array.from(updater(new Set(prev))))
  }
  const [pending, stop] = useState(new Set<string>())
  const [localPreview, setLocalPreview] = useState<string>()
  const preview = onSelectPreview ? previewNodeId : localPreview
  const select = onSelectPreview ?? setLocalPreview
  const [seatMenu, setSeatMenu] = useState<{ node: SessionTreeNode; x: number; y: number }>()
  const selected = nodes.find((n) => n.nodeId === preview)
  const remove =
    dialog && dialog !== 'invite'
      ? seats.find((s) => s.nodeId === dialog.kickNodeId && s.seatKind === 'member' && s.canRemove !== false)
      : undefined
  const panel = useRef<HTMLElement>(null)
  const title = meeting ? tr('sessions.meetingMembers') : tr('sessions.childSessions')
  const close = () => toggleRoster(channel.key)
  useLayoutEffect(() => {
    if (drawer) panel.current?.focus()
  }, [drawer])
  useLayoutEffect(() => {
    if (!idle || !writable) setDialog(undefined)
  }, [idle, writable])
  useLayoutEffect(() => {
    if (preview && !selected) select(undefined)
    if (pending.size) {
      const active = new Set(tree.filter((n) => n.canStop && activeNode(n)).map((n) => n.nodeId))
      if ([...pending].some((id) => !active.has(id)))
        stop(new Set([...pending].filter((id) => active.has(id))))
    }
  }, [tree, pending, preview, selected?.nodeId])
  async function manage(command: '/invite' | '/kick', roles: string[]) {
    if (!idle || !writable || busy || !roles.length) return
    setDialog(undefined)
    setBusy(true)
    try {
      for (const role of roles) {
        const state = channel.state.getState()
        if (liveExecution(state) || state.ask || state.session?.execution_state !== 'idle') break
        await channel.slash(command, role).catch(channel.report)
      }
    } finally {
      setBusy(false)
    }
  }
  async function cancelNode(node: SessionTreeNode) {
    if (pending.has(node.nodeId) || !node.canStop) return
    stop((p) => new Set(p).add(node.nodeId))
    try {
      await channel.cancel('hard', node)
    } catch (error) {
      stop((p) => {
        const next = new Set(p)
        next.delete(node.nodeId)
        return next
      })
      channel.report(error)
    }
  }
  const byParent = new Map<string, SessionTreeNode[]>()
  const ids = new Set(nodes.map((n) => n.nodeId))
  for (const node of nodes) {
    const parent =
      (node.kind === 'subagent' || node.kind === 'meeting') && node.parentNodeId && ids.has(node.parentNodeId)
        ? node.parentNodeId
        : ''
    const children = byParent.get(parent) ?? []
    children.push(node)
    byParent.set(parent, children)
  }
  function branch(n: SessionTreeNode, total: number): JSX.Element {
    const id = n.nodeId,
      kids = byParent.get(id) ?? [],
      collapsed = folded.has(id)
    const activeCount = (nodes: SessionTreeNode[]): number =>
      nodes.reduce(
        (sum, node) => sum + Number(activeNode(node)) + activeCount(byParent.get(node.nodeId) ?? []),
        0,
      )
    const count = collapsed ? activeCount(kids) : 0
    const isSubagent = n.kind === 'subagent'
    const isMeetingNode = n.kind === 'meeting'
    const isChildNode = isSubagent || isMeetingNode
    const meetingTargetKey = isMeetingNode
      ? n.childSessionKey || (n.childSaveId ? 'nvim:' + n.childSaveId : null)
      : null
    const sharedPct =
      isMeetingNode && typeof n.sharedContextPercent === 'number' && Number.isFinite(n.sharedContextPercent)
        ? Math.round(Math.max(0, Math.min(100, n.sharedContextPercent)))
        : null
    const isRunning = activeNode(n)
    const seatLabel = n.alias
      ? n.displayName && n.displayName !== n.alias
        ? `${n.displayName} · ${n.alias}`
        : n.alias
      : n.displayName || n.title || roleId(n.role)
    const activeMemberTask =
      !isChildNode && n.kind !== 'departed' && isRunning
        ? (n.taskTitle?.trim() || (n.title && n.title.trim() !== seatLabel ? n.title.trim() : '')) || undefined
        : undefined
    const label = isMeetingNode
      ? n.title || n.displayName || n.meetingType || tr('sessions.submeeting')
      : isSubagent
        ? !isRunning && n.title
          ? n.displayName && n.displayName !== n.title
            ? n.displayName
            : roleId(n.role)
          : n.title || n.displayName || roleId(n.role)
        : activeMemberTask || seatLabel
    const status =
      n.status === 'cancelled'
        ? tr('sessions.cancelled')
        : seatStatus({
            ...n,
            seatKind: n.kind === 'subagent' || n.kind === 'meeting' ? 'member' : n.kind,
          })
    const showSubagentTitle = isSubagent && !isRunning && !!n.title
    const subtitle = showSubagentTitle
      ? n.title!
      : activeMemberTask
        ? `${seatLabel} · ${status}`
        : status
    const labelTitle = activeMemberTask
      ? `${seatLabel}：${activeMemberTask}`
      : isChildNode && n.title
        ? n.title
        : n.alias
          ? seatLabel
          : undefined
    const share = total ? ((n.turnsTaken ?? 0) * 100) / total : 0
    const metric = isMeetingNode ? (n.sharedContextPercent ?? n.contextPercent) : n.contextPercent
    const percent = Math.max(0, Math.min(100, metric ?? share))
    const usage =
      (isMeetingNode && sharedPct != null
        ? tr('sessions.sharedContext0', { 0: sharedPct })
        : (n.contextPercent == null ? tr('sessions.shareOfTurns') : tr('sessions.context')) +
          ' ' +
          Math.round(percent * 100) / 100 +
          '%')
    const canStop =
      n.canStop &&
      isRunning &&
      (!meeting || !idle) &&
      n.kind !== 'departed' &&
      n.kind !== 'manager' &&
      !isMeetingNode &&
      online &&
      cancel
    const copyPayload = resolveChildCopyPayload(n)
    return (
      <div key={id} data-node-id={id}>
        <div
          className="zn-meeting-seat"
          data-running={n.kind !== 'departed' && isRunning}
          title={usage}
          onContextMenu={(e) => {
            e.preventDefault()
            setSeatMenu({ node: n, x: e.clientX, y: e.clientY })
          }}
        >
          <span className="zn-seat-usage" style={{ width: `${percent}%` }} />
          {!!kids.length && (
            <button
              type="button"
              aria-label={`${collapsed ? tr('sessions.expand') : tr('sessions.collapse2')} ${label}`}
              aria-expanded={!collapsed}
              className="relative p-1"
              onClick={() =>
                fold((old) => {
                  const next = new Set(old)
                  if (collapsed) next.delete(id)
                  else next.add(id)
                  return next
                })
              }
            >
              {collapsed ? '▸' : '▾'}
            </button>
          )}
          <button
            type="button"
            className="relative flex min-w-0 flex-1 items-center gap-1 p-1.5 text-left"
            aria-label={label + ' · ' + status + ' · ' + usage}
            aria-expanded={isMeetingNode ? undefined : preview === id}
            data-tree-node-kind={n.kind}
            onClick={() => {
              if (isMeetingNode && meetingTargetKey) {
                openChatTab(meetingTargetKey, n.title)
                return
              }
              select(preview === id ? undefined : id)
            }}
          >
            {isMeetingNode ? (
              <MeetingIcon type={n.meetingType} icon={n.icon} size={16} />
            ) : (
              <RoleIcon role={n.role} icon={n.icon} size={16} />
            )}
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-1">
                <span className="truncate" title={labelTitle || label}>
                  {label}
                </span>
                {isMeetingNode && (
                  <span
                    className="shrink-0 rounded bg-paper-200 px-1 py-0.5 text-[10px] text-ink-600"
                    data-meeting-badge=""
                  >
                    {tr('sessions.submeeting')}
                  </span>
                )}
                {sharedPct != null && (
                  <span
                    className="shrink-0 rounded bg-paper-200 px-1 py-0.5 font-mono text-[10px] text-ink-700"
                    data-shared-context=""
                    title={tr('sessions.sharedContext0', { 0: sharedPct })}
                  >
                    {sharedPct}%
                  </span>
                )}
                <Generation value={n.handoffGeneration} />
              </span>
              <span
                className="block truncate text-ink-500"
                data-status={n.status}
                title={subtitle}
              >
                {subtitle}
                {count > 0 && (" "+tr('sessions.0Running', {0: count})+"")}
              </span>
            </span>
          </button>
          {copyPayload && (
            <button
              type="button"
              className="zn-seat-hover-action rounded p-1.5 text-ink-500 hover:bg-paper-300/70 hover:text-ink-900"
              aria-label={`${tr('sessions.copySessionId')} ${label}`}
              title={`${tr('sessions.copySessionId')}: ${copyPayload}`}
              onClick={(e) => {
                e.stopPropagation()
                void copySessionIdText(copyPayload)
              }}
            >
              <CopyIcon width={13} height={13} aria-hidden="true" />
            </button>
          )}
          {meeting && !isChildNode && n.kind !== 'departed' && writable && (
            <button
              aria-label={tr('sessions.mention0', {0: n.alias || n.memberId || n.role})}
              className="relative p-1.5"
              onClick={() => {
                insert(`@${roleId(n.role)} `)
                if (drawer) close()
              }}
            >
              @
            </button>
          )}
          {canStop && (
            <button
              type="button"
              aria-label={tr('sessions.forceStop0', {0: label})}
              title={tr('sessions.forceStop')}
              className="relative p-1.5 text-red-500"
              disabled={pending.has(id)}
              onClick={() => void cancelNode(n)}
            >
              {pending.has(id) ? tr('sessions.stopping') : '■'}
            </button>
          )}
          {meeting && idle && writable && n.kind === 'member' && n.canRemove !== false && (
            <button
              type="button"
              className="relative p-1.5"
              aria-label={tr('sessions.removeMember')}
              disabled={busy}
              onClick={() => setDialog({ kickNodeId: id })}
            >
              <CloseIcon width={14} height={14} />
            </button>
          )}
        </div>
        {!collapsed && !!kids.length && (
          <div className="ml-2 border-l border-paper-300 pl-1">{rows(kids)}</div>
        )}
      </div>
    )
  }
  function rows(group: SessionTreeNode[]) {
    const total = group.reduce((sum, n) => sum + (n.turnsTaken ?? 0), 0)
    return group.map((n) =>
      branch(
        n,
        n.kind === 'subagent' || n.kind === 'meeting'
          ? total
          : seats.reduce((sum, seat) => sum + (seat.turnsTaken ?? 0), 0),
      ),
    )
  }
  const roots = byParent.get('') ?? []
  if (!meeting && !nodes.length) return null
  return (
    <>
      {drawer && (
        <button
          type="button"
          className="absolute inset-0 z-10 bg-black/20"
          aria-label={tr('sessions.collapse') + title}
          onClick={close}
        />
      )}
      <aside
        ref={panel}
        aria-label={title}
        tabIndex={-1}
        data-drawer={drawer}
        className={`min-h-0 max-w-[90%] shrink-0 overflow-y-auto border-l border-paper-300 bg-paper-50 p-3 text-xs outline-none ${drawer ? 'absolute inset-y-0 right-0 z-20 shadow-xl' : 'relative'}`}
        style={{ width: `${width}px` }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            if (seatMenu) setSeatMenu(undefined)
            else if (preview) select(undefined)
            else close()
          }
        }}
      >
        {!drawer && (
          <div
            role="separator"
            aria-label={tr('sessions.resizeRosterSidebar')}
            aria-orientation="vertical"
            aria-valuenow={width}
            aria-valuemin={ROSTER_WIDTH_MIN}
            aria-valuemax={ROSTER_WIDTH_MAX}
            tabIndex={0}
            className="absolute inset-y-0 -left-1 z-10 w-2 touch-none cursor-col-resize hover:bg-accent/25 focus-visible:bg-accent/40"
            onPointerDown={(e) => {
              if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                const rect = panel.current?.getBoundingClientRect()
                const rightEdge = rect?.right ?? window.innerWidth
                setDragWidth(clampRosterWidth(rightEdge - e.clientX))
              }
            }}
            onLostPointerCapture={() => persistWidth(width)}
            onDoubleClick={() => persistWidth(DEFAULT_ROSTER_WIDTH)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault()
                persistWidth(width + (e.key === 'ArrowLeft' ? 20 : -20))
              }
            }}
          />
        )}
        <header className="mb-3 flex items-center gap-1">
          <strong>
            {title} · {meeting ? seats.length : nodes.length}
          </strong>
          {meeting && writable && (
            <button
              type="button"
              aria-label={tr('sessions.addMember')}
              title={tr('sessions.addMember')}
              aria-haspopup="dialog"
              className="rounded p-2 text-accent hover:bg-paper-200 disabled:opacity-40"
              disabled={!idle || !writable || busy}
              onClick={() => setDialog('invite')}
            >
              <PlusIcon width={16} height={16} />
            </button>
          )}
          <button type="button" className="ml-auto" onClick={close}>
            {tr('sessions.collapse')}
          </button>
        </header>
        {(['manager', 'member', 'departed'] as const).map((kind) => {
          const group = roots.filter((n) => n.kind === kind)
          return group.length ? (
            <section key={kind} aria-label={seatLabels[kind]} className="mb-3">
              <h3 className="mb-1 text-ink-500">
                {seatLabels[kind]} · {group.length}
              </h3>
              {rows(group)}
            </section>
          ) : null
        })}
        {rows(roots.filter((n) => n.kind === 'subagent' || n.kind === 'meeting'))}
        {!nodes.length && <p className="text-ink-500">{tr('sessions.noMemberDetails')}</p>}
      </aside>
      {seatMenu && (
        <ContextMenu
          x={seatMenu.x}
          y={seatMenu.y}
          items={[
            sessionIdMenuItem(resolveChildCopyPayload(seatMenu.node)),
            ...(seatMenu.node.kind !== 'subagent' && seatMenu.node.kind !== 'meeting'
              ? [
                  { kind: 'separator' as const },
                  copyMenuItem('复制角色 @role', `@${roleId(seatMenu.node.role)}`, '角色'),
                  copyMenuItem('复制 nodeId', seatMenu.node.nodeId, 'nodeId'),
                  ...(seatMenu.node.memberId
                    ? [copyMenuItem('复制 memberId', seatMenu.node.memberId, 'memberId')]
                    : []),
                ]
              : []),
          ]}
          onClose={() => setSeatMenu(undefined)}
        />
      )}
      {selected && selected.kind !== 'meeting' && (
        <ChildPreview
          key={selected.nodeId}
          node={selected}
          channel={channel}
          drawer={drawer}
          close={() => select(undefined)}
        />
      )}
      {idle && writable && (dialog === 'invite' || remove) && (
        <MemberDialog seats={seats} remove={remove} close={() => setDialog(undefined)} confirm={manage} />
      )}
    </>
  )
}
