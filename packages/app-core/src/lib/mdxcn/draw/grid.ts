// Adapted from shadcn-labs/mdxcn@884eba5 and Maxa Chat components (MIT; see ../LICENSE.mdxcn).
import { displayWidth, lineWidth, type Line, type Role } from '../types'

export type Props = Record<string, unknown>
export const frame = 'frame'
export const title = 'title'
export const accent = 'accent'
export const muted = 'muted'
export const limit = 10000
export const width = displayWidth
export const measure = lineWidth
const encoder = new TextEncoder()

export function bytes(s: string): number {
  return encoder.encode(s).length
}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

// Unlike JavaScript, Lua treats 0, empty strings and vim.NIL as truthy.
export function truthy(value: unknown): boolean {
  return value !== undefined && value !== false
}

export function checkArea(rows: number, columns: number): void {
  assert(rows * columns <= 200000, 'graph grid is too large')
}

export function record(value: unknown, message = 'expected graph item'): Props {
  assert(value !== null && typeof value === 'object', message)
  return value as Props
}

export function list(value: unknown, message = 'expected graph items'): unknown[] {
  assert(Array.isArray(value), message)
  return value
}

export function text(value: unknown): string {
  if (value == null) return ''
  assert(typeof value === 'string' || typeof value === 'number', 'expected text')
  return (typeof value === 'number' ? numberText(value) : value).replace(/[\x00-\x1f\x7f]/g, ' ')
}

// LuaJIT's tostring uses 14 significant digits and pads short exponents.
export function numberText(value: number): string {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? 'nan' : value < 0 ? '-inf' : 'inf'
  if (Object.is(value, -0)) return '-0'
  const [mantissa, exponent] = value.toExponential(13).split('e')
  const exp = Number(exponent)
  const strip = (s: string) => s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
  if (exp >= -4 && exp < 14) return strip(value.toPrecision(14))
  return `${strip(mantissa)}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`
}

export function trim(s: string): string {
  return s.replace(/^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g, '')
}

export function pad(s: string, size: number, align?: 'right' | 'center'): string {
  const n = Math.max(0, size - width(s))
  const lead = align === 'right' ? n : align === 'center' ? Math.floor(n / 2) : 0
  return ' '.repeat(lead) + s + ' '.repeat(n - lead)
}

export function push(row: Line, text: string, role?: Role): void {
  if (text === '') return
  const last = row.at(-1)
  // Match Lua's chunk coalescing without repeatedly copying long glyph rows.
  if (last && last.role === role && last.text.length + text.length <= 128 && bytes(last.text + text) <= 128) {
    last.text += text
  } else {
    row.push(role === undefined ? { text } : { text, role })
  }
}

export function extend(row: Line, tail: Line): void {
  for (const segment of tail) push(row, segment.text, segment.role)
}

export function line(text: string, role?: Role): Line {
  return [role === undefined ? { text } : { text, role }]
}

export function wrap(value: unknown, columns: number): string[] {
  const s = text(value)
  if (width(s) <= columns) return [s]
  const out: string[] = []
  let row = '', used = 0
  for (const word of s.match(/[^ \t\n\r\f\v]+/g) ?? []) {
    const size = width(word)
    assert(size <= columns, 'an unbreakable word is too wide')
    if (row === '') {
      row = word
      used = size
    } else if (used + 1 + size <= columns) {
      row += ' ' + word
      used += 1 + size
    } else {
      out.push(row)
      row = word
      used = size
    }
  }
  out.push(row)
  return out
}

export function caption(rows: Line[], value: unknown, columns: number): void {
  if (value != null && value !== false && value !== '') {
    for (const s of wrap(value, columns)) rows.push(line(s, muted))
  }
}

export function number(value: unknown): number {
  assert(typeof value === 'number' && Number.isFinite(value), 'expected finite number')
  return value
}

export function round(x: number): number {
  return Math.floor(x + 0.5)
}

export function clamp(x: unknown): number {
  return Math.min(1, Math.max(0, number(x)))
}

export function count(x: unknown, fallback: number): number {
  if (x === undefined) return fallback
  const n = number(x)
  assert(n >= 1 && n <= limit, 'invalid cell count')
  return Math.floor(n)
}

// printf rounds exact binary halves to even; toFixed rounds them away from zero.
export function fixed(x: number, precision: number): string {
  const abs = Math.abs(x)
  const binaryStep = abs * 2 ** (precision + 1)
  const scale = 10 ** precision
  if (binaryStep % 2 === 1 && Math.floor(abs * scale) % 2 === 0) {
    return (x < 0 ? '-' : '') + (Math.floor(abs * scale) / scale).toFixed(precision)
  }
  return x.toFixed(precision)
}

export function locale(x: number, precision = 3): string {
  x = number(x)
  let abs = Math.abs(x)
  const scale = 10 ** precision
  if (abs < 1e12) abs = round(abs * scale) / scale
  // toFixed switches to scientific notation at 1e21; Lua prints the full integer.
  const raw = abs < 1e21 ? fixed(abs, precision) : BigInt(abs).toString()
  const [whole, dec = ''] = raw.split('.')
  const fraction = dec.replace(/0+$/, '')
  return (x < 0 ? '-' : '') + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? '.' + fraction : '')
}

