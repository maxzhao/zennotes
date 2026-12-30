import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

const VIEWPORT_MARGIN = 8
const TRIGGER_GAP = 6

interface PopoverGeometry {
  left: number
  top: number
  maxHeight: number
  placement: 'top' | 'bottom'
  measured: boolean
}

function computeInitialGeometry(anchor: DOMRect | undefined, maxH: number): PopoverGeometry {
  if (!anchor || typeof window === 'undefined') {
    return { left: VIEWPORT_MARGIN, top: VIEWPORT_MARGIN, maxHeight: maxH, placement: 'bottom', measured: false }
  }
  const vh = window.innerHeight
  const spaceBelow = Math.max(0, vh - anchor.bottom - TRIGGER_GAP - VIEWPORT_MARGIN)
  const spaceAbove = Math.max(0, anchor.top - TRIGGER_GAP - VIEWPORT_MARGIN)
  const flipTop = spaceBelow < Math.min(maxH, 220) && spaceAbove > spaceBelow
  return {
    left: Math.max(VIEWPORT_MARGIN, anchor.left),
    top: flipTop ? Math.max(VIEWPORT_MARGIN, anchor.top - TRIGGER_GAP) : anchor.bottom + TRIGGER_GAP,
    maxHeight: Math.max(120, Math.min(maxH, flipTop ? spaceAbove : spaceBelow)),
    placement: flipTop ? 'top' : 'bottom',
    measured: false,
  }
}

export function AnchoredPopover({
  anchorRef,
  open,
  onClose,
  ariaLabel,
  className = '',
  width = 300,
  maxHeight = 420,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>
  open: boolean
  onClose: () => void
  ariaLabel: string
  className?: string
  width?: number
  maxHeight?: number
  children: ReactNode
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const [geo, setGeo] = useState<PopoverGeometry>(() =>
    computeInitialGeometry(anchorRef.current?.getBoundingClientRect(), maxHeight),
  )

  const updatePosition = useCallback(() => {
    const anchorEl = anchorRef.current
    const panelEl = panelRef.current
    if (!anchorEl || !panelEl) return
    const anchor = anchorEl.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const panelW = Math.min(panelEl.offsetWidth || width, Math.max(160, vw - VIEWPORT_MARGIN * 2))

    // Prefer left-aligned to trigger; flip to right-aligned if overflowing right edge; clamp both sides.
    let left = anchor.left
    if (left + panelW > vw - VIEWPORT_MARGIN) {
      left = anchor.right - panelW
    }
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - panelW - VIEWPORT_MARGIN))

    const spaceBelow = Math.max(0, vh - anchor.bottom - TRIGGER_GAP - VIEWPORT_MARGIN)
    const spaceAbove = Math.max(0, anchor.top - TRIGGER_GAP - VIEWPORT_MARGIN)
    const naturalH = Math.min(panelEl.scrollHeight || panelEl.offsetHeight || maxHeight, maxHeight)
    const flipTop = naturalH > spaceBelow && spaceAbove > spaceBelow
    const placement: 'top' | 'bottom' = flipTop ? 'top' : 'bottom'
    const availH = Math.max(120, Math.min(maxHeight, flipTop ? spaceAbove : spaceBelow))
    const renderedH = Math.min(panelEl.offsetHeight || naturalH, availH)
    const rawTop = flipTop ? anchor.top - TRIGGER_GAP - renderedH : anchor.bottom + TRIGGER_GAP
    const top = Math.max(VIEWPORT_MARGIN, Math.min(rawTop, Math.max(VIEWPORT_MARGIN, vh - renderedH - VIEWPORT_MARGIN)))

    setGeo((prev) =>
      prev.measured &&
      prev.left === left &&
      prev.top === top &&
      prev.maxHeight === availH &&
      prev.placement === placement
        ? prev
        : { left, top, maxHeight: availH, placement, measured: true },
    )
  }, [anchorRef, maxHeight, width])

  useLayoutEffect(() => {
    if (!open) return
    updatePosition()

    const panel = panelRef.current
    let ro: ResizeObserver | undefined
    if (panel && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => updatePosition())
      ro.observe(panel)
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
        anchorRef.current?.focus?.()
      }
    }
    const onDown = (e: Event) => {
      const target = e.target as Node | null
      if (!target) return
      if (panelRef.current?.contains(target) || anchorRef.current?.contains(target)) return
      onCloseRef.current()
    }
    const onScroll = (e: Event) => {
      const target = e.target as Node | null
      // Ignore scrolling inside the popover itself or unrelated scroll containers.
      if (target && panelRef.current?.contains(target)) return
      const anchor = anchorRef.current
      if (target && anchor && typeof target.contains === 'function' && !target.contains(anchor)) return
      onCloseRef.current()
    }
    const onResize = () => updatePosition()

    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      ro?.disconnect()
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [open, anchorRef, updatePosition])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={ariaLabel}
      data-anchored-popover=""
      data-placement={geo.placement}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      className={`fixed max-w-[calc(100vw-16px)] rounded-xl bg-paper-100 text-ink-900 shadow-float ring-1 ring-paper-300 ${className}`}
      style={{
        left: `${geo.left}px`,
        top: `${geo.top}px`,
        width: `${width}px`,
        maxHeight: `${geo.maxHeight}px`,
        zIndex: 200,
        backgroundColor: 'rgb(var(--z-bg))',
        color: 'rgb(var(--z-fg))',
        visibility: geo.measured ? 'visible' : 'hidden',
      }}
    >
      {children}
    </div>,
    document.body,
  )
}
