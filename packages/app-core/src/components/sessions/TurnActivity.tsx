import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { activeChild, publicSteps, seatStatus } from '@shared/session-activity'
import type { ChildActivity, ChildTrace, SessionTreeNode, TurnTraceStep } from '@zennotes/bridge-contract/web-chat'
import { RoleIcon } from './SessionIndicator'
import { useEffect, useRef, useState } from 'react'
import type { LiveToolNode, SettledMessage, WebSession } from '@zennotes/bridge-contract/web-chat'
import { ContextMenu } from '../ContextMenu'
import { enc, request } from '../supervisor/feed'
import { InlineMarkdown } from '../../lib/inline-markdown'
import { formatAskMessage } from './AskForm'
import { Activity, RichText, closeStream } from './RichContent'
import { stripSuggestionsTail } from './suggestions'
import { useChatDisplayPrefs } from './chat-display-prefs'
import type { SessionChannel } from './channel'
import { canEditTitle, openChatTab, renameSession, useSessionTitles } from './navigation'
import { copySessionIdText, resolveChildCopyPayload, sessionIdMenuItem } from './session-id'

export function SessionTitle({
  channel,
  session,
  readonly = false,
}: {
  channel: SessionChannel
  session?: WebSession
  readonly?: boolean
}) {
  useLiveLocale()

  const storeTitle = useSessionTitles((s) => s[channel.key])
  const title = readonly
    ? session?.title || storeTitle || tr('sessions.newSession2')
    : storeTitle || session?.title || tr('sessions.newSession2')
  const [edit, set] = useState(false)
  const [saving, save] = useState(false)
  const editable = !readonly && session && canEditTitle(session)
  return (
    <h2 className="min-w-0 flex-1 truncate font-semibold">
      {editable && edit ? (
        <input
          aria-label={tr('sessions.editSessionTitle')}
          autoFocus
          defaultValue={title}
          maxLength={120}
          disabled={saving}
          className="w-full rounded border border-accent bg-paper-50 px-2 py-1"
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => set(false)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Escape') {
              set(false)
              return
            }
            const value = e.currentTarget.value.trim()
            if (e.key !== 'Enter' || saving || !value) return
            e.preventDefault()
            if (value === title) {
              set(false)
              return
            }
            save(true)
            void renameSession(channel.url, channel.key, value)
              .then(() => set(false))
              .catch(channel.report)
              .finally(() => save(false))
          }}
        />
      ) : editable ? (
        <button
          className="block max-w-full truncate text-left hover:text-accent"
          title={tr('sessions.clickToRename')}
          onClick={() => set(true)}
        >
          {title}
        </button>
      ) : (
        title
      )}
    </h2>
  )
}

function childMatchesTool(child: ChildActivity, tool: LiveToolNode): boolean {
  if (!tool.callId) return false
  if (child.parentCallId === tool.callId || child.id === tool.callId) return true
  if (tool.members?.length) return tool.members.some((m) => childMatchesTool(child, m))
  return false
}

function seatNodeLabel(node: SessionTreeNode): string {
  return (
    node.alias?.trim() ||
    node.displayName?.trim() ||
    node.title?.trim() ||
    node.role.trim().replace(/^@/, '')
  )
}

function summarizeActiveSeats(nodes: SessionTreeNode[]): string {
  if (!nodes.length) return ''
  const manager = nodes.find((n) => n.kind === 'manager')
  const members = nodes.filter((n) => n.kind !== 'manager')
  if (manager && !members.length) {
    return `${seatNodeLabel(manager)}正在处理 · ${seatStatus({ ...manager, seatKind: 'manager' })}`
  }
  if (!manager && members.length === 1) {
    return `${seatNodeLabel(members[0])}正在处理 · ${seatStatus({ ...members[0], seatKind: members[0].kind === 'subagent' || members[0].kind === 'meeting' ? 'member' : members[0].kind })}`
  }
  if (members.length > 0) {
    const first = seatNodeLabel(members[0])
    return manager
      ? `${seatNodeLabel(manager)}组织中 · ${first} 等 ${members.length} 位成员正在处理`
      : `${first} 等 ${members.length} 位成员正在并发处理`
  }
  return `${seatNodeLabel(nodes[0])}正在处理`
}

