// Wall-clock time includes suspension. Browsers can deliver pageshow, focus,
// online and visibilitychange in one burst, in no guaranteed order.
export const resumeCooldownMs = 12_000
export const staleAfterHiddenMs = 15_000
export const idleTransportMs = 60_000

type Resume = (now: number, hiddenMs: number) => void
const listeners = new Set<Resume>()
let hiddenAt: number | undefined
let timer: number | undefined

function hide() {
  hiddenAt ??= Date.now()
  window.clearTimeout(timer)
  timer = undefined
}
function check() {
  if (document.visibilityState !== 'visible') return hide()
  if (timer !== undefined) return
  timer = window.setTimeout(() => {
    timer = undefined
    if (document.visibilityState !== 'visible') return hide()
    const now = Date.now()
    const hiddenMs = hiddenAt === undefined ? 0 : now - hiddenAt
    hiddenAt = undefined
    for (const resume of listeners) resume(now, hiddenMs)
  }, 80)
}
const events = ['focus', 'online', 'pageshow'] as const
export function observeForeground(resume: Resume) {
  listeners.add(resume)
  if (listeners.size === 1) {
    if (document.visibilityState === 'hidden') hide()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pagehide', hide)
    for (const event of events) window.addEventListener(event, check)
  }
  return () => {
    listeners.delete(resume)
    if (listeners.size) return
    window.clearTimeout(timer)
    timer = hiddenAt = undefined
    document.removeEventListener('visibilitychange', check)
    window.removeEventListener('pagehide', hide)
    for (const event of events) window.removeEventListener(event, check)
  }
}
