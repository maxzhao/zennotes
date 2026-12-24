// MDXCN's source-backed layouts are adapted from Maxa Chat (MIT; see ./LICENSE.mdxcn).
import type { Root } from 'mdast'
import type { Root as HastRoot } from 'hast'
import type { VFile } from 'vfile'
import { TASK_LINE_RE } from '@shared/tasklists'
import { MARKER, rewriteBlocks, scanBlocks, type Block, type BlockIndex } from './blocks'
import { decorate } from './decorate'
import { DRAW_TAGS, drawBlock } from './draw'
import { wrapGridText } from './grid-text'
import { N, run, type Row, type Tone } from './layout'
import { displayWidth, type DrawResult, type DrawSpec, type Line } from './types'

// Only an internal projection type: all synthetic nodes use standard mdast
// handlers (paragraph, emphasis, blockquote, listItem, etc.).
type Node = {
  type: string
  value?: string
  position?: Root['position']
  children?: Node[]
  checked?: boolean | null
  ordered?: boolean
  spread?: boolean
  data?: Record<string, unknown>
}
type Parser = (source: string) => Root
interface Region { block: Block; index: BlockIndex; layout?: ReturnType<typeof decorate> }
const regions = new WeakMap<Node, Region>()
const dataKey = 'zenMdxcn'
const roleClass = (role?: Tone): string => `zen-mdxcn-${role ?? N}`
const literal = (value: string): Node => ({ type: 'text', value })
const typed = (type: string, hName: string, props: Record<string, unknown>, children: Node[]): Node => ({
  type, children, data: { hName, hProperties: props }
})
const wrapper = (className: string[], children: Node[], props = {}): Node => typed('blockquote', 'div', { className, ...props }, children)
const span = (children: Node[], tone?: Tone): Node => typed('emphasis', 'span', { className: [roleClass(tone)] }, children)
const marks = (line: Line): Node[] => line.filter((s) => s.text).map((s) => span([literal(s.text)], s.role))
const charLine = (line: Line): Node => typed('paragraph', 'div', { className: ['zen-mdxcn-line', 'zen-mdxcn-short'] }, marks(line))
const className = (node: Node, ...names: string[]): void => {
  const data = (node.data ??= {}), p = ((data.hProperties ??= {}) as Record<string, unknown>)
  p.className = [...(Array.isArray(p.className) ? p.className : []), ...names]
}
const rowOf = (node: Node): number => (node.position?.start.line ?? 0) - 1
const through = (node: Node): number => (node.position?.end.line ?? 0) - 1
const isMarker = (node: Node): boolean => node.type === 'html' && node.value === MARKER && node.position?.start.column === 1
const rootChildren = (root: Root): Node[] => root.children as Node[]
function walk(nodes: Node[], fn: (node: Node) => void): void { for (const n of nodes) { fn(n); if (n.children) walk(n.children, fn) } }

/** A generous column limit is clamped to natural width by the drawing module. */
const NATURAL_WIDTH = 10000
export function drawSafely(spec: DrawSpec, columns = NATURAL_WIDTH): DrawResult {
  try { return drawBlock(spec, columns, Date.now() / 1000) }
  catch { return { ok: false, reason: 'MDXCN drawing failed' } }
}

export function prepareMdxcn(source: string, parse: Parser): { source: string; tree: Root; index: BlockIndex } | undefined {
  const index = scanBlocks(source)
  if (!index) return
  // A competing Markdown construct (raw HTML, block math, etc.) can absorb
  // a candidate marker. Only accept real, top-level marker nodes at both rows;
  // redo the rewrite without rejected regions so no source text is lost.
  while (index.blocks.length) {
    const rewritten = rewriteBlocks(index, index.blocks), tree = parse(rewritten)
    const rows = new Set(rootChildren(tree).filter(isMarker).map(rowOf))
    const keep = (blocks: Block[]): Block[] => blocks.filter((b) => rows.has(b.start) && rows.has(b.end)).map((b) => {
      if (b.spec?.tag !== 'row') return b
      const children = keep(b.children)
      return children.length === b.children.length && children.every((c, i) => c === b.children[i]) ? b : { ...b, children }
    })
    const kept = keep(index.blocks)
    if (kept.length === index.blocks.length && kept.every((b, i) => b === index.blocks[i])) return { source: rewritten, tree, index }
    index.blocks = kept
  }
}

