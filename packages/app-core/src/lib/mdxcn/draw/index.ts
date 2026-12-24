// Adapted from shadcn-labs/mdxcn@884eba5 and Maxa Chat components (MIT; see ../LICENSE.mdxcn).
import type { DrawResult, DrawSpec, Line } from '../types'
import * as Clock from './clock'
import * as G from './grid'
import * as Knap from './knap'
import * as Markdown from './markdown'
import * as React from './react'

type Rendered = Line[] | { rows: Line[]; title: string }
type Adapter = {
  draw: (props: G.Props, width: number, now: number) => Rendered
  required: readonly string[]
  numeric?: readonly string[]
  slugTitle?: boolean
}

const knap = (draw: Adapter['draw'], required: Adapter['required'], numeric?: Adapter['numeric']): Adapter =>
  ({ draw, required, numeric, slugTitle: true })

const adapters: Record<Markdown.Tag, Adapter> = {
  stat: knap(Knap.stat, ['items']),
  kpi: knap(Knap.kpi, ['value', 'label', 'data']),
  spark: knap(Knap.spark, ['data']),
  bars: knap(Knap.bars, ['from', 'to']),
  slope: knap(Knap.slope, ['fromLabel', 'toLabel', 'items']),
  cells: knap(Knap.cells, ['items']),
  meter: knap(Knap.meter, ['value'], ['value', 'ticks']),
  waffle: knap(Knap.waffle, ['value'], ['value', 'cells', 'columns']),
  stack: knap(Knap.stack, ['rows'], ['ticks']),
  funnel: knap(Knap.funnel, ['steps'], ['ticks']),
  waterfall: knap(Knap.waterfall, ['items'], ['ticks']),
  rank: knap(Knap.rank, ['items'], ['max', 'ticks']),
  bullet: knap(Knap.bullet, ['items'], ['ticks']),
  uptime: knap(Knap.uptime, ['days'], ['columns']),
  gantt: knap(Knap.gantt, ['items'], ['columns', 'progress']),
  plot: { draw: React.plot, required: ['data'], numeric: ['height', 'progress'] },
  heatmap: { draw: React.heatmap, required: ['columns', 'rows'], numeric: ['max'] },
  activity: { draw: React.activity, required: ['days'], numeric: ['max', 'weekStartsOn'] },
  calendar: { draw: React.calendar, required: ['year', 'month'], numeric: ['year', 'month', 'today', 'weekStartsOn'] },
  flow: { draw: React.flow, required: ['rows'] },
  timer: { draw: Clock.timer, required: [] },
  countdown: { draw: Clock.countdown, required: ['to'] }
}

/** The 22 drawn tags of the MDXCN standard. */
export const DRAW_TAGS: ReadonlySet<string> = new Set(Object.keys(adapters).map(tag => 'graph-' + tag))

/** Tags redrawn every second while visible. */
export const LIVE_TAGS: ReadonlySet<string> = new Set(['graph-timer', 'graph-countdown'])
const arrays = new Set(['data', 'items', 'rows', 'steps', 'days'])

function coerce(raw: G.Props, numeric: readonly string[] = []): G.Props {
  const out: G.Props = Object.create(null)
  for (const [rawKey, value] of Object.entries(raw)) {
    if (rawKey.startsWith('$') || value == null) continue
    const key = rawKey.replace(/^:/, '')
    out[key === 'class' ? 'className' : key] = value === 'true' ? true : value === 'false' ? false : value
  }
  for (const key of numeric) {
    const value = out[key]
    if (typeof value === 'string') out[key] = Markdown.number(value) ?? value
  }
  return out
}

function present(value: unknown): boolean {
  if (value == null) return false
  if (Array.isArray(value)) return value.length > 0
  return typeof value !== 'string' || G.trim(value) !== ''
}

// Bound work for streaming redraws independently of the number of visible columns.
function checkSize(value: object, left: number, depth: number): number {
  G.assert(depth <= 12, 'graph data is too deeply nested')
  for (const key of Object.keys(value)) {
    const item = (value as G.Props)[key]
    left--
    if (item !== null && typeof item === 'object') left = checkSize(item, left, depth + 1)
    else if (typeof item === 'string') left -= Math.floor(G.bytes(item) / 128)
    G.assert(left >= 0, 'graph data is too large')
  }
  return left
}

/**
 * Draw one graph block at most `width` display columns wide, including its frame.
 * `now` is Unix seconds and is used only by live tags. Never throws: failures,
 * non-drawable data and layouts that cannot fit return `{ ok: false, reason }`.
 */
export function drawBlock(spec: DrawSpec, width: number, now?: number): DrawResult {
  try {
    G.assert(spec && DRAW_TAGS.has(spec.tag), 'unknown drawing tag')
    const tag = spec.tag.slice(6) as Markdown.Tag
    const adapter = adapters[tag]
    G.assert(Number.isFinite(width) && width >= 1, 'invalid display width')
    width = Math.min(Math.floor(width), G.limit)
    const children = spec.children ?? ''
    G.assert(typeof children === 'string' && G.bytes(children) <= G.limit * 8, 'invalid or oversized Markdown children')
    const props = coerce(G.record(spec.props ?? {}), adapter.numeric)
    checkSize(props, G.limit, 0)
    if (G.trim(children) === '') {
      for (const name of adapter.required) G.assert(present(props[name]), 'missing ' + name)
    }
    Markdown.parse(tag, props, children)
    for (const name of adapter.required) {
      // Slope accepts Markdown items without axis labels.
      if (tag === 'slope' && (name === 'fromLabel' || name === 'toLabel')) continue
      const value = props[name]
      G.assert(present(value) && (!arrays.has(name) || Array.isArray(value)), 'missing or invalid ' + name)
    }
    if (tag === 'heatmap') G.assert(G.list(props.columns).length > 0, 'missing heatmap columns')
    const box = G.box(props, width)
    G.assert(box.inner >= 1, 'graph is too narrow')
    const rendered = adapter.draw(props, box.inner, LIVE_TAGS.has(spec.tag) ? G.number(now ?? Math.floor(Date.now() / 1000)) : 0)
    const [rows, defaultTitle] = Array.isArray(rendered) ? [rendered, adapter.slugTitle ? tag : ''] : [rendered.rows, rendered.title]
    const lines = G.finish(box, props.title === undefined ? defaultTitle : props.title, rows)
    for (const row of lines) G.assert(G.measure(row) <= width, 'graph line exceeds display width')
    return { ok: true, lines }
  } catch (error) {
    try {
      if (error instanceof Error && typeof error.message === 'string') return { ok: false, reason: error.message }
    } catch {
      // Unknown thrown values (including proxies) must not escape this boundary.
    }
    return { ok: false, reason: 'drawing failed' }
  }
}
