import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import type {
  ChildPreviewFrame,
  ChildPreviewPayload,
  LiveToolNode,
  PreviewToolItem,
  SessionBackendInfo,
  SessionTreeNode,
} from '@zennotes/bridge-contract/web-chat'
import { ContextMenu } from '../ContextMenu'
import { CopyIcon } from '../icons'
import { Glyph } from '../supervisor/Glyph'
import { HoverCard, HoverCardContent } from '../ui/HoverCard'
import { request, enc } from '../supervisor/feed'
import { activeNode, type SessionChannel } from './channel'
import { Generation, RoleIcon } from './SessionIndicator'
import { closeStream, RichText } from './RichContent'
import { useChatLayout } from './layout'
import { stripSuggestionsTail } from './suggestions'
import { copySessionIdText, resolveChildCopyPayload, sessionIdMenuItem } from './session-id'
import { lookupRoleDisplayName, useRoleCatalog } from './summary'

interface PreviewMessage {
  id?: string
  role: 'user' | 'assistant'
  content: string
  cycle?: number
  tools?: PreviewToolItem[]
}

interface Preview {
  messages: PreviewMessage[]
  tools: PreviewToolItem[]
  liveTools: PreviewToolItem[]
  stream: string
  title?: string
  backend?: SessionBackendInfo
  status?: string
  contextPercent?: number | null
  generation?: number
  leafChildSaveId?: string
  error?: string
}

type RawPreviewMessage = {
  id?: string
  role: string
  content: string
  kind?: string
  cycle?: number
  tools?: PreviewToolItem[]
}

const empty: Preview = { messages: [], tools: [], liveTools: [], stream: '' }
const isPrivateKeyOrName = (name: string) => /reasoning|thinking/i.test(name)
const TOOL_ICON_RE = /^(⚡|❌|⊘|🔗|📨|✅)\s*/

function sanitizePreviewTools(tools: PreviewToolItem[] | undefined): PreviewToolItem[] {
  if (!Array.isArray(tools)) return []
  const out: PreviewToolItem[] = []
  for (const tool of tools) {
    if (!tool || typeof tool.name !== 'string' || !tool.name || isPrivateKeyOrName(tool.name)) continue
    const summary = typeof tool.summary === 'string' ? tool.summary.trim() : ''
    out.push({
      ...(typeof tool.callId === 'string' && tool.callId ? { callId: tool.callId } : {}),
      name: tool.name,
      summary: summary || tool.name,
      ...(typeof tool.status === 'string' && tool.status ? { status: tool.status } : {}),
    })
  }
  return out
}

function sanitizeLiveTool(tool: LiveToolNode): PreviewToolItem | undefined {
  if (!tool?.name || isPrivateKeyOrName(tool.name)) return undefined
  const rawSummary = typeof tool.summary === 'string' ? tool.summary.trim() : ''
  const viewSummary = typeof tool.view?.summary === 'string' ? tool.view.summary.trim() : ''
  const summary = rawSummary || viewSummary || tool.name
  return {
    callId: tool.callId || tool.name,
    name: tool.name,
    summary,
    status: tool.status || 'running',
  }
}

function flattenLiveTools(tools: LiveToolNode[]): PreviewToolItem[] {
  const out: PreviewToolItem[] = []
  for (const tool of tools) {
    if (!tool || (tool.name && isPrivateKeyOrName(tool.name))) continue
    if (tool.members?.length) {
      const nested = flattenLiveTools(tool.members)
      if (nested.length) {
        out.push(...nested)
        continue
      }
    }
    const sanitized = sanitizeLiveTool(tool)
    if (sanitized) out.push(sanitized)
  }
  return out
}

function upsertLiveTool(existing: PreviewToolItem[], tool: LiveToolNode): PreviewToolItem[] {
  const incoming = flattenLiveTools([tool])
  if (!incoming.length) return existing
  let next = existing
  for (const item of incoming) {
    const index = next.findIndex((t) => (t.callId || t.name) === (item.callId || item.name))
    if (index === -1) {
      next = next === existing ? [...existing, item] : [...next, item]
    } else {
      if (next === existing) next = [...existing]
      next[index] = item
    }
  }
  return next
}

function formatPreviewTool(tool: PreviewToolItem): { icon: string; text: string; label: string } {
  const raw = (tool.summary || tool.name || '').trim()
  const match = TOOL_ICON_RE.exec(raw)
  if (match) {
    const icon = match[1]
    const text = raw.slice(match[0].length).trim() || tool.name
    return { icon, text, label: `${icon} ${text}` }
  }
  const status = (tool.status || '').toLowerCase()
  const icon = status === 'error' || status === 'failed' ? '❌' : status === 'cancelled' ? '⊘' : '⚡'
  const text = raw || tool.name
  return { icon, text, label: `${icon} ${text}` }
}

