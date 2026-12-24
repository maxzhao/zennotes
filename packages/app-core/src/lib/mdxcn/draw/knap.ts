// Adapted from shadcn-labs/mdxcn@884eba5 and Maxa Chat components (MIT; see ../LICENSE.mdxcn).
import { GLYPHS, type Line, type Role } from '../types'
import * as G from './grid'
import {
  width as W, pad, push, line, text, round, clamp, locale as fmt,
  accent as A, frame as F, muted as Q, type Props
} from './grid'

const SPARK = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█']
const STACK = ['█', '▓', '▒', '░', '#', '=', '+', '-']
const items = (value: unknown) => G.list(value).map(item => G.record(item))

function labels(items: Props[]): number {
  return G.maxWidth(items.map(item => text(item.label)))
}

function peak(values: unknown[]): number {
  let max = 1
  for (const value of values) max = Math.max(max, G.number(value))
  return max
}

function room(requested: unknown, fallback: number, inner: number, fixed: number, cell: number): number {
  const ticks = Math.min(G.count(requested, fallback), Math.floor((inner - fixed) / cell))
  G.assert(ticks >= 1, 'not enough columns for a track')
  return ticks
}

function track(p: Props, empty?: string, rest?: string, fill?: string): [string, string, string, number] {
  const [e, r, f] = G.marks(p, empty, rest, fill)
  const size = G.maxWidth([e, r, f])
  return [pad(e, size), pad(r, size), pad(f, size), size]
}

function sparkRow(data: unknown, glyphs: unknown, palette: unknown): Line {
  const values = G.list(data)
  G.assert(values.length > 0, 'missing spark data')
  const max = peak(values), set = G.set(glyphs, SPARK), row: Line = []
  const size = G.maxWidth(set)
  G.checkArea(values.length, size)
  for (const [i, value] of values.entries()) {
    const mark = set[round(G.number(value) / max * (set.length - 1))] ?? set[0]
    push(row, pad(mark, size), i === values.length - 1 ? A : G.secondary(palette))
  }
  return row
}

export function stat(p: Props): Line[] {
  const value: Line = [], label: Line = [], hint: Line = []
  let anyHint = false
  for (const [i, item] of items(p.items).entries()) {
    const v = text(item.value), l = text(item.label), h = text(item.hint)
    const size = G.maxWidth([v, l, h]), sep = i === 0 ? '' : '   '
    push(value, sep)
    push(value, pad(v, size), G.truthy(item.accent) ? A : undefined)
    push(label, sep)
    push(label, pad(l, size), Q)
    push(hint, sep + pad(h, size), Q)
    anyHint ||= h !== ''
  }
  return anyHint ? [value, label, hint] : [value, label]
}

export function kpi(p: Props, width: number): Line[] {
  const label = text(p.label), hint = text(p.hint)
  const rows = [line(text(p.value), A)]
  const suffix = hint !== '' ? '  ' + hint : ''
  if (W(label + suffix) <= width) {
    const row = line(label, Q)
    push(row, suffix, Q)
    rows.push(row)
  } else {
    for (const s of G.wrap(label, width)) rows.push(line(s, Q))
    G.caption(rows, hint, width)
  }
  rows.push(sparkRow(p.data, p.glyphs, p.palette))
  return rows
}

export function spark(p: Props, width: number): Line[] {
  const rows = [sparkRow(p.data, p.glyphs, p.palette)]
  G.caption(rows, p.caption, width)
  return rows
}

export function meter(p: Props, width: number): Line[] {
  const value = clamp(p.value), percentage = round(value * 100) + '%'
  const [off, , on, size] = track(p, '-', '=', '=')
  const ticks = room(p.ticks, 14, width, 4 + W(percentage), size)
  const n = round(value * ticks), row = line('[', F)
  push(row, on.repeat(n), A)
  push(row, off.repeat(ticks - n), F)
  push(row, ']  ', F)
  push(row, percentage, A)
  const rows = [row]
  G.caption(rows, p.caption, width)
  return rows
}

export function waffle(p: Props, width: number): Line[] {
  const value = clamp(p.value), cells = G.count(p.cells, 100)
  const filled = round(value * cells), rows: Line[] = []
  const [e, , f] = G.marks(p, GLYPHS.cell_off, undefined, GLYPHS.cell_on)
  const size = G.maxWidth([e, f]), off = pad(e, size), on = pad(f, size)
  const columns = room(p.columns, 10, width + 1, 0, size + 1)
  G.checkArea(Math.ceil(cells / columns), columns * (size + 1) - 1)
  const blank = ' '.repeat(size)
  for (let start = 0; start < cells; start += columns) {
    const row: Line = []
    for (let i = start; i < start + columns; i++) {
      if (i > start) push(row, ' ')
      if (i >= cells) push(row, blank)
      else push(row, i < filled ? on : off, i < filled ? A : F)
    }
    rows.push(row)
  }
  rows.push(line(round(value * 100) + '%', A))
  G.caption(rows, p.caption, width)
  return rows
}

