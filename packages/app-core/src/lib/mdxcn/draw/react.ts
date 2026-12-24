// Adapted from shadcn-labs/mdxcn@884eba5 and Maxa Chat components (MIT; see ../LICENSE.mdxcn).
import { GLYPHS, type Line, type Role } from '../types'
import * as G from './grid'
import * as Civil from './clock'
import { push, line, pad, text, width as W, accent as A, frame as F, muted as Q, type Props } from './grid'

const intensityGlyphs = ['·', GLYPHS.intensity_1, GLYPHS.intensity_2, GLYPHS.intensity_3, GLYPHS.intensity_4]

function intensitySet(value: unknown): readonly string[] {
  return value === undefined || value === 'shade' ? intensityGlyphs : G.set(value)
}

function scale(rows: Line[], p: Props, set: readonly string[], caption: unknown, width: number, minWidth: number): void {
  const legend = line('Less  ', Q)
  for (const [i, glyph] of set.entries()) {
    const [, role] = G.ink(set, p.palette, G.round(i / Math.max(1, set.length - 1) * 4))
    if (i > 0) push(legend, ' ')
    push(legend, glyph, role)
  }
  push(legend, '  More', Q)
  const lw = G.measure(legend), cap = G.truthy(caption) ? text(caption) : '', cw = W(cap)
  if (p.legend !== false && cw + 2 + lw <= width) {
    const row: Line = []
    push(row, cap, Q)
    push(row, ' '.repeat(Math.max(2, Math.min(minWidth, width) - cw - lw)))
    G.extend(row, legend)
    rows.push(row)
  } else {
    G.caption(rows, cap, width)
    if (p.legend !== false) rows.push(legend)
  }
}

export function plot(p: Props, width: number): Line[] {
  const data = G.list(p.data).map(G.number), rows: Line[] = []
  const height = G.count(p.height, 7)
  G.assert(height * data.length <= G.limit, 'plot grid is too large')
  let hi = 0, lo = 0
  for (const value of data) {
    hi = Math.max(hi, value)
    lo = Math.min(lo, value)
  }
  const span = hi !== lo ? hi - lo : 1
  const tick = (value: number) => Number.isInteger(value) ? G.numberText(value) : G.fixed(value, 1)
  const upper = tick(hi), lower = tick(lo)
  const labelWidth = Math.max(4, G.maxWidth([upper, lower]))
  const [, rest, fill] = G.marks(p), markWidth = G.maxWidth([rest, fill])
  const labels = G.list(p.labels, 'expected an array of plot labels')
  const start = text(labels[0])
  let finish = text(labels.at(-1))
  if (start === finish) finish = ''
  const endWidth = start !== '' && finish !== '' ? 1 : 0
  const cell = Math.max(markWidth, Math.ceil((W(start) + W(finish) + endWidth) / data.length))
  const plotWidth = data.length * cell
  G.assert(plotWidth + labelWidth + 3 <= width, 'plot does not fit')
  const revealed = G.round(G.clamp(G.truthy(p.progress) ? p.progress : 1) * data.length)
  for (let y = 1; y <= height; y++) {
    const row = line(pad(y === 1 ? upper : y === height ? lower : '', labelWidth, 'right') + '   ', Q)
    const bottom = height - y
    for (const [i, value] of data.entries()) {
      const level = G.round((value - lo) / span * (height - 1))
      if (i < revealed && bottom === level) push(row, pad(fill, cell, 'center'), i === revealed - 1 ? A : undefined)
      else if (i < revealed && p.variant !== 'line' && bottom < level) push(row, pad(rest, cell, 'center'), G.secondary(p.palette))
      else push(row, ' '.repeat(cell))
    }
    rows.push(row)
  }
  if (start !== '' || finish !== '') {
    const prefix = ' '.repeat(labelWidth + 3)
    rows.push(line(prefix + '-'.repeat(plotWidth), F))
    rows.push(line(prefix + start + ' '.repeat(plotWidth - W(start) - W(finish)) + finish, Q))
  }
  return rows
}

function truncate(heading: string, columns: number): string {
  let out = '', used = 0
  // Like strcharpart(..., skipcc=1), keep a base character with its combining marks.
  for (const char of heading) {
    const w = W(char)
    if (used + w > columns) break
    out += char
    used += w
  }
  return out
}

