import { getLocale, t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useProjectAdminServiceReady } from '../../lib/project-files'
import { buildCurrentMaxaLink, copyMaxaLink, currentMaxaWorkspaceScope } from '../../lib/navigate-maxa-link'
import { ReadonlySource, ReadonlyVimSurface } from './ReadonlyVimSurface'
import { ChatVim } from './chat-vim'
import { SessionTree, treeNodes, useTreePanel } from './SessionTree'
import { RoleIcon, SessionIcon, WorktreeBadge } from './SessionIndicator'
import {
  GenerationHeaderMenu,
  generationSnapshotUrl,
  HistoricalGenerationBar,
  loadSessionGenerations,
  selectSessionGeneration,
  useActiveGeneration,
} from './GenerationControls'
import { SourceBadge } from './SourceControls'
import { ProjectBackground } from './ProjectBackground'
import { moveSide, useChatLayout, toggleRoster } from './layout'
import { useChatSideHeader } from './side-header-context'
import { SideSessionSwitcher } from './SideSessionSwitcher'
import { AnchoredPopover } from './AnchoredPopover'
import {
  AssistantRuntimeProvider,
  ThreadPrimitive,
  MessagePrimitive,
  useAuiState,
  useExternalStoreRuntime,
  type ThreadMessageLike,
} from '@assistant-ui/react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useStore } from 'zustand'
import type { SessionGenerationSnapshot, SettledMessage, WebAsset } from '@zennotes/bridge-contract/web-chat'
import {
  isCheckoutUnavailable,
  readOnlyReason,
  resolveSessionWorktreeBadge,
} from '@shared/web-chat'
import {
  clearSessionJumpTarget,
  executionLabels,
  forkSession,
  openChatTab,
  resolveTree,
  sessionTitle,
  useSessionJumpTarget,
  useTreeSelection,
} from './navigation'
import { askKey, lookupRoleDisplayName, useRoleCatalog, useSummaries } from './summary'
import { request, useSupervisor } from '../supervisor/feed'
import { ContextMenu } from '../ContextMenu'
import { CheckIcon, CloseIcon, CopyIcon } from '../icons'
import { Glyph } from '../supervisor/Glyph'
import { HoverCard, HoverCardContent } from '../ui/HoverCard'
import { copySessionIdText, resolveSessionCopyPayload, sessionIdMenuItem } from './session-id'
import { trackChatScroll } from './chat-scroll'
import { confirmApp } from '../../lib/confirm-requests'
import { acquire, activeNode, canAnswerAsk, canSend, isMeeting, isWaitingChildMeeting, liveExecution, type SessionChannel, type TimelineMessage } from './channel'
import { CallerBanner } from './CallerBanner'
import type { ComposerHandle } from './Composer'
import { AskCard, ClientForm } from './Interaction'
import { StopControls } from './Composer'
import { ComposerDock } from './ComposerDock'
export { CallerBanner }
import { SessionFooter } from './SessionFooter'
import { useStore as useAppStore } from '../../store'
import { requestSettingsTarget } from '../../lib/settings-navigation'
import { activeChild, mergeSeats } from '@shared/session-activity'
import { RunningActivity, TraceAction, SessionTitle, ChildCards } from './TurnActivity'
import { MediaViewerModal, UnifiedMediaView } from '../media'
import { chatMediaUrl, Diff, Media, mediaKindFromAsset, RichText, type SelectItem } from './RichContent'
import { extractReplySuggestions } from './suggestions'
import { assetFromPath } from './actions'
import { CHAT_WIDTH_PRESETS, chatDisplayRootProps, useChatDisplayPrefs } from './chat-display-prefs'
import { CodeFileDrawer, type CodeFilePreviewTarget } from './CodeFileDrawer'
import { openChatFileInTab, resolveChatFileTabTarget, type ChatLinkAction } from './file-links'
import { roleTag } from '../Meetings'
import { useTabUiState } from '../../lib/tab-ui-state'
import './sessions.css'

const LONG_PRESS_MS = 450
const LONG_PRESS_MOVE_PX = 10

function SuggestionButton({
  label,
  sendText,
  onSend,
  onFill,
}: {
  label: string
  sendText: string
  onSend: (text: string) => void
  onFill: (text: string) => void
}) {
  useLiveLocale()
  const timerRef = useRef<number>()
  const startRef = useRef<{ x: number; y: number; pointerId: number } | null>(null)
  const suppressClickRef = useRef(false)
  const cancelPress = useCallback(() => {
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current)
      timerRef.current = undefined
    }
    startRef.current = null
  }, [])
  useEffect(() => cancelPress, [cancelPress])
  return (
    <div className="group/sug relative max-w-full">
      <button
        type="button"
        className="zn-chat-header-btn zn-suggestion-btn max-w-[12rem] px-2.5 py-1 text-xs"
        onPointerDown={(e) => {
          if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return
          suppressClickRef.current = false
          cancelPress()
          startRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId }
          timerRef.current = window.setTimeout(() => {
            timerRef.current = undefined
            startRef.current = null
            suppressClickRef.current = true
            onFill(sendText)
          }, LONG_PRESS_MS)
        }}
        onPointerMove={(e) => {
          const start = startRef.current
          if (!start || e.pointerId !== start.pointerId) return
          if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > LONG_PRESS_MOVE_PX) {
            cancelPress()
          }
        }}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
        onPointerLeave={cancelPress}
        onContextMenu={(e) => {
          e.preventDefault()
        }}
        onClick={(e) => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false
            e.preventDefault()
            e.stopPropagation()
            return
          }
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault()
            e.stopPropagation()
            onFill(sendText)
            return
          }
          onSend(sendText)
        }}
      >
        <span className="block truncate">{label}</span>
      </button>
      <div
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-0 z-20 mb-1.5 hidden w-max max-w-xs break-words rounded-lg border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-xs text-ink-900 shadow-lg group-hover/sug:block group-focus-within/sug:block"
      >
        <div>{tr('sessions.willSend', { 0: sendText })}</div>
        <div className="mt-0.5 text-[11px] text-ink-500">{tr('sessions.suggestionFillHint')}</div>
      </div>
    </div>
  )
}