function ranked(p: Props, width: number, bullet: boolean): Line[] {
  const entries = items(p.items), labelWidth = labels(entries)
  const [off, , on, size] = track(p, '-', '=', '=')
  const vals = entries.map(item => {
    let val = fmt(G.number(item.value), 1)
    if (bullet && item.target !== undefined) val += ' / ' + fmt(G.number(item.target), 1)
    return item.display !== undefined && item.display !== '' ? text(item.display) : val
  })
  const valWidth = G.maxWidth(vals), fixed = labelWidth + valWidth + 6
  const ticks = room(p.ticks, 20, width, fixed, size)
  G.checkArea(entries.length, fixed + ticks * size)
  const max = bullet ? undefined : G.truthy(p.max) ? p.max : peak(entries.map(item => item.value))
  return entries.map((item, i) => {
    const value = G.number(item.value), target = item.target === undefined ? undefined : G.number(item.target)
    const bound = G.number(G.truthy(max) ? max : G.truthy(item.max) ? item.max : Math.max(value, target ?? 0, 1))
    G.assert(bound > 0, 'track maximum must be positive')
    const filled = round(clamp(value / bound) * ticks)
    const marker = bullet && target !== undefined ? Math.min(ticks - 1, round(clamp(target / bound) * ticks)) : undefined
    const row = line(pad(text(item.label), labelWidth) + '  ')
    push(row, '[', F)
    for (let cell = 0; cell < ticks; cell++) {
      if (cell === marker) push(row, pad('|', size), G.secondary(p.palette))
      else push(row, cell < filled ? on : off, cell < filled ? marker !== undefined && cell > marker ? G.secondary(p.palette) : A : F)
    }
    push(row, ']  ', F)
    push(row, pad(vals[i], valWidth, 'right'), Q)
    return row
  })
}

export function rank(p: Props, width: number): Line[] {
  return ranked(p, width, false)
}

export function bullet(p: Props, width: number): Line[] {
  return ranked(p, width, true)
}

export function stack(p: Props, width: number): Line[] {
  const rows: Line[] = [], legend: string[] = [], indices = new Map<string, number>()
  const set = G.set(p.glyphs, STACK), entries = items(p.rows)
  const size = G.maxWidth(set), labelWidth = labels(entries)
  const ticks = room(p.ticks, 24, width, labelWidth + 2, size)
  G.checkArea(2 * entries.length, labelWidth + 2 + ticks * size)
  for (const [index, item] of entries.entries()) {
    if (index > 0) rows.push([])
    let total = 0, left = ticks
    const row = line(pad(text(item.label), labelWidth) + '  ')
    const parts = items(item.segments)
    for (const part of parts) total += G.number(part.value)
    G.assert(parts.length > 0, 'missing stack segments')
    for (const [i, part] of parts.entries()) {
      const label = text(part.label)
      let series = indices.get(label)
      if (series === undefined) {
        series = legend.push(label)
        indices.set(label, series)
      }
      const glyph = set[(series - 1) % set.length]
      const n = i === parts.length - 1 ? left : Math.min(left, Math.max(0, round(G.number(part.value) / (total === 0 ? 1 : total) * ticks)))
      left -= n
      push(row, pad(glyph, size).repeat(n), G.series(p.palette, series))
    }
    rows.push(row)
  }
  rows.push([])
  let key: Line = [], used = 0
  for (const [i, label] of legend.entries()) {
    const glyph = set[i % set.length]
    const entryWidth = W(glyph + ' ' + label)
    G.assert(entryWidth <= width, 'stack legend label does not fit')
    if (used > 0 && used + 2 + entryWidth > width) {
      rows.push(key)
      key = []
      used = 0
    }
    if (used > 0) {
      push(key, '  ')
      used += 2
    }
    const hasAccent = G.truthy(p.accent) && p.accent !== ''
    const highlighted = p.palette === 'duo' || p.palette === 'multi' || (hasAccent ? p.accent === label : i === 0)
    push(key, glyph, G.series(p.palette, i + 1))
    push(key, ' ' + label, highlighted ? undefined : Q)
    used += entryWidth
  }
  rows.push(key)
  return rows
}

