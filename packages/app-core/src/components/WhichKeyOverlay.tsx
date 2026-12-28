import { createPortal } from 'react-dom'

export interface WhichKeyItem {
  keyLabel: string
  label: string
  detail: string
  isGroup?: boolean
}

export function WhichKeyOverlay({
  prefix,
  title,
  items,
  breadcrumbs,
  canGoBack = false,
  detail = 'Press a key to continue or Esc to cancel.'
}: {
  prefix: string
  title: string
  items: WhichKeyItem[]
  breadcrumbs?: string[]
  canGoBack?: boolean
  detail?: string
}): JSX.Element | null {
  if (items.length === 0) return null
  const columns = items.length > 10 ? 3 : items.length > 3 ? 2 : 1
  const gridClass =
    columns === 3
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
      : columns === 2
        ? 'grid-cols-1 sm:grid-cols-2'
        : 'grid-cols-1'
  const cardWidthClass =
    columns === 3 ? 'w-[min(880px,calc(100vw-2rem))]' : 'w-[min(640px,calc(100vw-2rem))]'
  const hintDetail = canGoBack
    ? `${detail} Press Backspace to go back.`
    : detail

  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[100] flex justify-center px-4">
      {/* Bottom-anchored, so on short windows (tiled WMs, high zoom) an uncapped
          card grows past the top edge and clips the header first (#636). Cap it
          to the viewport and let the item grid scroll under a pinned header. */}
      <div
        className={`pointer-events-auto flex max-h-[calc(100vh-2.5rem)] ${cardWidthClass} flex-col overflow-hidden rounded-xl border border-paper-300/70 bg-paper-100 shadow-float backdrop-blur-md`}
        data-which-key=""
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-paper-300/60 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="shrink-0 rounded-md border border-accent/35 bg-paper-200 px-2 py-1 text-2xs font-semibold uppercase tracking-[0.18em] text-accent">
              {prefix}
            </span>
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-1 text-sm font-semibold text-ink-900">
                {breadcrumbs && breadcrumbs.length > 0 ? (
                  breadcrumbs.map((crumb, idx) => (
                    <span key={`${crumb}-${idx}`} className="inline-flex items-center gap-1">
                      {idx > 0 && <span className="text-ink-400">›</span>}
                      <span className={idx === breadcrumbs.length - 1 ? 'text-ink-900' : 'text-ink-500'}>
                        {crumb}
                      </span>
                    </span>
                  ))
                ) : (
                  <span>{title}</span>
                )}
              </div>
              <div className="text-xs text-ink-500">{hintDetail}</div>
            </div>
          </div>
        </div>

        <div className={`grid min-h-0 overflow-y-auto overscroll-contain bg-paper-100 ${gridClass}`}>
          {items.map((item, index) => (
            <div
              key={`${prefix}-${item.keyLabel}`}
              className={[
                'flex items-start gap-2.5 border-paper-300/55 bg-paper-100 px-3.5 py-2',
                columns === 2 && items.length % 2 === 1 && index === items.length - 1 ? 'sm:col-span-2' : '',
                columns === 2 && index % 2 === 1 ? 'sm:border-l' : '',
                columns === 3 && index % 3 !== 0 ? 'lg:border-l' : '',
                columns === 3 && index % 2 === 1 ? 'sm:border-l lg:border-l-0' : '',
                index > 0 ? 'border-t' : '',
              ].join(' ')}
            >
              <div className="mt-0.5 flex min-w-[2rem] shrink-0 items-center gap-1 whitespace-nowrap">
                {item.keyLabel
                  .split(/\s+/)
                  .filter(Boolean)
                  .map((token, tokenIndex) => (
                    <span
                      key={`${prefix}-${item.keyLabel}-${tokenIndex}`}
                      className="rounded-md border border-paper-300 bg-paper-200/85 px-2 py-0.5 text-center text-2xs font-semibold uppercase tracking-wide text-ink-700"
                    >
                      {token}
                    </span>
                  ))}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1 text-sm font-medium leading-5 text-ink-900">
                  <span className={item.isGroup ? 'text-accent' : undefined}>
                    {item.isGroup && !item.label.startsWith('+') ? `+${item.label}` : item.label}
                  </span>
                </div>
                <div className="mt-0.5 text-xs leading-[1.35rem] text-ink-500">{item.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body
  )
}
