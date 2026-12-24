import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useEffect, useId, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'
import { useChatDisplayPrefs } from './chat-display-prefs'
import { Composer, StopControls, type ComposerHandle } from './Composer'
import type { SessionChannel } from './channel'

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

  const pref = 'zen:chat:composer:' + channel.key
  const inputId = useId()
  const [manual, setManual] = useState(() => loadSize(pref + ':collapsed') === 1)
  const [automatic, setAutomatic] = useState(false)
  const autoCollapse = useChatDisplayPrefs((s) => s.autoCollapseComposer)
  const [reading, setReading] = useState(false)
  const collapsed = manual || automatic || (vimMode && reading)
  const insertOnExpand = useRef(false)
  const focusOnExpand = useRef(false)
  // Automatic collapse lasts only for this view. Don't overwrite the user's
  // manual preference or hide a failed send and its still-editable draft.
  useEffect(() => {
    if (!autoCollapse) {
      setAutomatic(false)
      return
    }
    return channel.state.subscribe((next, previous) => {
      if (next.sentMessageId !== previous.sentMessageId) setAutomatic(!!next.sentMessageId)
    })
  }, [channel, autoCollapse])
  useLayoutEffect(() => {
    if (!collapsed && focusOnExpand.current) {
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
    const expand = () => {
      if (!collapsed) { handle.current?.focus(true); return }
      insertOnExpand.current = focusOnExpand.current = true
      setReading(false)
      setAutomatic(false)
      setManual(false)
    }
    root?.addEventListener('chat-compose', expand)
    return () => root?.removeEventListener('chat-compose', expand)
  }, [collapsed, handle])
  const grip = useRef<{ y: number; height: number; next: number }>()
  function resize(value: number) {
    const next = Math.round(Math.max(44, Math.min(value, window.innerHeight * 0.48)))
    setHeight(next)
    return next
  }
  function toggle() {
    save(pref + ':collapsed', collapsed ? undefined : 1)
    focusOnExpand.current = collapsed
    setReading(false)
    setAutomatic(false)
    setManual(!collapsed)
  }
  return (
    <footer className="zn-chat-width zn-composer-dock pb-2">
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
          <button
            className="p-1"
            onClick={() => {
              save(pref + ':height')
              setHeight(undefined)
            }}
          >
            {tr('sessions.autoHeight')}
          </button>
        )}
        <button
          type="button"
          className="rounded-md px-2 py-1.5 hover:bg-paper-200"
          aria-label={collapsed ? tr('sessions.expandComposer') : tr('sessions.collapseComposer')}
          aria-controls={inputId}
          aria-expanded={!collapsed}
          onClick={toggle}
        >
          {collapsed ? tr('sessions.expandComposer') : tr('sessions.collapseComposer')}
        </button>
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
