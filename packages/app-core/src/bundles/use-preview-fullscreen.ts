import { useEffect, useRef, useState } from 'react'

/** Keep the frame in place: moving it to a portal would reload the review page. */
export function usePreviewFullscreen() {
  const viewport = useRef<HTMLElement>(null)
  const [mode, setMode] = useState<'normal' | 'native' | 'window'>('normal')
  useEffect(() => {
    const change = () => {
      // A child frame (or native video) may have its own fullscreen session.
      if (document.fullscreenElement === viewport.current) setMode('native')
      else if (!document.fullscreenElement) setMode((m) => (m === 'native' ? 'normal' : m))
    }
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])
  useEffect(() => {
    if (mode !== 'window') return
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || document.fullscreenElement) return
      e.preventDefault()
      e.stopPropagation()
      setMode('normal')
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [mode])
  async function toggle() {
    const node = viewport.current
    if (!node) return
    if (mode === 'window') {
      setMode('normal')
      return
    }
    if (document.fullscreenElement === node) {
      // Browser Escape can exit before the button's request settles.
      await document.exitFullscreen().catch(() => {})
      return
    }
    if (node.requestFullscreen && document.fullscreenEnabled !== false) {
      try {
        await node.requestFullscreen()
        return
      } catch {
        // Some embedded browsers expose the API but reject fullscreen requests.
      }
    }
    if (node.isConnected && !document.fullscreenElement) setMode('window')
  }
  return { viewport, mode, toggle }
}
