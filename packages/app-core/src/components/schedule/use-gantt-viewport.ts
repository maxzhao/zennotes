import { useCallback, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { diffDaysIso } from '@shared/schedule'

const MIN_SCALE = 0.4, MAX_SCALE = 4
const interactive = 'button, a, input, select, textarea, summary, [role="button"], [role="checkbox"], [draggable="true"], [contenteditable="true"]'

/** The fixed label column is not part of the zoomable timeline. */
export function useGanttViewport(basePx: number, labelWidth: number, from: string, anchor: string, navigation: number) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const [panning, setPanning] = useState(false)
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number }>()
  const pending = useRef<{ offset: number; day: number; from: string }>()
  const previous = useRef<{ from: string; dayPx: number; navigation: number; anchor: string }>()
  const dayPx = basePx * scale

  const zoomBy = useCallback((factor: number | 'reset', clientX?: number) => {
    const el = scrollRef.current
    if (!el) return
    const usable = Math.max(0, el.clientWidth - labelWidth)
    const offset = clientX === undefined ? usable / 2 : Math.max(0, Math.min(usable, clientX - el.getBoundingClientRect().left - labelWidth))
    pending.current = { from, offset, day: (el.scrollLeft + offset) / dayPx }
    setScale(cur => factor === 'reset' ? 1 : Math.max(MIN_SCALE, Math.min(MAX_SCALE, cur * factor)))
  }, [from, dayPx, labelWidth])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const prev = previous.current
    const center = Math.max(0, el.clientWidth - labelWidth) / 2
    if (!prev || prev.navigation !== navigation || prev.anchor !== anchor) {
      el.scrollLeft = (diffDaysIso(from, anchor) + 0.5) * dayPx - center
    } else if (prev.from !== from || prev.dayPx !== dayPx) {
      const focus = pending.current ?? { from: prev.from, offset: center, day: (el.scrollLeft + center) / prev.dayPx }
      el.scrollLeft = (diffDaysIso(from, focus.from) + focus.day) * dayPx - focus.offset
    }
    previous.current = { from, dayPx, navigation, anchor }
    pending.current = undefined
  }, [anchor, from, dayPx, navigation, labelWidth])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const wheel = (event: WheelEvent) => {
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault() // includes Chromium trackpad pinch; don't zoom the entire page
        zoomBy(Math.exp(-Math.max(-300, Math.min(300, event.deltaY * unit)) * 0.0025), event.clientX)
      } else if (event.shiftKey || (event.deltaX !== 0 && Math.abs(event.deltaX) >= Math.abs(event.deltaY))) {
        event.preventDefault()
        el.scrollLeft += (event.shiftKey ? event.deltaX || event.deltaY : event.deltaX) * unit
      }
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [zoomBy])

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget, rect = el.getBoundingClientRect()
    if (e.pointerType !== 'mouse' || e.button !== 0 || (e.target as Element).closest(interactive) ||
        e.clientX < rect.left + labelWidth || e.clientX >= rect.left + el.clientWidth || e.clientY >= rect.top + el.clientHeight) return
    e.preventDefault()
    el.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop }
    setPanning(true)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const pan = drag.current
    if (pan?.id !== e.pointerId) return
    e.currentTarget.scrollTo(pan.left + pan.x - e.clientX, pan.top + pan.y - e.clientY)
  }
  const finish = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return
    drag.current = undefined
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    setPanning(false)
  }
  return { scrollRef, scale, dayPx, zoomBy, panning, minScale: scale <= MIN_SCALE, maxScale: scale >= MAX_SCALE,
    panHandlers: { onPointerDown, onPointerMove, onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish } }
}
