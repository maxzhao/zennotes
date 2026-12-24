import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { PanZoomCanvas, type PanZoomBackground } from './PanZoomCanvas'
import { MediaViewerModal } from './MediaViewerModal'

const PdfAssetView = lazy(() => import('../asset-previews/PdfAssetView'))

export type UnifiedMediaKind = 'image' | 'svg' | 'video' | 'audio' | 'pdf'

/** Per-page feature switches so each host surface can customize controls without duplicating viewer logic. */
export interface MediaViewFeatures {
  /** Allow toggling fullscreen or popping out into MediaViewerModal (default true). */
  allowFullscreen?: boolean
  /** Show download link inside the viewer toolbar (default true). */
  allowDownload?: boolean
  /** Show 90° rotation button for raster images (default true). */
  allowRotate?: boolean
  /** Show zoom/fit toolbar on image & SVG surfaces (default true). */
  showToolbar?: boolean
  /** Allow switching between rendered SVG and source code when renderSvgSource is supplied (default true). */
  allowSvgSourceToggle?: boolean
  /** Background style override for image/SVG surfaces. */
  background?: PanZoomBackground
}

export interface UnifiedMediaViewProps {
  kind: UnifiedMediaKind
  url: string
  path: string
  name?: string
  page?: number
  /** Optional features customization per page. */
  features?: MediaViewFeatures
  /** When hosted inside a modal/lightbox that owns fullscreen state, wire it directly so no second modal opens. */
  isFullscreen?: boolean
  onToggleFullscreen?: () => void
  /** Extra controls injected into the viewer toolbar by the host page. */
  toolbarExtra?: ReactNode
  /** Optional SVG source renderer (e.g., TextAssetView in the knowledge base). */
  renderSvgSource?: () => ReactNode
  /** Optional custom video/audio renderer (preserves MediaPlayer contract when supplied). */
  renderVideo?: (url: string) => ReactNode
  renderAudio?: (url: string) => ReactNode
}

function fileDisplayName(path: string, name?: string): string {
  return name?.trim() || path.split('/').pop() || path
}

