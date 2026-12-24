import { DRAW_TAGS, LIVE_TAGS } from './draw'
import { gridTextParts, WIDE_CLASS } from './grid-text'
import { drawSafely } from './markdown'
import type { DrawSpec, Line } from './types'

interface Chart {
  root: HTMLElement
  output: HTMLElement
  fallback: HTMLElement
  spec: DrawSpec
  width: number
  visible: boolean
}
const DRAW_SELECTOR = '.zen-mdxcn-drawn[data-zen-mdxcn-draw]'
function readChart(root: HTMLElement): Chart | undefined {
  const output = root.querySelector<HTMLElement>(':scope > .zen-mdxcn-chart')
  const fallback = root.querySelector<HTMLElement>(':scope > .zen-mdxcn-fallback')
  if (!output || !fallback) return
  try {
    const spec = JSON.parse(root.dataset.zenMdxcnDraw ?? '') as DrawSpec
    if (!DRAW_TAGS.has(spec.tag) || typeof spec.children !== 'string' || !spec.props || typeof spec.props !== 'object' || Array.isArray(spec.props)) return
    return { root, output, fallback, spec, width: -1, visible: false }
  } catch { return }
}
function paint(output: HTMLElement, lines: Line[]): void {
  const fragment = output.ownerDocument.createDocumentFragment()
  for (const line of lines) {
    const row = output.ownerDocument.createElement('div')
    row.className = 'zen-mdxcn-line zen-mdxcn-short'
    for (const s of line) {
      const span = output.ownerDocument.createElement('span')
      span.className = `zen-mdxcn-${s.role ?? 'normal'}`
      for (const part of gridTextParts(s.text)) {
        if (part.wide) {
          const cell = output.ownerDocument.createElement('span')
          cell.className = WIDE_CLASS
          cell.textContent = part.text
          span.append(cell)
        } else span.append(part.text)
      }
      row.append(span)
    }
    fragment.append(row)
  }
  output.replaceChildren(fragment)
}

/** Mount resize/visibility effects on the already-sanitized Preview DOM. */
export function mountMdxcnPreview(preview: HTMLElement): () => void {
  const doc = preview.ownerDocument
  const charts = new Map<Element, Chart>()
  for (const el of preview.querySelectorAll<HTMLElement>(DRAW_SELECTOR)) {
    const chart = readChart(el)
    if (chart) charts.set(el, chart)
  }
  if (!charts.size) return () => {}

  const redraw = (chart: Chart): void => {
    if (chart.width < 1) return
    const result = drawSafely(chart.spec, chart.width)
    if (result.ok) paint(chart.output, result.lines)
    chart.output.hidden = !result.ok
    chart.fallback.hidden = result.ok
    chart.root.classList.toggle('zen-mdxcn-show-fallback', !result.ok)
  }
  const measure = (chart: Chart): void => {
    const probe = doc.createElement('span')
    probe.className = 'zen-mdxcn-probe'
    probe.setAttribute('aria-hidden', 'true')
    probe.textContent = '0000000000'
    chart.root.append(probe)
    const column = probe.getBoundingClientRect().width / 10
    probe.remove()
    const style = doc.defaultView?.getComputedStyle(chart.root)
    const padding = (parseFloat(style?.paddingLeft ?? '') || 0) + (parseFloat(style?.paddingRight ?? '') || 0)
    const width = Math.floor((chart.root.clientWidth - padding) / column)
    if (!Number.isFinite(width) || width < 1 || width === chart.width) return
    chart.width = width
    redraw(chart)
  }
  const measureAll = (): void => charts.forEach(measure)
  const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver((entries) => {
    for (const entry of entries) {
      const chart = charts.get(entry.target)
      if (chart) measure(chart)
    }
  }) : undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const updateTimer = (): void => {
    const active = !doc.hidden && [...charts.values()].some((c) => c.visible && LIVE_TAGS.has(c.spec.tag))
    const tick = (): void => {
      if (!doc.hidden) charts.forEach((c) => { if (c.visible && LIVE_TAGS.has(c.spec.tag)) redraw(c) })
    }
    if (!active && timer !== undefined) { clearInterval(timer); timer = undefined }
    else if (active && timer === undefined) { tick(); timer = setInterval(tick, 1000) }
  }
  const visibility = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const chart = charts.get(entry.target)
      if (!chart) continue
      const entering = !chart.visible && entry.isIntersecting
      chart.visible = entry.isIntersecting
      if (entering && !doc.hidden && timer !== undefined) redraw(chart)
    }
    updateTimer()
  }) : undefined
  for (const chart of charts.values()) {
    resize?.observe(chart.root)
    if (LIVE_TAGS.has(chart.spec.tag)) visibility?.observe(chart.root)
  }
  measureAll()
  doc.addEventListener('visibilitychange', updateTimer)
  doc.fonts?.addEventListener('loadingdone', measureAll)
  if (!resize) doc.defaultView?.addEventListener('resize', measureAll)
  return () => {
    resize?.disconnect(); visibility?.disconnect()
    if (timer !== undefined) clearInterval(timer)
    doc.removeEventListener('visibilitychange', updateTimer)
    doc.fonts?.removeEventListener('loadingdone', measureAll)
    if (!resize) doc.defaultView?.removeEventListener('resize', measureAll)
    charts.clear()
  }
}