const sets = new Map<string, readonly string[]>([
  ['shade', ['·', '░', '▒', '▓', '█']],
  ['ascii', ['.', '-', '=', '#', '@']],
  ['hash', ['.', ':', '+', '#', '█']],
  ['bar', ['▁', '▂', '▃', '▅', '█']]
])
const shade = sets.get('shade')!

export function set(prop: unknown, fallback = shade): readonly string[] {
  if (prop === undefined) return fallback
  if (typeof prop === 'string') return sets.get(prop) ?? shade
  const glyphs = list(prop, 'invalid glyph set')
  if (glyphs.length === 0) return shade
  return glyphs.map(glyph => {
    assert(typeof glyph === 'string' && !/[\x00-\x1f\x7f]/.test(glyph) && width(glyph) > 0, 'invalid glyph')
    return glyph
  })
}

export function marks(p: Props, empty = '-', rest = '░', fill = '█'): [string, string, string] {
  if (p.glyphs === undefined) return [empty, rest, fill]
  const glyphs = set(p.glyphs)
  return [glyphs[0], glyphs[Math.min(glyphs.length - 1, 1)], glyphs[glyphs.length - 1]]
}

export function maxWidth(strings: readonly string[]): number {
  let max = 0
  for (const s of strings) max = Math.max(max, width(s))
  return max
}

export function series(palette: unknown, index: number): Role | undefined {
  if (palette === 'duo') return index % 2 === 1 ? accent : 'accent2'
  if (palette === 'multi') return ([accent, 'accent2', 'accent3'] as const)[(index - 1) % 3]
  return index === 1 ? accent : undefined
}

export function secondary(palette: unknown): Role {
  return palette === 'duo' || palette === 'multi' ? 'accent2' : muted
}

export function intensity(value: number, peak: number): number {
  return value <= 0 || peak <= 0 ? 0 : Math.max(1, round(clamp(value / peak) * 4))
}

export function ink(set: readonly string[], palette: unknown, level: number): [string, Role | undefined] {
  const glyph = set[round(level / 4 * (set.length - 1))]
  let role: Role | undefined
  if (level === 0) role = frame
  else if (palette === 'multi') role = level === 1 ? 'accent2' : level <= 3 ? 'accent3' : accent
  else if (palette === 'duo') role = level <= 2 ? 'accent2' : accent
  else if (level <= 2) role = muted
  else if (level === 4) role = accent
  return [glyph, role]
}

export function box(p: Props, width: number) {
  const frame = p.frame === 'corners' || p.frame === 'rule' || p.frame === 'none' ? p.frame : 'box'
  const corner = p.corner === undefined ? '+' : text(p.corner)
  const border = frame === 'box' || frame === 'corners' ? Math.max(1, displayWidth(corner)) : 0
  const pad = border > 0 ? border + 1 : 0
  return { frame, corner, border, pad, width, inner: width - 2 * pad }
}

export function finish(layout: ReturnType<typeof box>, heading: unknown, rows: Line[]): Line[] {
  const { border, pad: inset } = layout
  const caption = trim(text(heading)).toUpperCase()
  const captionWidth = caption === '' ? 0 : width(caption) + 4
  let inner = 0
  for (const row of rows) inner = Math.max(inner, measure(row))
  const edges = 2 * inset
  // Rule frames use the natural outer columns for dashes, with no side padding.
  const naturalEdges = layout.frame === 'rule' ? 4 : edges
  const columns = Math.min(layout.width, Math.max(48 + naturalEdges, inner + naturalEdges,
    captionWidth > 0 ? captionWidth + 4 + naturalEdges : 0))
  checkArea(rows.length + 4, columns)
  const top: Line = []
  const titleChunks = () => {
    push(top, '[ ', frame)
    push(top, caption, title)
    push(top, ' ]', frame)
  }
  if (layout.frame === 'none') {
    assert(captionWidth <= columns && inner <= columns, 'graph does not fit')
    if (captionWidth === 0) return rows
    titleChunks()
    return [top, [], ...rows]
  }
  const span = columns - 2 * border
  assert(inner + edges <= columns && (captionWidth === 0 || captionWidth + 4 <= span), 'graph does not fit')
  const mark = border > 0 ? pad(layout.corner, border) : ''
  push(top, mark, frame)
  if (captionWidth > 0) {
    const left = Math.floor((span - captionWidth - 2) / 2)
    push(top, '-'.repeat(left) + ' ', frame)
    titleChunks()
    push(top, ' ' + '-'.repeat(span - captionWidth - 2 - left), frame)
  } else {
    push(top, '-'.repeat(span), frame)
  }
  push(top, mark, frame)
  const out = [top]
  for (const row of [[], ...rows, []]) {
    const body: Line = []
    if (layout.frame === 'box') push(body, pad('|', border) + ' ', frame)
    else if (layout.frame === 'corners' && row.length > 0) push(body, ' '.repeat(inset))
    extend(body, row)
    if (layout.frame === 'box') {
      push(body, ' '.repeat(columns - edges - measure(row) + 1))
      push(body, pad('|', border, 'right'), frame)
    }
    out.push(body)
  }
  out.push(line(mark + '-'.repeat(span) + mark, frame))
  return out
}
