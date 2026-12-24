import { createContext, useContext, useLayoutEffect, type RefObject } from 'react'
import { recallTabScroll, rememberTabScroll, tabScrollKey } from './tab-scroll-memory'

export const PaneScrollContext = createContext({ paneId: '', tabPath: '' })

/** Restore once content is tall enough. A wheel, touch, drag or key always
 * wins over delayed measurement (images, diagrams and asynchronous lists). */
export function restoreWhenReady(el: HTMLElement, top: number, applied?: (top: number) => void): () => void {
  let observer: ResizeObserver | undefined
  let changes: MutationObserver | undefined
  const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown']
  const stop = () => {
    observer?.disconnect()
    changes?.disconnect()
    for (const event of inputs) el.removeEventListener(event, stop)
  }
  const restore = () => {
    el.scrollTop = top
    applied?.(el.scrollTop)
    if (Math.abs(el.scrollTop - top) < 1) stop()
  }
  if (top > 0 && typeof ResizeObserver !== 'undefined') {
    for (const event of inputs) el.addEventListener(event, stop, { passive: true })
    observer = new ResizeObserver(restore)
    observer.observe(el)
    const observeContent = () => {
      if (el.firstElementChild) observer?.observe(el.firstElementChild)
      if (el.lastElementChild) observer?.observe(el.lastElementChild)
    }
    observeContent()
    changes = new MutationObserver(() => { observeContent(); restore() })
    changes.observe(el, { childList: true })
  }
  restore()
  return stop
}

export function useTabScrollMemory(paneId: string, tabPath: string, ref: RefObject<HTMLElement>): void {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !paneId) return
    const key = tabScrollKey(paneId, tabPath)
    const saved = recallTabScroll(key)
    let clamped: number | null = null
    const stop = saved && restoreWhenReady(el, saved.editor, top => {
      clamped = top < saved.editor - 1 ? top : null
    })
    if (saved) el.scrollLeft = saved.preview
    const capture = () => {
      if (el.scrollTop === clamped) return
      rememberTabScroll(key, { editor: el.scrollTop, preview: el.scrollLeft })
    }
    el.addEventListener('scroll', capture, { passive: true })
    return () => { stop?.(); el.removeEventListener('scroll', capture) }
  }, [paneId, tabPath, ref])
}

export function usePaneScroll(ref: RefObject<HTMLElement>, region = ''): void {
  const { paneId, tabPath } = useContext(PaneScrollContext)
  useTabScrollMemory(paneId, region ? `${tabPath}\0${region}` : tabPath, ref)
}