function shifted(nodes: Node[], rows: number, offsets: number, extraColumns = 0): Node[] {
  walk(nodes, (n) => {
    if (!n.position) return
    const translate = (p: NonNullable<Node['position']>['start']) => ({
      line: p.line + rows, column: p.column + extraColumns,
      offset: p.offset == null ? undefined : p.offset + offsets + extraColumns
    })
    n.position = { start: translate(n.position.start), end: translate(n.position.end) }
  })
  return nodes
}

function fallbackNodes(index: BlockIndex, block: Block, parse: Parser, definitions: Node[]): Node[] {
  const end = index.offsets[block.end + 1] ?? index.source.length
  const raw = index.source.slice(index.offsets[block.start], end)
  // Append document definitions solely to resolve links inside the isolated
  // parse; the definitions themselves remain owned by the document tree.
  const refs = definitions.map((n) => index.source.slice(index.offsets[rowOf(n)], index.offsets[through(n) + 1] ?? index.source.length)).join('\n')
  const nodes = rootChildren(parse(refs ? `${raw}\n\n${refs}` : raw)).filter((n) => rowOf(n) <= block.end - block.start)
  return shifted(nodes, block.start, index.offsets[block.start])
}

/** Prefer the shared task scanner over GFM's stricter list/box spacing. */
function ensureTasks(nodes: Node[], index: BlockIndex, block: Block, parse: Parser): Node[] {
  if (!block.tasks.length) return nodes
  const expected = new Set(block.tasks), present = new Set<number>()
  walk(nodes, (n) => {
    if (n.type !== 'listItem' || !expected.has(rowOf(n))) return
    if (n.checked != null || /^\[(?:\/|-|>)\](?:\s|$)/.test(n.children?.[0]?.children?.[0]?.value ?? '')) present.add(rowOf(n))
  })
  for (const row of block.tasks) {
    if (present.has(row)) continue
    const [, prefix, state, rest] = index.lines[row].match(TASK_LINE_RE)!
    const col = prefix.match(/^\s*(?:>\s*)*/)?.[0].length ?? 0
    const tail = index.lines[row].slice(col)
    const standalone = shifted(rootChildren(parse(tail)), row, index.offsets[row], col)
    let item: Node | undefined
    walk(standalone, (n) => { if (n.type === 'listItem' && rowOf(n) === row) item ??= n })
    if (!item) item = { type: 'listItem', children: [{ type: 'paragraph', children: [] }] }
    const offset = index.offsets[row], length = index.lines[row].length
    item.position ??= {
      start: { line: row + 1, column: col + 1, offset: offset + col },
      end: { line: row + 1, column: length + 1, offset: offset + length }
    }
    if (item.checked == null && !/^\[(?:\/|-|>)\]\s/.test(item.children?.[0]?.children?.[0]?.value ?? '')) {
      const isGfm = /[ xX]/.test(state)
      if (isGfm) item.checked = state.toLowerCase() === 'x'
      const body = rest.slice(1), leading = body.length - body.trimStart().length
      const content = body.trimStart()
      const inlines = content ? rootChildren(parse(content))[0]?.children ?? [literal(content)] : []
      shifted(inlines, row, index.offsets[row], prefix.length + 2 + leading)
      item.children = [{ type: 'paragraph', children: isGfm ? inlines : [literal(`[${state}] `), ...inlines] }]
    }
    const replacement: Node = { type: 'list', ordered: /^\d/.test(tail), position: item.position, children: [item] }
    let replaced = false
    const replace = (children: Node[]): void => {
      for (let i = 0; i < children.length && !replaced; i++) {
        const n = children[i]
        if (rowOf(n) === row && n.type === 'listItem') {
          item!.children!.push(...(n.children ?? []).filter((c) => c.type === 'list' || rowOf(c) > row))
          children[i] = item!; replaced = true
        } else if (rowOf(n) <= row && through(n) >= row && n.children) replace(n.children)
      }
    }
    replace(nodes)
    if (!replaced) {
      const i = nodes.findIndex((n) => through(n) >= row)
      if (i < 0) nodes.push(replacement)
      else {
        const n = nodes[i]
        // An indented task is code to CommonMark. Preserve any other lines in
        // that code/paragraph, but do not display this task twice.
        if (rowOf(n) <= row && through(n) >= row) {
          const before = index.lines.slice(rowOf(n), row).join('\n'), after = index.lines.slice(row + 1, through(n) + 1).join('\n')
          const fragment = (s: string, r: number): Node[] => s.trim() ? shifted(rootChildren(parse(s)), r, index.offsets[r]) : []
          nodes.splice(i, 1, ...fragment(before, rowOf(n)), replacement, ...fragment(after, row + 1))
        } else nodes.splice(i, 0, replacement)
      }
    }
  }
  return nodes
}