export function funnel(p: Props, width: number): Line[] {
  const steps = items(p.steps)
  const labelWidth = labels(steps), max = peak(steps.map(item => item.value)), head = G.number(steps[0].value)
  const [off, , on, size] = track(p)
  const vals = steps.map(item => item.display !== undefined ? text(item.display) : fmt(G.number(item.value)))
  const shares = steps.map((item, i) => i === 0 ? '' : G.numberText(round(G.number(item.value) / (head === 0 ? 1 : head) * 100)) + '%')
  const valWidth = G.maxWidth(vals), shareWidth = Math.max(4, G.maxWidth(shares))
  const fixed = labelWidth + 6 + valWidth + shareWidth
  const ticks = room(p.ticks, 20, width, fixed, size)
  G.checkArea(steps.length, fixed + ticks * size)
  return steps.map((item, i) => {
    const filled = Math.max(1, round(G.number(item.value) / max * ticks))
    const row = line(pad(text(item.label), labelWidth) + '  ')
    push(row, on.repeat(filled), G.series(p.palette, i + 1) ?? A)
    push(row, off.repeat(ticks - filled), F)
    push(row, '  ' + pad(vals[i], valWidth, 'right') + '  ')
    push(row, pad(shares[i], shareWidth, 'right'), Q)
    return row
  })
}

export function waterfall(p: Props, width: number): Line[] {
  const entries = items(p.items)
  const vals: string[] = [], rows: Line[] = []
  let running = 0, lo = 0, hi = 1
  const [off, , on, size] = track(p)
  const positions = entries.map((item, i) => {
    const v = G.number(item.value)
    const kind = G.truthy(item.kind) ? item.kind : i === 0 ? 'start' : i === entries.length - 1 ? 'end' : v >= 0 ? 'in' : 'out'
    let a = 0, b = v
    if (kind === 'in') {
      a = running
      b = running + Math.abs(v)
    } else if (kind === 'out') {
      a = running - Math.abs(v)
      b = running
    }
    running = kind === 'out' ? a : b
    lo = Math.min(lo, a, b)
    hi = Math.max(hi, a, b)
    vals.push(item.display !== undefined && item.display !== '' ? text(item.display)
      : kind === 'in' ? '+' + fmt(Math.abs(v)) : kind === 'out' ? '−' + fmt(Math.abs(v)) : fmt(v))
    return { low: Math.min(a, b), high: Math.max(a, b), kind }
  })
  const labelWidth = labels(entries), valWidth = G.maxWidth(vals), fixed = labelWidth + 4 + valWidth
  const ticks = room(p.ticks, 24, width, fixed, size)
  G.checkArea(2 * entries.length, fixed + ticks * size)
  for (const [i, item] of entries.entries()) {
    const pos = positions[i]
    const a = round((pos.low - lo) / (hi - lo) * ticks)
    const b = Math.min(ticks, Math.max(a + 1, round((pos.high - lo) / (hi - lo) * ticks)))
    const kind = pos.kind
    if (kind === 'end' && i > 0) rows.push(line('-'.repeat(fixed + ticks * size), F))
    const row = line(pad(text(item.label), labelWidth) + '  ')
    const fillRole = kind === 'out' ? G.secondary(p.palette) : kind === 'start' ? undefined : A
    const valueRole = kind === 'out' || kind === 'end' ? fillRole : undefined
    push(row, off.repeat(a), F)
    push(row, on.repeat(b - a), fillRole)
    push(row, off.repeat(ticks - b), F)
    push(row, '  ' + pad(vals[i], valWidth, 'right'), valueRole)
    rows.push(row)
  }
  return rows
}

export function slope(p: Props): Line[] {
  const entries = items(p.items), labelWidth = labels(entries)
  const a = text(p.fromLabel), b = text(p.toLabel)
  const from = entries.map(item => fmt(G.number(item.from), 1)), to = entries.map(item => fmt(G.number(item.to), 1))
  const fw = G.maxWidth([a, ...from]), tw = G.maxWidth([b, ...to]), aw = G.maxWidth(['→', '–'])
  const rows = [line(' '.repeat(labelWidth + 2) + pad(a, fw, 'right') + ' '.repeat(aw + 4) + pad(b, tw, 'right'), Q)]
  for (const [i, item] of entries.entries()) {
    const row = line(pad(text(item.label), labelWidth) + '  ')
    const before = G.number(item.from), after = G.number(item.to)
    const tone = after > before ? A : after < before ? G.secondary(p.palette) : undefined
    push(row, pad(from[i], fw, 'right'), Q)
    push(row, '  ' + pad(before === after ? '–' : '→', aw) + '  ', tone ?? F)
    push(row, pad(to[i], tw, 'right'), tone)
    rows.push(row)
  }
  return rows
}

