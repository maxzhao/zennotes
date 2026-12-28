import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { Generation, SessionIcon } from './SessionIndicator'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ContextMenu } from '../ContextMenu'
import { CloseIcon } from '../icons'
import { resolveSessionCopyPayload, sessionIdMenuItem } from './session-id'
import { resolveSessionWorktreeBadge } from '@shared/web-chat'
import { useSupervisor } from '../supervisor/feed'
import { resolveTree, useTreeSelection } from './navigation'
import { useSessionTitles, useSummaries } from './summary'
import { useStore } from '../../store'
import { hideSide, moveMain, moveSide, releaseSide, showSide, useChatLayout } from './layout'

const SessionTab = lazy(() => import('./SessionTab'))
function clamp(width: number) {
  return Math.max(300, Math.min(width, window.innerWidth - 240))
}
export function ChatSide() {
  useLiveLocale()

  const { sides, visible, dockWidth } = useChatLayout()
  const titles = useSessionTitles()
  const summaries = useSummaries()
  const { overview } = useSupervisor()
  const selection = useTreeSelection()
  const aside = useRef<HTMLElement>(null)
  const [dragWidth, setDragWidth] = useState<number>()
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number }>()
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
        <header
          className="flex items-center gap-2 border-b border-paper-300 px-3 py-2 text-xs"
          onContextMenu={(e) => {
            e.preventDefault()
            setHeaderMenu({ x: e.clientX, y: e.clientY })
          }}
        >
          <SessionIcon sessionKey={visible} /><Generation sessionKey={visible} />
          <select
            aria-label={tr('sessions.dockSession')}
            className="min-w-0 flex-1 bg-paper-100"
            value={visible}
            onChange={(e) => showSide(e.target.value)}
          >
            {Object.keys(sides).map((key) => {
              const summary = summaries[key]
              const project = summary?.project_id
                ? overview?.fleet.find((p) => p.project_id === summary.project_id)
                : undefined
              const activeCheckout = resolveTree(project, selection)?.path
              const badge = resolveSessionWorktreeBadge(summary, project, activeCheckout)
              const baseTitle = titles[key] || tr('sessions.untitledSession')
              return (
                <option key={key} value={key}>
                  {badge ? `${baseTitle} [${badge.label}]` : baseTitle}
                </option>
              )
            })}
          </select>
          {!narrow && (
            <button
              type="button"
              className="shrink-0 whitespace-nowrap"
              onClick={() => void moveSide(visible, drawer ? 'dock' : 'overlay')}
            >
              {drawer ? tr('sessions.dockRight') : tr('sessions.overlay')}
            </button>
          )}
          <button
            type="button"
            className="shrink-0 whitespace-nowrap"
            onClick={() => void moveMain(visible)}
          >
            {tr('sessions.moveToMainEditor')}
          </button>
          <button
            type="button"
            className="shrink-0 whitespace-nowrap"
            onClick={hideSide}
          >
            {tr('sessions.collapse')}
          </button>
          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-paper-300" />
          <button
            type="button"
            data-chat-side-close=""
            aria-label={tr('sessions.close')}
            title={tr('sessions.close')}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-500 transition-colors hover:bg-paper-200 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            onClick={() => releaseSide(visible)}
          >
            <CloseIcon width={14} height={14} aria-hidden="true" />
          </button>
        </header>
        {headerMenu && (
          <ContextMenu
            x={headerMenu.x}
            y={headerMenu.y}
            items={[sessionIdMenuItem(resolveSessionCopyPayload(visible))]}
            onClose={() => setHeaderMenu(undefined)}
          />
        )}
        <Suspense fallback={<p role="status">{tr('sessions.openingSession')}</p>}>
          <SessionTab key={visible} sessionKey={visible} paneId="side" />
        </Suspense>
      </aside>
    </>
  )
}