function useRafStream(stream: string): string {
  const [rendered, setRendered] = useState(stream)
  const latestRef = useRef(stream)
  const rafRef = useRef<number | null>(null)
  latestRef.current = stream

  useEffect(() => {
    if (!stream || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      if (rafRef.current != null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
      setRendered(stream)
      return
    }
    setRendered((prev) => (prev ? prev : stream))
    if (rafRef.current != null) return
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null
      setRendered(latestRef.current)
    })
  }, [stream])

  useEffect(() => {
    return () => {
      if (rafRef.current != null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [])

  return stream ? rendered || stream : ''
}

export function RunningActivity({
  channel,
  tools,
  children = [],
  stream,
  activeNodes = [],
  onOpenNode,
}: {
  channel: SessionChannel
  tools: LiveToolNode[]
  children?: ChildActivity[]
  stream: string
  activeNodes?: SessionTreeNode[]
  onOpenNode?: (nodeId: string) => void
}) {
  useLiveLocale()

  const autoExpandTools = useChatDisplayPrefs((s) => s.autoExpandTools)
  const [expanded, show] = useState(autoExpandTools)
  useEffect(() => {
    show(autoExpandTools)
  }, [autoExpandTools])
  const displayStream = useRafStream(stream)
  let node = tools.at(-1)
  while (node?.members?.length) node = node.members.at(-1)
  const matchedIds = new Set<string>()
  const toolSlots = tools.map((tool) => {
    const matched = children.filter((child) => {
      if (matchedIds.has(child.id)) return false
      if (childMatchesTool(child, tool)) {
        matchedIds.add(child.id)
        return true
      }
      return false
    })
    return { tool, matched }
  })
  const unmatchedChildren = children
    .filter((child) => !matchedIds.has(child.id))
    .slice()
    .sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))
  const activeChildSummary = children.find((c) => activeChild(c.status))
  const activeSeatSummary = summarizeActiveSeats(activeNodes)
  const mainLabel = node?.view?.summary || node?.summary || node?.name || ''
  const childLabel = activeChildSummary?.title || activeChildSummary?.role || ''
  const collapsedLabel =
    mainLabel && childLabel
      ? `${mainLabel} · ${childLabel}`
      : mainLabel || activeSeatSummary || childLabel || tr('sessions.running2')
  const hasProcessItems = toolSlots.length > 0 || unmatchedChildren.length > 0 || activeNodes.length > 0
  return (
    <div className="space-y-3">
      {(hasProcessItems || !displayStream) && (
        <section className="zn-session-card text-xs" aria-label={tr('sessions.activity')}>
          <button
            type="button"
            aria-expanded={expanded}
            className="flex w-full items-center gap-3 text-left"
            onClick={() => show(!expanded)}
          >
            <span className="min-w-0 flex-1 truncate" role="status" title={expanded ? undefined : collapsedLabel}>
              {expanded ? tr('sessions.activity') : collapsedLabel}
            </span>
            <span className="shrink-0 text-ink-500">{expanded ? tr('sessions.hideActivity') : tr('sessions.showActivity')}</span>
          </button>
          {activeNodes.length > 0 && !displayStream && !tools.length && (
            <div className="mt-2 flex flex-wrap gap-1.5" data-active-seats="">
              {activeNodes.map((seat) => {
                const label = seatNodeLabel(seat)
                const status = seatStatus({
                  ...seat,
                  seatKind: seat.kind === 'subagent' || seat.kind === 'meeting' ? 'member' : seat.kind,
                })
                return (
                  <button
                    key={seat.nodeId}
                    type="button"
                    disabled={!onOpenNode}
                    onClick={() => onOpenNode?.(seat.nodeId)}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-paper-400 bg-paper-100 px-2 py-1 text-xs text-ink-800 hover:bg-paper-300 disabled:cursor-default disabled:hover:bg-paper-100"
                  >
                    <RoleIcon role={seat.role} icon={seat.icon} size={13} />
                    <span className="truncate font-medium" title={label}>{label}</span>
                    <span className="shrink-0 text-ink-500">{status}</span>
                  </button>
                )
              })}
            </div>
          )}
          {expanded && (
            <div className="mt-2 max-h-[42vh] space-y-2 overflow-auto overscroll-contain">
              {toolSlots.map(({ tool, matched }, i) => (
                <div key={tool.callId || i} className="space-y-1.5">
                  <Activity channel={channel} node={tool} />
                  {matched.length > 0 && <ChildCards channel={channel} items={matched} />}
                </div>
              ))}
              {unmatchedChildren.length > 0 && <ChildCards channel={channel} items={unmatchedChildren} />}
              {!tools.length && !unmatchedChildren.length && !displayStream && !activeNodes.length && (
                <span className="text-ink-500">{tr('sessions.waitingForNextStep')}</span>
              )}
            </div>
          )}
        </section>
      )}
      {displayStream && (
        <div
          className="zn-stream-live zn-chat-body"
          data-stream-body
          style={{
            maxWidth: '100%',
            overflowWrap: 'anywhere',
            fontSize: 'var(--chat-font-size, 15px)',
            lineHeight: 'var(--chat-line-height, 1.65)',
          }}
        >
          <RichText channel={channel} text={closeStream(stripSuggestionsTail(displayStream, true))} streaming />
        </div>
      )}
    </div>
  )
}