function minibars(series: Props, glyph: string, available: number): [string[], number] {
  const values = G.list(series.values)
  const height = series.size === 'lg' ? 8 : 5
  const width = Math.max(W(text(series.label)), Math.max(0, values.length * (W(glyph) + 1) - 1))
  G.assert(width <= available, 'bars do not fit')
  const max = peak(values), rows: string[] = [], blank = ' '.repeat(W(glyph))
  for (let y = 1; y <= height; y++) {
    const cells = values.map(value => height - y <= Math.max(0, round(G.number(value) / max * (height - 1))) ? glyph : blank)
    rows.push(pad(cells.join(' '), width))
  }
  return [rows, width]
}

export function bars(p: Props, width: number): Line[] {
  const [, , glyph] = G.marks(p)
  const from = G.record(p.from), to = G.record(p.to)
  const processor = text(p.processor), arrow = processor !== '' ? `--> ${processor} -->` : '-->'
  const gap = ' '.repeat(W(arrow)), leftRole = G.secondary(p.palette)
  const [left, lw] = minibars(from, glyph, width - gap.length - 4)
  const [right, rw] = minibars(to, glyph, width - gap.length - 4 - lw)
  const height = Math.max(left.length, right.length), rows: Line[] = []
  for (let y = 0; y < height; y++) {
    const row = line(left[y - (height - left.length)] ?? ' '.repeat(lw), leftRole)
    if (y === height - 1 && processor !== '') {
      push(row, '  --> ', F)
      push(row, processor, Q)
      push(row, ' -->  ', F)
    } else push(row, '  ' + (y === height - 1 ? arrow : gap) + '  ', F)
    push(row, right[y - (height - right.length)] ?? ' '.repeat(rw), A)
    rows.push(row)
  }
  rows.push([{ text: pad(text(from.label), lw), role: leftRole }, { text: '  ' + gap + '  ' }, { text: pad(text(to.label), rw) }])
  return rows
}

export function cells(p: Props, width: number): Line[] {
  const [e, , f] = G.marks(p, '·', undefined, GLYPHS.cell_on)
  const size = G.maxWidth([e, f]), off = pad(e, size), on = pad(f, size)
  const entries = items(p.items), rows: Line[] = []
  let height = 0, totalWidth = 3 * Math.max(0, entries.length - 1)
  const multicolor = p.palette === 'duo' || p.palette === 'multi'
  const columns = entries.map(item => {
    const label = text(item.label), data = G.list(item.cells).map(row => G.list(row))
    let colWidth = W(label)
    for (const row of data) colWidth = Math.max(colWidth, row.length * (size + 1) - 1)
    totalWidth += colWidth
    height = Math.max(height, data.length + 1)
    return { label, data, colWidth }
  })
  G.checkArea(height, totalWidth)
  G.assert(totalWidth <= width, 'cells do not fit')
  for (let y = 0; y < height; y++) {
    const row: Line = []
    for (const [i, col] of columns.entries()) {
      if (i > 0) push(row, '   ')
      const fillRole = G.series(p.palette, i + 1) ?? A
      const part: Line = []
      if (y < col.data.length) {
        for (const [x, cell] of col.data[y].entries()) {
          if (x > 0) push(part, ' ')
          push(part, cell === 1 ? on : off, cell === 1 ? fillRole : F)
        }
      } else if (y === col.data.length) push(part, col.label, multicolor ? fillRole : Q)
      G.extend(row, part)
      push(row, ' '.repeat(Math.max(0, col.colWidth - G.measure(part))))
    }
    rows.push(row)
  }
  return rows
}

