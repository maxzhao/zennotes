import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { getLocale } from '@shared/i18n'

const VIEWPORT_MARGIN = 8
const TRIGGER_GAP = 8
const DEFAULT_OPEN_DELAY_MS = 180
const CLOSE_DELAY_MS = 80

interface CardPos {
  left: number
  top: number
  measured: boolean
}

export function HoverCardContent({
  title,
  icon,
  badge,
  badgeTone,
  rows,
  actionHint,
  readOnly,
}: {
  title: ReactNode
  icon?: ReactNode
  badge?: ReactNode
  badgeTone?: 'warn' | 'danger'
  rows?: ReadonlyArray<readonly [string, ReactNode]>
  actionHint?: ReactNode
  readOnly?: boolean
}) {
  return (
    <div className="flex flex-col gap-1.5 text-xs leading-snug">
      <div className="flex items-center justify-between gap-2.5 border-b border-paper-300/80 pb-1 font-semibold text-ink-900">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          {icon}
          <span className="truncate">{title}</span>
        </span>
        {badge != null && (
          <span
            data-tone={badgeTone}
            className="shrink-0 rounded-full bg-paper-200 px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-ink-600"
          >
            {badge}
          </span>
        )}
      </div>
      {rows && rows.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          {rows.map(([label, value], idx) => (
            <div key={`${label}:${idx}`} className="contents">
              <dt className="whitespace-nowrap text-ink-500">{label}</dt>
              <dd className="min-w-0 break-all text-right font-mono text-[11px] tabular-nums text-ink-900">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {(actionHint != null || readOnly) && (
        <div
          className={`flex items-center justify-between gap-2 border-t border-paper-300/80 pt-1 text-[10.5px] ${
            readOnly && actionHint == null ? 'text-ink-500' : 'text-accent'
          }`}
        >
          <span>{actionHint ?? (getLocale() === 'en-US' ? 'Read-only' : '只读')}</span>
          {readOnly && <span className="font-mono text-[10px] text-ink-400">RO</span>}
        </div>
      )}
    </div>
  )
}

export function HoverCard({
  content,
  children,
  delay = DEFAULT_OPEN_DELAY_MS,
  className = '',
}: {
  content: ReactNode
  children: ReactNode
  delay?: number
  className?: string
}) {
  const anchorRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const openTimer = useRef<ReturnType<typeof setTimeout>>()
  const closeTimer = useRef<ReturnType<typeof setTimeout>>()
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<CardPos>({ left: VIEWPORT_MARGIN, top: VIEWPORT_MARGIN, measured: false })

  const clearTimers = useCallback(() => {
    if (openTimer.current) {
      clearTimeout(openTimer.current)
      openTimer.current = undefined
    }
    if (closeTimer.current) {
      clearTimeout(closeTimer.current)
      closeTimer.current = undefined
    }
  }, [])

  const hideNow = useCallback(() => {
    clearTimers()
    setOpen(false)
  }, [clearTimers])

  const scheduleOpen = useCallback(
    (immediate = false) => {
      clearTimers()
      if (immediate) {
        setPos({ left: VIEWPORT_MARGIN, top: VIEWPORT_MARGIN, measured: false })
        setOpen(true)
        return
      }
      openTimer.current = setTimeout(() => {
        setPos({ left: VIEWPORT_MARGIN, top: VIEWPORT_MARGIN, measured: false })
        setOpen(true)
      }, delay)
    },
    [clearTimers, delay],
  )

  const scheduleClose = useCallback(() => {
    clearTimers()
    closeTimer.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS)
  }, [clearTimers])

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current
    const panel = panelRef.current
    if (!anchor || !panel) return
    const rect = anchor.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const w = panel.offsetWidth || 200
    const h = panel.offsetHeight || 80
    let left = rect.left + rect.width / 2 - w / 2
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - w - VIEWPORT_MARGIN))
    let top = rect.top - h - TRIGGER_GAP
    if (top < VIEWPORT_MARGIN) {
      top = Math.min(vh - h - VIEWPORT_MARGIN, rect.bottom + TRIGGER_GAP)
    }
    setPos((prev) =>
      prev.measured && prev.left === left && prev.top === top ? prev : { left, top, measured: true },
    )
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    updatePosition()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hideNow()
    }
    const onScroll = (e: Event) => {
      const target = e.target as Node | null
      const anchor = anchorRef.current
      if (target && anchor && typeof target.contains === 'function' && !target.contains(anchor)) return
      hideNow()
    }
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', updatePosition)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', updatePosition)
    }
  }, [open, updatePosition, hideNow])

  useLayoutEffect(() => () => clearTimers(), [clearTimers])

  if (content == null || content === false) {
    return <>{children}</>
  }

  return (
    <span
      ref={anchorRef}
      data-hover-trigger=""
      className={`inline-flex shrink-0 items-center ${className}`.trim()}
      onMouseEnter={() => scheduleOpen(false)}
      onMouseLeave={scheduleClose}
      onPointerDownCapture={hideNow}
      onFocusCapture={(e) => {
        const target = e.target as Element | null
        let focusVisible = true
        try {
          focusVisible = !!target?.matches?.(':focus-visible')
        } catch {
          focusVisible = true
        }
        if (focusVisible) scheduleOpen(true)
      }}
      onBlurCapture={scheduleClose}
    >
      {children}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="tooltip"
            data-hover-card=""
            className="pointer-events-none fixed min-w-[188px] max-w-[min(320px,calc(100vw-16px))] rounded-lg px-2.5 py-2 text-xs shadow-float ring-1 ring-paper-300"
            style={{
              left: `${pos.left}px`,
              top: `${pos.top}px`,
              zIndex: 200,
              backgroundColor: 'rgb(var(--z-bg))',
              color: 'rgb(var(--z-fg))',
              visibility: pos.measured ? 'visible' : 'hidden',
            }}
          >
            {content}
          </div>,
          document.body,
        )}
    </span>
  )
}