/** Run before existing remark transforms so both ordinary and projected content use them. */
export function remarkMdxcn(this: { parse: (source: string) => unknown }) {
  const parse: Parser = (s) => this.parse(s) as Root
  return (tree: Root, file: VFile): void => {
    const index = file.data[dataKey] as BlockIndex | undefined
    if (!index) return
    const nodes = rootChildren(tree), definitions: Node[] = []
    walk(nodes, (n) => { if (n.type === 'definition') definitions.push(n) })
    const fallback = (b: Block): Node[] => ensureTasks(fallbackNodes(index, b, parse, definitions), index, b, parse)
    // Synthetic wrappers have no parser position. rehype-raw requires both
    // offsets when a position is present; navigation uses the source-line
    // attribute directly, including on nested components and plain fallback.
    const asRoot = (b: Block, cls: string, children: Node[], props = {}): Node =>
      wrapper(['zen-mdxcn', cls], children, {
        'data-source-line': mdxcnOriginalLine(file, b.start + 1),
        'data-zen-mdxcn-tag': b.tag,
        ...props
      })
    const plain = (b: Block): Node => asRoot(b, 'zen-mdxcn-plain', fallback(b))
    const group = (children: Node[], blocks: Block[]): Node[] => {
      if (!blocks.length) return children
      const out: Node[] = []
      let cursor = 0
      for (const b of blocks) {
        let start = cursor
        while (start < children.length && rowOf(children[start]) < b.start) start++
        let end = start + 1
        while (end < children.length && rowOf(children[end]) < b.end) end++
        if (!children[start] || !children[end] || !isMarker(children[start]) || !isMarker(children[end]) || rowOf(children[start]) !== b.start || rowOf(children[end]) !== b.end) continue
        out.push(...children.slice(cursor, start)); cursor = end + 1
        const body = children.slice(start + 1, end)
        try {
          if (!b.spec || (b.yaml && b.tasks.some((r) => r <= b.yaml![1]))) out.push(plain(b))
          else if (b.tag === 'row') {
            out.push(b.children.length ? asRoot(b, 'zen-mdxcn-row', group(body, b.children)) : plain(b))
          } else if (DRAW_TAGS.has(b.tag)) {
            const drawing = b.tasks.length ? null : drawSafely(b.spec)
            if (!drawing?.ok) out.push(plain(b))
            else out.push(asRoot(b, 'zen-mdxcn-drawn', [
              wrapper(['zen-mdxcn-chart'], drawing.lines.map(charLine)),
              wrapper(['zen-mdxcn-fallback'], fallback(b), { hidden: true })
            ], { 'data-zen-mdxcn-draw': JSON.stringify(b.spec) }))
          } else {
            const layout = decorate(index, b)
            // Source overlays may replace a list row, but a task control must
            // never be replaced by a painted character or reordered in the DOM.
            if (b.tasks.some((r) => layout.rows.get(r)?.output !== undefined)) out.push(plain(b))
            else {
              const root = asRoot(b, 'zen-mdxcn-decorated', ensureTasks(body, index, b, parse))
              regions.set(root, { block: b, index, layout }); out.push(root)
            }
          }
        } catch { out.push(plain(b)) }
      }
      out.push(...children.slice(cursor))
      return out
    }
    tree.children = group(nodes, index.blocks) as Root['children']
  }
}

/** Reconstruct a raw token by line and column, even inside an isolated fallback parse. */
export function mdxcnSourceToken(file: VFile, p: NonNullable<Node['position']>): string | undefined {
  const index = file.data[dataKey] as BlockIndex | undefined
  if (!index) return
  return index.source.slice(index.offsets[p.start.line - 1] + p.start.column - 1, index.offsets[p.end.line - 1] + p.end.column - 1)
}