export function UnifiedMediaView({
  kind,
  url,
  path,
  name,
  page = 1,
  features,
  isFullscreen,
  onToggleFullscreen,
  toolbarExtra,
  renderSvgSource,
  renderVideo,
  renderAudio,
}: UnifiedMediaViewProps): JSX.Element {
  const allowFullscreen = features?.allowFullscreen ?? true
  const allowDownload = features?.allowDownload ?? true
  const allowRotate = features?.allowRotate ?? kind === 'image'
  const showToolbar = features?.showToolbar ?? true
  const allowSvgSourceToggle =
    (features?.allowSvgSourceToggle ?? true) &&
    kind === 'svg' &&
    Boolean(renderSvgSource) &&
    !path.toLowerCase().endsWith('.svgz')

  const [popoutOpen, setPopoutOpen] = useState(false)
  const [svgSourceMode, setSvgSourceMode] = useState(false)
  const [imgSize, setImgSize] = useState<{ width: number; height: number } | null>(null)
  const [loadTick, setLoadTick] = useState(0)
  const [checkerBg, setCheckerBg] = useState(kind === 'svg')
  const videoWrapRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setImgSize(null)
    setSvgSourceMode(false)
    setCheckerBg(kind === 'svg')
  }, [url, kind])

  const displayName = fileDisplayName(path, name)

  // If the host owns fullscreen (e.g. AssetLightbox or MediaViewerModal), toggle it directly;
  // otherwise pop out into a shared fullscreen MediaViewerModal.
  const handleFullscreen = allowFullscreen
    ? (onToggleFullscreen ?? (() => setPopoutOpen(true)))
    : undefined

  const downloadControl = allowDownload ? (
    <a
      href={url}
      download={displayName}
      className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 text-accent hover:bg-paper-200"
    >
      下载
    </a>
  ) : null

  const renderCore = (inPopout: boolean): JSX.Element => {
    const toggleFs = inPopout ? undefined : handleFullscreen
    const extraInCore = (
      <>
        {!inPopout && toolbarExtra}
        {!inPopout && downloadControl}
      </>
    )

    if (kind === 'image' || kind === 'svg') {
      const bg: PanZoomBackground =
        features?.background ?? (checkerBg ? 'checker' : 'subtle')

      if (kind === 'svg' && svgSourceMode && renderSvgSource) {
        return (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {showToolbar && (
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-paper-300/70 bg-paper-50/95 px-3 py-1.5 text-xs">
                <button
                  type="button"
                  className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 font-medium hover:bg-paper-200"
                  onClick={() => setSvgSourceMode(false)}
                >
                  图像
                </button>
                <div className="ml-auto flex items-center gap-1.5">
                  {extraInCore}
                  {toggleFs && (
                    <button
                      type="button"
                      aria-pressed={Boolean(isFullscreen)}
                      className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 hover:bg-paper-200"
                      onClick={toggleFs}
                    >
                      {isFullscreen ? '还原' : '全屏'}
                    </button>
                  )}
                </div>
              </div>
            )}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{renderSvgSource()}</div>
          </div>
        )
      }

      return (
        <PanZoomCanvas
          fitTrigger={`${url}:${loadTick}:${inPopout}`}
          naturalSize={imgSize}
          background={bg}
          showToolbar={showToolbar}
          showRotate={allowRotate}
          isFullscreen={inPopout ? true : isFullscreen}
          onToggleFullscreen={toggleFs}
          ariaLabel={`${displayName} 交互画布`}
          toolbarLeft={
            <>
              {allowSvgSourceToggle && (
                <button
                  type="button"
                  className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 font-medium hover:bg-paper-200"
                  onClick={() => setSvgSourceMode(true)}
                >
                  源码
                </button>
              )}
              {!features?.background && (
                <button
                  type="button"
                  aria-pressed={checkerBg}
                  className="rounded-md border border-paper-300 bg-paper-100 px-2 py-1 text-ink-600 hover:bg-paper-200"
                  onClick={() => setCheckerBg((v) => !v)}
                  title="切换透明棋盘格背景"
                >
                  棋盘格
                </button>
              )}
            </>
          }
          toolbarExtra={extraInCore}
        >
          <img
            src={url}
            alt={displayName}
            draggable={false}
            decoding="async"
            onLoad={(e) => {
              const el = e.currentTarget
              if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                setImgSize({ width: el.naturalWidth, height: el.naturalHeight })
              }
              setLoadTick((n) => n + 1)
            }}
            className="block max-w-none select-none rounded shadow-sm"
          />
        </PanZoomCanvas>
      )
    }

    if (kind === 'video') {
      return (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {showToolbar && (
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-paper-300/70 bg-paper-50/95 px-3 py-1.5 text-xs">
              <span className="truncate font-medium text-ink-700" title={displayName}>
                {displayName}
              </span>
              <div className="ml-auto flex items-center gap-1.5">
                {extraInCore}
                {toggleFs && (
                  <button
                    type="button"
                    aria-pressed={Boolean(isFullscreen)}
                    className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 hover:bg-paper-200"
                    onClick={toggleFs}
                  >
                    {isFullscreen ? '还原' : '全屏'}
                  </button>
                )}
              </div>
            </div>
          )}
          <div
            ref={videoWrapRef}
            className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black p-3"
          >
            {renderVideo ? (
              renderVideo(url)
            ) : (
              <video
                playsInline
                controls
                preload="metadata"
                className="max-h-full max-w-full rounded"
                src={url}
                aria-label={displayName}
              />
            )}
          </div>
        </div>
      )
    }

    if (kind === 'audio') {
      return (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-4 bg-paper-50/70 p-6">
          <div className="max-w-full truncate text-sm font-medium text-ink-800" title={displayName}>
            {displayName}
          </div>
          {renderAudio ? (
            renderAudio(url)
          ) : (
            <audio controls preload="metadata" className="w-full max-w-md" src={url} aria-label={displayName} />
          )}
          {(allowDownload || toolbarExtra) && (
            <div className="flex items-center gap-2 text-xs">
              {toolbarExtra}
              {downloadControl}
            </div>
          )}
        </div>
      )
    }

    // PDF
    return (
      <Suspense fallback={<p role="status" className="p-3 text-xs">正在加载 PDF…</p>}>
        <PdfAssetView
          page={page}
          path={path}
          url={url}
          isFullscreen={inPopout ? true : isFullscreen}
          onToggleFullscreen={toggleFs}
          extraActions={!inPopout ? toolbarExtra : undefined}
        />
      </Suspense>
    )
  }

  return (
    <>
      {renderCore(false)}
      {popoutOpen && (
        <MediaViewerModal
          title={displayName}
          subtitle={path !== displayName ? path : undefined}
          downloadUrl={allowDownload ? url : undefined}
          downloadName={displayName}
          defaultFullscreen
          headerActions={toolbarExtra}
          onClose={() => setPopoutOpen(false)}
        >
          {renderCore(true)}
        </MediaViewerModal>
      )}
    </>
  )
}