export function TraceAction({ channel, message }: { channel: SessionChannel; message: SettledMessage }) {
  useLiveLocale()

  const [visible, show] = useState(false)
  return (
    <>
      <button
        className={message.hasTrace ? 'font-medium text-accent' : undefined}
        aria-haspopup="dialog"
        onClick={() => show(true)}
      >
        {tr('sessions.viewActivity')}
      </button>
      {visible && (
        <TraceDrawer channel={channel} url={`${channel.url}/turns/${message.cycle}/trace`} close={() => show(false)} />
      )}
    </>
  )
}
export function TraceDrawer({
  channel,
  url,
  close,
  child,
  childSaveId,
}: {
  channel: SessionChannel
  url: string
  close: () => void
  child?: string
  childSaveId?: string
}) {
  useLiveLocale()

  const dialog = useRef<HTMLDialogElement>(null)
  const [trace, set] = useState<Partial<ChildTrace>>(),
    [error, fail] = useState('')
  useEffect(() => {
    const panel = dialog.current!,
      controller = new AbortController()
    panel.showModal()
    void request<Partial<ChildTrace>>(url, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) set(data)
      })
      .catch((err) => {
        if (!controller.signal.aborted) fail(String(err))
      })
    return () => {
      controller.abort()
      panel.close()
    }
  }, [url])
  const steps = trace?.steps ?? trace?.traces?.flatMap((t) => t.steps ?? []) ?? []
  const copyPayload = child
    ? resolveChildCopyPayload({ childSaveId, leafChildSaveId: trace?.leaf_child_save_id })
    : null
  return (
    <dialog
      ref={dialog}
      aria-label={child || tr('sessions.publicActivity')}
      className="zn-trace-dialog"
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header className="sticky top-0 flex items-center justify-between gap-3 border-b border-paper-300 bg-paper-100 px-5 py-3">
        <h1 className="min-w-0 flex-1 truncate font-semibold">{child || tr('sessions.publicActivity')}</h1>
        <div className="flex shrink-0 items-center gap-2">
          {copyPayload && (
            <button
              type="button"
              className="rounded-md px-2 py-1 text-xs text-ink-600 hover:bg-paper-200 hover:text-ink-900"
              title={copyPayload}
              onClick={() => void copySessionIdText(copyPayload)}
            >
              {tr('sessions.copySessionId')}
            </button>
          )}
          <button className="rounded-md px-2 py-1 hover:bg-paper-200" onClick={close}>
            {tr('sessions.close')}
          </button>
        </div>
      </header>
      <div className="space-y-4 p-5">
        {error ? (
          <p role="alert">{error}</p>
        ) : !trace ? (
          <p role="status">{tr('sessions.loading')}</p>
        ) : (
          <>
            {Array.isArray(trace.messages) &&
              trace.messages.map(
                (message, i) =>
                  (message.role === 'user' || message.role === 'assistant') &&
                  (!message.kind || message.kind === 'normal' || message.kind === 'text') &&
                  typeof message.content === 'string' && (
                    <section key={i}>
                      <small className="text-ink-500">{message.role === 'user' ? tr('sessions.user') : tr('sessions.assistant')}</small>
                      <RichText
                        text={message.role === 'assistant' ? stripSuggestionsTail(message.content) : message.content}
                        channel={channel}
                      />
                    </section>
                  ),
              )}
            <PublicSteps channel={channel} steps={steps} />
            {!trace.messages?.length && !publicSteps(steps).length && <p>{tr('sessions.noVisibleActivityForThisTurn')}</p>}
          </>
        )}
      </div>
    </dialog>
  )
}

