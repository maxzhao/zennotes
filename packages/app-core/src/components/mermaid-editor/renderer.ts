import type { MermaidLike } from '@visimer/dom'
import mermaid, { type MermaidConfig } from 'mermaid'
import { runMermaidTaskSequentially } from '@excalidraw/mermaid-to-excalidraw/dist/mermaidExecutionQueue.js'

/** Excalidraw caches its last initialize() call. Share its queue and restore
 * the previous site config before releasing it, including on a parse error. */
export function createDiagramRenderer(): MermaidLike {
  let settings: MermaidConfig = {}
  function run<T>(work: () => Promise<T>) {
    const config = settings
    return runMermaidTaskSequentially(async () => {
      const previous = mermaid.mermaidAPI.getSiteConfig()
      try {
        mermaid.initialize({ ...config, startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
          htmlLabels: false, flowchart: { htmlLabels: false }, secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'htmlLabels', 'flowchart'] })
        return await work()
      } finally {
        mermaid.initialize(previous)
      }
    })
  }
  return {
    initialize(options) { settings = { ...options } },
    parse: code => run(() => mermaid.parse(code)),
    render: (id, code, container) => run(async () => {
      const { svg } = await mermaid.render(id, code, container as HTMLElement | undefined)
      return { svg }
    })
  }
}

let exportId = 0
export async function exportDiagram(renderer: MermaidLike, code: string, path: string, format: 'png' | 'svg') {
  const { svg } = await renderer.render(`znExport${++exportId}`, code)
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  let download = url
  try {
    if (format === 'png') {
      const image = new Image()
      image.src = url
      await image.decode()
      const box = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement.getAttribute('viewBox')?.split(/[ ,]+/).map(Number)
      const width = box?.[2] || image.naturalWidth
      const height = box?.[3] || image.naturalHeight
      const scale = Math.min(2, 8192 / Math.max(width, height), Math.sqrt(16e6 / (width * height)))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(scale * width))
      canvas.height = Math.max(1, Math.round(scale * height))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('无法创建 PNG 画布')
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
      if (!png) throw new Error('PNG 导出失败')
      download = URL.createObjectURL(png)
    }
    const link = document.createElement('a')
    link.href = download
    link.download = `${path.split('/').pop()?.replace(/\.(mmd|mermaid)$/i, '')}.${format}`
    link.click()
  } finally {
    window.setTimeout(() => {
      URL.revokeObjectURL(url)
      if (download !== url) URL.revokeObjectURL(download)
    }, 1000)
  }
}
