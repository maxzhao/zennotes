export interface ChatScrollAnchor {
  atBottom: boolean
  messageId?: string
  offsetRatio?: number
  scrollRatio: number
}

const bottom: ChatScrollAnchor = { atBottom: true, scrollRatio: 1 }

function capture(node: HTMLElement): ChatScrollAnchor {
  const range = node.scrollHeight - node.clientHeight
  if (range - node.scrollTop <= 2) return bottom
  const anchor: ChatScrollAnchor = { atBottom: false, scrollRatio: node.scrollTop / range }
  const top = node.getBoundingClientRect().top + node.clientTop
  // Messages are in document order. Avoid measuring every earlier turn on scroll.
  const rows = node.querySelectorAll<HTMLElement>('[data-message]')
  let low = 0, high = rows.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (rows[mid].getBoundingClientRect().bottom <= top) low = mid + 1
    else high = mid
  }
  const row = rows[low]
  if (!row) return anchor
  const rect = row.getBoundingClientRect()
  if (rect.height && rect.top < top + node.clientHeight) {
    anchor.messageId = row.dataset.message
    anchor.offsetRatio = (top - rect.top) / rect.height
  }
  return anchor
}

function target(node: HTMLElement, anchor: ChatScrollAnchor) {
  const range = node.scrollHeight - node.clientHeight
  if (anchor.atBottom) return range
  if (anchor.messageId != null) {
    const row = Array.from(node.querySelectorAll<HTMLElement>('[data-message]')).find(
      (el) => el.dataset.message === anchor.messageId,
    )
    const rect = row?.getBoundingClientRect()
    if (rect?.height) {
      const top = node.getBoundingClientRect().top + node.clientTop
      return node.scrollTop + rect.top - top + (anchor.offsetRatio ?? 0) * rect.height
    }
  }
  return range * anchor.scrollRatio
}

// The channel survives moving a tab. Dock and overlay can also resize the same
// mounted viewport, including several times during a width transition.
export function trackChatScroll(
  owner: { scrollAnchor?: ChatScrollAnchor; onScrollToBottom?: (listener: () => void) => () => void },
  node: HTMLElement,
  content: HTMLElement,
  onBottomChange?: (atBottom: boolean) => void,
) {
  let anchor = owner.scrollAnchor ?? bottom
  let restored: number | undefined
  let width = 0
  let height = 0
  let viewport = 0
  function restore() {
    if (node.dataset?.reading) return
    // A sibling layout change can briefly remove the scroll range. Never
    // capture that transient top position or write it back on every resize.
    if (!node.clientHeight || node.scrollHeight <= node.clientHeight) {
      viewport = 0
      return
    }
    if (width === content.clientWidth && height === node.scrollHeight && viewport === node.clientHeight) return
    width = content.clientWidth
    height = node.scrollHeight
    viewport = node.clientHeight
    const next = target(node, anchor)
    if (Math.abs(node.scrollTop - next) > 1) node.scrollTop = next
    restored = node.scrollTop
  }
  function save() {
    if (!node.clientHeight || node.scrollHeight <= node.clientHeight || node.scrollTop === restored) return
    restored = undefined
    const next = capture(node)
    if (anchor.atBottom !== next.atBottom) onBottomChange?.(next.atBottom)
    owner.scrollAnchor = anchor = next
  }
  const stop = owner.onScrollToBottom?.(() => {
    anchor = bottom
    node.scrollTop = node.scrollHeight
    restored = node.scrollTop
    onBottomChange?.(true)
  })
  restore()
  node.addEventListener('scroll', save, { passive: true })
  const observer = new ResizeObserver(restore)
  observer.observe(node)
  observer.observe(content)
  return () => {
    save()
    stop?.()
    observer.disconnect()
    node.removeEventListener('scroll', save)
  }
}
