import { getLocale, t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { Generation, SessionIcon, WorktreeBadge } from './SessionIndicator'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { ContextMenu } from '../ContextMenu'
import { CloseIcon } from '../icons'
import { Glyph } from '../supervisor/Glyph'
import { HoverCard, HoverCardContent } from '../ui/HoverCard'
import { copyMaxaLink } from '../../lib/navigate-maxa-link'
import { resolveSessionCopyPayload, sessionIdMenuItem } from './session-id'
import { resolveSessionWorktreeBadge } from '@shared/web-chat'
import { useSupervisor } from '../supervisor/feed'
import { resolveTree, useTreeSelection } from './navigation'
import { useSessionTitles, useSummaries } from './summary'
import { activityBarThickness, useActivityBarPrefs } from '../../lib/activity-bar-prefs'
import { useStore } from '../../store'
import {
  clampOverlayPos,
  clampOverlayWidth,
  DEFAULT_OVERLAY_WIDTH,
  hideSide,
  moveMain,
  moveSide,
  OVERLAY_MARGIN,
  OVERLAY_WIDTH_MIN,
  releaseSide,
  showSide,
  useChatLayout,
  type OverlayPos,
} from './layout'
import { ChatSideHeaderContext, type SideHeaderControls, type SideHeaderSessionItem } from './side-header-context'
import { SideSessionSwitcher } from './SideSessionSwitcher'
import { chatTabPath } from '@shared/web-chat'
import { TabInstanceContext, tabInstanceIdForSide } from '../../lib/tab-ui-state'

const SessionTab = lazy(() => import('./SessionTab'))
const DEFAULT_DOCK_WIDTH = 420

function clampDockWidth(width: number) {
  return Math.max(300, Math.min(width, Math.max(300, window.innerWidth - 240)))
}

function SideFallbackHeader({ controls }: { controls: SideHeaderControls }) {
  useLiveLocale()
  const isEn = getLocale() === 'en-US'
  const activeItem = controls.sessions.find((s) => s.key === controls.sessionKey)
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number }>()
  return (
    <>
      <header
        className="zn-chat-header"
        data-merged="true"
        data-side-mode={controls.mode}
        data-side-floating={controls.floating ? 'true' : undefined}
        data-side-drag-handle={controls.floating ? '' : undefined}
        onPointerDown={controls.floating ? controls.dragProps?.onPointerDown : undefined}
        onContextMenu={(e) => {
          e.preventDefault()
          setHeaderMenu({ x: e.clientX, y: e.clientY })
        }}
      >
        <div className="zn-chat-header-main">
          {controls.floating && (
            <button
              type="button"
              data-side-grip=""
              aria-label={isEn ? 'Drag window' : '拖拽浮窗'}
              className="zn-side-grip"
              onDoubleClick={controls.dragProps?.onDoubleClick}
            >
              <Glyph name="grip-vertical" size={14} />
            </button>
          )}
          <SessionIcon sessionKey={controls.sessionKey} />
          <h2 className="min-w-0 flex-1 truncate font-semibold">
            {activeItem?.title || tr('sessions.untitledSession')}
          </h2>
          <SideSessionSwitcher
            sessions={controls.sessions}
            activeKey={controls.sessionKey}
            onSelect={controls.onSelectSession}
          />
          <Generation sessionKey={controls.sessionKey} />
          {activeItem?.worktreeBadge && <WorktreeBadge badge={activeItem.worktreeBadge} compact />}
        </div>
        <div className="zn-chat-header-controls">
          {!controls.narrow && (
            <HoverCard
              content={
                <HoverCardContent
                  title={controls.mode === 'overlay' ? tr('sessions.dockRight') : tr('sessions.overlay')}
                  icon={<Glyph name={controls.mode === 'overlay' ? 'panel-right-dock' : 'pip-float'} size={12} />}
                />
              }
            >
              <button
                type="button"
                className="zn-merged-btn"
                aria-label={controls.mode === 'overlay' ? tr('sessions.dockRight') : tr('sessions.overlay')}
                onClick={controls.onToggleMode}
              >
                <Glyph name={controls.mode === 'overlay' ? 'panel-right-dock' : 'pip-float'} size={14} />
              </button>
            </HoverCard>
          )}
          <HoverCard content={<HoverCardContent title={tr('sessions.moveToMainEditor')} icon={<Glyph name="move-to-main" size={12} />} />}>
            <button
              type="button"
              className="zn-merged-btn"
              aria-label={tr('sessions.moveToMainEditor')}
              onClick={controls.onMoveMain}
            >
              <Glyph name="move-to-main" size={14} />
            </button>
          </HoverCard>
          <HoverCard content={<HoverCardContent title={tr('sessions.collapse')} icon={<Glyph name="panel-right-collapse" size={12} />} />}>
            <button
              type="button"
              className="zn-merged-btn"
              aria-label={tr('sessions.collapse')}
              onClick={controls.onCollapse}
            >
              <Glyph name="panel-right-collapse" size={14} />
            </button>
          </HoverCard>
          <span aria-hidden="true" className="zn-merged-sep" />
          <HoverCard
            content={
              <HoverCardContent
                title={isEn ? 'Close current session' : '关闭当前会话'}
                icon={<Glyph name="close" size={12} />}
              />
            }
          >
            <button
              type="button"
              data-chat-side-close=""
              aria-label={isEn ? 'Close current session' : '关闭当前会话'}
              className="zn-merged-btn zn-merged-close"
              onClick={controls.onClose}
            >
              <CloseIcon width={14} height={14} aria-hidden="true" />
            </button>
          </HoverCard>
        </div>
      </header>
      {headerMenu && (
        <ContextMenu
          x={headerMenu.x}
          y={headerMenu.y}
          items={[
            {
              label: isEn ? 'Copy deep link' : '复制会话深链',
              onSelect: () => {
                copyMaxaLink({ kind: 'chat', sessionKey: controls.sessionKey }, '会话')
              },
            },
            sessionIdMenuItem(resolveSessionCopyPayload(controls.sessionKey)),
          ]}
          onClose={() => setHeaderMenu(undefined)}
        />
      )}
    </>
  )
}

