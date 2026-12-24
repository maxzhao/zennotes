import { useEffect, useRef, useState, type ReactNode } from 'react'
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist'
import { webWorkspace } from '../../lib/web-workspace'
import { GenericAssetCard } from './GenericAssetCard'
import type { PreviewProps } from './asset-data'

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()
const resources = `${webWorkspace.deploymentBase}/pdf-resources/`
type Outline = NonNullable<Awaited<ReturnType<PDFDocumentProxy['getOutline']>>>

function OutlineList({ entries, jump }: { entries: Outline; jump: (dest: Outline[number]['dest']) => void }) {
  return <ul className="pl-3">{entries.map((entry, index) => <li key={index}>
    <button className="w-full truncate py-1 text-left hover:text-accent" title={entry.title} disabled={!entry.dest} onClick={() => jump(entry.dest)}>{entry.title}</button>
    {entry.items?.length > 0 && <OutlineList entries={entry.items} jump={jump} />}
  </li>)}</ul>
}

/** A single visible page bounds canvas memory, including on high-DPI screens. */
export default function PdfAssetView(
  props: PreviewProps & {
    page: number
    isFullscreen?: boolean
    onToggleFullscreen?: () => void
    extraActions?: ReactNode
  },
) {
  const [doc, setDoc] = useState<PDFDocumentProxy>()
  const [error, setError] = useState('')
  const [page, setPage] = useState(props.page)
  const [scale, setScale] = useState<number | null>(null)
  const [fitMode, setFitMode] = useState<'width' | 'page'>('width')
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [outline, setOutline] = useState<Outline>([])
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [showText, setShowText] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const pinchRef = useRef<{ dist: number; baseScale: number } | null>(null)
  const lastFactorRef = useRef(1)
  useEffect(() => {
    let live = true
    const task = getDocument({ url: props.url, cMapUrl: `${resources}cmaps/`, cMapPacked: true,
      standardFontDataUrl: `${resources}standard_fonts/`, wasmUrl: `${resources}wasm/`,
      disableAutoFetch: true, disableStream: true, enableXfa: false })
    void task.promise.then(async pdf => {
      if (!live) return
      setPage(Math.max(1, Math.min(props.page, pdf.numPages)))
      setDoc(pdf)
      const items = await pdf.getOutline().catch(() => null)
      if (live) setOutline(items ?? [])
    }).catch(err => { if (live) setError(String(err)) })
    // PDF.js 6 owns the proxy's transport, document and worker on the loading task.
    return () => { live = false; void task.destroy().catch(() => {}) }
  }, [props.url, props.page])
  useEffect(() => {
    const el = container.current
    if (!el) return
    const update = () => setSize({ width: Math.max(0, el.clientWidth - 32), height: Math.max(0, el.clientHeight - 32) })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const el = container.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const factor = Math.exp(-e.deltaY * 0.0018)
      setScale((prev) => {
        const base = prev ?? lastFactorRef.current
        return Math.round(Math.min(5, Math.max(0.25, base * factor)) * 100) / 100
      })
    }
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const [a, b] = [e.touches[0], e.touches[1]]
        pinchRef.current = {
          dist: Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)),
          baseScale: scale ?? lastFactorRef.current,
        }
      }
    }
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchRef.current) {
        e.preventDefault()
        const [a, b] = [e.touches[0], e.touches[1]]
        const dist = Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY))
        const next = Math.min(5, Math.max(0.25, pinchRef.current.baseScale * (dist / pinchRef.current.dist)))
        setScale(Math.round(next * 100) / 100)
      }
    }
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinchRef.current = null
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd)
    el.addEventListener('touchcancel', onTouchEnd)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [scale])
  useEffect(() => {
    const el = canvas.current
    if (!el || !doc || size.width < 1) return
    let live = true
    let task: RenderTask | undefined
    setText('')
    void doc.getPage(page).then(async pdfPage => {
      if (!live) return
      const natural = pdfPage.getViewport({ scale: 1 })
      const fitWidthScale = size.width / natural.width
      const fitPageScale = size.height > 0 ? Math.min(fitWidthScale, size.height / natural.height) : fitWidthScale
      const factor = scale ?? (fitMode === 'page' ? fitPageScale : fitWidthScale)
      lastFactorRef.current = factor
      const viewport = pdfPage.getViewport({ scale: factor })
      const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(12_000_000 / (viewport.width * viewport.height)), 8192 / Math.max(viewport.width, viewport.height))
      el.width = Math.ceil(viewport.width * ratio)
      el.height = Math.ceil(viewport.height * ratio)
      el.style.width = `${viewport.width}px`
      el.style.height = `${viewport.height}px`
      task = pdfPage.render({ canvas: el, viewport, transform: [ratio, 0, 0, ratio, 0, 0] })
      await task.promise
      if (!live) return
      const content = await pdfPage.getTextContent()
      if (live) setText(content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join(''))
    }).catch(err => { if (live) setError(String(err)) })
    return () => { live = false; task?.cancel(); el.width = el.height = 0 }
  }, [doc, page, scale, fitMode, size.width, size.height])
  if (error) return <GenericAssetCard {...props} reason={error} />
  const go = (n: number) => {
    if (!doc || !Number.isInteger(n)) return
    setPage(Math.max(1, Math.min(n, doc.numPages)))
    container.current?.scrollTo(0, 0)
  }
  const jump = async (dest: Outline[number]['dest']) => {
    if (!doc || !dest) return
    const ref = (typeof dest === 'string' ? await doc.getDestination(dest) : dest)?.[0]
    if (ref != null) go(1 + (typeof ref === 'number' ? ref : await doc.getPageIndex(ref)))
  }
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col text-xs">
    <div className="flex flex-wrap items-center gap-3 border-b border-paper-300 px-3 py-2">
      <button disabled={!outline.length} aria-expanded={open} onClick={() => setOpen(!open)}>大纲</button>
      <button disabled={page <= 1} onClick={() => go(page - 1)}>上一页</button>
      <input aria-label="页码" key={page} type="number" className="w-16 rounded bg-paper-200 p-1" min={1} max={doc?.numPages} defaultValue={page} onBlur={e => go(e.target.valueAsNumber)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} /> / {doc?.numPages ?? '…'}
      <button disabled={!doc || page >= doc.numPages} onClick={() => go(page + 1)}>下一页</button>
      <button aria-label="缩小" onClick={() => setScale(Math.max(0.25, Math.round(((scale ?? lastFactorRef.current) - 0.25) * 100) / 100))}>−</button>
      <button
        onClick={() => {
          setFitMode('width')
          setScale(null)
        }}
      >
        {scale ? `${Math.round(scale * 100)}% · ` : ''}适应页宽
      </button>
      <button
        onClick={() => {
          setFitMode('page')
          setScale(null)
        }}
      >
        适应整页
      </button>
      <button aria-label="放大" onClick={() => setScale(Math.min(5, Math.round(((scale ?? lastFactorRef.current) + 0.25) * 100) / 100))}>＋</button>
      <button disabled={!text} aria-pressed={showText} onClick={() => setShowText(!showText)}>文本</button>
      <button disabled={!text} onClick={() => void window.zen.clipboardWriteText(text)}>复制本页</button>
      <a className="text-accent" href={props.url} download>下载</a>
      <div className="ml-auto flex items-center gap-1.5">
        {props.extraActions}
        {props.onToggleFullscreen && (
          <button
            type="button"
            aria-pressed={Boolean(props.isFullscreen)}
            className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-0.5 text-ink-700 hover:bg-paper-200"
            onClick={props.onToggleFullscreen}
          >
            {props.isFullscreen ? '还原' : '全屏'}
          </button>
        )}
      </div>
    </div>
    <div className="flex min-h-0 flex-1">
      {open && <aside className="w-56 max-w-[40%] overflow-auto border-r border-paper-300 p-2"><OutlineList entries={outline} jump={dest => void jump(dest).catch(() => {})} /></aside>}
      <div ref={container} className="min-w-0 flex-1 overflow-auto bg-paper-200 p-4">
        {showText && <pre className="select-text whitespace-pre-wrap text-sm">{text}</pre>}
        <canvas ref={canvas} aria-label={`第 ${page} 页`} className={`${showText ? 'hidden' : 'block'} mx-auto max-w-none shadow-md`} />
      </div>
    </div>
  </section>
}