export function heatmap(p: Props, width: number): Line[] {
  const set = intensitySet(p.glyphs), columns = G.list(p.columns).map(text)
  let labelWidth = 1, peak = 0
  const colWidth = Math.max(G.maxWidth(set), G.maxWidth(columns))
  const entries = G.list(p.rows).map(item => {
    const row = G.record(item)
    const label = text(row.label), values = G.list(row.values).map(G.number)
    labelWidth = Math.max(labelWidth, W(label))
    for (const value of values) peak = Math.max(peak, value)
    return { label, values }
  })
  const dataWidth = (1 + colWidth) * columns.length
  G.assert(labelWidth + dataWidth <= width, 'heatmap does not fit')
  let heading = text(p.label_header)
  labelWidth = Math.max(labelWidth, Math.min(W(heading), width - dataWidth))
  if (W(heading) > labelWidth) heading = truncate(heading, labelWidth)
  const gridWidth = labelWidth + dataWidth
  G.checkArea(entries.length, gridWidth)
  if (p.max !== undefined) peak = G.number(p.max)
  const header = line(pad(heading, labelWidth), G.title)
  for (const label of columns) push(header, ' ' + pad(label, colWidth, 'center'), G.title)
  const rows = [header]
  for (const item of entries) {
    const row = line(pad(item.label, labelWidth))
    for (let i = 0; i < columns.length; i++) {
      const [glyph, role] = G.ink(set, p.palette, G.intensity(item.values[i] ?? 0, peak))
      push(row, ' ' + pad(glyph, colWidth, 'center'), role)
    }
    rows.push(row)
  }
  if (G.truthy(p.caption) || p.legend !== false) {
    rows.push([])
    scale(rows, p, set, p.caption, width, Math.max(48, gridWidth))
  }
  return rows
}

function weekStart(value: unknown, fallback: number): number {
  if (value === undefined) return fallback
  G.assert(value === 0 || value === 1, 'invalid weekStartsOn')
  return value
}

export function activity(p: Props, width: number): Line[] {
  const set = intensitySet(p.glyphs), counts = new Map<number, number>()
  let total = 0, peak = 0, a = Infinity, b = -Infinity
  for (const item of G.list(p.days)) {
    const day = G.record(item)
    const date = Civil.date(day.date) + (G.truthy(day.offset) ? G.number(day.offset) : 0)
    G.assert(Math.abs(date) <= 100000000, 'activity date is out of range')
    const n = G.number(day.count)
    counts.set(date, n)
    total += n
    peak = Math.max(peak, n)
    a = Math.min(a, date)
    b = Math.max(b, date)
  }
  if (p.max !== undefined) peak = G.number(p.max)
  const start = weekStart(p.weekStartsOn, 0)
  const last = b - Civil.mod(Civil.weekday(b) - start, 7)
  let first = a - Civil.mod(Civil.weekday(a) - start, 7)
  const size = G.maxWidth(set), stride = size + 1
  // Two columns for weekday labels; reserve room for the last month name.
  const maxCols = Math.floor((width - 1 - Math.max(0, 3 - size)) / stride)
  G.assert(maxCols > 0, 'activity grid does not fit')
  first = Math.max(first, last - (maxCols - 1) * 7)
  const heading: Line = []
  let used = 0
  for (let week = first; week <= last; week += 7) {
    const col = 2 + (week - first) / 7 * stride
    if (col < used) continue
    for (let n = Math.max(a, week); n <= Math.min(b, week + 6); n++) {
      const date = new Date(Math.trunc(n * 86400) * 1000)
      if (date.getUTCDate() === 1) {
        const month = Civil.months[date.getUTCMonth()].slice(0, 3)
        push(heading, ' '.repeat(col - used) + month, Q)
        used = col + 3
        break
      }
    }
  }
  const rows = [heading]
  const labels = start === 1 ? ['M', '', 'W', '', 'F', '', ''] : ['', 'M', '', 'W', '', 'F', '']
  for (const [i, label] of labels.entries()) {
    const row = line(pad(label, 2), Q)
    for (let week = first; week <= last; week += 7) {
      const day = week + i
      let glyph = ' ', role: Role | undefined
      if (day >= a && day <= b) [glyph, role] = G.ink(set, p.palette, G.intensity(counts.get(day) ?? 0, peak))
      if (week !== first) push(row, ' ')
      push(row, pad(glyph, size, 'center'), role)
    }
    rows.push(row)
  }
  if (p.caption !== false || p.legend !== false) {
    const cap = p.caption === undefined ? G.locale(total) + ' contributions' : p.caption
    rows.push([])
    scale(rows, p, set, cap, width, 48)
  }
  return rows
}

