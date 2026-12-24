/** Pointer drag with a click threshold. Listeners live on `window` so a drag
 *  keeps tracking when the pointer leaves the grabbed element. */
export interface DragDelta {
  dx: number
  dy: number
}

export function startPointerDrag(
  event: React.PointerEvent,
  handlers: {
    onMove?: (delta: DragDelta) => void
    onEnd: (delta: DragDelta, moved: boolean, upEvent: PointerEvent) => void
    threshold?: number
  }
): void {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  const startX = event.clientX
  const startY = event.clientY
  const threshold = handlers.threshold ?? 4
  let moved = false
  const move = (e: PointerEvent): void => {
    const delta = { dx: e.clientX - startX, dy: e.clientY - startY }
    if (!moved && Math.hypot(delta.dx, delta.dy) < threshold) return
    moved = true
    handlers.onMove?.(delta)
  }
  const up = (e: PointerEvent): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
    handlers.onEnd({ dx: e.clientX - startX, dy: e.clientY - startY }, moved, e)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
}