interface Inline { from: number; to: number; node: Node; literal?: boolean }
interface BodyRow { inlines: Inline[]; item?: Node; list?: Node; keep?: Node }
const inlineParents = new Set(['paragraph', 'heading', 'tableCell'])
function bodyRows(children: Node[], index: BlockIndex, layout: NonNullable<Region['layout']>): Map<number, BodyRow> {
  const rows = new Map<number, BodyRow>()
  const get = (r: number): BodyRow => {
    let value = rows.get(r)
    if (!value) { value = { inlines: [] }; rows.set(r, value) }
    return value
  }
  const inline = (nodes: Node[], at: number): void => {
    let row = at
    for (const n of nodes) {
      if (!n.position) { get(row).inlines.push({ from: -1, to: -1, node: n }); continue }
      const a = rowOf(n), b = through(n), from = n.position.start.column - 1, to = n.position.end.column - 1
      row = b
      if (a < layout.first || b > layout.last) continue
      if (n.type === 'text') {
        const parts = (n.value ?? '').split('\n')
        for (let r = a; r <= b; r++) {
          const s = index.lines[r], val = parts[r - a]
          if (val == null) continue
          const end = r === b ? to : s.length
          const start = r === a ? from : Math.max(0, end - val.length)
          get(r).inlines.push({ from: start, to: end, node: { ...n, value: val }, literal: end - start === val.length })
        }
      } else if ((n.type === 'emphasis' || n.type === 'strong') && !n.data?.hName && n.children?.length) {
        // Flatten source emphasis only where a component explicitly supplies
        // its state color. Other Markdown emphasis keeps native semantics.
        const tones = layout.rows.get(a)?.tones ?? []
        if (a === b && tones.some((t) => t.from < to && t.to > from)) inline(n.children, a)
        else get(a).inlines.push({ from, to: a === b ? to : index.lines[a].length, node: n })
      } else get(a).inlines.push({ from, to: a === b ? to : index.lines[a].length, node: n })
    }
  }
  const visit = (node: Node, list?: Node): void => {
    const r = rowOf(node)
    if (node.type === 'listItem') {
      get(r).item = node; get(r).list = list
      for (const n of node.children ?? []) {
        if (n.type === 'paragraph' && !n.position) inline(n.children ?? [], r)
        else visit(n)
      }
    } else if (inlineParents.has(node.type)) inline(node.children ?? [], r)
    else if (node.type === 'table') {
      for (const tr of node.children ?? []) for (const td of tr.children ?? []) visit(td)
    } else if (node.type === 'list' || (node.type === 'blockquote' && !node.data?.hName)) {
      for (const n of node.children ?? []) visit(n, node.type === 'list' ? node : undefined)
    } else if (node.type === 'code') {
      // Fences, language labels, and syntax highlighting are not part of MDXCN.
      for (let j = r; j <= through(node); j++) if (index.code[j] !== 'fence') {
        const s = index.lines[j]
        get(j).inlines.push({ from: 0, to: s.length, node: literal(s), literal: true })
      }
    } else if (r >= 0) get(r).keep = node
  }
  for (const n of children) visit(n)
  return rows
}

function renderInline(body: BodyRow | undefined, row: Row, raw: string): Node[] {
  const spans = [...row.spans].sort((a, b) => a.from - b.from || a.to - b.to)
  const out: { from: number; rank: number; node: Node }[] = []
  spans.forEach((s) => marks(s.pieces).forEach((n) => out.push({ from: s.from, rank: 0, node: n })))
  const tone = (a: number, b: number): Tone => [...row.tones].reverse().find((s) => a < s.to && b > s.from)?.tone ?? N
  const add = (n: Node, a: number, b: number): void => {
    const t = tone(a, b)
    out.push({ from: a, rank: 1, node: t === N ? n : span([n], t) })
  }
  for (const i of body?.inlines ?? []) {
    if (i.from < 0) { out.push({ from: -1, rank: 1, node: i.node }); continue }
    if (!i.literal || i.node.value == null) {
      if (!spans.some((s) => s.from <= i.from && s.to >= i.to && s.from < s.to)) add(i.node, i.from, i.to)
      continue
    }
    const positions = [...new Set([i.from, i.to, ...[...spans, ...row.tones].flatMap((s) => [s.from, s.to]).filter((p) => i.from < p && p < i.to)])].sort((a, b) => a - b)
    for (let j = 1; j < positions.length; j++) {
      const a = positions[j - 1], b = positions[j]
      if (!spans.some((s) => a >= s.from && b <= s.to && s.from < s.to)) add(literal(i.node.value.slice(a - i.from, b - i.from)), a, b)
    }
  }
  // Keep lazy paragraphs/list continuations indented like their source.
  if (body?.inlines.length && !body.item && !spans.some((s) => s.from === 0) && /^ +\S/.test(raw)) {
    const indent = raw.match(/^ +/)![0]
    if ((body.inlines[0]?.from ?? 0) >= indent.length) out.push({ from: 0, rank: 0, node: literal(indent) })
  }
  return out.sort((a, b) => a.from - b.from || a.rank - b.rank).map((x) => x.node)
}