export function ChatSide() {
  useLiveLocale()

  const { sides, visible, dockWidth, overlayWidth, overlayPos } = useChatLayout()
  const abStyle = useActivityBarPrefs((s) => s.style)
  const abSize = useActivityBarPrefs((s) => s.size)
  const abPosition = useActivityBarPrefs((s) => s.position)
  const abHidden = useActivityBarPrefs((s) => s.hidden)
  const zenMode = useStore((s) => s.zenMode)
  const maximizedPaneId = useStore((s) => s.maximizedPaneId)
  const hiddenByZoom = !!maximizedPaneId
  const rightBarOffset =
    !zenMode && !hiddenByZoom && abPosition === 'right' && !abHidden
      ? activityBarThickness(abSize, abStyle, abPosition)
      : 0
  const titles = useSessionTitles()
  const summaries = useSummaries()
  const { overview } = useSupervisor()
  const selection = useTreeSelection()
  const aside = useRef<HTMLElement>(null)
  const [dragDockWidth, setDragDockWidth] = useState<number>()
  const [dragOverlayWidth, setDragOverlayWidth] = useState<number>()
  const [dragOverlayPos, setDragOverlayPos] = useState<OverlayPos>()
  const [dragging, setDragging] = useState(false)
  const dragCleanupRef = useRef<(() => void) | null>(null)
  const resizeRightRef = useRef<number | null>(null)
  const [narrow, setNarrow] = useState(() => window.innerWidth < 820)
  const [viewport, setViewport] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }))

  const isOverlayMode = !!visible && (narrow || sides[visible] === 'overlay')
  const isSheet = !!visible && narrow
  const isFloating = !!visible && !narrow && sides[visible] === 'overlay'

  const effectiveDockWidth = dragDockWidth ?? dockWidth
  const effectiveOverlayWidth = clampOverlayWidth(dragOverlayWidth ?? overlayWidth ?? DEFAULT_OVERLAY_WIDTH, viewport.w)
  const effectiveOverlayPos = useMemo(() => {
    const raw = dragOverlayPos ?? overlayPos
    if (!raw) return undefined
    return clampOverlayPos(raw, effectiveOverlayWidth, aside.current?.offsetHeight || 560, viewport.w, viewport.h)
  }, [dragOverlayPos, overlayPos, effectiveOverlayWidth, viewport.w, viewport.h])

  useEffect(() => {
    const resize = () => {
      setNarrow(window.innerWidth < 820)
      setViewport({ w: window.innerWidth, h: window.innerHeight })
    }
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
      dragCleanupRef.current?.()
    }
  }, [])

  useEffect(() => {
    if (visible) aside.current?.focus()
  }, [visible, isOverlayMode])

  const sideSessions = useMemo<SideHeaderSessionItem[]>(
    () =>
      Object.keys(sides).map((key) => {
        const summary = summaries[key]
        const project = summary?.project_id
          ? overview?.fleet.find((p) => p.project_id === summary.project_id)
          : undefined
        const activeCheckout = resolveTree(project, selection)?.path
        const worktreeBadge = resolveSessionWorktreeBadge(summary, project, activeCheckout)
        return {
          key,
          title: titles[key] || tr('sessions.untitledSession'),
          worktreeBadge,
        }
      }),
    [sides, summaries, overview, selection, titles],
  )

  const handleResetOverlay = useCallback(() => {
    setDragOverlayPos(undefined)
    setDragOverlayWidth(undefined)
    useChatLayout.setState({ overlayPos: undefined, overlayWidth: DEFAULT_OVERLAY_WIDTH })
  }, [])

  const handleDragPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (!isFloating || e.button !== 0) return
      const target = e.target as Element | null
      const onGrip = !!target?.closest?.('[data-side-grip]')
      if (!onGrip && target?.closest?.('button, input, select, textarea, a, [role="button"], [data-no-drag]')) {
        return
      }
      const node = aside.current
      if (!node) return
      e.preventDefault()
      e.stopPropagation()
      dragCleanupRef.current?.()
      const rect = node.getBoundingClientRect()
      const offsetX = e.clientX - rect.left
      const offsetY = e.clientY - rect.top
      const panelW = rect.width || effectiveOverlayWidth
      const panelH = rect.height || 560
      let latest: OverlayPos = clampOverlayPos(
        { x: rect.left, y: rect.top },
        panelW,
        panelH,
        window.innerWidth,
        window.innerHeight,
      )
      setDragging(true)
      setDragOverlayPos(latest)

      const onMove = (ev: PointerEvent) => {
        latest = clampOverlayPos(
          { x: ev.clientX - offsetX, y: ev.clientY - offsetY },
          panelW,
          panelH,
          window.innerWidth,
          window.innerHeight,
        )
        setDragOverlayPos(latest)
      }
      const finish = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', finish)
        window.removeEventListener('pointercancel', finish)
        dragCleanupRef.current = null
        setDragging(false)
        setDragOverlayPos(undefined)
        useChatLayout.setState({ overlayPos: latest })
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', finish)
      window.addEventListener('pointercancel', finish)
      dragCleanupRef.current = finish
    },
    [isFloating, effectiveOverlayWidth],
  )

  const handleDragDoubleClick = useCallback(
    (e: ReactMouseEvent<HTMLElement>) => {
      if (!isFloating) return
      e.stopPropagation()
      handleResetOverlay()
    },
    [isFloating, handleResetOverlay],
  )

  function persistDockWidth(value: number) {
    setDragDockWidth(undefined)
    useChatLayout.setState({ dockWidth: value })
  }

  function persistOverlayResize(nextW: number, nextPos?: OverlayPos) {
    resizeRightRef.current = null
    setDragOverlayWidth(undefined)
    setDragOverlayPos(undefined)
    useChatLayout.setState({
      overlayWidth: nextW,
      ...(nextPos ? { overlayPos: nextPos } : {}),
    })
  }

  const sideHeaderControls = useMemo<SideHeaderControls | null>(() => {
    if (!visible) return null
    return {
      sessionKey: visible,
      mode: isOverlayMode ? 'overlay' : 'dock',
      narrow,
      floating: isFloating,
      sessions: sideSessions,
      onSelectSession: (key) => showSide(key),
      onToggleMode: () => void moveSide(visible, isOverlayMode ? 'dock' : 'overlay'),
      onMoveMain: () => void moveMain(visible),
      onCollapse: () => hideSide(),
      onClose: () => releaseSide(visible),
      onResetOverlay: isFloating ? handleResetOverlay : undefined,
      dragProps: isFloating
        ? {
            onPointerDown: handleDragPointerDown,
            onDoubleClick: handleDragDoubleClick,
          }
        : undefined,
      dragging,
    }
  }, [
    visible,
    isOverlayMode,
    narrow,
    isFloating,
    sideSessions,
    handleResetOverlay,
    handleDragPointerDown,
    handleDragDoubleClick,
    dragging,
  ])

  if (!visible || !sideHeaderControls) return null

  const focus = () => {
    if (!useChatLayout.getState().sideFocused) useChatLayout.setState({ sideFocused: true })
    if (useStore.getState().focusedPanel !== 'chatside') useStore.getState().setFocusedPanel('chatside')
  }

  const asideStyle = isSheet
    ? { width: 'min(100vw, 520px)' }
    : isFloating
      ? {
          width: `${effectiveOverlayWidth}px`,
          maxHeight: 'calc(100vh - 24px)',
          height: 'min(calc(100vh - 32px), 760px)',
          top: `${effectiveOverlayPos ? effectiveOverlayPos.y : 16}px`,
          ...(effectiveOverlayPos ? { left: `${effectiveOverlayPos.x}px` } : { right: `${rightBarOffset + 16}px` }),
        }
      : { width: `min(${effectiveDockWidth}px, calc(100vw - 240px))` }

  const resizeCurrent = isFloating ? effectiveOverlayWidth : effectiveDockWidth
  const resizeMax = isFloating
    ? Math.max(OVERLAY_WIDTH_MIN, viewport.w - OVERLAY_MARGIN * 2)
    : Math.max(300, viewport.w - 240)

  return (
    <ChatSideHeaderContext.Provider value={sideHeaderControls}>
      {isSheet && !hiddenByZoom && (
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
        aria-hidden={hiddenByZoom || undefined}
        aria-label={isOverlayMode ? tr('sessions.chatOverlay') : tr('sessions.chatDockedOnRight')}
        data-chat-side={isOverlayMode ? 'overlay' : 'dock'}
        data-chat-floating={isFloating ? 'true' : undefined}
        data-chat-hidden-by-zoom={hiddenByZoom ? 'true' : undefined}
        onPointerDownCapture={focus}
        onFocusCapture={focus}
        onKeyDown={(e) => {
          if (hiddenByZoom) return
          if (isOverlayMode && e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.stopPropagation()
            hideSide()
          }
        }}
        className={`flex min-h-0 shrink-0 flex-col bg-paper-100 outline-none ${
          isSheet
            ? 'fixed inset-y-0 right-0 z-40 border-l border-paper-300 shadow-xl'
            : isFloating
              ? 'zn-floating-side fixed z-40 overflow-hidden rounded-xl border border-paper-300 shadow-float'
              : 'relative border-l border-paper-300'
        }`}
        style={hiddenByZoom ? { ...asideStyle, display: 'none' } : asideStyle}
      >
        {!isSheet && (
          <div
            role="separator"
            aria-label={tr('sessions.resizeChatSidebar')}
            aria-orientation="vertical"
            aria-valuenow={resizeCurrent}
            aria-valuemin={300}
            aria-valuemax={resizeMax}
            tabIndex={0}
            className="zn-side-resize-handle absolute inset-y-0 z-10 w-2 touch-none cursor-col-resize hover:bg-accent/25 focus-visible:bg-accent/40"
            style={{ left: isFloating ? 0 : '-4px' }}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              if (isFloating && aside.current) {
                const rect = aside.current.getBoundingClientRect()
                resizeRightRef.current = rect.right
              }
              e.currentTarget.setPointerCapture?.(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) return
              if (isFloating) {
                const rightEdge = resizeRightRef.current ?? viewport.w - (rightBarOffset + 16)
                const nextW = clampOverlayWidth(rightEdge - e.clientX, window.innerWidth)
                setDragOverlayWidth(nextW)
                if (overlayPos || dragOverlayPos) {
                  const nextX = Math.max(OVERLAY_MARGIN, Math.round(rightEdge - nextW))
                  const currentY = dragOverlayPos?.y ?? overlayPos?.y ?? 16
                  setDragOverlayPos({ x: nextX, y: currentY })
                }
              } else {
                setDragDockWidth(clampDockWidth(window.innerWidth - e.clientX))
              }
            }}
            onLostPointerCapture={() => {
              if (isFloating) {
                persistOverlayResize(effectiveOverlayWidth, dragOverlayPos)
              } else {
                persistDockWidth(effectiveDockWidth)
              }
            }}
            onDoubleClick={() => {
              if (isFloating) {
                persistOverlayResize(DEFAULT_OVERLAY_WIDTH)
              } else {
                persistDockWidth(DEFAULT_DOCK_WIDTH)
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault()
                const delta = e.key === 'ArrowLeft' ? 20 : -20
                if (isFloating) {
                  const nextW = clampOverlayWidth(effectiveOverlayWidth + delta, window.innerWidth)
                  const nextPos = overlayPos
                    ? clampOverlayPos(
                        { x: overlayPos.x + (effectiveOverlayWidth - nextW), y: overlayPos.y },
                        nextW,
                        aside.current?.offsetHeight || 560,
                        window.innerWidth,
                        window.innerHeight,
                      )
                    : undefined
                  persistOverlayResize(nextW, nextPos)
                } else {
                  persistDockWidth(clampDockWidth(effectiveDockWidth + delta))
                }
              }
            }}
          />
        )}
        <Suspense
          fallback={
            <div className="flex min-h-0 flex-1 flex-col">
              <SideFallbackHeader controls={sideHeaderControls} />
              <p role="status" className="p-3 text-xs text-ink-500">
                {tr('sessions.openingSession')}
              </p>
            </div>
          }
        >
          <TabInstanceContext.Provider
            value={{
              instanceId: tabInstanceIdForSide(visible),
              paneId: 'side',
              path: chatTabPath(visible),
              canonicalPath: chatTabPath(visible),
              kind: 'side',
            }}
          >
            <SessionTab key={visible} sessionKey={visible} paneId="side" />
          </TabInstanceContext.Provider>
        </Suspense>
      </aside>
    </ChatSideHeaderContext.Provider>
  )
}