export function calendar(p: Props, width: number): { rows: Line[]; title: string } {
  const year = G.number(p.year), month = G.number(p.month), today = p.today
  const start = weekStart(p.weekStartsOn, 1), count = Civil.monthDays(year, month)
  const offset = Civil.mod(Civil.weekday(Civil.days(year, month, 1)) - start, 7)
  const headers = start === 1 ? ['M', 'T', 'W', 'T', 'F', 'S', 'S'] : ['S', 'M', 'T', 'W', 'T', 'F', 'S']
  const marks = new Map<unknown, boolean>(), notes: Props[] = [], header: Line = []
  G.assert(width >= 28, 'calendar needs 28 display columns')
  for (const raw of G.list(p.marks, 'expected calendar marks')) {
    if (typeof raw === 'number') marks.set(raw, true)
    else {
      const mark = G.record(raw)
      G.assert(mark.day !== undefined, 'missing calendar mark day')
      marks.set(mark.day, mark.accent !== false)
      if (G.truthy(mark.label) && mark.label !== '') notes.push(mark)
    }
  }
  for (const day of headers) push(header, pad(day, 4, 'center'), Q)
  const rows = [header]
  for (let first = 1 - offset; first <= count; first += 7) {
    const row: Line = []
    for (let day = first; day < first + 7; day++) {
      const valid = day >= 1 && day <= count
      const label = valid ? day === today ? `[${day}]` : String(day) : ''
      const role = valid ? marks.get(day) ? A : day === today ? p.palette === undefined || p.palette === 'mono' ? A : G.secondary(p.palette) : undefined : undefined
      push(row, pad(label, 4, 'center'), role)
    }
    rows.push(row)
  }
  if (notes.length > 0) {
    notes.sort((a, b) => {
      if (typeof a.day === 'number' && typeof b.day === 'number') return a.day - b.day
      G.assert(typeof a.day === 'string' && typeof b.day === 'string', 'invalid calendar mark day')
      return a.day < b.day ? -1 : a.day > b.day ? 1 : 0
    })
    rows.push(line('-'.repeat(Math.min(width, 48)), F))
    for (const mark of notes) {
      const day = typeof mark.day === 'number' ? G.numberText(mark.day) : String(mark.day)
      const label = mark.day === today ? `[${day}]` : day
      for (const [i, s] of G.wrap(mark.label, width - 7).entries()) {
        rows.push([
          mark.accent === false ? { text: i === 0 ? pad(label, 4, 'right') : '    ' }
            : { text: i === 0 ? pad(label, 4, 'right') : '    ', role: A },
          { text: '   ' + s }
        ])
      }
    }
  }
  return { rows, title: Civil.months[month - 1] + ' ' + year }
}

export function flow(p: Props, width: number): Line[] {
  const rows: Line[] = [], arrow = '- - - ▶'
  for (const [i, raw] of G.list(p.rows).entries()) {
    const path = G.record(raw), nodes = G.list(path.nodes).map(node => G.record(node))
    let minWidth = 0, stretches = 0
    for (const [j, node] of nodes.entries()) {
      minWidth += W(text(node.label)) + (j > 0 ? W(arrow) + 2 : 0)
      if (j > 0 && G.truthy(node.stretch)) stretches++
    }
    if (i > 0) rows.push([])
    let row: Line = [], used = 0, slack = Math.max(0, Math.min(48, width) - minWidth)
    for (const [j, node] of nodes.entries()) {
      const label = text(node.label), tone = node.tone === 'accent' ? A : node.tone === 'muted' ? G.secondary(p.palette) : undefined
      let connector = ''
      if (j > 0) {
        if (G.truthy(node.stretch)) {
          const extra = Math.floor(slack / stretches)
          stretches--
          slack -= extra
          connector = '-'.repeat(5 + extra) + ' ▶ '
        } else connector = arrow + ' '
      }
      const needed = W(connector) + W(label)
      G.assert(needed <= width, 'flow node does not fit')
      if (used > 0 && used + 1 + needed > width) {
        rows.push(row)
        row = []
        used = 0
      }
      if (used > 0) {
        push(row, ' ')
        used++
      }
      push(row, connector, node.tone === 'accent' ? A : F)
      push(row, label, tone)
      used += needed
    }
    if (row.length > 0) rows.push(row)
  }
  return rows
}
