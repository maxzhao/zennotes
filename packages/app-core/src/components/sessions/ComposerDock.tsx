import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useEffect, useId, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'
import { create } from 'zustand'
import { useStore as useZustandStore } from 'zustand'
import { shouldDefaultCollapseComposer } from '@shared/web-chat'
import { useChatDisplayPrefs } from './chat-display-prefs'
import { Glyph } from '../supervisor/Glyph'
import { HoverCard, HoverCardContent } from '../ui/HoverCard'
import { Composer, StopControls, type ComposerHandle } from './Composer'
import { loadChatDraft, type SessionChannel } from './channel'
import {
  chatComposerPrefPrefix,
  clearAllChatComposerPrefs,
  useTabUiState,
} from '../../lib/tab-ui-state'

// Track the dispatched sentMessageId that auto-collapsed each session's composer so
// switching tabs (unmount/remount) keeps it collapsed while a failed send (which
// clears sentMessageId on the live channel even when unmounted) auto-expands it.
export const useAutoCollapsedComposers = create<Record<string, string | undefined>>(() => ({}))

function setAutoCollapsedComposer(key: string, sentMessageId?: string) {
  useAutoCollapsedComposers.setState((prev) => {
    if (prev[key] === sentMessageId) return prev
    if (!sentMessageId) {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    }
    return { ...prev, [key]: sentMessageId }
  }, true)
}

if (typeof window !== 'undefined') {
  window.addEventListener('zn:chat-tab-last-close', (event) => {
    const key = (event as CustomEvent<{ sessionKey?: string }>).detail?.sessionKey
    if (key) setAutoCollapsedComposer(key, undefined)
  })
  window.addEventListener('zn:workspace-logout', () => {
    useAutoCollapsedComposers.setState({}, true)
    clearAllChatComposerPrefs()
  })
}

function loadSize(key: string) {
  try {
    const height = Number(localStorage.getItem(key))
    if (Number.isFinite(height) && height > 0) return height
  } catch {
    /* local preferences are optional */
  }
}
function save(key: string, value?: number) {
  try {
    if (value == null) localStorage.removeItem(key)
    else localStorage.setItem(key, String(value))
  } catch {
    /* storage unavailable */
  }
}
function loadCollapsedPref(key: string): '1' | '0' | null {
  try {
    const val = localStorage.getItem(key)
    return val === '1' || val === '0' ? val : null
  } catch {
    return null
  }
}
function saveCollapsedPref(key: string, value: '1' | '0' | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* storage unavailable */
  }
}
const QUEUE_COLLAPSE_THRESHOLD = 3