export function uptime(p: Props, width: number): Line[] {
  const set = G.set(p.glyphs)
  const [ok] = G.ink(set, p.palette, 4), [slow] = G.ink(set, p.palette, 2), [down] = G.ink(set, p.palette, 0)
  const slowRole = G.secondary(p.palette)
  const marks = new Map<string, [string, Role]>([['ok', [ok, A]], ['degraded', [slow, slowRole]], ['down', [down, F]], ['empty', ['-', F]]])
  const size = G.maxWidth([ok, slow, down, '-'])
  const columns = room(p.columns, 30, width, 0, size), days = G.list(p.days)
  G.checkArea(days.length, size)
  let live = 0, known = 0
  const rows: Line[] = []
  for (let start = 0; start < days.length; start += columns) {
    const row: Line = []
    for (let i = start; i < Math.min(start + columns, days.length); i++) {
      const day = days[i]
      const mark = typeof day === 'string' ? marks.get(day) : undefined
      G.assert(mark, 'invalid uptime day')
      push(row, pad(mark[0], size), mark[1])
      if (day !== 'empty') known++
      if (day === 'ok') live++
    }
    rows.push(row)
  }
  const percentage = round(known === 0 ? 0 : live / known * 100) + '%'
  let meta = percentage
  for (const v of [text(p.from), text(p.to)]) if (v !== '') meta += '  ' + v
  for (const [i, s] of G.wrap(meta, width).entries()) {
    if (i === 0) {
      const row = line(percentage, A)
      push(row, s.slice(percentage.length), Q)
      rows.push(row)
    } else rows.push(line(s, Q))
  }
  const legend = [[ok, ' up', A], [slow, ' slow', slowRole], [down, ' down', F]] as const
  let row: Line = [], used = 0
  for (const [glyph, label, role] of legend) {
    const w = W(glyph + label)
    G.assert(w <= width, 'uptime legend does not fit')
    if (used > 0 && used + 2 + w > width) {
      rows.push(row)
      row = []
      used = 0
    }
    if (used > 0) {
      push(row, '  ')
      used += 2
    }
    push(row, glyph, role)
    push(row, label, Q)
    used += w
  }
  rows.push(row)
  return rows
}

// Later ticks win. Erase a whole wide character if a tick overlaps any of its columns.
function axis(ticks: unknown[], columns: number): string {
  type Cell = { text: string; start: number; size: number }
  const cells: (Cell | undefined)[] = []
  for (const [i, tick] of ticks.entries()) {
    const s = text(tick), w = W(s)
    G.assert(w <= columns, 'gantt tick does not fit')
    let at = ticks.length === 1 ? 0 : round(i / (ticks.length - 1) * (columns - w))
    for (const ch of s.match(/[^\p{Mn}\p{Me}][\p{Mn}\p{Me}]*|[\p{Mn}\p{Me}]+/gu) ?? []) {
      const size = W(ch)
      if (size === 0) continue
      const entry = { text: ch, start: at, size }
      for (let j = at; j < at + size; j++) {
        const old = cells[j]
        if (old) for (let k = old.start; k < old.start + old.size; k++) cells[k] = undefined
      }
      for (let j = at; j < at + size; j++) cells[j] = entry
      at += size
    }
  }
  const out: string[] = []
  for (let i = 0; i < columns; i++) {
    const cell = cells[i]
    if (!cell) out.push(' ')
    else if (cell.start === i) out.push(cell.text)
  }
  return out.join('')
}

export function gantt(p: Props, width: number): Line[] {
  const entries = items(p.items), rows: Line[] = [], labelWidth = labels(entries)
  const [e, r, f] = G.marks(p), playhead = GLYPHS.playhead
  const size = G.maxWidth([e, r, f, playhead])
  const off = pad(e, size), rest = pad(r, size), on = pad(f, size)
  const cols = room(p.columns, 24, width, labelWidth + 2, size)
  G.checkArea(entries.length, labelWidth + 2 + cols * size)
  const blank = ' '.repeat(labelWidth + 2)
  if (p.progress !== undefined) {
    const pos = round(clamp(p.progress) * (cols - 1))
    rows.push([{ text: blank + ' '.repeat(pos * size) }, { text: pad(playhead, size), role: A }, { text: ' '.repeat((cols - pos - 1) * size) }])
  }
  for (const item of entries) {
    const first = round(clamp(item.start) * cols), last = Math.max(first + 1, round(clamp(item.end) * cols))
    const done = round(clamp(G.truthy(item.complete) ? item.complete : 1) * (last - first))
    const label = text(item.label), hasStage = G.truthy(p.stage) && p.stage !== ''
    const focusRole = (hasStage ? label === p.stage : G.truthy(item.accent)) ? A : undefined
    const row = line(pad(label, labelWidth) + '  ', focusRole)
    for (let x = 0; x < cols; x++) {
      if (x < first || x >= last) push(row, off, F)
      else if (x < first + done) push(row, on, focusRole)
      else push(row, rest, G.secondary(p.palette))
    }
    rows.push(row)
  }
  const ticks = G.list(p.ticks)
  if (ticks.length > 0) rows.push(line(blank + axis(ticks, cols * size), Q))
  return rows
}