function PreviewToolList({ tools, live = false }: { tools: PreviewToolItem[]; live?: boolean }) {
  return (
    <div className="space-y-1" {...(live ? { role: 'status' } : {})}>
      {tools.map((tool, idx) => {
        const { icon, text, label } = formatPreviewTool(tool)
        return (
          <div
            key={tool.callId ? `${tool.callId}:${idx}` : `${tool.name}:${idx}`}
            data-preview-tool
            {...(live ? { 'data-live-tool': '' } : {})}
            className="flex min-w-0 items-center rounded border border-paper-300 bg-paper-100/70 px-2 py-0.5 text-xs text-ink-600"
            title={label}
          >
            <span className="min-w-0 flex-1 truncate">
              <span aria-hidden="true">{icon} </span>
              {text}
            </span>
          </div>
        )
      })}
    </div>
  )
}

const visibleMessages = (messages: RawPreviewMessage[] | undefined): PreviewMessage[] =>
  (Array.isArray(messages) ? messages : [])
    .filter(
      (m): m is RawPreviewMessage & { role: 'user' | 'assistant' } =>
        (m.role === 'user' || m.role === 'assistant') &&
        !isPrivateKeyOrName(m.kind || '') &&
        typeof m.content === 'string',
    )
    .map((m) => {
      const tools = m.role === 'assistant' ? sanitizePreviewTools(m.tools) : []
      return {
        ...(typeof m.id === 'string' && m.id ? { id: m.id } : {}),
        role: m.role,
        content: m.content,
        ...(typeof m.cycle === 'number' && Number.isFinite(m.cycle) ? { cycle: m.cycle } : {}),
        ...(tools.length ? { tools } : {}),
      }
    })

function project(prev: Preview, frame: ChildPreviewFrame): Preview {
  // Whitelist public fields; never retain raw tool args/results or reasoning/thinking payloads.
  const base = frame.type === 'child.preview.hydrated' ? empty : prev
  const stream = frame.activeStream
  const snapshot = typeof stream === 'string' ? stream : stream?.text
  const committed = frame.message || frame.messages
  let tail = base.stream
  if (frame.reset || stream === null) tail = ''
  else if (snapshot != null) tail = snapshot
  else if (committed) tail = ''
  else if (frame.streamTail != null) tail = frame.streamTail
  else if (frame.deltaKind === 'stream') tail += frame.delta ?? frame.text ?? ''
  let liveTools = base.liveTools
  if (frame.liveTools) {
    liveTools = flattenLiveTools(frame.liveTools)
  } else if (frame.tool) {
    liveTools = upsertLiveTool(base.liveTools, frame.tool)
  }
  return {
    messages: frame.messages
      ? visibleMessages(frame.messages as RawPreviewMessage[]).slice(-8)
      : frame.message
        ? [...base.messages, ...visibleMessages([frame.message as RawPreviewMessage])].slice(-8)
        : base.messages,
    tools: base.tools,
    liveTools,
    stream: tail.slice(-32768),
    title: frame.title ?? base.title,
    backend: frame.backend ? { ...base.backend, ...frame.backend } : base.backend,
    contextPercent: frame.contextPercent != null ? frame.contextPercent : base.contextPercent,
    generation: frame.handoffGeneration ?? base.generation,
    leafChildSaveId: frame.childSaveId ?? base.leafChildSaveId,
    status: frame.status ?? base.status,
  }
}

const statusTextMap: Record<string, () => string> = {
  running: () => tr('sessions.running'),
  started: () => tr('sessions.running'),
  thinking: () => tr('sessions.running'),
  running_tool: () => tr('sessions.running'),
  tool: () => tr('sessions.running'),
  tool_call: () => tr('sessions.running'),
  calling_tool: () => tr('sessions.running'),
  queued: () => tr('sessions.queued'),
  completed: () => tr('sessions.done'),
  done: () => tr('sessions.done'),
  failed: () => tr('sessions.failed2'),
  waiting_ask: () => tr('nav.awaitingApproval'),
  waiting_input: () => tr('sessions.awaitingUserInput'),
  cancelled: () => tr('sessions.cancelled'),
  idle: () => tr('sessions.idle'),
}

function previewStatusTone(status?: string) {
  if (!status) return 'idle'
  if (status === 'waiting_ask' || status === 'waiting_input') return 'waiting_ask'
  if (
    ['running', 'started', 'thinking', 'running_tool', 'tool', 'tool_call', 'calling_tool', 'queued'].includes(
      status,
    )
  ) {
    return 'running'
  }
  if (status === 'failed') return 'failed'
  if (status === 'cancelled') return 'cancelled'
  return 'idle'
}