export function QueuedMessagesBar({ channel }: { channel: SessionChannel }) {
  useLiveLocale()
  const items = useZustandStore(channel.state, (s) => s.queuedMessages)
  const pendingIds = useZustandStore(channel.state, (s) => s.pendingQueueIds)
  const removingIds = useZustandStore(channel.state, (s) => s.removingQueueIds)
  const online = useZustandStore(channel.state, (s) => s.network === 'online')
  const [expanded, setExpanded] = useTabUiState<boolean>('session.queuedExpanded', false)
  const barRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (items.length <= QUEUE_COLLAPSE_THRESHOLD) setExpanded(false)
  }, [items.length])
  useEffect(() => {
    const onInspect = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionKey?: string }>).detail
      if (!detail || detail.sessionKey !== channel.key) return
      setExpanded(true)
      requestAnimationFrame(() => {
        const el = barRef.current
        if (!el) return
        el.scrollIntoView?.({ block: 'nearest' })
        el.classList.remove('zn-flash-ring')
        void el.offsetWidth
        el.classList.add('zn-flash-ring')
        el.querySelector<HTMLButtonElement>('button')?.focus?.({ preventScroll: true })
      })
    }
    window.addEventListener('zen:inspect-queue', onInspect)
    return () => window.removeEventListener('zen:inspect-queue', onInspect)
  }, [channel.key])
  if (!items.length) return null
  const collapsible = items.length > QUEUE_COLLAPSE_THRESHOLD
  const showRows = !collapsible || expanded
  return (
    <section
      ref={barRef}
      className="zn-queued-bar"
      aria-label={tr('sessions.queuedMessagesCount', { 0: items.length })}
      data-queued-bar=""
    >
      {collapsible && (
        <button
          type="button"
          className="zn-queued-summary"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span>{tr('sessions.queuedMessagesCount', { 0: items.length })}</span>
          <span className="text-accent">
            {expanded ? tr('sessions.collapseQueuedMessages') : tr('sessions.expandQueuedMessages')}
          </span>
        </button>
      )}
      {showRows && (
        <ul className="zn-queued-list">
          {items.map((item) => {
            const preview = item.text.replace(/\s+/g, ' ').trim() || tr('sessions.attachments')
            const busy = !online || pendingIds.includes(item.id) || removingIds.includes(item.id)
            return (
              <li key={item.id} className="zn-queued-row" data-queued-item={item.id}>
                <span className="zn-queued-badge">{tr('sessions.queued')}</span>
                <span className="zn-queued-preview" title={item.text || preview}>
                  {preview}
                </span>
                <button
                  type="button"
                  className="zn-queued-remove"
                  aria-label={tr('sessions.removeQueuedMessage')}
                  title={tr('sessions.removeQueuedMessage')}
                  disabled={busy}
                  onClick={() => void channel.removeQueued(item.id)}
                >
                  ×
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

export function ComposerDock({
  channel,
  handle,
  vimMode,
}: {
  channel: SessionChannel
  handle: MutableRefObject<ComposerHandle | undefined>
  vimMode: boolean
}) {
  useLiveLocale()

  const pref = chatComposerPrefPrefix(channel.key)
  const inputId = useId()
  const [manualState, setManualState] = useState<'1' | '0' | null>(() =>
    loadCollapsedPref(pref + ':collapsed'),
  )
  const [draftText, setDraftText] = useState(() => channel.draft || loadChatDraft(channel.key))
  useEffect(() => {
    setManualState(loadCollapsedPref(pref + ':collapsed'))
    setDraftText(channel.draft || loadChatDraft(channel.key))
    return channel.onDraftChange((next) => setDraftText(next))
  }, [channel, pref])
  const session = useZustandStore(channel.state, (s) => s.session)
  const defaultCollapsed = shouldDefaultCollapseComposer(session) && !draftText.trim()
  const autoCollapse = useChatDisplayPrefs((s) => s.autoCollapseComposer)
  const sentMessageId = useZustandStore(channel.state, (s) => s.sentMessageId)
  const autoCollapsedId = useAutoCollapsedComposers((s) => s[channel.key])
  const automatic = autoCollapse && !!sentMessageId && autoCollapsedId === sentMessageId
  const [reading, setReading] = useState(false)
  const collapsed =
    manualState === '1' ||
    (manualState === null && defaultCollapsed) ||
    automatic ||
    (vimMode && reading)
  const insertOnExpand = useRef(false)
  const focusOnExpand = useRef(false)
  const fillOnExpand = useRef<string | null>(null)
  // Keep auto-collapse separate from manual preference so turning the setting off
  // or a failed send clearing sentMessageId never hides an editable draft.
  useEffect(() => {
    if (!autoCollapse) {
      setAutoCollapsedComposer(channel.key, undefined)
      return
    }
    return channel.state.subscribe((next, previous) => {
      if (next.sentMessageId !== previous.sentMessageId) {
        setAutoCollapsedComposer(channel.key, next.sentMessageId)
      }
    })
  }, [channel, autoCollapse])
  useLayoutEffect(() => {
    if (collapsed) return
    if (fillOnExpand.current != null) {
      const text = fillOnExpand.current
      fillOnExpand.current = null
      focusOnExpand.current = false
      insertOnExpand.current = false
      handle.current?.fill(text)
      return
    }
    if (focusOnExpand.current) {
      focusOnExpand.current = false
      handle.current?.focus(insertOnExpand.current)
      insertOnExpand.current = false
    }
  }, [collapsed, handle])
  const [height, setHeight] = useState(() => loadSize(pref + ':height'))
  const container = useRef<HTMLDivElement>(null)
  // Both pointer placement and Vim motions focus this session's reader. Keep
  // that transient collapse independent of send and manual preferences.
  useLayoutEffect(() => {
    if (!vimMode) {
      setReading(false)
      return
    }
    const root = container.current?.closest('.zn-chat')
    const read = (event: Event) => {
      const target = event.target
      if (target instanceof Element && target.matches('.session-messages, .zn-chat-raw-source .cm-content')) {
        setReading(true)
      }
    }
    root?.addEventListener('focusin', read)
    return () => root?.removeEventListener('focusin', read)
  }, [vimMode])
  useLayoutEffect(() => {
    const root = container.current?.closest('.zn-chat')
    const expand = (event: Event) => {
      event.preventDefault()
      const detail = event instanceof CustomEvent && event.detail && typeof event.detail === 'object'
        ? (event.detail as { insert?: unknown; fillText?: unknown })
        : undefined
      const insert = typeof detail?.insert === 'boolean' ? detail.insert : true
      const fillText = typeof detail?.fillText === 'string' ? detail.fillText : null
      if (!collapsed) {
        if (fillText != null) handle.current?.fill(fillText)
        else handle.current?.focus(insert)
        return
      }
      fillOnExpand.current = fillText
      insertOnExpand.current = insert
      focusOnExpand.current = true
      setReading(false)
      setAutoCollapsedComposer(channel.key, undefined)
      if (manualState !== '0' && shouldDefaultCollapseComposer(channel.state.getState().session)) {
        saveCollapsedPref(pref + ':collapsed', '0')
        setManualState('0')
      } else if (manualState === '1') {
        saveCollapsedPref(pref + ':collapsed', '0')
        setManualState('0')
      }
    }
    root?.addEventListener('chat-compose', expand)
    return () => root?.removeEventListener('chat-compose', expand)
  }, [collapsed, handle, channel, manualState, pref])
  const grip = useRef<{ y: number; height: number; next: number }>()
  function resize(value: number) {
    const next = Math.round(Math.max(44, Math.min(value, window.innerHeight * 0.48)))
    setHeight(next)
    return next
  }
  function toggle() {
    if (collapsed) {
      saveCollapsedPref(pref + ':collapsed', '0')
      focusOnExpand.current = true
      setReading(false)
      setAutoCollapsedComposer(channel.key, undefined)
      setManualState('0')
    } else {
      saveCollapsedPref(pref + ':collapsed', '1')
      focusOnExpand.current = false
      setReading(false)
      setAutoCollapsedComposer(channel.key, undefined)
      setManualState('1')
    }
  }
  return (
    <footer className="zn-chat-width zn-composer-dock pb-2">
      <QueuedMessagesBar channel={channel} />
      <div className="flex items-center justify-end gap-2 text-xs text-ink-500">
        {!collapsed && (
          <button
            type="button"
            className="zn-height-grip"
            aria-label={tr('sessions.resizeComposerWithArrowKeysDoubleClick')}
            title={tr('sessions.dragOrUseArrowKeysDoubleClick')}
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.isPrimary) return
              const size = container.current?.querySelector('.cm-scroller')?.clientHeight
              if (!size) return
              grip.current = { y: e.clientY, height: size, next: size }
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              const start = grip.current
              if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return
              start.next = resize(start.height + start.y - e.clientY)
            }}
            onLostPointerCapture={() => {
              if (grip.current) {
                const { height, next } = grip.current
                if (height !== next) save(pref + ':height', next)
              }
              grip.current = undefined
            }}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
              e.preventDefault()
              e.stopPropagation()
              const current = container.current?.querySelector('.cm-scroller')?.clientHeight ?? 64
              save(pref + ':height', resize(current + (e.key === 'ArrowUp' ? 16 : -16)))
            }}
            onDoubleClick={() => {
              setHeight(undefined)
              save(pref + ':height')
            }}
          />
        )}
        {collapsed && <StopControls channel={channel} />}
        {!collapsed && height != null && (
          <HoverCard
            content={
              <HoverCardContent
                title={tr('sessions.autoHeight')}
                icon={<Glyph name="rotate-ccw" size={12} />}
                actionHint={tr('sessions.autoHeight')}
              />
            }
          >
            <button
              type="button"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-paper-200 hover:text-ink-900"
              aria-label={tr('sessions.autoHeight')}
              onClick={() => {
                save(pref + ':height')
                setHeight(undefined)
              }}
            >
              <Glyph name="rotate-ccw" size={13} />
            </button>
          </HoverCard>
        )}
        <HoverCard
          content={
            <HoverCardContent
              title={collapsed ? tr('sessions.expandComposer') : tr('sessions.collapseComposer')}
              icon={<Glyph name={collapsed ? 'panel-bottom-open' : 'panel-bottom-close'} size={12} />}
            />
          }
        >
          <button
            type="button"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-paper-200 hover:text-ink-900"
            aria-label={collapsed ? tr('sessions.expandComposer') : tr('sessions.collapseComposer')}
            aria-controls={inputId}
            aria-expanded={!collapsed}
            onClick={toggle}
          >
            <Glyph name={collapsed ? 'panel-bottom-open' : 'panel-bottom-close'} size={14} />
          </button>
        </HoverCard>
      </div>
      <div
        ref={container}
        id={inputId}
        hidden={collapsed}
        style={height ? ({ '--chat-input-height': `${height}px` } as React.CSSProperties) : undefined}
      >
        <Composer channel={channel} handle={handle} />
      </div>
    </footer>
  )
}
