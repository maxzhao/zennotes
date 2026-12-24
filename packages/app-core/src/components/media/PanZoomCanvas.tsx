import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  clampDiagramZoom,
  diagramZoomLabel,
  fitDiagramToViewport,
  stepDiagramZoom,
  zoomDiagramAtPoint,
  zoomFromWheelDelta,
  type DiagramPanZoomState,
} from '../../lib/diagram-pan-zoom'

export type PanZoomBackground = 'subtle' | 'checker' | 'dark'

export interface PanZoomCanvasProps {
  /** Content rendered inside the transformable layer. */
  children: ReactNode
  /** Increment or change to trigger an automatic Fit re-measure (e.g., after image onLoad or diagram render). */
  fitTrigger?: string | number
  /** Explicit natural content dimensions when known (improves initial Fit before layout settles). */
  naturalSize?: { width: number; height: number } | null
  /** Visual backdrop behind the media surface. */
  background?: PanZoomBackground
  /** Show top control bar (default true). */
  showToolbar?: boolean
  /** Show Fit ("全部显示") button (default true). */
  showFitButton?: boolean
  /** Show 100% reset button (default true). */
  showReset100?: boolean
  /** Show - / % / + zoom controls (default true). */
  showZoomControls?: boolean
  /** Show 90° rotate button (default false). */
  showRotate?: boolean
  /** Optional fullscreen state + toggle callback for toolbar button. */
  isFullscreen?: boolean
  onToggleFullscreen?: () => void
  /** Custom content rendered on the left side of the toolbar (e.g., title, mode switch). */
  toolbarLeft?: ReactNode
  /** Custom controls rendered on the right side of the toolbar (e.g., download, copy source). */
  toolbarExtra?: ReactNode
  /** Accessible label for the interactive viewport region. */
  ariaLabel?: string
  /** Optional ref callback exposing imperative fitView(). */
  onReady?: (api: { fitView: () => void; resetOneToOne: () => void }) => void
}

const CHECKER_STYLE = {
  backgroundImage:
    'repeating-conic-gradient(rgb(128 128 128 / 0.14) 0% 25%, transparent 0% 50%)',
  backgroundSize: '20px 20px',
} as const

