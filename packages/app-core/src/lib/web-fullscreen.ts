import { useCallback, useEffect, useState } from 'react'

type FullscreenDoc = Document & {
  webkitFullscreenEnabled?: boolean
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => Promise<void> | void
}

type FullscreenEl = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void
}

type NavigatorWithKeyboardLock = Navigator & {
  keyboard?: {
    lock?: (keyCodes?: string[]) => Promise<void>
    unlock?: () => void
  }
}

export type KeyboardLockMode = 'none' | 'escape' | 'all'

let terminalLockRequested = false

export function isKeyboardLockSupported(): boolean {
  if (typeof navigator === 'undefined') return false
  return typeof (navigator as NavigatorWithKeyboardLock).keyboard?.lock === 'function'
}

export function isWebFullscreenSupported(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  if (window.zen?.getAppInfo?.().runtime !== 'web') return false
  const doc = document as FullscreenDoc
  const root = document.documentElement as FullscreenEl
  return Boolean(
    (doc.fullscreenEnabled || doc.webkitFullscreenEnabled) &&
      (typeof root.requestFullscreen === 'function' || typeof root.webkitRequestFullscreen === 'function'),
  )
}

export function getDocumentFullscreen(): boolean {
  if (typeof document === 'undefined') return false
  const doc = document as FullscreenDoc
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement)
}

export function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null
  const doc = document as FullscreenDoc
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null
}

function unlockKeyboard(): void {
  try {
    const nav = navigator as NavigatorWithKeyboardLock
    nav.keyboard?.unlock?.()
  } catch {
    /* ignore */
  }
}

/**
 * Reconcile Keyboard Lock with current browser fullscreen state:
 * - Not in browser fullscreen -> unlock.
 * - ProjectTerminal active in browser fullscreen -> lock ALL keys (`keyboard.lock()`).
 * - Otherwise in Maxa Web fullscreen -> lock `Escape` so short-press Esc works for Vim / modals / terminal
 *   without kicking the user out of browser fullscreen (long-press Esc ~1.5s or the exit button exits).
 */
export async function reconcileFullscreenKeyboardLock(): Promise<KeyboardLockMode> {
  if (!getDocumentFullscreen()) {
    unlockKeyboard()
    return 'none'
  }
  if (!isKeyboardLockSupported()) return 'none'
  const nav = navigator as NavigatorWithKeyboardLock
  try {
    if (terminalLockRequested) {
      await nav.keyboard!.lock!()
      return 'all'
    }
    await nav.keyboard!.lock!(['Escape'])
    return 'escape'
  } catch {
    return 'none'
  }
}

export async function setTerminalKeyboardLockActive(active: boolean): Promise<KeyboardLockMode> {
  terminalLockRequested = active
  return reconcileFullscreenKeyboardLock()
}

export async function toggleWebFullscreen(): Promise<boolean> {
  if (!isWebFullscreenSupported()) return false
  const doc = document as FullscreenDoc
  const root = document.documentElement as FullscreenEl
  try {
    if (getDocumentFullscreen()) {
      unlockKeyboard()
      if (typeof doc.exitFullscreen === 'function') await doc.exitFullscreen()
      else if (typeof doc.webkitExitFullscreen === 'function') await doc.webkitExitFullscreen()
      return false
    }
    if (typeof root.requestFullscreen === 'function') await root.requestFullscreen()
    else if (typeof root.webkitRequestFullscreen === 'function') await root.webkitRequestFullscreen()
    await reconcileFullscreenKeyboardLock()
    return true
  } catch {
    return getDocumentFullscreen()
  }
}

export function useWebFullscreen(): {
  supported: boolean
  isFullscreen: boolean
  toggle: () => Promise<boolean>
} {
  const [supported] = useState(() => isWebFullscreenSupported())
  const [isFullscreen, setIsFullscreen] = useState(() => getDocumentFullscreen())

  useEffect(() => {
    if (!supported) return
    const sync = () => {
      setIsFullscreen(getDocumentFullscreen())
      void reconcileFullscreenKeyboardLock()
    }
    document.addEventListener('fullscreenchange', sync)
    document.addEventListener('webkitfullscreenchange', sync as EventListener)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      document.removeEventListener('webkitfullscreenchange', sync as EventListener)
    }
  }, [supported])

  const toggle = useCallback(() => toggleWebFullscreen(), [])
  return { supported, isFullscreen, toggle }
}