export function ChildPreview({
  node,
  channel,
  drawer,
  close,
}: {
  node: SessionTreeNode
  channel: SessionChannel
  drawer: boolean
  close: () => void
}) {
  useLiveLocale()

  const online = useStore(channel.state, (s) => s.network === 'online')
  const live = online && !!(node.ephemeral || activeNode(node))
  const { nodeId, childSaveId } = node
  const rosterWidth = useChatLayout((s) => s.rosterWidth)
  const [data, set] = useState<Preview>(empty)
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number }>()
  const asideRef = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useLayoutEffect(() => {
    follow.current = true
  }, [channel, nodeId])
  useLayoutEffect(() => {
    const el = list.current
    if (el && follow.current && data !== empty) el.scrollTop = el.scrollHeight
  }, [data])
  const onClose = useRef(close)
  onClose.current = close
  useLayoutEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const fail = (e: Error) => {
      if (!signal.aborted) set({ ...empty, error: e.message })
    }
    async function load() {
      if (!childSaveId) {
        fail(Error(tr('sessions.noHistoryAvailable')))
        return
      }
      try {
        const preview = await request<ChildPreviewPayload>(
          `${channel.url}/children/${enc(childSaveId)}/preview?limit=8`,
          { signal },
        )
        if (signal.aborted) return
        set({
          ...empty,
          messages: visibleMessages(preview.messages),
          tools: sanitizePreviewTools(preview.tools),
          title: preview.title,
          backend: preview.backend,
          status: preview.status,
          contextPercent: preview.context_percent != null ? preview.context_percent : undefined,
          generation: preview.handoff_generation,
          leafChildSaveId: preview.leaf_child_save_id,
        })
      } catch (e) {
        fail(e as Error)
      }
    }
    set(empty)
    let stop: (() => void) | undefined
    if (live) {
      stop = channel.observeChild(
        node,
        (f) => {
          if (!signal.aborted) set((prev) => project(prev, f))
        },
        (error) => {
          if (error.message === 'host_sleeping_use_http_trace') void load()
          else fail(error)
        },
        () => onClose.current(),
      )
    } else void load()
    const escape = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !e.isComposing &&
        !(e.target instanceof Element && e.target.closest('.zn-composer,.session-messages,dialog,[aria-modal="true"],[data-ctx-menu]'))
      ) {
        e.stopPropagation()
        onClose.current()
      }
    }
    const outside = (e: Event) => {
      const target = e.target
      if (!(target instanceof Element) || !asideRef.current) return
      if (asideRef.current.contains(target)) return
      if (
        target.closest('[data-node-id], .zn-meeting-seat, [data-ctx-menu], dialog[open], [aria-modal="true"]')
      ) {
        return
      }
      onClose.current()
    }
    document.addEventListener('keydown', escape, true)
    document.addEventListener('pointerdown', outside, true)
    return () => {
      controller.abort()
      stop?.()
      document.removeEventListener('keydown', escape, true)
      document.removeEventListener('pointerdown', outside, true)
    }
  }, [channel, nodeId, childSaveId, live])
  const roleCatalog = useRoleCatalog()
  const normalizedRole = node.role.trim().replace(/^@/, '')
  const roleLabel =
    node.alias?.trim() ||
    node.displayName?.trim() ||
    lookupRoleDisplayName(roleCatalog, normalizedRole) ||
    normalizedRole ||
    node.role
  const taskTitle = (data.title || node.title || '').trim()
  const showTaskTitle = !!taskTitle && taskTitle !== roleLabel
  const backend = data.backend ?? node.backend
  const backendLabel = [backend?.displayName || backend?.service, backend?.modelLabel || backend?.model]
    .filter(Boolean)
    .join(' · ')
  const statusRaw = data.status || node.status
  const statusText = statusRaw ? (statusTextMap[statusRaw]?.() ?? statusRaw) : ''
  const contextPercent = data.contextPercent ?? node.contextPercent
  const contextLabel =
    contextPercent != null && Number.isFinite(contextPercent)
      ? `${tr('sessions.context')} ${Math.round(Math.max(0, Math.min(100, contextPercent)))}%`
      : ''
  const generation = data.generation ?? node.handoffGeneration
  const hasGeneration = Number.isSafeInteger(generation) && (generation as number) >= 2
  const streamActive = live && activeNode({ ...node, status: statusRaw })
  const copyPayload = resolveChildCopyPayload({
    childSaveId: node.childSaveId,
    leafChildSaveId: data.leafChildSaveId,
    ephemeral: node.ephemeral,
  })
  return (
    <aside
      ref={asideRef}
      aria-label={tr('sessions.contextPreview')}
      className={`absolute z-30 flex min-h-0 select-text flex-col rounded-lg border border-paper-300 bg-paper-50 px-3 py-2 text-sm shadow-xl ${drawer ? 'inset-0' : 'inset-y-2 right-[var(--roster-offset,224px)] w-[min(440px,52%)] max-[1024px]:inset-0 max-[1024px]:w-auto'}`}
      style={drawer ? undefined : ({ '--roster-offset': `${rosterWidth + 4}px` } as CSSProperties)}
    >
      <header
        className="zn-preview-header flex flex-col gap-0.5 border-b border-paper-300 pb-1.5"
        onContextMenu={(e) => {
          e.preventDefault()
          setHeaderMenu({ x: e.clientX, y: e.clientY })
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <RoleIcon role={node.role} icon={node.icon} size={15} />
          <span data-child-role className="shrink-0 font-semibold text-ink-900" title={roleLabel}>
            {roleLabel}
          </span>
          {showTaskTitle ? (
            <>
              <span aria-hidden="true" className="shrink-0 text-ink-400">
                ·
              </span>
              <span data-child-title className="min-w-0 flex-1 truncate text-xs text-ink-700" title={taskTitle}>
                {taskTitle}
              </span>
            </>
          ) : (
            <span className="flex-1" />
          )}
          {statusText && (
            <span
              data-child-status
              className="zn-chat-status-pill !h-5 shrink-0 !px-1.5 !text-[10px]"
              data-tone={previewStatusTone(statusRaw)}
            >
              <span className="zn-chat-status-dot !h-1.5 !w-1.5" aria-hidden="true" />
              <span>{statusText}</span>
            </span>
          )}
          {copyPayload && (
            <HoverCard
              content={
                <HoverCardContent
                  title={tr('sessions.copySessionId')}
                  rows={[['ID', copyPayload]]}
                />
              }
            >
              <button
                type="button"
                onClick={() => void copySessionIdText(copyPayload)}
                aria-label={tr('sessions.copySessionId')}
                className="zn-preview-copy-btn inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-500 hover:bg-paper-200 hover:text-ink-900"
              >
                <CopyIcon width={13} height={13} aria-hidden="true" />
              </button>
            </HoverCard>
          )}
          <HoverCard content={<HoverCardContent title={tr('sessions.closePreview')} rows={[['Key', 'Esc']]} />}>
            <button
              type="button"
              onClick={close}
              aria-label={tr('sessions.closePreview')}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-500 hover:bg-paper-200 hover:text-ink-900"
            >
              <Glyph name="close" size={13} />
            </button>
          </HoverCard>
        </div>
        {(backendLabel || contextLabel || hasGeneration) && (
          <div className="flex min-w-0 items-center gap-2 text-[11px] text-ink-500">
            {backendLabel && (
              <HoverCard content={<HoverCardContent title={backendLabel} icon={<Glyph name="cpu" size={12} />} readOnly />}>
                <span data-child-backend className="inline-flex min-w-0 items-center gap-1 truncate">
                  <Glyph name="cpu" size={11} />
                  <span className="truncate">{backendLabel}</span>
                </span>
              </HoverCard>
            )}
            {contextLabel && (
              <HoverCard content={<HoverCardContent title={contextLabel} icon={<Glyph name="gauge" size={12} />} readOnly />}>
                <span data-child-context className="inline-flex shrink-0 items-center gap-1 tabular-nums">
                  <Glyph name="gauge" size={11} />
                  <span>{`${Math.round(Math.max(0, Math.min(100, contextPercent as number)))}%`}</span>
                </span>
              </HoverCard>
            )}
            {hasGeneration && <Generation value={generation} />}
          </div>
        )}
      </header>
      <div
        ref={list}
        className="min-h-0 space-y-2.5 overflow-auto overscroll-contain break-words py-2"
        onScroll={({ currentTarget: el }) => {
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 2
        }}
      >
        {data.error && <p role="alert">{data.error}</p>}
        {data.messages.map((m, i) => (
          <section key={m.id || `m:${i}`} className="space-y-1">
            <div className="text-[11px] font-medium text-ink-500">
              {m.role === 'user' ? tr('sessions.user') : tr('sessions.assistant')}
            </div>
            {m.role === 'assistant' && m.tools && m.tools.length > 0 && (
              <PreviewToolList tools={m.tools} />
            )}
            <RichText
              text={m.role === 'assistant' ? stripSuggestionsTail(m.content) : m.content}
              channel={channel}
            />
          </section>
        ))}
        {data.tools.length > 0 && <PreviewToolList tools={data.tools} />}
        {live && data.liveTools.length > 0 && <PreviewToolList tools={data.liveTools} live />}
        {data.stream && (
          <RichText
            text={closeStream(stripSuggestionsTail(data.stream, streamActive))}
            channel={channel}
            streaming={streamActive}
          />
        )}
      </div>
      {headerMenu && (
        <ContextMenu
          x={headerMenu.x}
          y={headerMenu.y}
          items={[sessionIdMenuItem(copyPayload)]}
          onClose={() => setHeaderMenu(undefined)}
        />
      )}
    </aside>
  )
}