export function PanZoomCanvas({
  children,
  fitTrigger,
  naturalSize,
  background = 'subtle',
  showToolbar = true,
  showFitButton = true,
  showReset100 = true,
  showZoomControls = true,
  showRotate = false,
  isFullscreen,
  onToggleFullscreen,
  toolbarLeft,
  toolbarExtra,
  ariaLabel = '可缩放与拖拽画布',
  onReady,
}: PanZoomCanvasProps): JSX.Element {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)

  const [rotation, setRotation] = useState(0)
  const [transform, setTransform] = useState<DiagramPanZoomState>({
    zoom: 1,
    pan: { x: 0, y: 0 },
  })
  const transformRef = useRef(transform)
  useEffect(() => {
    transformRef.current = transform
  }, [transform])

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const panAnchorRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)
  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(null)

  const measureContent = useCallback((): { width: number; height: number } => {
    const content = contentRef.current
    if (naturalSize && naturalSize.width > 0 && naturalSize.height > 0) {
      return rotation % 180 === 90
        ? { width: naturalSize.height, height: naturalSize.width }
        : { width: naturalSize.width, height: naturalSize.height }
    }
    if (!content) return { width: 1, height: 1 }
    const img = content.querySelector('img')
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      return rotation % 180 === 90
        ? { width: img.naturalHeight, height: img.naturalWidth }
        : { width: img.naturalWidth, height: img.naturalHeight }
    }
    const svg = content.querySelector('svg')
    const zoom = Math.max(0.01, transformRef.current.zoom)
    const rawW =
      (svg ? svg.getBoundingClientRect().width / zoom : 0) ||
      content.offsetWidth ||
      content.scrollWidth ||
      1
    const rawH =
      (svg ? svg.getBoundingClientRect().height / zoom : 0) ||
      content.offsetHeight ||
      content.scrollHeight ||
      1
    return rotation % 180 === 90 ? { width: rawH, height: rawW } : { width: rawW, height: rawH }
  }, [naturalSize, rotation])

  const fitView = useCallback((): void => {
    const viewport = viewportRef.current
    if (!viewport) return
    const vRect = viewport.getBoundingClientRect()
    if (vRect.width < 2 || vRect.height < 2) return
    const content = measureContent()
    setTransform(
      fitDiagramToViewport({ width: vRect.width, height: vRect.height }, content),
    )
  }, [measureContent])

  const resetOneToOne = useCallback((): void => {
    const viewport = viewportRef.current
    if (!viewport) {
      setTransform({ zoom: 1, pan: { x: 24, y: 24 } })
      return
    }
    const vRect = viewport.getBoundingClientRect()
    const content = measureContent()
    setTransform({
      zoom: 1,
      pan: {
        x: Math.max(24, (vRect.width - content.width) / 2),
        y: Math.max(24, (vRect.height - content.height) / 2),
      },
    })
  }, [measureContent])

  useEffect(() => {
    onReady?.({ fitView, resetOneToOne })
  }, [fitView, resetOneToOne, onReady])

  const zoomFromCenter = useCallback((direction: 1 | -1): void => {
    const viewport = viewportRef.current
    if (!viewport) return
    const rect = viewport.getBoundingClientRect()
    setTransform((state) =>
      zoomDiagramAtPoint(state, stepDiagramZoom(state.zoom, direction), {
        x: rect.width / 2,
        y: rect.height / 2,
      }),
    )
  }, [])

  // Fit on mount, trigger change, rotation change, or container resize.
  useEffect(() => {
    const frame1 = requestAnimationFrame(() => requestAnimationFrame(fitView))
    return () => cancelAnimationFrame(frame1)
  }, [fitView, fitTrigger, rotation, isFullscreen])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || typeof ResizeObserver === 'undefined') return
    let frame = 0
    const observer = new ResizeObserver(() => {
      if (frame) cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fitView)
    })
    observer.observe(viewport)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [fitView])

  const handleWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault()
    const viewport = viewportRef.current
    if (!viewport) return
    const rect = viewport.getBoundingClientRect()
    const point = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    setTransform((state) =>
      zoomDiagramAtPoint(state, zoomFromWheelDelta(state.zoom, e.deltaY), point),
    )
  }, [])

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* jsdom / unsupported */
    }
    const pts = pointersRef.current
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (pts.size === 1) {
      const current = transformRef.current
      panAnchorRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: current.pan.x,
        originY: current.pan.y,
      }
      pinchRef.current = null
    } else if (pts.size === 2) {
      const [a, b] = Array.from(pts.values())
      panAnchorRef.current = null
      pinchRef.current = {
        dist: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2,
      }
    }
  }, [])

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const pts = pointersRef.current
    if (!pts.has(e.pointerId)) return
    e.preventDefault()
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (pts.size >= 2 && pinchRef.current) {
      const [a, b] = Array.from(pts.values())
      const nextDist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y))
      const nextMidX = (a.x + b.x) / 2
      const nextMidY = (a.y + b.y) / 2
      const prev = pinchRef.current
      const scaleRatio = nextDist / prev.dist
      const dx = nextMidX - prev.midX
      const dy = nextMidY - prev.midY
      pinchRef.current = { dist: nextDist, midX: nextMidX, midY: nextMidY }

      const viewport = viewportRef.current
      if (!viewport) return
      const rect = viewport.getBoundingClientRect()
      const pivot = { x: nextMidX - rect.left, y: nextMidY - rect.top }
      setTransform((state) => {
        const panned = { zoom: state.zoom, pan: { x: state.pan.x + dx, y: state.pan.y + dy } }
        return zoomDiagramAtPoint(panned, clampDiagramZoom(panned.zoom * scaleRatio), pivot)
      })
      return
    }

    const anchor = panAnchorRef.current
    if (anchor && anchor.pointerId === e.pointerId) {
      setTransform((state) => ({
        ...state,
        pan: {
          x: anchor.originX + (e.clientX - anchor.startX),
          y: anchor.originY + (e.clientY - anchor.startY),
        },
      }))
    }
  }, [])

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const pts = pointersRef.current
    pts.delete(e.pointerId)
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      /* ignore */
    }
    if (pts.size < 2) pinchRef.current = null
    if (pts.size === 1) {
      const [[id, pt]] = Array.from(pts.entries())
      const current = transformRef.current
      panAnchorRef.current = {
        pointerId: id,
        startX: pt.x,
        startY: pt.y,
        originX: current.pan.x,
        originY: current.pan.y,
      }
    } else {
      panAnchorRef.current = null
    }
  }, [])

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const viewport = viewportRef.current
      if (!viewport) return
      if (Math.abs(transformRef.current.zoom - 1.5) < 0.08) {
        fitView()
        return
      }
      const rect = viewport.getBoundingClientRect()
      const point = { x: e.clientX - rect.left, y: e.clientY - rect.top }
      setTransform((state) => zoomDiagramAtPoint(state, 1.5, point))
    },
    [fitView],
  )

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const panStep = e.shiftKey ? 80 : 32
      if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        zoomFromCenter(1)
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault()
        zoomFromCenter(-1)
      } else if (e.key === '0' || e.key.toLowerCase() === 'f') {
        e.preventDefault()
        fitView()
      } else if (e.key === '1') {
        e.preventDefault()
        resetOneToOne()
      } else if (showRotate && e.key.toLowerCase() === 'r') {
        e.preventDefault()
        setRotation((r) => (r + 90) % 360)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setTransform((s) => ({ ...s, pan: { x: s.pan.x + panStep, y: s.pan.y } }))
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setTransform((s) => ({ ...s, pan: { x: s.pan.x - panStep, y: s.pan.y } }))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setTransform((s) => ({ ...s, pan: { x: s.pan.x, y: s.pan.y + panStep } }))
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        setTransform((s) => ({ ...s, pan: { x: s.pan.x, y: s.pan.y - panStep } }))
      }
    },
    [fitView, resetOneToOne, showRotate, zoomFromCenter],
  )

  const bgClass =
    background === 'dark'
      ? 'bg-black/90'
      : background === 'checker'
        ? 'bg-paper-100'
        : 'bg-paper-50/90'

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {showToolbar && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-paper-300/70 bg-paper-50/95 px-3 py-1.5 text-xs">
          {toolbarLeft && <div className="flex items-center gap-2">{toolbarLeft}</div>}
          <span className="mr-auto hidden text-[11px] text-ink-500 md:inline">
            滚轮/双指缩放 · 拖拽平移 · 双击切换
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {showFitButton && (
              <button
                type="button"
                className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 font-medium text-ink-800 hover:bg-paper-200"
                onClick={fitView}
                title="全部显示 (0 / F)"
              >
                全部显示
              </button>
            )}
            {showReset100 && (
              <button
                type="button"
                className="rounded-md border border-paper-300 bg-paper-100 px-2 py-1 text-ink-700 hover:bg-paper-200"
                onClick={resetOneToOne}
                title="原始大小 100% (1)"
              >
                100%
              </button>
            )}
            {showZoomControls && (
              <div className="inline-flex items-center overflow-hidden rounded-md border border-paper-300 bg-paper-100">
                <button
                  type="button"
                  aria-label="缩小"
                  className="px-2 py-1 hover:bg-paper-200"
                  onClick={() => zoomFromCenter(-1)}
                >
                  −
                </button>
                <span className="min-w-[46px] border-x border-paper-300/70 px-1.5 py-1 text-center font-mono text-[11px]">
                  {diagramZoomLabel(transform.zoom)}
                </span>
                <button
                  type="button"
                  aria-label="放大"
                  className="px-2 py-1 hover:bg-paper-200"
                  onClick={() => zoomFromCenter(1)}
                >
                  +
                </button>
              </div>
            )}
            {showRotate && (
              <button
                type="button"
                className="rounded-md border border-paper-300 bg-paper-100 px-2 py-1 text-ink-700 hover:bg-paper-200"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                title="顺时针旋转 90° (R)"
              >
                旋转{rotation ? ` ${rotation}°` : ''}
              </button>
            )}
            {toolbarExtra}
            {onToggleFullscreen && (
              <button
                type="button"
                aria-pressed={Boolean(isFullscreen)}
                className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 text-ink-700 hover:bg-paper-200"
                onClick={onToggleFullscreen}
              >
                {isFullscreen ? '还原' : '全屏'}
              </button>
            )}
          </div>
        </div>
      )}
      <div
        ref={viewportRef}
        tabIndex={0}
        role="region"
        aria-label={ariaLabel}
        className={`relative min-h-0 flex-1 cursor-grab overflow-hidden active:cursor-grabbing ${bgClass}`}
        style={{
          touchAction: 'none',
          ...(background === 'checker' ? CHECKER_STYLE : undefined),
        }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        onKeyDown={handleKeyDown}
      >
        <div
          ref={contentRef}
          className="inline-block origin-top-left will-change-transform"
          style={{
            transform: `translate(${transform.pan.x}px, ${transform.pan.y}px) scale(${transform.zoom})`,
          }}
        >
          <div
            style={
              rotation
                ? {
                    transform: `rotate(${rotation}deg)`,
                    transformOrigin: 'center center',
                  }
                : undefined
            }
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  )
}