interface Bindings {
  channel: SessionChannel
  select: SelectItem
  fillComposer: (text: string) => void
  onOpenFileLink: (action: ChatLinkAction) => void
  projectRoot?: string | null
  byId: Map<string, TimelineMessage>
  lastAssistantId: string | null
  agentRole?: string | null
  showRoleHeaders: boolean
  showTurnNumbers: boolean
  readonlyView: boolean
}
const ChatContext = createContext<Bindings | null>(null)
function Bubble() {
  useLiveLocale()

  const {
    channel: c,
    select,
    fillComposer,
    onOpenFileLink,
    projectRoot,
    byId,
    lastAssistantId,
    agentRole,
    showRoleHeaders,
    showTurnNumbers,
    readonlyView,
  } = useContext(ChatContext)!
  const id = useAuiState((s) => s.message.id)
  const msg = byId.get(id)
  const writable = useStore(c.state, (s) => !readonlyView && canSend(s) && s.network === 'online' && !s.running)
  const canReplySuggestions = useStore(
    c.state,
    (s) => !readonlyView && canSend(s) && s.network === 'online' && !s.running && !s.ask,
  )
  const preparing = useStore(c.state, (s) => s.sending && s.preparing)
  const [rawView, setRawView] = useTabUiState<boolean>(`session.rawMsg:${id}`, false)
  if (!msg) return null
  if (msg.kind === 'handoff_boundary' || msg.kind === 'turn_aborted')
    return (
      <p data-message={id} className="my-4 text-center text-xs text-ink-500">
        {msg.content || (msg.kind === 'turn_aborted' ? tr('sessions.turnAborted') : tr('sessions.sessionHandoff'))}
      </p>
    )
  const user = msg.role === 'user'
  const extractedSuggestions =
    !user && !rawView && msg.content ? extractReplySuggestions(msg.content, false) : null
  const showReplySuggestions =
    !user &&
    !rawView &&
    !msg.optimistic &&
    id === lastAssistantId &&
    canReplySuggestions &&
    !!extractedSuggestions?.suggestions.length
  const normalizedRole = agentRole && agentRole !== 'default' && agentRole !== '@default' ? agentRole : ''
  const roleLabel = user
    ? tr('sessions.you')
    : msg.speaker
      ? `${msg.speaker.label} · @${msg.speaker.role}`
      : normalizedRole
        ? `Maxa · ${roleTag(normalizedRole)}`
        : 'Maxa'
  const showHeader = showRoleHeaders || (!user && !!msg.speaker)
  const fork = async () => {
    const created = await forkSession(c.url, msg.cycle)
    openChatTab(created.session_key, created.title)
  }
  const act = async (command: '/rewind_to' | '/redo') => {
    if (
      command === '/rewind_to' &&
      !(await confirmApp({
        title: tr('sessions.rewindToThisTurn'),
        description: tr('sessions.laterMessagesWillBeRemovedFromThe'),
        confirmLabel: tr('sessions.rewind'),
        danger: true,
      }))
    )
      return
    await c.slash(command, String(msg.cycle))
    if (command === '/rewind_to') select(msg.content, false)
  }
  const optimistic = msg.optimistic
  const optimisticLabel =
    optimistic === 'sending'
      ? preparing
        ? tr('sessions.preparingRuntime')
        : tr('sessions.submitting')
      : null
  return (
    <MessagePrimitive.Root
      className="zn-chat-message group"
      data-message={id}
      tabIndex={-1}
      data-user={user}
      data-optimistic={optimistic || undefined}
    >
      {showHeader && (
        <header className="zn-chat-role-bar">
          <span className="zn-chat-role-badge" data-user={user}>
            {user ? (
              <span className="zn-chat-role-dot" aria-hidden="true" />
            ) : (
              <RoleIcon role={msg.speaker?.role || agentRole} />
            )}
            <span>{roleLabel}</span>
          </span>
          {optimisticLabel && (
            <span className="ml-auto text-xs text-ink-500" data-optimistic-status="">
              {optimisticLabel}
            </span>
          )}
          {showTurnNumbers && msg.cycle > 0 && <span className="zn-chat-cycle">#{msg.cycle}</span>}
        </header>
      )}
      <div className="zn-chat-body">
        {Array.isArray(msg.pendingAttachments) && msg.pendingAttachments.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1">
            {msg.pendingAttachments.map((name, idx) => (
              <span key={`${name}-${idx}`} className="truncate rounded bg-paper-200 px-2 py-0.5 text-xs text-ink-600">
                {name}
              </span>
            ))}
          </div>
        )}
        {Array.isArray(msg.attachments) &&
          msg.attachments.map((file) => <Media key={file.path} channel={c} asset={file} />)}
        {msg.content &&
          (rawView ? (
            <ReadonlySource text={msg.content} />
          ) : (
            <RichText
              text={extractedSuggestions ? extractedSuggestions.body : msg.content}
              channel={c}
              projectRoot={projectRoot}
              onOpenFileLink={onOpenFileLink}
              onSelect={user ? undefined : select}
            />
          ))}
        {msg.diff && <Diff {...msg.diff} />}
        {msg.children && <ChildCards channel={c} items={msg.children} />}
      </div>
      {showReplySuggestions && extractedSuggestions && (
        <div
          className="mt-2.5 flex flex-wrap gap-2"
          role="group"
          aria-label={tr('sessions.suggestedReplies')}
          data-reply-suggestions=""
        >
          {extractedSuggestions.suggestions.map((item, idx) => (
            <SuggestionButton
              key={`${item.label}:${idx}`}
              label={item.label}
              sendText={item.sendText}
              onSend={(text) => void c.submit(text, [], 'send').catch(c.report)}
              onFill={fillComposer}
            />
          ))}
        </div>
      )}
      {!showHeader && optimisticLabel && (
        <div className="mt-1 flex justify-end text-xs text-ink-500" data-optimistic-status="">
          {optimisticLabel}
        </div>
      )}
      {!optimistic && (
        <div className="zn-chat-actions flex flex-wrap gap-3 text-xs text-ink-500">
          {msg.content && (
            <button
              type="button"
              aria-pressed={rawView}
              className={rawView ? 'text-accent font-medium' : undefined}
              onClick={() => setRawView((prev) => !prev)}
            >
              {rawView ? tr('sessions.renderedView') : tr('sessions.showSource')}
            </button>
          )}
          <button type="button" onClick={() => void navigator.clipboard.writeText(msg.content).catch(c.report)}>
            {tr('sessions.copySource')}
          </button>
          {id && (
            <button
              type="button"
              data-copy-message-link=""
              onClick={() => copyMaxaLink({ kind: 'chat', sessionKey: c.key, msg: id }, '消息')}
            >
              {getLocale() === 'en-US' ? 'Copy link' : '复制链接'}
            </button>
          )}
          {!user && <TraceAction channel={c} message={msg} />}
          {writable && (
            <>
              <button onClick={() => void act(user ? '/rewind_to' : '/redo').catch(c.report)}>
                {user ? tr('sessions.rewindAndEdit') : tr('sessions.regenerate')}
              </button>
              <button onClick={() => void fork().catch(c.report)}>{tr('sessions.fork')}</button>
            </>
          )}
        </div>
      )}
    </MessagePrimitive.Root>
  )
}
const parts = { Message: Bubble }
function convertMessage(msg: SettledMessage): ThreadMessageLike {
  return { id: String(msg.id), role: msg.role, content: msg.content || ' ' }
}
function ConcurrentSendDialog({ title, resolve }: { title: string; resolve: (confirmed: boolean) => void }) {
  useLiveLocale()

  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="zn-member-dialog"
      aria-label={tr('sessions.confirmParallelExecution')}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={() => resolve(false)}
    >
      <h2 className="text-base font-semibold">{tr('sessions.confirmParallelExecution')}</h2>
      <p>{tr('sessions.thisWorktreeIsRunning')}{title}{tr('sessions.concurrentSessionsMayCauseWorktreeConflicts')}</p>
      <footer className="flex flex-wrap justify-end gap-3">
        <button type="button" onClick={() => resolve(false)}>{tr('sessions.cancel')}</button>
        <button type="button" className="rounded bg-accent px-3 py-2 text-paper-50" onClick={() => resolve(true)}>
          {tr('sessions.continueAnyway')}
        </button>
      </footer>
    </dialog>
  )
}
function Conversation({ channel: c }: { channel: SessionChannel }) {
  useLiveLocale()

  const v = useStore(c.state)
  const summaryMeta = useSummaries((s) => s[c.key])
  const summaryGen = summaryMeta?.handoff_generation
  const viewingGenSaveId = useActiveGeneration((s) => s.bySession[c.key])
  const isHistoricalView = !!viewingGenSaveId
  const [genSnap, setGenSnap] = useState<{
    saveId: string
    data: SessionGenerationSnapshot | null
    loading: boolean
    error?: string
  } | null>(null)
  useEffect(() => {
    if (!viewingGenSaveId) {
      setGenSnap(null)
      return
    }
    const controller = new AbortController()
    setGenSnap({ saveId: viewingGenSaveId, data: null, loading: true })
    void request<SessionGenerationSnapshot>(generationSnapshotUrl(c.url, viewingGenSaveId), {
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) {
          setGenSnap({ saveId: viewingGenSaveId, data, loading: false })
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setGenSnap({
            saveId: viewingGenSaveId,
            data: null,
            loading: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      })
    return () => controller.abort()
  }, [c.url, viewingGenSaveId])
  const snapData = isHistoricalView && genSnap?.saveId === viewingGenSaveId ? genSnap.data : null
  const displaySession = snapData?.session ?? v.session
  const displaySeats = useMemo(
    () =>
      isHistoricalView
        ? mergeSeats([], snapData?.group?.seats ?? snapData?.group?.members ?? [])
        : v.seats,
    [isHistoricalView, snapData?.group, v.seats],
  )
  const displayTree = isHistoricalView ? (snapData?.tree ?? []) : v.tree
  const displayInfo = useMemo(
    () =>
      isHistoricalView
        ? {
            ...v.info,
            saveId: viewingGenSaveId,
            meetingContext: snapData?.meetingContext ?? snapData?.session?.meetingContext,
          }
        : v.info,
    [isHistoricalView, v.info, viewingGenSaveId, snapData?.meetingContext, snapData?.session?.meetingContext],
  )
  const composer = useRef<ComposerHandle>()
  const side = useChatLayout((s) => s.sides[c.key])
  const sideHeader = useChatSideHeader()
  const isMergedSide = !!sideHeader && sideHeader.sessionKey === c.key
  const [moreOpen, setMoreOpen] = useState(false)
  const [moreHeaderWidth, setMoreHeaderWidth] = useState(420)
  const [moreGenExpanded, setMoreGenExpanded] = useState(false)
  const [moreGenList, setMoreGenList] = useState<Array<{ save_id: string; generation: number; title: string; is_latest?: boolean }>>([])
  const moreRef = useRef<HTMLButtonElement>(null)
  const meeting = isMeeting(c.key, v)
  const allTreeNodes = treeNodes(displaySeats, displayTree)
  const hasTree = meeting || allTreeNodes.length > 0
  const { header, open: roster, drawer } = useTreePanel(c.key, hasTree)
  const [previewNodeId, setPreviewNodeId] = useTabUiState<string | null>('session.previewNodeId', null)
  const openNodePreview = useCallback(
    (nodeId: string) => {
      if (!roster) toggleRoster(c.key)
      setPreviewNodeId(nodeId)
    },
    [c.key, roster, setPreviewNodeId],
  )
  const activeSeatNodes =
    meeting && !isHistoricalView
      ? allTreeNodes
          .filter((n) => n.kind !== 'departed' && activeNode(n))
          .sort((a, b) => Number(b.kind === 'manager') - Number(a.kind === 'manager'))
      : []
  const vimMode = useAppStore(s => s.vimMode)
  const [mode, setMode] = useState(() => tr('sessions.composerNORMAL'))
  const [delivery, setDelivery] = useTabUiState<string>('session.composerDelivery', 'queue')
  const [frozen, freeze] = useState<typeof v>()
  const transcript = frozen ?? v
  const displayMessages = useMemo<TimelineMessage[]>(
    () =>
      isHistoricalView
        ? (snapData?.messages ?? []).map((m) => ({ ...m, id: String(m.id) }))
        : transcript.messages,
    [isHistoricalView, snapData?.messages, transcript.messages],
  )
  const reader = useRef<ReadonlyVimSurface>()
  const isLiveRunning = liveExecution(v)
  const runtime = useExternalStoreRuntime({
    messages: displayMessages,
    convertMessage,
    isRunning: isHistoricalView ? false : isLiveRunning,
    onNew: async (m) => {
      if (isHistoricalView) return
      const current = c.state.getState()
      if (!canSend(current) || isWaitingChildMeeting(current)) return
      const text = m.content.map((p) => (p.type === 'text' ? p.text : '')).join('')
      await c.submit(text, [], liveExecution(current) ? 'queue' : 'send')
    },
    onCancel: async () => {
      if (isHistoricalView) return
      await c.cancel()
    },
  })
  const select = useCallback<SelectItem>(
    (quote, send) => {
      const s = c.state.getState()
      if (!send) {
        if (isWaitingChildMeeting(s)) return
        composer.current?.insert(quote + '\n')
        return
      }
      if (s.ask) {
        if (canAnswerAsk(s)) void c.answer(s.ask, quote)
      } else if (canSend(s) && !isWaitingChildMeeting(s)) {
        void c.submit(quote, [], s.running ? 'queue' : 'send')
      }
    },
    [c],
  )
  const chatPrefs = useChatDisplayPrefs()
  const { overview } = useSupervisor()
  const projectAdminReady = useProjectAdminServiceReady()
  const project = overview?.fleet.find((p) => p.project_id === v.session?.project_id)
  const selection = useTreeSelection()
  const activeSelectedCheckout = resolveTree(project, selection)?.path
  const worktreeBadge = resolveSessionWorktreeBadge(v.session, project, activeSelectedCheckout)
  const checkoutUnavailable = isCheckoutUnavailable(v.session)
  const primaryCheckout = useMemo(
    () =>
      project?.checkouts.find((tree) => tree.is_primary && tree.available)?.path ||
      project?.checkouts.find((tree) => tree.available)?.path ||
      undefined,
    [project],
  )
  const [forkingToPrimary, setForkingToPrimary] = useState(false)
  const forkToPrimary = useCallback(async () => {
    if (!primaryCheckout || forkingToPrimary) return
    setForkingToPrimary(true)
    try {
      const created = await forkSession(c.url, undefined, { targetCheckout: primaryCheckout })
      openChatTab(created.session_key, sessionTitle(created))
    } catch (e) {
      c.report(e)
    } finally {
      setForkingToPrimary(false)
    }
  }, [c, primaryCheckout, forkingToPrimary])
  const projectRoot = v.session?.checkout || project?.project_root || null
  const [codePreview, setCodePreview] = useTabUiState<CodeFilePreviewTarget | null>('session.codePreview', null)
  const [mediaPreview, setMediaPreview] = useTabUiState<WebAsset | null>('session.mediaPreview', null)
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number }>()
  const [copiedId, setCopiedId] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const copyTimerRef = useRef<number>()
  const copyLinkTimerRef = useRef<number>()
  useEffect(() => () => {
    window.clearTimeout(copyTimerRef.current)
    window.clearTimeout(copyLinkTimerRef.current)
  }, [])
  const onOpenFileLink = useCallback((action: ChatLinkAction) => {
    if (action.type === 'code') {
      setCodePreview({
        kind: 'code',
        path: action.relPath,
        startLine: action.startLine,
        endLine: action.endLine,
        label: action.label,
      })
      return
    }
    if (action.type === 'external_file') {
      setCodePreview({
        kind: 'external',
        path: action.displayPath,
        href: action.href,
        startLine: action.startLine,
        endLine: action.endLine,
        label: action.label,
      })
      return
    }
    if (action.type === 'media') {
      setMediaPreview({
        ...assetFromPath(action.relPath),
        page: action.page,
        timestamp: action.timestamp,
      })
    }
  }, [])
  const roleCatalog = useRoleCatalog()
  const agentRole = v.info.roleId || v.session?.role || v.session?.default_role
  const normalizedRoleId = (agentRole || '').trim().replace(/^@/, '')
  const managerTreeNode = meeting ? displayTree.find((n) => n.kind === 'manager') : undefined
  const managerSeat = meeting ? displaySeats.find((s) => s.seatKind === 'manager') : undefined
  const managerRoleId = (
    managerTreeNode?.role ||
    managerSeat?.role ||
    displaySession?.role ||
    displaySession?.default_role ||
    normalizedRoleId
  ).trim().replace(/^@/, '')
  const footerRoleId = meeting
    ? managerRoleId
    : (
        isHistoricalView
          ? displaySession?.role || displaySession?.default_role || summaryMeta?.role || v.info.roleId
          : summaryMeta?.role || v.info.roleId || displaySession?.role || displaySession?.default_role
      )?.trim().replace(/^@/, '')
  const footerRoleIcon = meeting ? managerTreeNode?.icon : undefined
  const footerMeetingType = isHistoricalView
    ? (displaySession?.meeting_type ?? summaryMeta?.meeting_type)
    : (summaryMeta?.meeting_type ?? displaySession?.meeting_type)
  const footerMeetingIcon = isHistoricalView
    ? (displaySession?.meeting_icon ?? summaryMeta?.meeting_icon)
    : (summaryMeta?.meeting_icon ?? displaySession?.meeting_icon)
  const isRawGroupManager = /^group[_-]manager$/i.test(managerRoleId)
  const headerRoleLabel = meeting
    ? managerTreeNode?.alias?.trim() ||
      managerSeat?.alias?.trim() ||
      managerTreeNode?.displayName?.trim() ||
      managerSeat?.displayName?.trim() ||
      lookupRoleDisplayName(roleCatalog, managerRoleId) ||
      (isRawGroupManager || !managerRoleId ? tr('sessions.groupManager') : roleTag(managerRoleId))
    : !normalizedRoleId || normalizedRoleId === 'default'
      ? lookupRoleDisplayName(roleCatalog, 'default') || tr('sessions.defaultRole')
      : lookupRoleDisplayName(roleCatalog, normalizedRoleId) || roleTag(normalizedRoleId)
  const lastAssistantId = useMemo(() => {
    for (let i = transcript.messages.length - 1; i >= 0; i--) {
      const m = transcript.messages[i]
      if (m.kind === 'handoff_boundary' || m.kind === 'turn_aborted') continue
      if (m.role === 'assistant' && !m.optimistic) return String(m.id)
      return null
    }
    return null
  }, [transcript.messages])
  useEffect(() => {
    const onAction = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionKey?: string; action?: string }>).detail
      if (!detail || detail.sessionKey !== c.key) return
      switch (detail.action) {
        case 'roster':
          if (hasTree) toggleRoster(c.key)
          break
        case 'refresh':
          void c.refresh()
          break
        case 'dock':
          void moveSide(c.key, 'dock')
          break
        case 'overlay':
          void moveSide(c.key, 'overlay')
          break
        case 'width':
          chatPrefs.cycleWidthPreset()
          break
        case 'stop':
          void c.cancel('hard').catch(c.report)
          break
        case 'invite':
        case 'kick':
          if (hasTree) {
            if (!roster) toggleRoster(c.key)
            requestAnimationFrame(() =>
              window.dispatchEvent(
                new CustomEvent('zen:roster-dialog', { detail: { sessionKey: c.key, action: detail.action } }),
              ),
            )
          }
          break
      }
    }
    window.addEventListener('zen:active-chat-action', onAction)
    return () => window.removeEventListener('zen:active-chat-action', onAction)
  }, [c, hasTree, roster, chatPrefs])
  const scrollRef = useRef<HTMLDivElement>(null)
  const fillComposer = useCallback((text: string) => {
    const root = scrollRef.current?.closest('.zn-chat')
    if (root) {
      root.dispatchEvent(
        new CustomEvent('chat-compose', {
          cancelable: true,
          detail: { insert: true, fillText: text },
        }),
      )
    } else {
      composer.current?.fill(text)
    }
  }, [])
  const value = useMemo(
    () => ({
      channel: c,
      select,
      fillComposer,
      onOpenFileLink,
      projectRoot,
      byId: new Map(displayMessages.map((m) => [String(m.id), m])),
      lastAssistantId: isHistoricalView ? null : lastAssistantId,
      agentRole,
      showRoleHeaders: chatPrefs.showRoleHeaders,
      showTurnNumbers: chatPrefs.showTurnNumbers,
      readonlyView: isHistoricalView,
    }),
    [
      c,
      select,
      fillComposer,
      onOpenFileLink,
      projectRoot,
      displayMessages,
      isHistoricalView,
      lastAssistantId,
      agentRole,
      chatPrefs.showRoleHeaders,
      chatPrefs.showTurnNumbers,
    ],
  )
  const readerPosRef = useRef<number | null>(null)
  const chat = useMemo<React.ContextType<typeof ChatVim>>(() => ({
    mode: setMode, delivery: setDelivery,
    read: target => {
      composer.current?.saveSelection()
      reader.current?.enter(target, readerPosRef.current)
    },
    compose: (paste, insert = true) => {
      const pos = reader.current?.getPosition()
      if (pos != null) readerPosRef.current = pos
      const root = scrollRef.current?.closest('.zn-chat')
      root?.dispatchEvent(new CustomEvent('chat-compose', { cancelable: true, detail: { insert } }))
      if (paste) root?.querySelector('.zn-composer .cm-editor')?.dispatchEvent(new Event('chat-yank-ready'))
    },
  }), [])
  useLayoutEffect(() => {
    if (!vimMode || !scrollRef.current) return
    const surface = new ReadonlyVimSurface(scrollRef.current, chat, on => freeze(on ? c.state.getState() : undefined))
    if (readerPosRef.current != null) surface.setPosition(readerPosRef.current)
    reader.current = surface
    const root = scrollRef.current.closest('.zn-chat')
    const onChatRead = (event: Event) => {
      composer.current?.saveSelection()
      if (surface.enter('last-line', readerPosRef.current)) event.preventDefault()
    }
    root?.addEventListener('chat-read', onChatRead)
    return () => {
      root?.removeEventListener('chat-read', onChatRead)
      const pos = surface.getPosition()
      if (pos != null) readerPosRef.current = pos
      surface.destroy()
      reader.current = undefined
    }
  }, [vimMode, chat, c])
  const contentRef = useRef<HTMLDivElement>(null)
  const [isAtBottom, setAtBottom] = useState(c.scrollAnchor?.atBottom ?? true)
  useLayoutEffect(() => {
    const node = scrollRef.current
    const content = contentRef.current
    if (!node || !content) return
    return trackChatScroll(c, node, content, setAtBottom)
  }, [c])
  const jumpTarget = useSessionJumpTarget((s) => (s.target?.sessionKey === c.key ? s.target : null))
  const jumpHighlightTimer = useRef<ReturnType<typeof setTimeout>>()
  const jumpHighlightNode = useRef<HTMLElement | null>(null)
  useEffect(() => {
    return () => {
      if (jumpHighlightTimer.current) clearTimeout(jumpHighlightTimer.current)
      jumpHighlightNode.current?.classList.remove('zn-chat-jump-highlight')
    }
  }, [])
  useEffect(() => {
    if (!jumpTarget) return
    const container = contentRef.current
    if (!container) return
    let targetEl: HTMLElement | undefined
    if (jumpTarget.messageId) {
      targetEl = Array.from(container.querySelectorAll<HTMLElement>('[data-message]')).find(
        (el) => el.dataset.message === jumpTarget.messageId,
      )
    }
    if (!targetEl && jumpTarget.requestId) {
      const reqKey = askKey(jumpTarget.requestId)
      targetEl = Array.from(container.querySelectorAll<HTMLElement>('[data-ask-request]')).find(
        (el) => el.dataset.askRequest === reqKey,
      )
    }
    const stillLoading = v.network === 'loading' || v.network === 'connecting'
    if (!targetEl) {
      if (stillLoading) return
      targetEl =
        container.querySelector<HTMLElement>('[data-ask-request]') ??
        Array.from(container.querySelectorAll<HTMLElement>('[data-message]')).at(-1)
    }
    if (!targetEl) {
      if (!stillLoading) clearSessionJumpTarget(jumpTarget.nonce)
      return
    }
    if (jumpHighlightTimer.current) clearTimeout(jumpHighlightTimer.current)
    jumpHighlightNode.current?.classList.remove('zn-chat-jump-highlight')
    targetEl.classList.add('zn-chat-jump-highlight')
    jumpHighlightNode.current = targetEl
    targetEl.scrollIntoView?.({ block: 'center' })
    targetEl.focus?.({ preventScroll: true })
    jumpHighlightTimer.current = setTimeout(() => {
      targetEl?.classList.remove('zn-chat-jump-highlight')
      if (jumpHighlightNode.current === targetEl) jumpHighlightNode.current = null
    }, 2400)
    clearSessionJumpTarget(jumpTarget.nonce)
  }, [jumpTarget, v.messages, v.ask, v.network, c.key])
  const focusPendingVerdict = useCallback(() => {
    const container = contentRef.current
    const askEl = container?.querySelector<HTMLElement>('[data-ask-request]')
    if (!askEl) return false
    if (jumpHighlightTimer.current) clearTimeout(jumpHighlightTimer.current)
    jumpHighlightNode.current?.classList.remove('zn-chat-jump-highlight')
    askEl.classList.add('zn-chat-jump-highlight')
    jumpHighlightNode.current = askEl
    askEl.scrollIntoView?.({ block: 'center' })
    askEl.focus?.({ preventScroll: true })
    jumpHighlightTimer.current = setTimeout(() => {
      askEl.classList.remove('zn-chat-jump-highlight')
      if (jumpHighlightNode.current === askEl) jumpHighlightNode.current = null
    }, 2400)
    return true
  }, [])
  const anchor = useRef<{ node: HTMLElement; top: number }>(),
    [loading, set] = useState(false)
  useLayoutEffect(() => {
    if (!anchor.current || !scrollRef.current) return
    const { node, top } = anchor.current
    if (node.isConnected) scrollRef.current.scrollTop += node.getBoundingClientRect().top - top
    anchor.current = undefined
  }, [v.messages, scrollRef])
  async function older() {
    const node = contentRef.current?.querySelector<HTMLElement>('[data-message]')
    if (node) anchor.current = { node, top: node.getBoundingClientRect().top }
    set(true)
    try {
      if (isHistoricalView && viewingGenSaveId && snapData?.oldest_cycle != null) {
        const more = await request<SessionGenerationSnapshot>(
          generationSnapshotUrl(c.url, viewingGenSaveId, snapData.oldest_cycle),
        )
        setGenSnap((prev) => {
          if (!prev || prev.saveId !== viewingGenSaveId || !prev.data) return prev
          const seen = new Set(prev.data.messages.map((m) => String(m.id)))
          const merged = [
            ...more.messages.filter((m) => !seen.has(String(m.id))),
            ...prev.data.messages,
          ]
          return {
            ...prev,
            data: {
              ...prev.data,
              messages: merged,
              has_more: more.has_more,
              oldest_cycle: more.oldest_cycle,
            },
          }
        })
      } else {
        await c.earlier()
      }
    } catch (e) {
      anchor.current = undefined
      c.report(e)
    } finally {
      set(false)
    }
  }
  const widthInfo = CHAT_WIDTH_PRESETS[chatPrefs.widthPreset]
  const nextWidthLabel = CHAT_WIDTH_PRESETS[widthInfo.next].label
  const rootDisplayProps = chatDisplayRootProps(chatPrefs)
  const reason = !isHistoricalView && v.session ? readOnlyReason(v.session) : undefined
  const canSendComposer = v.session?.action_permissions?.can_send !== false
  const hasComposer =
    !isHistoricalView &&
    v.session &&
    !v.session.locked_by_local_nvim &&
    !v.session.archived &&
    !checkoutUnavailable &&
    canSendComposer
  const showReadOnlyStrip =
    !isHistoricalView &&
    !!v.session &&
    !v.session.locked_by_local_nvim &&
    !v.session.archived &&
    !checkoutUnavailable &&
    !canSendComposer &&
    !reason
  const statusMode = !hasComposer && mode.startsWith(tr('sessions.composer')) ? tr('sessions.messagesNORMALReadOnly') : mode
  const connecting = isHistoricalView ? !!genSnap?.loading : v.network === 'loading' || v.network === 'connecting'
  const state = v.ask ? 'waiting_ask' : isLiveRunning ? 'running' : (v.session?.execution_state ?? 'idle')
  const effectiveState = isHistoricalView ? 'read_only' : state
  const effectiveStateLabel = isHistoricalView
    ? getLocale() === 'en-US'
      ? 'Historical · Read-only'
      : '历史只读'
    : executionLabels[state]
  const liveGen = Math.max(summaryGen ?? 0, v.session?.handoff_generation ?? 0, 1)
  const currentGen = isHistoricalView
    ? (snapData?.generation ?? snapData?.handoffGeneration ?? 1)
    : liveGen
  const totalGens = snapData?.total_generations ?? liveGen
  const problem = isHistoricalView
    ? genSnap?.error
    : v.problem || (!v.sending && state === 'failed' && v.session?.last_error)
  const sessionCopyPayload = resolveSessionCopyPayload(c.key, {
    saveId: isHistoricalView ? viewingGenSaveId : v.info.saveId,
    leafSaveId: v.session?.leaf_save_id,
  })
  const sessionDeepLink = buildCurrentMaxaLink({ kind: 'chat', sessionKey: c.key }, project)
  const handleCopySessionId = () => {
    if (!sessionCopyPayload) return
    void copySessionIdText(sessionCopyPayload).then((ok) => {
      if (!ok) return
      setCopiedId(true)
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedId(false), 1600)
    })
  }
  const handleCopySessionLink = () => {
    const ok = copyMaxaLink(
      { workspace: currentMaxaWorkspaceScope(project), payload: { kind: 'chat', sessionKey: c.key } },
      '会话',
    )
    if (!ok) return
    setCopiedLink(true)
    window.clearTimeout(copyLinkTimerRef.current)
    copyLinkTimerRef.current = window.setTimeout(() => setCopiedLink(false), 1600)
  }
  const openChatStyleSettings = () => {
    requestSettingsTarget('chat')
    useAppStore.getState().setSettingsOpen(true)
  }
  const isEnLocale = getLocale() === 'en-US'
  const showFloatingGrip = isMergedSide && sideHeader.floating
  const toggleMoreMenu = () => {
    if (!moreOpen) {
      setMoreHeaderWidth(header.current?.clientWidth || 420)
      setMoreGenExpanded(false)
    }
    setMoreOpen((prev) => !prev)
  }
  const toggleMoreGenerations = () => {
    const next = !moreGenExpanded
    setMoreGenExpanded(next)
    if (next) {
      void loadSessionGenerations(c.url, v.session?.leaf_save_id, true).then((items) => {
        setMoreGenList(items)
      })
    }
  }
  const statusRows: Array<readonly [string, string]> = [
    [isEnLocale ? 'Status' : '状态', effectiveStateLabel],
    ...(headerRoleLabel ? [[isEnLocale ? 'Role' : '角色', headerRoleLabel] as const] : []),
    ...(worktreeBadge ? [[isEnLocale ? 'Branch' : '分支', worktreeBadge.label] as const] : []),
  ]
  return (
    <ChatContext.Provider value={value}>
      <ChatVim.Provider value={chat}><AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root className="zn-chat" data-session={c.key} {...rootDisplayProps}>
          {project && <ProjectBackground project={project} />}
          {isMergedSide ? (
            <header
              ref={header}
              className="zn-chat-header"
              data-merged="true"
              data-side-mode={sideHeader.mode}
              data-side-floating={showFloatingGrip ? 'true' : undefined}
              data-side-drag-handle={showFloatingGrip ? '' : undefined}
              data-dragging={sideHeader.dragging ? 'true' : undefined}
              onPointerDown={showFloatingGrip ? sideHeader.dragProps?.onPointerDown : undefined}
              onContextMenu={(e) => {
                e.preventDefault()
                setHeaderMenu({ x: e.clientX, y: e.clientY })
              }}
            >
              <div className="zn-chat-header-main">
                {showFloatingGrip && (
                  <HoverCard
                    content={
                      <HoverCardContent
                        title={isEnLocale ? 'Drag window' : '拖拽浮窗'}
                        icon={<Glyph name="grip-vertical" size={12} />}
                        badge="DRAG"
                        actionHint={isEnLocale ? 'Double-click to reset' : '双击复位位置与宽度'}
                      />
                    }
                  >
                    <button
                      type="button"
                      data-side-grip=""
                      aria-label={isEnLocale ? 'Drag window' : '拖拽浮窗'}
                      className="zn-side-grip"
                      onDoubleClick={sideHeader.dragProps?.onDoubleClick}
                    >
                      <Glyph name="grip-vertical" size={14} />
                    </button>
                  </HoverCard>
                )}
                <SessionIcon sessionKey={c.key} fallback={displaySession} />
                <SessionTitle channel={c} session={displaySession} readonly={isHistoricalView} />
                <SideSessionSwitcher
                  sessions={sideHeader.sessions}
                  activeKey={c.key}
                  onSelect={sideHeader.onSelectSession}
                />
                {isHistoricalView && (
                  <span
                    className="zn-merged-hist-badge rounded border border-amber-500/35 bg-amber-500/15 px-1 font-mono text-[10px] leading-4 text-amber-800 dark:text-amber-300"
                    data-tone="warn"
                  >
                    G{currentGen}
                  </span>
                )}
                <span className="zn-merged-wide">
                  <GenerationHeaderMenu
                    endpoint={c.url}
                    leafSaveId={v.session?.leaf_save_id}
                    currentGeneration={currentGen}
                    totalGenerations={totalGens}
                    viewingSaveId={viewingGenSaveId}
                    onSelect={(saveId) => selectSessionGeneration(c.key, saveId)}
                  />
                </span>
                {headerRoleLabel && (
                  <span className="zn-chat-chip zn-merged-wide" data-header-role>
                    {headerRoleLabel}
                  </span>
                )}
                {worktreeBadge && (
                  <span className="zn-merged-mid">
                    <WorktreeBadge badge={worktreeBadge} />
                  </span>
                )}
                {displaySession && (
                  <span className="zn-merged-wide">
                    <SourceBadge session={displaySession} header />
                  </span>
                )}
                <HoverCard
                  content={
                    <HoverCardContent
                      title={effectiveStateLabel}
                      badge={totalGens >= 2 || isHistoricalView ? `G${currentGen}/${totalGens}` : undefined}
                      rows={statusRows}
                      readOnly={isHistoricalView}
                    />
                  }
                >
                  <span
                    className="zn-merged-status-pill"
                    data-tone={effectiveState}
                    role="status"
                    tabIndex={0}
                    aria-label={effectiveStateLabel}
                  >
                    <span className="zn-chat-status-dot" aria-hidden="true" />
                    <span className="zn-merged-wide">{effectiveStateLabel}</span>
                  </span>
                </HoverCard>
                <HoverCard
                  content={
                    <HoverCardContent
                      title={copiedLink ? (isEnLocale ? 'Copied' : '已复制') : (isEnLocale ? 'Copy deep link' : '复制会话深链')}
                      icon={
                        copiedLink ? (
                          <CheckIcon width={12} height={12} aria-hidden="true" />
                        ) : (
                          <Glyph name="link" size={12} />
                        )
                      }
                      rows={[['URI', sessionDeepLink]]}
                    />
                  }
                >
                  <button
                    type="button"
                    data-copy-session-link=""
                    className="zn-merged-btn"
                    aria-label={isEnLocale ? 'Copy deep link' : '复制会话深链'}
                    onClick={handleCopySessionLink}
                  >
                    {copiedLink ? (
                      <CheckIcon width={13} height={13} aria-hidden="true" />
                    ) : (
                      <Glyph name="link" size={13} />
                    )}
                  </button>
                </HoverCard>
                {sessionCopyPayload && (
                  <HoverCard
                    content={
                      <HoverCardContent
                        title={copiedId ? (isEnLocale ? 'Copied' : '已复制') : tr('sessions.copySessionId')}
                        icon={
                          copiedId ? (
                            <CheckIcon width={12} height={12} aria-hidden="true" />
                          ) : (
                            <CopyIcon width={12} height={12} aria-hidden="true" />
                          )
                        }
                        rows={[[isEnLocale ? 'ID' : '标识', sessionCopyPayload]]}
                      />
                    }
                  >
                    <button
                      type="button"
                      data-copy-session-id=""
                      className="zn-merged-btn"
                      aria-label={tr('sessions.copySessionId')}
                      onClick={handleCopySessionId}
                    >
                      {copiedId ? (
                        <CheckIcon width={13} height={13} aria-hidden="true" />
                      ) : (
                        <CopyIcon width={13} height={13} aria-hidden="true" />
                      )}
                    </button>
                  </HoverCard>
                )}
              </div>
              <div className="zn-chat-header-controls">
                <HoverCard
                  className="zn-merged-refresh"
                  content={
                    <HoverCardContent
                      title={v.refreshing ? tr('sessions.refreshing') : tr('nav.refresh')}
                      icon={<Glyph name="refresh" size={12} />}
                      rows={[[tr('sessions.syncSessionStatus'), 'c.refresh()']]}
                    />
                  }
                >
                  <button
                    type="button"
                    className="zn-merged-btn disabled:opacity-60"
                    aria-label={tr('sessions.refreshSessionStatus')}
                    aria-busy={v.refreshing}
                    disabled={v.refreshing || v.sending}
                    onClick={() => void c.refresh()}
                  >
                    <span aria-hidden="true" className={v.refreshing ? 'motion-safe:animate-spin' : undefined}>
                      <Glyph name="refresh" size={13} />
                    </span>
                  </button>
                </HoverCard>
                {hasTree && (
                  <HoverCard
                    content={
                      <HoverCardContent
                        title={meeting ? tr('sessions.members') : tr('sessions.childSessions')}
                        icon={<Glyph name="users" size={12} />}
                      />
                    }
                  >
                    <button
                      type="button"
                      className={`zn-merged-btn zn-merged-outlined ${roster ? 'zn-merged-btn-active' : ''}`}
                      aria-label={meeting ? tr('sessions.members') : tr('sessions.childSessions')}
                      aria-expanded={roster}
                      onClick={() => toggleRoster(c.key)}
                    >
                      <Glyph name="users" size={13} />
                    </button>
                  </HoverCard>
                )}
                <HoverCard
                  className="zn-merged-wide"
                  content={
                    <HoverCardContent
                      title={tr('sessions.chatWidth0SwitchTo1', { 0: widthInfo.label, 1: nextWidthLabel })}
                      icon={<Glyph name="width-cycle" size={12} />}
                    />
                  }
                >
                  <button
                    type="button"
                    className="zn-merged-btn zn-merged-width-btn zn-merged-outlined"
                    onClick={chatPrefs.cycleWidthPreset}
                    aria-label={tr('sessions.chatWidth0SwitchTo12', { 0: widthInfo.label, 1: nextWidthLabel })}
                  >
                    <Glyph name="width-cycle" size={13} />
                    <span>{widthInfo.label}</span>
                  </button>
                </HoverCard>
                <HoverCard
                  className="zn-merged-wide"
                  content={<HoverCardContent title={tr('sessions.chatAppearance')} icon={<Glyph name="sliders" size={12} />} />}
                >
                  <button
                    type="button"
                    className="zn-merged-btn zn-merged-outlined"
                    onClick={openChatStyleSettings}
                    aria-label={tr('sessions.chatAppearance')}
                  >
                    <Glyph name="sliders" size={13} />
                  </button>
                </HoverCard>
                <HoverCard
                  className="zn-merged-more"
                  content={
                    moreOpen ? null : (
                      <HoverCardContent
                        title={isEnLocale ? 'More actions' : '更多操作'}
                        icon={<Glyph name="more-horizontal" size={12} />}
                        rows={statusRows}
                      />
                    )
                  }
                >
                  <button
                    ref={moreRef}
                    type="button"
                    data-side-more=""
                    aria-label={isEnLocale ? 'More actions' : '更多操作'}
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    className={`zn-merged-btn ${moreOpen ? 'zn-merged-btn-active' : ''}`}
                    onClick={toggleMoreMenu}
                  >
                    <Glyph name="more-horizontal" size={14} />
                  </button>
                </HoverCard>
                <AnchoredPopover
                  anchorRef={moreRef}
                  open={moreOpen}
                  onClose={() => setMoreOpen(false)}
                  ariaLabel={isEnLocale ? 'More actions' : '更多操作'}
                  width={236}
                  maxHeight={360}
                  className="flex flex-col overflow-hidden p-1.5"
                >
                  <div role="menu" className="flex flex-col gap-0.5 overflow-y-auto text-xs">
                    {moreHeaderWidth < 400 && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={v.refreshing || v.sending}
                        onClick={() => {
                          setMoreOpen(false)
                          void c.refresh()
                        }}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink-800 hover:bg-paper-200/80 disabled:opacity-50"
                      >
                        <Glyph name="refresh" size={13} />
                        <span>{tr('sessions.refreshSessionStatus')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false)
                        chatPrefs.cycleWidthPreset()
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink-800 hover:bg-paper-200/80"
                    >
                      <Glyph name="width-cycle" size={13} />
                      <span className="flex-1">{isEnLocale ? 'Width preset' : '宽度档位'}</span>
                      <span className="font-mono text-[11px] text-ink-500">{widthInfo.label}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false)
                        openChatStyleSettings()
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink-800 hover:bg-paper-200/80"
                    >
                      <Glyph name="sliders" size={13} />
                      <span>{tr('sessions.chatAppearance')}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false)
                        handleCopySessionLink()
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink-800 hover:bg-paper-200/80"
                    >
                      <Glyph name="link" size={13} />
                      <span>{isEnLocale ? 'Copy deep link' : '复制会话深链'}</span>
                    </button>
                    {sessionCopyPayload && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMoreOpen(false)
                          void copySessionIdText(sessionCopyPayload)
                        }}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink-800 hover:bg-paper-200/80"
                      >
                        <CopyIcon width={13} height={13} aria-hidden="true" />
                        <span>{tr('sessions.copySessionId')}</span>
                      </button>
                    )}
                    {(totalGens >= 2 || isHistoricalView) && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={toggleMoreGenerations}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink-800 hover:bg-paper-200/80"
                        >
                          <Glyph name="history" size={13} />
                          <span className="flex-1">{isEnLocale ? 'Generations' : '会话代级'}</span>
                          <span className="font-mono text-[11px] text-ink-500">{`G${currentGen} / G${totalGens}`}</span>
                        </button>
                        {moreGenExpanded && (
                          <div className="ml-3 flex flex-col gap-0.5 border-l border-paper-300/80 pl-2">
                            {moreGenList.map((g) => (
                              <button
                                key={g.save_id}
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setMoreOpen(false)
                                  selectSessionGeneration(c.key, g.is_latest ? undefined : g.save_id)
                                }}
                                className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11px] hover:bg-paper-200/80"
                              >
                                <span className="shrink-0 font-mono text-[10px] text-ink-500">G{g.generation}</span>
                                <span className="min-w-0 flex-1 truncate">{g.title}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    <div className="my-1 h-px bg-paper-300/70" />
                    {headerRoleLabel && (
                      <div className="flex items-center justify-between gap-2 px-2 py-1 text-[11px] text-ink-500">
                        <span>{isEnLocale ? 'Role' : '角色'}</span>
                        <span className="truncate font-mono text-ink-800">{headerRoleLabel}</span>
                      </div>
                    )}
                    {worktreeBadge && (
                      <div className="flex items-center justify-between gap-2 px-2 py-1 text-[11px] text-ink-500">
                        <span>{isEnLocale ? 'Branch' : '分支'}</span>
                        <span className="truncate font-mono text-ink-800">{worktreeBadge.label}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 px-2 py-1 text-[11px] text-ink-500">
                      <span>{isEnLocale ? 'Status' : '状态'}</span>
                      <span className="truncate font-mono text-ink-800">{effectiveStateLabel}</span>
                    </div>
                  </div>
                </AnchoredPopover>
                {!sideHeader.narrow && (
                  <HoverCard
                    content={
                      <HoverCardContent
                        title={sideHeader.mode === 'overlay' ? tr('sessions.dockRight') : tr('sessions.overlay')}
                        icon={<Glyph name={sideHeader.mode === 'overlay' ? 'panel-right-dock' : 'pip-float'} size={12} />}
                      />
                    }
                  >
                    <button
                      type="button"
                      data-side-mode-toggle=""
                      className="zn-merged-btn"
                      aria-label={sideHeader.mode === 'overlay' ? tr('sessions.dockRight') : tr('sessions.overlay')}
                      onClick={sideHeader.onToggleMode}
                    >
                      <Glyph name={sideHeader.mode === 'overlay' ? 'panel-right-dock' : 'pip-float'} size={14} />
                    </button>
                  </HoverCard>
                )}
                <HoverCard content={<HoverCardContent title={tr('sessions.moveToMainEditor')} icon={<Glyph name="move-to-main" size={12} />} />}>
                  <button
                    type="button"
                    data-side-move-main=""
                    className="zn-merged-btn"
                    aria-label={tr('sessions.moveToMainEditor')}
                    onClick={sideHeader.onMoveMain}
                  >
                    <Glyph name="move-to-main" size={14} />
                  </button>
                </HoverCard>
                <HoverCard content={<HoverCardContent title={tr('sessions.collapse')} icon={<Glyph name="panel-right-collapse" size={12} />} />}>
                  <button
                    type="button"
                    data-side-collapse=""
                    className="zn-merged-btn"
                    aria-label={tr('sessions.collapse')}
                    onClick={sideHeader.onCollapse}
                  >
                    <Glyph name="panel-right-collapse" size={14} />
                  </button>
                </HoverCard>
                <span aria-hidden="true" className="zn-merged-sep" />
                <HoverCard
                  content={
                    <HoverCardContent
                      title={isEnLocale ? 'Close current session' : '关闭当前会话'}
                      icon={<Glyph name="close" size={12} />}
                    />
                  }
                >
                  <button
                    type="button"
                    data-chat-side-close=""
                    aria-label={isEnLocale ? 'Close current session' : '关闭当前会话'}
                    className="zn-merged-btn zn-merged-close"
                    onClick={sideHeader.onClose}
                  >
                    <CloseIcon width={14} height={14} aria-hidden="true" />
                  </button>
                </HoverCard>
              </div>
            </header>
          ) : (
            <header
              ref={header}
              className="zn-chat-header"
              onContextMenu={(e) => {
                e.preventDefault()
                setHeaderMenu({ x: e.clientX, y: e.clientY })
              }}
            >
              <div className="zn-chat-header-main">
                <SessionIcon sessionKey={c.key} fallback={displaySession} />
                <SessionTitle channel={c} session={displaySession} readonly={isHistoricalView} />
                <GenerationHeaderMenu
                  endpoint={c.url}
                  leafSaveId={v.session?.leaf_save_id}
                  currentGeneration={currentGen}
                  totalGenerations={totalGens}
                  viewingSaveId={viewingGenSaveId}
                  onSelect={(saveId) => selectSessionGeneration(c.key, saveId)}
                />
                {headerRoleLabel && <span className="zn-chat-chip" data-header-role>{headerRoleLabel}</span>}
                <WorktreeBadge badge={worktreeBadge} />
                {displaySession && <SourceBadge session={displaySession} header />}
                <span className="zn-chat-status-pill" data-tone={effectiveState} role="status">
                  <span className="zn-chat-status-dot" aria-hidden="true" />
                  <span>{effectiveStateLabel}</span>
                </span>
                <HoverCard
                  content={
                    <HoverCardContent
                      title={copiedLink ? (isEnLocale ? 'Copied' : '已复制') : (isEnLocale ? 'Copy deep link' : '复制会话深链')}
                      icon={
                        copiedLink ? (
                          <CheckIcon width={12} height={12} aria-hidden="true" />
                        ) : (
                          <Glyph name="link" size={12} />
                        )
                      }
                      rows={[['URI', sessionDeepLink]]}
                    />
                  }
                >
                  <button
                    type="button"
                    data-copy-session-link=""
                    className="zn-chat-header-btn zn-chat-header-icon-btn"
                    aria-label={isEnLocale ? 'Copy deep link' : '复制会话深链'}
                    onClick={handleCopySessionLink}
                  >
                    {copiedLink ? (
                      <CheckIcon width={13} height={13} aria-hidden="true" />
                    ) : (
                      <Glyph name="link" size={13} />
                    )}
                  </button>
                </HoverCard>
                {sessionCopyPayload && (
                  <HoverCard
                    content={
                      <HoverCardContent
                        title={copiedId ? (isEnLocale ? 'Copied' : '已复制') : tr('sessions.copySessionId')}
                        icon={
                          copiedId ? (
                            <CheckIcon width={12} height={12} aria-hidden="true" />
                          ) : (
                            <CopyIcon width={12} height={12} aria-hidden="true" />
                          )
                        }
                        rows={[[isEnLocale ? 'ID' : '标识', sessionCopyPayload]]}
                      />
                    }
                  >
                    <button
                      type="button"
                      data-copy-session-id=""
                      className="zn-chat-header-btn zn-chat-header-icon-btn"
                      aria-label={tr('sessions.copySessionId')}
                      onClick={handleCopySessionId}
                    >
                      {copiedId ? (
                        <CheckIcon width={13} height={13} aria-hidden="true" />
                      ) : (
                        <CopyIcon width={13} height={13} aria-hidden="true" />
                      )}
                    </button>
                  </HoverCard>
                )}
              </div>
              <div className="zn-chat-header-controls">
                <HoverCard
                  content={
                    <HoverCardContent
                      title={v.refreshing ? tr('sessions.refreshing') : tr('nav.refresh')}
                      icon={<Glyph name="refresh" size={12} />}
                      rows={[[tr('sessions.syncSessionStatus'), 'c.refresh()']]}
                    />
                  }
                >
                  <button
                    type="button"
                    className="zn-chat-header-btn zn-chat-header-icon-btn disabled:opacity-60"
                    aria-label={tr('sessions.refreshSessionStatus')}
                    aria-busy={v.refreshing}
                    disabled={v.refreshing || v.sending}
                    onClick={() => void c.refresh()}
                  >
                    <span aria-hidden="true" className={v.refreshing ? 'motion-safe:animate-spin' : undefined}>
                      <Glyph name="refresh" size={14} />
                    </span>
                  </button>
                </HoverCard>
                {hasTree && (
                  <HoverCard
                    content={
                      <HoverCardContent
                        title={meeting ? tr('sessions.members') : tr('sessions.childSessions')}
                        icon={<Glyph name="users" size={12} />}
                      />
                    }
                  >
                    <button
                      type="button"
                      className={`zn-chat-header-btn zn-chat-header-icon-btn ${roster ? 'border-accent/45 text-accent' : ''}`}
                      aria-label={meeting ? tr('sessions.members') : tr('sessions.childSessions')}
                      aria-expanded={roster}
                      onClick={() => toggleRoster(c.key)}
                    >
                      <Glyph name="users" size={14} />
                    </button>
                  </HoverCard>
                )}
                {!side && (
                  <>
                    <HoverCard content={<HoverCardContent title={tr('sessions.dockRight')} icon={<Glyph name="panel-right-dock" size={12} />} />}>
                      <button
                        type="button"
                        className="zn-chat-header-btn zn-chat-header-icon-btn"
                        aria-label={tr('sessions.dockRight')}
                        onClick={() => void moveSide(c.key, 'dock')}
                      >
                        <Glyph name="panel-right-dock" size={14} />
                      </button>
                    </HoverCard>
                    <HoverCard content={<HoverCardContent title={tr('sessions.overlay')} icon={<Glyph name="pip-float" size={12} />} />}>
                      <button
                        type="button"
                        className="zn-chat-header-btn zn-chat-header-icon-btn"
                        aria-label={tr('sessions.overlay')}
                        onClick={() => void moveSide(c.key, 'overlay')}
                      >
                        <Glyph name="pip-float" size={14} />
                      </button>
                    </HoverCard>
                  </>
                )}
                <HoverCard
                  content={
                    <HoverCardContent
                      title={tr('sessions.chatWidth0SwitchTo1', { 0: widthInfo.label, 1: nextWidthLabel })}
                      icon={<Glyph name="width-cycle" size={12} />}
                    />
                  }
                >
                  <button
                    type="button"
                    className="zn-chat-header-btn"
                    onClick={chatPrefs.cycleWidthPreset}
                    aria-label={tr('sessions.chatWidth0SwitchTo12', { 0: widthInfo.label, 1: nextWidthLabel })}
                  >
                    <Glyph name="width-cycle" size={13} />
                    <span>{widthInfo.label}</span>
                  </button>
                </HoverCard>
                <HoverCard content={<HoverCardContent title={tr('sessions.chatAppearance')} icon={<Glyph name="sliders" size={12} />} />}>
                  <button
                    type="button"
                    className="zn-chat-header-btn zn-chat-header-icon-btn"
                    onClick={openChatStyleSettings}
                    aria-label={tr('sessions.chatAppearance')}
                  >
                    <Glyph name="sliders" size={14} />
                  </button>
                </HoverCard>
              </div>
            </header>
          )}
          <div className="relative flex min-h-0 flex-1">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {problem && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-3 border-b border-paper-300 p-2 text-xs"
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5 break-all">
                    <Glyph name={v.network === 'disconnected' ? 'wifi-off' : 'alert-circle'} size={13} />
                    <span>{problem}</span>
                  </span>
                  {v.network === 'disconnected' && (
                    <button
                      type="button"
                      className="zn-chat-header-btn shrink-0 text-accent"
                      disabled={v.refreshing}
                      onClick={() => void c.refresh()}
                    >
                      <Glyph name="refresh" size={12} />
                      <span>{tr('sessions.reconnect')}</span>
                    </button>
                  )}
                </div>
              )}
              <div className="relative min-h-0 flex-1">
                {/* The absolute transcript also positions the Vim cursor. A relative utility here defeats inset sizing. */}
                <div ref={scrollRef} className="zn-chat-transcript session-messages overscroll-contain" tabIndex={vimMode ? 0 : undefined}>
                  <div ref={contentRef} className="zn-chat-width py-3">
                    {(isHistoricalView ? !!snapData?.has_more && snapData.oldest_cycle != null : v.before != null) && (
                      <button
                        className="w-full p-2 text-xs text-accent"
                        disabled={loading}
                        onClick={() => void older()}
                      >
                        {tr('sessions.loadEarlierMessages')}
                      </button>
                    )}
                    {!displayMessages.length && !connecting && (isHistoricalView || !isLiveRunning) && (
                      <p className="my-10 text-center text-sm text-ink-500">{tr('sessions.noMessages')}</p>
                    )}
                    <ThreadPrimitive.Messages components={parts} />
                    {!isHistoricalView &&
                      (transcript.running ||
                        transcript.children.some((ch) => activeChild(ch.status)) ||
                        activeSeatNodes.length > 0) && (
                        <RunningActivity
                          channel={c}
                          tools={transcript.tools}
                          children={transcript.children}
                          stream={transcript.stream}
                          activeNodes={activeSeatNodes}
                          onOpenNode={hasTree ? openNodePreview : undefined}
                        />
                      )}
                    {!isHistoricalView && v.preview && (
                      <section className="zn-session-card">
                        <button onClick={() => c.state.setState({ preview: undefined })}>{tr('sessions.closePreview')}</button>
                        <Media channel={c} asset={v.preview} />
                      </section>
                    )}
                    {!isHistoricalView && v.ask && canAnswerAsk(v) && (
                      <AskCard key={v.ask.requestId} ask={v.ask} channel={c} />
                    )}
                    {!isHistoricalView && v.form && <ClientForm args={v.form.args} channel={c} />}
                  </div>
                </div>
                {!isAtBottom && (
                  <button
                    className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-paper-300 bg-paper-50 px-3 py-1 text-xs shadow-sm"
                    onClick={c.scrollToBottom}
                  >
                    {tr('sessions.jumpToBottom')}
                  </button>
                )}
              </div>
              {reason && (
                <div
                  className="zn-chat-width flex flex-wrap items-center justify-between gap-2 p-2 text-xs text-ink-500"
                  role="status"
                >
                  <span>{reason}</span>
                  {checkoutUnavailable && !meeting && !v.session?.archived && primaryCheckout && (
                    <button
                      type="button"
                      className="zn-chat-header-btn text-accent disabled:opacity-60"
                      disabled={forkingToPrimary}
                      onClick={() => void forkToPrimary()}
                    >
                      <Glyph name="git-fork" size={12} />
                      <span>{forkingToPrimary ? '分叉中…' : '分叉到主工作树继续'}</span>
                    </button>
                  )}
                </div>
              )}
              {!isHistoricalView && <CallerBanner channel={c} onFocusVerdict={focusPendingVerdict} />}
              {showReadOnlyStrip && (
                <div
                  data-composer-readonly=""
                  role="status"
                  className="zn-chat-width flex flex-wrap items-center justify-between gap-2 pb-2 text-xs text-ink-500"
                >
                  <span>
                    {v.session?.waiting_for === 'child_meeting'
                      ? '正在等待子会议结论，当前不可发送消息'
                      : tr('sessions.readOnly')}
                  </span>
                  {isWaitingChildMeeting(v) && <StopControls channel={c} />}
                </div>
              )}
              {hasComposer && <ComposerDock channel={c} handle={composer} vimMode={vimMode} />}
            </div>
            {roster && (
              <SessionTree
                meeting={meeting}
                channel={c}
                seats={displaySeats}
                treeOverride={isHistoricalView ? displayTree : undefined}
                drawer={drawer}
                writable={!isHistoricalView && canSend(v) && v.network === 'online'}
                insert={(mention) => composer.current?.insert(mention)}
                previewNodeId={previewNodeId ?? undefined}
                onSelectPreview={(id) => setPreviewNodeId(id ?? null)}
              />
            )}
          </div>
          {isHistoricalView && viewingGenSaveId && (
            snapData ? (
              <HistoricalGenerationBar
                generation={currentGen}
                totalGenerations={totalGens}
                saveIdChain={snapData.save_id_chain}
                currentSaveId={viewingGenSaveId}
                latestGeneration={liveGen > totalGens ? liveGen : totalGens}
                onSelect={(saveId) => selectSessionGeneration(c.key, saveId)}
              />
            ) : (
              <div role="status" className="flex w-full shrink-0 items-center justify-between gap-2 border-t border-paper-300/70 p-2 text-xs text-ink-500">
                <span className="inline-flex items-center gap-1.5">
                  <Glyph name="history" size={13} />
                  <span>{genSnap?.loading ? (getLocale() === 'en-US' ? 'Loading historical generation…' : '正在加载历史代级…') : ''}</span>
                </span>
                <button
                  type="button"
                  className="zn-chat-header-btn"
                  onClick={() => selectSessionGeneration(c.key, undefined)}
                >
                  <Glyph name="arrow-right" size={12} />
                  <span>{getLocale() === 'en-US' ? 'Return to latest' : '返回最新代'}</span>
                </button>
              </div>
            )
          )}
          <SessionFooter
            sessionKey={c.key}
            info={displayInfo}
            meeting={meeting}
            role={footerRoleId}
            roleIcon={footerRoleIcon}
            meetingType={footerMeetingType}
            meetingIcon={footerMeetingIcon}
            report={c.report}
            onInspectRoster={hasTree ? () => { if (!roster) toggleRoster(c.key) } : undefined}
            onInspectQueue={hasComposer ? () => window.dispatchEvent(new CustomEvent('zen:inspect-queue', { detail: { sessionKey: c.key } })) : undefined}
            mode={vimMode ? statusMode + (!isHistoricalView && isLiveRunning && statusMode.startsWith(tr('sessions.composer'))
              ? delivery === 'interrupt' ? (" "+tr('sessions.interrupt')+"") : (" "+tr('sessions.queue2')+"")
              : '') : undefined}
          />
          {headerMenu && (
            <ContextMenu
              x={headerMenu.x}
              y={headerMenu.y}
              items={[
                {
                  label: isEnLocale ? 'Copy deep link' : '复制会话深链',
                  onSelect: handleCopySessionLink,
                },
                sessionIdMenuItem(sessionCopyPayload),
              ]}
              onClose={() => setHeaderMenu(undefined)}
            />
          )}
          {v.concurrentSend && <ConcurrentSendDialog {...v.concurrentSend} />}
          {codePreview && (
            <CodeFileDrawer
              channel={c}
              target={codePreview}
              projectId={v.session?.project_id}
              checkout={projectRoot}
              onClose={() => setCodePreview(null)}
            />
          )}
          {mediaPreview &&
            (() => {
              const url = chatMediaUrl(c, mediaPreview.path, mediaPreview.timestamp)
              const kind = mediaKindFromAsset(mediaPreview)
              const mediaTabPath = resolveChatFileTabTarget(mediaPreview.path, {
                projectId: v.session?.project_id,
                checkout: projectRoot,
                projectAdminReady,
                mediaKind: kind ?? 'download',
              })
              return (
                <MediaViewerModal
                  title={mediaPreview.name}
                  subtitle={mediaPreview.path !== mediaPreview.name ? mediaPreview.path : undefined}
                  downloadUrl={url}
                  downloadName={mediaPreview.name}
                  headerActions={
                    mediaTabPath ? (
                      <button
                        type="button"
                        className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 hover:bg-paper-200"
                        onClick={() => {
                          void openChatFileInTab(c.key, mediaTabPath).catch(c.report)
                          setMediaPreview(null)
                        }}
                      >
                        {getLocale() === 'en-US' ? 'Open in Tab' : '在 Tab 中打开'}
                      </button>
                    ) : undefined
                  }
                  onClose={() => setMediaPreview(null)}
                >
                  {kind ? (
                    <UnifiedMediaView
                      kind={kind}
                      path={mediaPreview.path}
                      name={mediaPreview.name}
                      url={url}
                      page={mediaPreview.page ?? 1}
                      features={{
                        allowDownload: false,
                        allowFullscreen: false,
                        showToolbar: kind !== 'video',
                      }}
                    />
                  ) : (
                    <div className="p-4">
                      <Media channel={c} asset={mediaPreview} />
                    </div>
                  )}
                </MediaViewerModal>
              )
            })()}
        </ThreadPrimitive.Root>
      </AssistantRuntimeProvider></ChatVim.Provider>
    </ChatContext.Provider>
  )
}
export default function SessionTab({ sessionKey }: { sessionKey: string; paneId: string }) {
  const { base } = useSupervisor()
  const [channel, set] = useState<SessionChannel>()
  useEffect(() => set(acquire(sessionKey, base)), [sessionKey, base])
  return channel?.key === sessionKey ? <Conversation key={sessionKey} channel={channel} /> : null
}
