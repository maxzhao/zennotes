import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { activeChild, publicSteps } from '@shared/session-activity'
import type { ChildActivity, ChildTrace, TurnTraceStep } from '@zennotes/bridge-contract/web-chat'
import { RoleIcon } from './SessionIndicator'
import { useEffect, useRef, useState } from 'react'
import type { LiveToolNode, SettledMessage, WebSession } from '@zennotes/bridge-contract/web-chat'
import { enc, request } from '../supervisor/feed'
import { Activity, RichText, closeStream } from './RichContent'
import { useChatDisplayPrefs } from './chat-display-prefs'
import type { SessionChannel } from './channel'
import { canEditTitle, renameSession, useSessionTitles } from './navigation'

export function SessionTitle({ channel, session }: { channel: SessionChannel; session?: WebSession }) {
  useLiveLocale()

  const title = useSessionTitles((s) => s[channel.key]) || session?.title || tr('sessions.newSession2')
  const [edit, set] = useState(false)
  const [saving, save] = useState(false)
  const editable = session && canEditTitle(session)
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

export function RunningActivity({
  channel,
  tools,
  stream,
}: {
  channel: SessionChannel
  tools: LiveToolNode[]
  stream: string
}) {
  useLiveLocale()

  const autoExpandTools = useChatDisplayPrefs((s) => s.autoExpandTools)
  const [expanded, show] = useState(autoExpandTools)
  useEffect(() => {
    show(autoExpandTools)
  }, [autoExpandTools])
  let node = tools.at(-1)
  while (node?.members?.length) node = node.members.at(-1)
  return (
    <section className="zn-session-card text-xs" aria-label={tr('sessions.activity')}>
      <button
        type="button"
        aria-expanded={expanded}
        className="flex w-full items-center gap-3 text-left"
        onClick={() => show(!expanded)}
      >
        <span className="min-w-0 flex-1 truncate" role="status">
          {expanded ? tr('sessions.activity') : node?.view?.summary || node?.summary || node?.name || tr('sessions.running2')}
        </span>
        <span className="shrink-0 text-ink-500">{expanded ? tr('sessions.hideActivity') : tr('sessions.showActivity')}</span>
      </button>
      {expanded && (
        <div className="mt-2 max-h-[42vh] overflow-auto overscroll-contain">
          {tools.map((n, i) => (
            <Activity channel={channel} node={n} key={n.callId || i} />
          ))}
          {stream && <div data-stream-body><RichText channel={channel} text={closeStream(stream)} streaming /></div>}
          {!tools.length && !stream && <span className="text-ink-500">{tr('sessions.waitingForNextStep')}</span>}
        </div>
      )}
    </section>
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
}: {
  channel: SessionChannel
  url: string
  close: () => void
  child?: string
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
  return (
    <dialog
      ref={dialog}
      aria-label={child || tr('sessions.publicActivity')}
      className="zn-trace-dialog"
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header className="sticky top-0 flex items-center justify-between border-b border-paper-300 bg-paper-100 px-5 py-3">
        <h1 className="font-semibold">{child || tr('sessions.publicActivity')}</h1>
        <button className="rounded-md px-2 py-1 hover:bg-paper-200" onClick={close}>
          {tr('sessions.close')}
        </button>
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
                      <RichText text={message.content} channel={channel} />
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

export function PublicSteps({ channel, steps }: { channel: SessionChannel; steps?: TurnTraceStep[] }) {
  return (
    <>
      {publicSteps(steps).map((step, i) =>
        step.kind === 'tool_call' ? (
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
        ) : step.kind === 'assistant_intermediate' ? (
          <RichText key={i} text={step.content} channel={channel} />
        ) : null,
      )}
    </>
  )
}
function Elapsed({ item }: { item: ChildActivity }) {
  const [now, tick] = useState(Date.now)
  const active = activeChild(item.status)
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => tick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  const elapsed =
    active && item.startedAt ? Math.max(item.elapsedMs ?? 0, now - item.startedAt) : (item.elapsedMs ?? 0)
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
function ChildCard({ channel, item }: { channel: SessionChannel; item: ChildActivity }) {
  useLiveLocale()

  const [expanded, expand] = useState(false)
  const [inspect, show] = useState(false)
  const type = item.kind === 'meeting' ? tr('sessions.submeeting') : tr('sessions.childSessions')
  const title = item.title || item.role || type
  const saved =
    !item.ephemeral && item.childSaveId && !['.', '..'].includes(item.childSaveId) ? item.childSaveId : null
  return (
    <article className="zn-session-card text-xs" aria-label={`${type} · ${title}`}>
      <header className="flex flex-wrap items-center gap-2">
        <RoleIcon role={item.role} size={16} />
        <span className="text-ink-500">{type}</span>
        <strong className="min-w-0 flex-1 break-words text-sm">{title}</strong>
        {item.role && <span>{item.role.replace(/^@?/, '@')}</span>}
        <span>{statuses[item.status || 'running'] || item.status}</span>
        <Elapsed item={item} />
      </header>
      {item.summary && <p className="my-2 break-words">{item.summary}</p>}
      {item.verdict && <p>{tr('sessions.decision')}{item.verdict}</p>}
      {item.minutesPath && <p className="break-all">{tr('sessions.minutes')}{item.minutesPath}</p>}
      <div className="mt-2 flex gap-3 text-accent">
        <button type="button" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? tr('sessions.hideActivity') : tr('sessions.showActivity')}
        </button>
        {saved && (
          <button type="button" aria-haspopup="dialog" onClick={() => show(true)}>
            {tr('sessions.openSeparately')}
          </button>
        )}
      </div>
      {expanded && (
        <section className="mt-2 max-h-72 overflow-auto overscroll-contain">
          <PublicSteps channel={channel} steps={item.steps} />
          {item.stageTail && (
            <RichText text={closeStream(item.stageTail)} channel={channel} streaming={activeChild(item.status)} />
          )}
        </section>
      )}
      {inspect && saved && (
        <TraceDrawer
          channel={channel}
          child={title}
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
