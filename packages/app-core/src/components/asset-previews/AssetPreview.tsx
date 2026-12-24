import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react'
import { classifyLocalAssetHref } from '../../lib/local-assets'
import { UnifiedMediaView, type MediaViewFeatures } from '../media'
import { GenericAssetCard } from './GenericAssetCard'
import { textFile, type PreviewProps } from './asset-data'

const Text = lazy(() => import('./TextAssetView'))
const Table = lazy(() => import('./TabularAssetView'))

export function MediaPlayer({ url, video, thumbnail = false, compact = false }: {
  url: string; video: boolean; thumbnail?: boolean; compact?: boolean
}) {
  const previewFrame = video && thumbnail
  const ref = useRef<HTMLMediaElement | null>(null)
  useEffect(() => {
    const player = ref.current
    if (!player) return
    player.src = previewFrame ? `${url.split('#')[0]}#t=0.1` : url
    return () => {
      player.pause()
      player.removeAttribute('src')
      player.load()
    }
  }, [url, video, previewFrame])
  const props = { controls: !compact, preload: previewFrame ? 'metadata' : 'none',
    className: compact ? 'h-7 w-11 rounded object-cover' : 'max-h-full max-w-full',
    ref: (el: HTMLMediaElement | null) => { ref.current = el } }
  return video ? <video {...props} playsInline muted={previewFrame} onLoadedMetadata={event => {
    if (!previewFrame) return
    const el = event.currentTarget
    // Some WebViews ignore media fragments. Seek while paused, never autoplay.
    if (el.paused && el.currentTime === 0) el.currentTime = Math.min(0.1, (el.duration || 1) / 4)
  }} /> : <audio {...props} />
}

export interface AssetPreviewProps extends PreviewProps {
  page?: number
  features?: MediaViewFeatures
  isFullscreen?: boolean
  onToggleFullscreen?: () => void
  toolbarExtra?: ReactNode
}

export function AssetPreview(props: AssetPreviewProps) {
  const { path, url, asset, features, isFullscreen, onToggleFullscreen, toolbarExtra } = props
  const kind = classifyLocalAssetHref(path) ?? asset?.kind
  const name = asset?.name || path.split('/').pop() || path

  if (/\.pdf$/i.test(path)) {
    return (
      <UnifiedMediaView
        kind="pdf"
        path={path}
        name={name}
        url={url}
        page={props.page ?? 1}
        features={features}
        isFullscreen={isFullscreen}
        onToggleFullscreen={onToggleFullscreen}
        toolbarExtra={toolbarExtra}
      />
    )
  }

  if (/\.svgz?$/i.test(path)) {
    return (
      <UnifiedMediaView
        kind="svg"
        path={path}
        name={name}
        url={url}
        features={features}
        isFullscreen={isFullscreen}
        onToggleFullscreen={onToggleFullscreen}
        toolbarExtra={toolbarExtra}
        renderSvgSource={() => (
          <Suspense fallback={<p role="status" className="p-3 text-xs">正在加载源码…</p>}>
            <Text {...props} />
          </Suspense>
        )}
      />
    )
  }

  if (kind === 'image' || kind === 'audio' || kind === 'video') {
    return (
      <UnifiedMediaView
        kind={kind}
        path={path}
        name={name}
        url={url}
        features={features}
        isFullscreen={isFullscreen}
        onToggleFullscreen={onToggleFullscreen}
        toolbarExtra={toolbarExtra}
        renderVideo={(videoUrl) => <MediaPlayer url={videoUrl} video />}
        renderAudio={(audioUrl) => <MediaPlayer url={audioUrl} video={false} />}
      />
    )
  }

  return (
    <Suspense fallback={<p role="status" className="p-3 text-xs">正在加载预览…</p>}>
      {/\.(csv|tsv|xlsx)$/i.test(path) ? (
        <Table {...props} />
      ) : textFile.test(path) ? (
        <Text {...props} />
      ) : (
        <GenericAssetCard {...props} />
      )}
    </Suspense>
  )
}
