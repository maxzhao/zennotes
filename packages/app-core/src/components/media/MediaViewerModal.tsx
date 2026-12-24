import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface MediaViewerModalProps {
  title: string
  subtitle?: string
  downloadUrl?: string
  downloadName?: string
  /** Start expanded to 100vw×100dvh full viewport. */
  defaultFullscreen?: boolean
  /** Controlled fullscreen state (optional; uncontrolled when omitted). */
  fullscreen?: boolean
  onFullscreenChange?: (next: boolean) => void
  /** Show the fullscreen toggle button in the modal header (default true). */
  allowFullscreen?: boolean
  /** Optional left header controls (e.g., prev/next index navigation). */
  headerLeft?: ReactNode
  /** Optional extra right-side header buttons (e.g., "在标签页打开", "复制源码"). */
  headerActions?: ReactNode
  onClose: () => void
  children: ReactNode
}

export function MediaViewerModal({
  title,
  subtitle,
  downloadUrl,
  downloadName,
  defaultFullscreen = false,
  fullscreen: controlledFullscreen,
  onFullscreenChange,
  allowFullscreen = true,
  headerLeft,
  headerActions,
  onClose,
  children,
}: MediaViewerModalProps): JSX.Element {
  const [internalFullscreen, setInternalFullscreen] = useState(defaultFullscreen)
  const isFullscreen = controlledFullscreen ?? internalFullscreen
  const toggleFullscreen = () => {
    const next = !isFullscreen
    if (controlledFullscreen === undefined) setInternalFullscreen(next)
    onFullscreenChange?.(next)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [onClose])

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={`fixed inset-0 z-[130] flex bg-black/70 backdrop-blur-sm ${
        isFullscreen ? 'items-stretch justify-stretch p-0' : 'items-center justify-center p-3 md:p-6'
      }`}
      onClick={onClose}
    >
      <div
        className={`flex flex-col overflow-hidden border border-paper-300 bg-paper-100 text-ink-900 shadow-2xl ${
          isFullscreen
            ? 'h-[100dvh] w-screen rounded-none border-0'
            : 'h-[min(88dvh,880px)] w-[min(94vw,1320px)] rounded-2xl'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-paper-300/80 bg-paper-50 px-4 py-2 text-xs">
          {headerLeft}
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-ink-900" title={title}>
              {title}
            </div>
            {subtitle && (
              <div className="truncate font-mono text-[11px] text-ink-500" title={subtitle}>
                {subtitle}
              </div>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {headerActions}
            {downloadUrl && (
              <a
                className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 text-accent hover:bg-paper-200"
                href={downloadUrl}
                download={downloadName}
              >
                下载
              </a>
            )}
            {allowFullscreen && (
              <button
                type="button"
                aria-pressed={isFullscreen}
                className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 hover:bg-paper-200"
                onClick={toggleFullscreen}
              >
                {isFullscreen ? '还原' : '全屏'}
              </button>
            )}
            <button
              type="button"
              aria-label="关闭媒体预览"
              className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 font-medium hover:bg-paper-200"
              onClick={onClose}
            >
              关闭
            </button>
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
