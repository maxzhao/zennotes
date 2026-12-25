import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { Generation, SessionIcon } from './SessionIndicator'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useSessionTitles } from './summary'
import { useStore } from '../../store'
import { hideSide, moveMain, moveSide, showSide, useChatLayout } from './layout'

const SessionTab = lazy(() => import('./SessionTab'))
function clamp(width: number) {
  return Math.max(300, Math.min(width, window.innerWidth - 240))
}
export function ChatSide() {
  useLiveLocale()

  const { sides, visible, dockWidth } = useChatLayout()
  const titles = useSessionTitles()
  const aside = useRef<HTMLElement>(null)
  const [dragWidth, setDragWidth] = useState<number>()
  const width = dragWidth ?? dockWidth
  const [narrow, setNarrow] = useState(() => window.innerWidth < 820)
  const drawer = !!visible && (narrow || sides[visible] === 'overlay')
  useEffect(() => {
    const resize = () => setNarrow(window.innerWidth < 820)
    function outside(event: Event) {
      if (!aside.current || aside.current.contains(event.target as Node)) return
      if (useChatLayout.getState().sideFocused) useChatLayout.setState({ sideFocused: false })
    }
    window.addEventListener('resize', resize)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    return () => {
      window.removeEventListener('resize', resize)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
    }
  }, [])
  useEffect(() => {
    if (visible) aside.current?.focus()
  }, [visible, drawer])
  function persist(value: number) {
    setDragWidth(undefined)
    useChatLayout.setState({ dockWidth: value })
  }
  if (!visible) return null
  const focus = () => {
    if (!useChatLayout.getState().sideFocused) useChatLayout.setState({ sideFocused: true })
    if (useStore.getState().focusedPanel !== 'chatside') useStore.getState().setFocusedPanel('chatside')
  }
  return (
    <>
      {drawer && (
        <button
          type="button"
          aria-label={tr('sessions.collapseChatOverlay')}
          className="fixed inset-0 z-30 bg-black/25"
          onClick={hideSide}
        />
      )}
      <aside
        ref={aside}
        tabIndex={-1}
        aria-label={drawer ? tr('sessions.chatOverlay') : tr('sessions.chatDockedOnRight')}
        data-chat-side={drawer ? 'overlay' : 'dock'}
        onPointerDownCapture={focus}
        onFocusCapture={focus}
        onKeyDown={(e) => {
          if (drawer && e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.stopPropagation()
            hideSide()
          }
        }}
        className={`flex min-h-0 shrink-0 flex-col border-l border-paper-300 bg-paper-100 outline-none ${drawer ? 'fixed inset-y-0 right-0 z-40 shadow-xl' : 'relative'}`}
        style={{ width: drawer ? 'min(100vw, 520px)' : `min(${width}px, calc(100vw - 240px))` }}
      >
        {!drawer && (
          <div
            role="separator"
            aria-label={tr('sessions.resizeChatSidebar')}
            aria-orientation="vertical"
            aria-valuenow={width}
            aria-valuemin={300}
            aria-valuemax={window.innerWidth - 240}
            tabIndex={0}
            className="absolute inset-y-0 -left-1 z-10 w-2 touch-none cursor-col-resize hover:bg-accent/25 focus-visible:bg-accent/40"
            onPointerDown={(e) => {
              if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId))
                setDragWidth(clamp(window.innerWidth - e.clientX))
            }}
            onLostPointerCapture={() => persist(width)}
            onDoubleClick={() => persist(420)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault()
                persist(clamp(width + (e.key === 'ArrowLeft' ? 20 : -20)))
              }
            }}
          />
        )}
        <header className="flex items-center gap-3 border-b border-paper-300 px-3 py-2 text-xs">
          <SessionIcon sessionKey={visible} /><Generation sessionKey={visible} />
          <select
            aria-label={tr('sessions.dockSession')}
            className="min-w-0 flex-1 bg-paper-100"
            value={visible}
            onChange={(e) => showSide(e.target.value)}
          >
            {Object.keys(sides).map((key) => (
              <option key={key} value={key}>
                {titles[key] || tr('sessions.untitledSession')}
              </option>
            ))}
          </select>
          {!narrow && (
            <button onClick={() => void moveSide(visible, drawer ? 'dock' : 'overlay')}>
              {drawer ? tr('sessions.dockRight') : tr('sessions.overlay')}
            </button>
          )}
          <button onClick={() => void moveMain(visible)}>{tr('sessions.moveToMainEditor')}</button>
          <button onClick={hideSide}>{tr('sessions.collapse')}</button>
        </header>
        <Suspense fallback={<p role="status">{tr('sessions.openingSession')}</p>}>
          <SessionTab key={visible} sessionKey={visible} paneId="side" />
        </Suspense>
      </aside>
    </>
  )
}
