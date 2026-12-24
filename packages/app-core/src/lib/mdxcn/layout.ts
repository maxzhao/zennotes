// Adapted from Maxa Chat's decorate/layout.lua (MIT; see ./LICENSE.mdxcn).
import type { Block, BlockIndex } from './blocks'
import { displayWidth as width, type Line, type Role } from './types'
export { width }
export const F = 'frame', T = 'title', A = 'accent', U = 'muted', N = 'normal'
export type Tone = Role | typeof N
export type Span = { from: number; to: number; pieces: Line }
export interface Row {
  before: Line[]
  after: Line[]
  spans: Span[]
  tones: { from: number; to: number; tone: Tone }[]
  output?: Line
  indent?: number
  replacesItemIndent?: boolean
  short?: boolean
}
export interface Item {
  row: number; col: number; indent: number; stop: number; text: string; state?: 'strong' | 'em';
  parent?: Item; siblings: Item[]; children: Item[]
}
export const run = (text: string, role?: Tone): Line[number] => ({ text, role: role === N ? undefined : role })
export const spaces = (n: number): string => ' '.repeat(Math.max(0, Math.min(10000, n)))
export const pad = (s: string, n: number, right = false): string => right ? spaces(n - width(s)) + s : s + spaces(n - width(s))
export const text = (v: unknown): string => typeof v === 'string' || typeof v === 'number' ? String(v).replace(/[\x00-\x1f\x7f]/g, ' ') : ''
export const array = (v: unknown): unknown[] => Array.isArray(v) ? v : []
export const record = (v: unknown): Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : Object.create(null)
export const stateTone = (s: Item['state']): Tone => s === 'strong' ? A : s === 'em' ? U : N

export function emphasis(s: string): { ranges: [number, number][]; state?: Item['state'] } {
  const ranges: [number, number][] = [], open = new Map<string, number>()
  let state: Item['state'], ticks = 0
  for (let i = 0; i < s.length;) {
    if (s[i] === '\\' && !ticks) { i += 2; continue }
    const c = s[i]
    if (c !== '`' && (ticks || (c !== '*' && c !== '_'))) { i++; continue }
    let end = i + 1
    while (s[end] === c) end++
    const len = end - i
    if (c === '`') { if (ticks === len) ticks = 0; else if (!ticks) ticks = len }
    else {
      const prev = s[i - 1] ?? '', next = s[end] ?? ''
      if (c !== '_' || !/\w/.test(prev) || !/\w/.test(next)) {
        const key = c.repeat(len), first = open.get(key)
        if (first != null && /\S/.test(prev)) {
          ranges.push([first, first + len], [i, end]); open.delete(key)
          state = len >= 2 || state === 'strong' ? 'strong' : 'em'
        } else if (/\S/.test(next)) open.set(key, i)
      }
    }
    i = end
  }
  ranges.sort((a, b) => a[0] - b[0])
  return { ranges, state }
}

export function plain(s: string): string {
  for (const [from, to] of emphasis(s).ranges.reverse()) s = s.slice(0, from) + s.slice(to)
  return s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(`+)(.*?)\1/g, '$2').replace(/\\([|*_`])/g, '$1').trim()
}

export function label(s: string, dash = false) {
  const cut = (dash ? /\s+[—–]\s+/ : /:\s+/).exec(s)
  if (!cut) return
  const from = cut.index, to = from + cut[0].length
  const { ranges } = emphasis(s)
  const part = (a: number, b: number): string => {
    let out = s.slice(a, b)
    for (const [x, y] of [...ranges].reverse()) if (a <= x && y <= b) out = out.slice(0, x - a) + out.slice(y - a)
    return plain(out)
  }
  return { name: part(0, from), from, to, value: part(to, s.length) }
}

export class Layout {
  readonly rows = new Map<number, Row>()
  readonly items: Item[] = []
  readonly roots: Item[] = []
  readonly at = new Map<number, Item>()
  readonly first: number
  readonly last: number
  readonly lines: string[]
  readonly code: BlockIndex['code']
  caption = ''
  constructor(index: BlockIndex, readonly block: Block) {
    this.lines = index.lines; this.code = index.code
    this.first = block.body; this.last = block.end - 1
    const stack: Item[] = []
    for (let row = this.first; row <= this.last; row++) {
      if (this.code[row]) continue
      const s = this.lines[row], marker = s.match(/^(\s*)((?:[-+*]|\d+[.)])\s+)/)
      if (!marker) { if (/^\s*#+\s/.test(s)) stack.length = 0; continue }
      const [whole, before] = marker
      let indent = 0
      for (const c of before) indent += c === '\t' ? 4 - (indent % 4) : width(c)
      while (stack.length && stack.at(-1)!.indent >= indent) stack.pop()
      const parent = stack.at(-1), siblings = parent?.children ?? this.roots
      const text = s.slice(whole.length)
      const item: Item = { row, col: before.length, indent, stop: whole.length, text, state: emphasis(text).state, parent, siblings, children: [] }
      this.items.push(item); this.at.set(row, item); siblings.push(item); stack.push(item)
    }
  }
  row(row: number): Row {
    let result = this.rows.get(row)
    if (!result) { result = { before: [], after: [], spans: [], tones: [] }; this.rows.set(row, result) }
    return result
  }
  span(row: number, from: number, to: number, pieces: Line = []): void { this.row(row).spans.push({ from, to, pieces }) }
  tint(row: number, from: number, to: number, tone: Tone): void { if (from < to) this.row(row).tones.push({ from, to, tone }) }
  extra(row: number, line: Line, above = false): void { this.row(row)[above ? 'before' : 'after'].push(line) }
  overlay(row: number, line: Line): void { this.row(row).output = line }
  hide(row: number): void { this.overlay(row, []) }
  indent(row: number, n: number): void { this.row(row).indent = n }
  prefix(item: Item, s: string, tone: Tone = F, whole = false): void {
    if (whole) this.row(item.row).replacesItemIndent = true
    this.span(item.row, whole ? 0 : item.col, item.stop, [run(s, tone)])
    this.indent(item.row, (whole ? 0 : item.indent) + width(s))
  }
  tone(item: Item, tone: Tone): void { this.tint(item.row, item.stop, this.lines[item.row].length, tone) }
  split(item: Item, dash: boolean, n: number, left: Tone, right: Tone): void {
    const l = label(item.text, dash)
    if (!l) return
    this.span(item.row, item.stop + l.from, item.stop + l.to, [run(spaces(2 + Math.max(0, n - width(l.name))), F)])
    this.tint(item.row, item.stop, item.stop + l.from, left)
    this.tint(item.row, item.stop + l.to, this.lines[item.row].length, right)
  }
  *body(): Generator<number> { for (let r = this.first; r <= this.last; r++) yield r }
}