interface SettledAskChoice {
  label: string
  value: string
}
interface SettledAskItem {
  id?: string
  mode?: string
  message?: string
  choices?: SettledAskChoice[][]
}
interface SettledAskAnswer {
  id?: string
  selected?: string
  text?: string
}

function findChoiceLabel(choices: SettledAskChoice[][] | undefined, value: string): string | undefined {
  for (const row of choices ?? []) {
    for (const item of row) {
      if (item.value === value) return item.label
    }
  }
  return undefined
}

function parseSettledBatchAnswers(result?: string): SettledAskAnswer[] | null {
  if (!result) return null
  try {
    const parsed = JSON.parse(result) as { answers?: unknown }
    return Array.isArray(parsed?.answers) ? (parsed.answers as SettledAskAnswer[]) : null
  } catch {
    return null
  }
}

export function SettledAskCard({
  step,
  channel,
}: {
  step: Extract<TurnTraceStep, { kind: 'tool_call' }>
  channel?: SessionChannel
}) {
  const args =
    step.args && typeof step.args === 'object' && !Array.isArray(step.args)
      ? (step.args as {
          mode?: string
          message?: string
          parse_mode?: 'Markdown' | 'HTML'
          photo?: string
          choices?: SettledAskChoice[][]
          questions?: SettledAskItem[]
        })
      : null
  const mode = args?.mode ?? 'input'
  const parseMode = args?.parse_mode
  const modeLabel =
    mode === 'batch' ? '批量问答' : mode === 'choice' ? '选择' : mode === 'notify' ? '通知' : '输入'
  const resultText = typeof step.result === 'string' ? step.result : ''
  const isError = step.status === 'error' || step.status === 'failed'
  const batchAnswers = mode === 'batch' ? parseSettledBatchAnswers(resultText) : null
  const selectedMatch = mode === 'choice' ? resultText.match(/^用户选择了"(.*)"$/) : null
  const selectedValue = selectedMatch ? selectedMatch[1] : !selectedMatch && mode === 'choice' && findChoiceLabel(args?.choices, resultText) ? resultText : undefined
  const selectedLabel = selectedValue ? (findChoiceLabel(args?.choices, selectedValue) ?? selectedValue) : undefined
  const questions = mode === 'batch' ? (args?.questions ?? []) : []

  return (
    <section className="zn-session-card zn-settled-ask text-sm" data-settled-ask={mode}>
      <header className="mb-2 flex items-center justify-between gap-2 text-xs text-ink-600">
        <span className="font-medium text-ink-800">{modeLabel}</span>
        <span>{isError ? '失败 / 已取消' : step.status}</span>
      </header>
      {args?.message && (
        <div className="mb-2">
          <RichText text={formatAskMessage(args.message, parseMode)} channel={channel} />
        </div>
      )}
      {args?.photo && (
        <p className="mb-2 text-xs text-ink-600">
          图片：<code className="break-all">{args.photo}</code>
        </p>
      )}
      {mode === 'batch' && questions.length > 0 ? (
        <ol className="space-y-2 border-t border-paper-300/70 pt-2">
          {questions.map((q, idx) => {
            const ans =
              batchAnswers?.find((a) => a.id && q.id && a.id === q.id) ?? batchAnswers?.[idx]
            const ansLabel =
              ans?.selected != null
                ? (findChoiceLabel(q.choices, ans.selected) ?? ans.selected)
                : undefined
            return (
              <li key={q.id || idx} className="space-y-1">
                {q.message && (
                  <div className="font-medium">
                    <RichText text={formatAskMessage(q.message, parseMode)} channel={channel} />
                  </div>
                )}
                {ans && (
                  <div className="rounded bg-paper-200/70 px-2 py-1 text-xs">
                    {ansLabel != null ? (
                      <span>
                        已选择：<InlineMarkdown text={ansLabel} interactiveLinks={false} />
                      </span>
                    ) : (
                      <RichText text={String(ans.text ?? '')} channel={channel} />
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      ) : (
        resultText && (
          <div className="rounded bg-paper-200/70 px-2.5 py-1.5 text-xs">
            {isError ? (
              <span className="text-red-600">{resultText}</span>
            ) : selectedLabel != null ? (
              <span>
                已选择：<InlineMarkdown text={selectedLabel} interactiveLinks={false} />
              </span>
            ) : (
              <RichText text={resultText} channel={channel} />
            )}
          </div>
        )
      )}
      <details className="mt-2 text-xs text-ink-500">
        <summary className="cursor-pointer">原始数据</summary>
        {step.args != null && (
          <pre className="my-2 whitespace-pre-wrap break-words text-xs">
            {JSON.stringify(
              step.args,
              (key, value) => (key === 'reasoning' || key === 'thinking' ? undefined : value),
              2,
            )}
          </pre>
        )}
        {resultText && <pre className="whitespace-pre-wrap break-words text-xs">{resultText}</pre>}
      </details>
    </section>
  )
}

export function PublicSteps({ channel, steps }: { channel: SessionChannel; steps?: TurnTraceStep[] }) {
  return (
    <>
      {publicSteps(steps).map((step, i) =>
        step.kind === 'tool_call' ? (
          step.name === 'ask' ? (
            <SettledAskCard key={step.callId || i} step={step} channel={channel} />
          ) : (
            !/reasoning|thinking/i.test(step.name) && (
              <details className="zn-session-card" key={step.callId || i}>
                <summary className="cursor-pointer break-words">
                  {step.summary || step.name} · {step.status}
                </summary>
                <p className="mt-2 break-all font-mono text-xs text-ink-500">{step.name}</p>
                {step.args != null && (
                  <pre className="my-2 whitespace-pre-wrap break-words text-xs">
                    {JSON.stringify(
                      step.args,
                      (key, value) => (key === 'reasoning' || key === 'thinking' ? undefined : value),
                      2,
                    )}
                  </pre>
                )}
                {typeof step.result === 'string' && (
                  <pre className="whitespace-pre-wrap break-words text-xs">{step.result}</pre>
                )}
              </details>
            )
          )
        ) : step.kind === 'assistant_intermediate' ? (
          <RichText key={i} text={step.content} channel={channel} />
        ) : null,
      )}
    </>
  )
}
function Elapsed({ item }: { item: ChildActivity }) {
  const [now, tick] = useState(Date.now)
  const paused = item.status === 'waiting_ask' || item.status === 'waiting_input'
  const ticking = activeChild(item.status) && !paused
  useEffect(() => {
    if (!ticking) return
    const timer = window.setInterval(() => tick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [ticking])
  const elapsed =
    ticking && item.startedAt ? Math.max(item.elapsedMs ?? 0, now - item.startedAt) : (item.elapsedMs ?? 0)
  return <time className="shrink-0 tabular-nums">{Math.floor(elapsed / 1000)}s</time>
}
const statuses: Record<string, string> = {
  get running() { return tr('sessions.running') },
  get started() { return tr('sessions.running') },
  get queued() { return tr('sessions.queued') },
  get completed() { return tr('sessions.done') },
  get done() { return tr('sessions.done') },
  get failed() { return tr('sessions.failed2') },
  get waiting_ask() { return tr('nav.awaitingApproval') },
  get cancelled() { return tr('sessions.cancelled') },
}
function formatSharedContextPercent(value?: number | null): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.round(Math.max(0, Math.min(100, value)))
}
function ChildCard({ channel, item }: { channel: SessionChannel; item: ChildActivity }) {
  useLiveLocale()

  const [expanded, expand] = useState(false)
  const [inspect, show] = useState(false)
  const [cardMenu, setCardMenu] = useState<{ x: number; y: number }>()
  const isMeetingCard = item.kind === 'meeting'
  const type = isMeetingCard ? tr('sessions.submeeting') : tr('sessions.childSessions')
  const title = item.title || item.role || type
  const copyPayload = resolveChildCopyPayload({ childSaveId: item.childSaveId, ephemeral: item.ephemeral })
  const saved = copyPayload ? copyPayload.slice('save_id:'.length) : null
  const meetingTargetKey = isMeetingCard
    ? item.childSessionKey || (item.childSaveId && !item.ephemeral ? 'nvim:' + item.childSaveId : null)
    : null
  const sharedPct = isMeetingCard ? formatSharedContextPercent(item.sharedContextPercent) : null
  const activeSeatList = isMeetingCard && item.activeSeats?.length
    ? item.activeSeats.map((s) => s.replace(/^@?/, '@')).join('、')
    : ''
  return (
    <article
      className="zn-session-card text-xs"
      aria-label={`${type} · ${title}`}
      onContextMenu={(e) => {
        e.preventDefault()
        setCardMenu({ x: e.clientX, y: e.clientY })
      }}
    >
      <header className="flex flex-wrap items-center gap-2">
        <RoleIcon role={item.role} size={16} />
        <span className="text-ink-500">{type}</span>
        <strong className="min-w-0 flex-1 break-words text-sm">{title}</strong>
        {activeSeatList && (
          <span
            className="rounded border border-paper-300 bg-paper-100 px-1.5 py-0.5 text-[11px] text-ink-700"
            data-active-seats=""
          >
            {tr('sessions.activeSeats0', { 0: activeSeatList })}
          </span>
        )}
        {sharedPct != null && (
          <span
            className="rounded border border-paper-300 bg-paper-100 px-1.5 py-0.5 font-mono text-[11px] text-ink-700"
            data-shared-context=""
          >
            {tr('sessions.sharedContext0', { 0: sharedPct })}
          </span>
        )}
        {item.role && <span>{item.role.replace(/^@?/, '@')}</span>}
        <span>{statuses[item.status || 'running'] || item.status}</span>
        <Elapsed item={item} />
      </header>
      {item.summary && <p className="my-2 break-words">{item.summary}</p>}
      {item.verdict && <p>{tr('sessions.decision')}{item.verdict}</p>}
      {item.minutesPath && <p className="break-all">{tr('sessions.minutes')}{item.minutesPath}</p>}
      <div className="mt-2 flex flex-wrap gap-3 text-accent">
        <button type="button" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? tr('sessions.hideActivity') : tr('sessions.showActivity')}
        </button>
        {isMeetingCard ? (
          meetingTargetKey && (
            <button
              type="button"
              className="font-medium"
              data-enter-meeting=""
              onClick={() => openChatTab(meetingTargetKey, item.title)}
            >
              {tr('sessions.enterMeeting')}
            </button>
          )
        ) : (
          saved && (
            <button type="button" aria-haspopup="dialog" onClick={() => show(true)}>
              {tr('sessions.openSeparately')}
            </button>
          )
        )}
        {copyPayload && (
          <button
            type="button"
            className="zn-card-hover-action"
            title={copyPayload}
            onClick={() => void copySessionIdText(copyPayload)}
          >
            {tr('sessions.copySessionId')}
          </button>
        )}
      </div>
      {expanded && (
        <section className="mt-2 max-h-72 overflow-auto overscroll-contain">
          <PublicSteps channel={channel} steps={item.steps} />
          {item.stageTail && (
            <RichText
              text={closeStream(stripSuggestionsTail(item.stageTail, activeChild(item.status)))}
              channel={channel}
              streaming={activeChild(item.status)}
            />
          )}
        </section>
      )}
      {cardMenu && (
        <ContextMenu
          x={cardMenu.x}
          y={cardMenu.y}
          items={[sessionIdMenuItem(copyPayload)]}
          onClose={() => setCardMenu(undefined)}
        />
      )}
      {!isMeetingCard && inspect && saved && (
        <TraceDrawer
          channel={channel}
          child={title}
          childSaveId={saved}
          url={`${channel.url}/children/${enc(saved)}/trace`}
          close={() => show(false)}
        />
      )}
    </article>
  )
}
export function ChildCards({ channel, items }: { channel: SessionChannel; items: ChildActivity[] }) {
  return (
    <>
      {items.map((item) => (
        <ChildCard key={item.id} item={item} channel={channel} />
      ))}
    </>
  )
}