function frame(layout: NonNullable<Region['layout']>, top: boolean): Node | undefined {
  const p = layout.block.spec!.props, caption = top ? layout.caption : ''
  if (p.frame === 'none') return caption ? charLine([run(caption, 'title')]) : undefined
  const corner = p.frame === 'rule' ? '' : typeof p.corner === 'string' || typeof p.corner === 'number' ? String(p.corner).replace(/[\x00-\x1f\x7f]/g, ' ') : '+'
  return typed('paragraph', 'div', { className: ['zen-mdxcn-border', roleClass('frame')] }, [
    literal(corner), ...(caption ? [literal('-- [ '), span([literal(caption)], 'title'), literal(' ] ')] : []),
    typed('emphasis', 'span', { className: ['zen-mdxcn-rule'], 'aria-hidden': 'true' }, [literal('-'.repeat(512))]), literal(corner)
  ])
}

/** Decorate after task state/rollup and the math guard, but before inline ZenNotes transforms. */
export function remarkMdxcnLayout() {
  return (tree: Root): void => walk(rootChildren(tree), (root) => {
    const region = regions.get(root)
    if (!region?.layout) return
    const { index, block, layout } = region
    const rows = bodyRows(root.children ?? [], index, layout)
    const out: Node[] = []
    const top = frame(layout, true), bottom = frame(layout, false)
    if (top) out.push(top)
    for (const l of layout.row(block.start).after) out.push(charLine(l))
    for (const r of layout.body()) {
      const row = layout.row(r), body = rows.get(r), raw = index.lines[r]
      row.before.forEach((l) => out.push(charLine(l)))
      if (row.output !== undefined) { if (row.output.length) out.push(charLine(row.output)) }
      else if (body?.keep) out.push(body.keep)
      else {
        const inlines = renderInline(body, row, raw)
        if (inlines.length || body?.item || !raw.trim()) {
          // CommonMark discards the list marker's leading whitespace. Offset
          // the whole line, including the native checkbox generated before its
          // text, unless the layout already replaced that indent (Tree).
          const itemIndent = body?.item && !row.replacesItemIndent ? layout.at.get(r)?.indent ?? 0 : 0
          const prefix = row.indent ?? layout.at.get(r)?.indent ?? displayWidth(raw.match(/^ */)![0])
          const hangingIndent = Math.max(0, Math.min(10000, prefix - itemIndent))
          const style = [
            itemIndent ? `margin-inline-start:${itemIndent}ch` : '',
            hangingIndent ? `padding-inline-start:${hangingIndent}ch;text-indent:-${hangingIndent}ch` : ''
          ].filter(Boolean).join(';')
          const props = { className: row.short ? ['zen-mdxcn-line', 'zen-mdxcn-short'] : ['zen-mdxcn-line'], ...(style ? { style } : {}) }
          if (body?.item) {
            const { item, list } = body
            const marker = item.checked == null && item.data?.zenTaskState != null ? inlines.findIndex((n) => n.data?.hName === 'span' && Array.isArray((n.data.hProperties as { className?: string[] } | undefined)?.className) && (n.data.hProperties as { className: string[] }).className.includes('zen-task-state')) : -1
            if (marker > 0) inlines.unshift(...inlines.splice(marker, 1))
            item.children = [{ type: 'paragraph', children: inlines, data: { hProperties: props } }]
            // hProperties.className overrides the GFM list-item handler's
            // default class, so include it explicitly for native checkboxes.
            if (item.checked != null) className(item, 'task-list-item')
            className(item, 'zen-mdxcn-item')
            out.push({ type: 'list', ordered: list?.ordered ?? false, spread: true, children: [item] })
          } else out.push(typed('paragraph', 'div', props, inlines))
        } else if (raw.trim() && !body) out.push(charLine([run(raw)]))
      }
      row.after.forEach((l) => out.push(charLine(l)))
    }
    layout.row(block.end).before.forEach((l) => out.push(charLine(l)))
    if (bottom) out.push(bottom)
    root.children = out
  })
}

export function rehypeMdxcnWide() {
  return (tree: HastRoot, file: VFile): void => {
    if (file.data[dataKey]) wrapGridText(tree)
  }
}

export function processMdxcn(file: VFile, index: BlockIndex, sourceLines?: number[]): void {
  index.sourceLines = sourceLines
  file.data[dataKey] = index
}

export function mdxcnOriginalLine(file: VFile, line: number): number {
  return (file.data[dataKey] as BlockIndex | undefined)?.sourceLines?.[line - 1] ?? line
}
