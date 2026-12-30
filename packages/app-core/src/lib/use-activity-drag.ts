import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { movePin } from './activity-order'

const HOLD_MS = 300
const SLOP = 5
const UNPIN_MARGIN = 12

interface Gesture {
  pointer: number
  capture: HTMLElement
  scroller: HTMLElement | null
  id?: string
  x: number
  y: number
  phase: 'pending' | 'scrolling' | 'dragging'
  timer?: ReturnType<typeof setTimeout>
}

type Drop = { kind: 'pin'; before: string | null } | { kind: 'unpin' } | null

export type ActivityDragOrientation = 'vertical' | 'horizontal'

function dropAt(
  bar: HTMLElement,
  id: string,
  pinned: boolean,
  x: number,
  y: number,
  orientation: ActivityDragOrientation,
): Drop {
  const bounds = bar.getBoundingClientRect()
  const outside =
    orientation === 'horizontal'
      ? y < bounds.top - UNPIN_MARGIN || y > bounds.bottom + UNPIN_MARGIN || x < bounds.left || x > bounds.right
      : x < bounds.left - UNPIN_MARGIN || x > bounds.right + UNPIN_MARGIN || y < bounds.top || y > bounds.bottom
  if (outside) return pinned ? { kind: 'unpin' } : null

  const zone = bar.querySelector<HTMLElement>('[data-zone=pinned]')!
  const rect = zone.getBoundingClientRect()
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null

  // Use a visible neighbor, not an array index: some saved pins belong to other workspaces.
  for (const row of zone.querySelectorAll<HTMLElement>('[data-activity-id]')) {
    const other = row.dataset.activityId
    if (!other || other === id) continue
    const box = row.getBoundingClientRect()
    if (orientation === 'horizontal' ? x < box.left + box.width / 2 : y < box.top + box.height / 2) {
      return { kind: 'pin', before: other }
    }
  }
  return { kind: 'pin', before: null }
}

export function useActivityDrag(
  pins: string[],
  save: (ids: string[]) => void,
  orientation: ActivityDragOrientation = 'vertical',
) {
  const gesture = useRef<Gesture | null>(null)
  const suppressClick = useRef(false)
  const [active, setActive] = useState<string | null>(null)
  const [drop, setDrop] = useState<Drop>(null)

  function reset() {
    const state = gesture.current
    if (!state) return
    gesture.current = null
    clearTimeout(state.timer)
    if (state.capture.hasPointerCapture?.(state.pointer)) state.capture.releasePointerCapture(state.pointer)
    setActive(null)
    setDrop(null)
  }

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') reset()
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', reset)
      reset()
    }
  }, [])

  // React delegates the portalled grid's events to the same nav as the rail buttons.
  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0 || gesture.current) return
    suppressClick.current = false
    const target = event.target as Element
    const item = target.closest<HTMLElement>('[data-activity-id]')
    const scroller = target.closest<HTMLElement>('[data-activity-scroll]')
    const capture = target.closest('button') ?? item ?? scroller
    if (!capture || (!item && !scroller)) return

    const bar = event.currentTarget
    const state: Gesture = {
      pointer: event.pointerId,
      capture,
      scroller,
      id: item?.dataset.activityId,
      x: event.clientX,
      y: event.clientY,
      phase: 'pending',
    }
    gesture.current = state
    // Keep ordinary clicks on the button. On pickup, transfer to the stable rail so
    // an expanding empty pin target or a collapsing grid can't interrupt the drop.
    capture.setPointerCapture?.(state.pointer)
    if (state.id) {
      const id = state.id
      state.timer = setTimeout(() => {
        state.phase = 'dragging'
        suppressClick.current = true
        state.capture = bar
        bar.setPointerCapture?.(state.pointer)
        setActive(id)
      }, HOLD_MS)
    }
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const state = gesture.current
    if (!state || state.pointer !== event.pointerId) return
    const { clientX: x, clientY: y } = event
    if (state.phase === 'pending') {
      if (Math.hypot(x - state.x, y - state.y) <= SLOP) return
      clearTimeout(state.timer)
      state.phase = 'scrolling'
      suppressClick.current = true
    }
    event.preventDefault()
    if (state.phase === 'scrolling') {
      if (state.scroller) {
        if (orientation === 'horizontal') state.scroller.scrollLeft += state.x - x
        else state.scroller.scrollTop += state.y - y
      }
      state.x = x
      state.y = y
    } else if (state.id) {
      setDrop(dropAt(event.currentTarget, state.id, pins.includes(state.id), x, y, orientation))
    }
  }

  function onPointerUp(event: PointerEvent<HTMLElement>) {
    const state = gesture.current
    if (!state || state.pointer !== event.pointerId) return
    reset()
    if (state.phase !== 'dragging' || !state.id) return
    const { clientX: x, clientY: y } = event
    if (Math.hypot(x - state.x, y - state.y) <= SLOP) return
    const dest = dropAt(event.currentTarget, state.id, pins.includes(state.id), x, y, orientation)
    if (!dest) return
    const next = movePin(pins, state.id, dest.kind === 'pin' ? dest.before : undefined)
    if (next.length !== pins.length || next.some((id, i) => id !== pins[i])) save(next)
  }

  function onPointerCancel(event: PointerEvent<HTMLElement>) {
    if (gesture.current?.pointer === event.pointerId) reset()
  }

  function onLostPointerCapture(event: PointerEvent<HTMLElement>) {
    // Losing the original button's capture during the transfer is expected.
    if (event.target === gesture.current?.capture) onPointerCancel(event)
  }

  function onClickCapture(event: MouseEvent) {
    if (suppressClick.current && event.detail !== 0) {
      suppressClick.current = false
      event.preventDefault()
      event.stopPropagation()
    }
  }

  return {
    active,
    drop,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture, onClickCapture },
  }
}
