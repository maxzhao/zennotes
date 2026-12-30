import { getLocale, t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useProjectAdminServiceReady } from '../../lib/project-files'
import { ReadonlySource, ReadonlyVimSurface } from './ReadonlyVimSurface'
import { ChatVim } from './chat-vim'
import { SessionTree, treeNodes, useTreePanel } from './SessionTree'
import { Generation, RoleIcon, SessionIcon, WorktreeBadge } from './SessionIndicator'
import { ProjectBackground } from './ProjectBackground'
import { moveSide, useChatLayout, toggleRoster } from './layout'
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
import type { SettledMessage, WebAsset } from '@zennotes/bridge-contract/web-chat'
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
import { askKey, lookupRoleDisplayName, useRoleCatalog } from './summary'
import { useSupervisor } from '../supervisor/feed'
import { ContextMenu } from '../ContextMenu'
import { CopyIcon } from '../icons'
import { Glyph } from '../supervisor/Glyph'
import { copySessionIdText, resolveSessionCopyPayload, sessionIdMenuItem } from './session-id'
import { trackChatScroll } from './chat-scroll'
import { confirmApp } from '../../lib/confirm-requests'
import { acquire, activeNode, canAnswerAsk, canSend, isMeeting, type SessionChannel, type TimelineMessage } from './channel'
import type { ComposerHandle } from './Composer'
import { AskCard, ClientForm } from './Interaction'
import { ComposerDock } from './ComposerDock'
import { SessionFooter } from './SessionFooter'
import { useStore as useAppStore } from '../../store'
import { requestSettingsTarget } from '../../lib/settings-navigation'
import { activeChild } from '@shared/session-activity'
import { RunningActivity, TraceAction, SessionTitle, ChildCards } from './TurnActivity'
import { MediaViewerModal, UnifiedMediaView } from '../media'
import { chatMediaUrl, Diff, Media, mediaKindFromAsset, RichText, type SelectItem } from './RichContent'
import { extractReplySuggestions } from './suggestions'
import { assetFromPath } from './actions'
import { CHAT_WIDTH_PRESETS, chatDisplayRootProps, useChatDisplayPrefs } from './chat-display-prefs'
import { CodeFileDrawer, type CodeFilePreviewTarget } from './CodeFileDrawer'
import { openChatFileInTab, resolveChatFileTabTarget, type ChatLinkAction } from './file-links'
import { roleTag } from '../Meetings'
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
  } = useContext(ChatContext)!
  const id = useAuiState((s) => s.message.id)
  const msg = byId.get(id)
  const writable = useStore(c.state, (s) => canSend(s) && s.network === 'online' && !s.running)
  const canReplySuggestions = useStore(c.state, (s) => canSend(s) && s.network === 'online' && !s.running && !s.ask)
  const preparing = useStore(c.state, (s) => s.sending && s.preparing)
  const [rawView, setRawView] = useState(false)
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
  const composer = useRef<ComposerHandle>()
  const side = useChatLayout((s) => s.sides[c.key])
  const meeting = isMeeting(c.key, v)
  const allTreeNodes = treeNodes(v.seats, v.tree)
  const hasTree = meeting || allTreeNodes.length > 0
  const { header, open: roster, drawer } = useTreePanel(c.key, hasTree)
  const [previewNodeId, setPreviewNodeId] = useState<string>()
  const openNodePreview = useCallback(
    (nodeId: string) => {
      if (!roster) toggleRoster(c.key)
      setPreviewNodeId(nodeId)
    },
    [c.key, roster],
  )
  const activeSeatNodes = meeting
    ? allTreeNodes
        .filter((n) => n.kind !== 'departed' && activeNode(n))
        .sort((a, b) => Number(b.kind === 'manager') - Number(a.kind === 'manager'))
    : []
  const vimMode = useAppStore(s => s.vimMode)
  const [mode, setMode] = useState(tr('sessions.composerNORMAL'))
  const [delivery, setDelivery] = useState('queue')
  const [frozen, freeze] = useState<typeof v>()
  const transcript = frozen ?? v
  const reader = useRef<ReadonlyVimSurface>()
  const runtime = useExternalStoreRuntime({
    messages: transcript.messages,
    convertMessage,
    isRunning: v.running,
    onNew: async (m) => {
      const text = m.content.map((p) => (p.type === 'text' ? p.text : '')).join('')
      await c.submit(text, [], v.running ? 'queue' : 'send')
    },
    onCancel: async () => {
      await c.cancel()
    },
  })
  const select = useCallback<SelectItem>(
    (quote, send) => {
      const s = c.state.getState()
      if (!send) {
        composer.current?.insert(quote + '\n')
        return
      }
      if (s.ask) {
        if (canAnswerAsk(s)) void c.answer(s.ask, quote)
      } else void c.submit(quote, [], s.running ? 'queue' : 'send')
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
  const [codePreview, setCodePreview] = useState<CodeFilePreviewTarget | null>(null)
  const [mediaPreview, setMediaPreview] = useState<WebAsset | null>(null)
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number }>()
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
  const managerTreeNode = meeting ? v.tree.find((n) => n.kind === 'manager') : undefined
  const managerSeat = meeting ? v.seats.find((s) => s.seatKind === 'manager') : undefined
  const managerRoleId = (managerTreeNode?.role || managerSeat?.role || normalizedRoleId).trim().replace(/^@/, '')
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
      byId: new Map(transcript.messages.map((m) => [String(m.id), m])),
      lastAssistantId,
      agentRole,
      showRoleHeaders: chatPrefs.showRoleHeaders,
      showTurnNumbers: chatPrefs.showTurnNumbers,
    }),
    [
      c,
      select,
      fillComposer,
      onOpenFileLink,
      projectRoot,
      transcript.messages,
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
      await c.earlier()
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
  const hasComposer =
    v.session && !v.session.locked_by_local_nvim && !v.session.archived && !checkoutUnavailable
  const statusMode = !hasComposer && mode.startsWith(tr('sessions.composer')) ? tr('sessions.messagesNORMALReadOnly') : mode
  const connecting = v.network === 'loading' || v.network === 'connecting'
  const reason = v.session && readOnlyReason(v.session)
  const state = v.ask ? 'waiting_ask' : v.running ? 'running' : (v.session?.execution_state ?? 'idle')
  const problem = v.problem || (!v.sending && state === 'failed' && v.session?.last_error)
  const sessionCopyPayload = resolveSessionCopyPayload(c.key, {
    saveId: v.info.saveId,
    leafSaveId: v.session?.leaf_save_id,
  })
  const openChatStyleSettings = () => {
    requestSettingsTarget('chat')
    useAppStore.getState().setSettingsOpen(true)
  }
  return (
    <ChatContext.Provider value={value}>
      <ChatVim.Provider value={chat}><AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root className="zn-chat" data-session={c.key} {...rootDisplayProps}>
          {project && <ProjectBackground project={project} />}
          <header
            ref={header}
            className="zn-chat-header"
            onContextMenu={(e) => {
              e.preventDefault()
              setHeaderMenu({ x: e.clientX, y: e.clientY })
            }}
          >
            <div className="zn-chat-header-main">
              <SessionIcon sessionKey={c.key} fallback={v.session} />
              <SessionTitle channel={c} session={v.session} />
              <Generation sessionKey={c.key} header />
              {headerRoleLabel && <span className="zn-chat-chip" data-header-role>{headerRoleLabel}</span>}
              <WorktreeBadge badge={worktreeBadge} />
              <span className="zn-chat-status-pill" data-tone={state} role="status">
                <span className="zn-chat-status-dot" aria-hidden="true" />
                <span>{executionLabels[state]}</span>
              </span>
              {sessionCopyPayload && (
                <button
                  type="button"
                  className="zn-chat-header-btn zn-chat-header-icon-btn zn-hover-copy-btn"
                  title={`${tr('sessions.copySessionId')}: ${sessionCopyPayload}`}
                  aria-label={tr('sessions.copySessionId')}
                  onClick={() => void copySessionIdText(sessionCopyPayload)}
                >
                  <CopyIcon width={13} height={13} aria-hidden="true" />
                </button>
              )}
            </div>
            <div className="zn-chat-header-controls">
              <button
                type="button"
                className="zn-chat-header-btn disabled:opacity-60"
                title={tr('sessions.syncSessionStatus')}
                aria-label={tr('sessions.refreshSessionStatus')}
                aria-busy={v.refreshing}
                disabled={v.refreshing || v.sending}
                onClick={() => void c.refresh()}
              >
                <span aria-hidden="true" className={v.refreshing ? 'motion-safe:animate-spin' : undefined}>
                  <Glyph name="refresh" size={14} />
                </span>
                {v.refreshing ? tr('sessions.refreshing') : tr('nav.refresh')}
              </button>
              {hasTree && (
                <button
                  type="button"
                  className="zn-chat-header-btn"
                  aria-expanded={roster}
                  onClick={() => toggleRoster(c.key)}
                >
                  {meeting ? tr('sessions.members') : tr('sessions.childSessions')}
                </button>
              )}
              {!side && (
                <>
                  <button
                    type="button"
                    className="zn-chat-header-btn"
                    onClick={() => void moveSide(c.key, 'dock')}
                  >
                    {tr('sessions.dockRight')}
                  </button>
                  <button
                    type="button"
                    className="zn-chat-header-btn"
                    onClick={() => void moveSide(c.key, 'overlay')}
                  >
                    {tr('sessions.overlay')}
                  </button>
                </>
              )}
              <button
                type="button"
                className="zn-chat-header-btn"
                onClick={chatPrefs.cycleWidthPreset}
                title={tr('sessions.chatWidth0SwitchTo1', {0: widthInfo.label, 1: nextWidthLabel})}
                aria-label={tr('sessions.chatWidth0SwitchTo12', {0: widthInfo.label, 1: nextWidthLabel})}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 5L2 8l3 3M11 5l3 3-3 3M2.5 8h11" />
                </svg>
                <span>{widthInfo.label}</span>
              </button>
              <button
                type="button"
                className="zn-chat-header-btn zn-chat-header-icon-btn"
                onClick={openChatStyleSettings}
                title={tr('sessions.chatAppearance')}
                aria-label={tr('sessions.chatAppearance')}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6" />
                  <circle cx="10" cy="4.5" r="1.5" />
                  <circle cx="6" cy="11.5" r="1.5" />
                </svg>
              </button>
            </div>
          </header>
          <div className="relative flex min-h-0 flex-1">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {problem && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-3 border-b border-paper-300 p-2 text-xs"
                >
                  <span className="break-all">{problem}</span>
                  {v.network === 'disconnected' && (
                    <button className="shrink-0 text-accent" disabled={v.refreshing} onClick={() => void c.refresh()}>
                      {tr('sessions.reconnect')}
                    </button>
                  )}
                </div>
              )}
              <div className="relative min-h-0 flex-1">
                {/* The absolute transcript also positions the Vim cursor. A relative utility here defeats inset sizing. */}
                <div ref={scrollRef} className="zn-chat-transcript session-messages overscroll-contain" tabIndex={vimMode ? 0 : undefined}>
                  <div ref={contentRef} className="zn-chat-width py-3">
                    {v.before != null && (
                      <button
                        className="w-full p-2 text-xs text-accent"
                        disabled={loading}
                        onClick={() => void older()}
                      >
                        {tr('sessions.loadEarlierMessages')}
                      </button>
                    )}
                    {!v.messages.length && !connecting && !v.running && (
                      <p className="my-10 text-center text-sm text-ink-500">{tr('sessions.noMessages')}</p>
                    )}
                    <ThreadPrimitive.Messages components={parts} />
                    {(transcript.running ||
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
                    {v.preview && (
                      <section className="zn-session-card">
                        <button onClick={() => c.state.setState({ preview: undefined })}>{tr('sessions.closePreview')}</button>
                        <Media channel={c} asset={v.preview} />
                      </section>
                    )}
                    {v.ask && canAnswerAsk(v) && (
                      <AskCard key={v.ask.requestId} ask={v.ask} channel={c} />
                    )}
                    {v.form && <ClientForm args={v.form.args} channel={c} />}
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
                      {forkingToPrimary ? '分叉中…' : '分叉到主工作树继续'}
                    </button>
                  )}
                </div>
              )}
              {hasComposer && <ComposerDock channel={c} handle={composer} vimMode={vimMode} />}
              <SessionFooter
                info={v.info}
                meeting={meeting}
                report={c.report}
                mode={vimMode ? statusMode + (v.running && statusMode.startsWith(tr('sessions.composer'))
                  ? delivery === 'interrupt' ? (" "+tr('sessions.interrupt')+"") : (" "+tr('sessions.queue2')+"")
                  : '') : undefined}
              />
            </div>
            {roster && (
              <SessionTree
                meeting={meeting}
                channel={c}
                seats={v.seats}
                drawer={drawer}
                writable={canSend(v) && v.network === 'online'}
                insert={(mention) => composer.current?.insert(mention)}
                previewNodeId={previewNodeId}
                onSelectPreview={setPreviewNodeId}
              />
            )}
          </div>
          {headerMenu && (
            <ContextMenu
              x={headerMenu.x}
              y={headerMenu.y}
              items={[sessionIdMenuItem(sessionCopyPayload)]}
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
