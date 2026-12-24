import { useEffect, useRef, useState } from 'react'
import { renderMermaidSvg } from '../lib/mermaid-render'
import { writeClipboardText } from '../lib/clipboard-text'
import { MediaViewerModal, PanZoomCanvas } from './media'

export type ViewerDiagramKind = 'mermaid' | 'd2' | 'tikz' | 'jsxgraph' | 'function-plot'

export interface ViewerDiagram {
  kind: ViewerDiagramKind
  source: string
}

const DIAGRAM_CLASS_BY_KIND: Record<ViewerDiagramKind, string> = {
  mermaid: 'mermaid',
  d2: 'zen-d2',
  tikz: 'zen-tikz',
  jsxgraph: 'zen-jsxgraph',
  'function-plot': 'zen-function-plot',
}

const DIAGRAM_SOURCE_ATTR_BY_KIND: Record<ViewerDiagramKind, string> = {
  mermaid: 'data-mermaid-source',
  d2: 'data-d2-source',
  tikz: 'data-tikz-source',
  jsxgraph: 'data-jsxgraph-source',
  'function-plot': 'data-function-plot-source',
}

const DIAGRAM_TITLE_BY_KIND: Record<ViewerDiagramKind, string> = {
  mermaid: 'Mermaid 图表',
  d2: 'D2 图表',
  tikz: 'TikZ 图表',
  jsxgraph: 'JSXGraph 交互图',
  'function-plot': '函数图像',
}

function isNativeInteractiveKind(kind: ViewerDiagramKind): boolean {
  return kind === 'jsxgraph' || kind === 'function-plot'
}

export function DiagramViewerModal({
  diagram,
  themeKey,
  onClose,
}: {
  diagram: ViewerDiagram
  themeKey: string
  onClose: () => void
}): JSX.Element {
  const nativeInteractive = isNativeInteractiveKind(diagram.kind)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [copied, setCopied] = useState(false)
  const [hasSvg, setHasSvg] = useState(false)
  const [renderTick, setRenderTick] = useState(0)
  const [resetTick, setResetTick] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    setHasSvg(false)
    host.innerHTML = ''

    void (async () => {
      if (diagram.kind === 'mermaid') {
        const result = await renderMermaidSvg(diagram.source, 'zen-mermaid-modal')
        if (cancelled || !host.isConnected) return
        if (result.ok) {
          host.innerHTML = result.svg
          setHasSvg(Boolean(host.querySelector('svg')))
        } else {
          const pre = document.createElement('pre')
          pre.className = 'zen-diagram-error'
          pre.textContent = `Mermaid error: ${result.error}`
          host.replaceChildren(pre)
        }
      } else {
        const el = document.createElement('div')
        el.className = DIAGRAM_CLASS_BY_KIND[diagram.kind]
        el.setAttribute(DIAGRAM_SOURCE_ATTR_BY_KIND[diagram.kind], diagram.source)
        el.dataset.zenDiagramKind = diagram.kind
        el.dataset.zenDiagramSource = diagram.source
        el.dataset.zenDiagramExpanded = 'true'
        host.appendChild(el)
        const { renderDiagrams } = await import('../lib/diagram-renderers')
        if (cancelled || !host.isConnected) return
        await renderDiagrams(host, { themeKey, expanded: true })
        if (cancelled || !host.isConnected) return
        setHasSvg(Boolean(host.querySelector('svg')))
      }
      if (!cancelled) setRenderTick((n) => n + 1)
    })()

    return () => {
      cancelled = true
    }
  }, [diagram, themeKey, resetTick])

  const copySource = async () => {
    try {
      await writeClipboardText(diagram.source)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      /* ignore */
    }
  }

  const downloadSvg = () => {
    const svg = hostRef.current?.querySelector('svg')
    if (!svg) return
    const clone = svg.cloneNode(true) as SVGSVGElement
    if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    const blob = new Blob([new XMLSerializer().serializeToString(clone)], {
      type: 'image/svg+xml;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${diagram.kind}-diagram.svg`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <MediaViewerModal
      title={DIAGRAM_TITLE_BY_KIND[diagram.kind]}
      fullscreen={fullscreen}
      onFullscreenChange={setFullscreen}
      onClose={onClose}
      headerActions={
        <>
          {nativeInteractive && (
            <button
              type="button"
              className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 hover:bg-paper-200"
              onClick={() => setResetTick((n) => n + 1)}
            >
              重置视图
            </button>
          )}
          <button
            type="button"
            className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 hover:bg-paper-200"
            onClick={() => void copySource()}
          >
            {copied ? '已复制' : '复制源码'}
          </button>
          {hasSvg && !nativeInteractive && (
            <button
              type="button"
              className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 hover:bg-paper-200"
              onClick={downloadSvg}
            >
              下载 SVG
            </button>
          )}
        </>
      }
    >
      {nativeInteractive ? (
        <div className="min-h-0 flex-1 overflow-auto bg-paper-50 p-4">
          <div ref={hostRef} className="zen-diagram-modal-host flex min-h-full items-center justify-center" />
        </div>
      ) : (
        <PanZoomCanvas
          fitTrigger={`${diagram.kind}:${renderTick}:${fullscreen}`}
          background="subtle"
          isFullscreen={fullscreen}
          ariaLabel="图表缩放与平移画布"
        >
          <div ref={hostRef} className="zen-diagram-modal-host inline-block" />
        </PanZoomCanvas>
      )}
    </MediaViewerModal>
  )
}
