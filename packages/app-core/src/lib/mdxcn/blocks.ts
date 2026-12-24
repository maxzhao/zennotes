// Adapted from Maxa Chat's blocks.lua and shadcn-labs/mdxcn@884eba5 (MIT; see ./LICENSE.mdxcn).
import { FENCE_RE, TASK_LINE_RE } from '@shared/tasklists'
import { DRAW_TAGS } from './draw'
import type { DrawSpec } from './types'
import { mapping, parseYaml } from './yaml'

export const DECORATED_TAGS = new Set(`callout quote steps terminal changelog annotate decision chat env endpoint keys faq
 graph-table graph-sheet graph-invoice graph-spec graph-matrix graph-compare graph-diff graph-tree
 graph-timeline graph-check graph-board graph-score`.split(/\s+/))
const known = (tag: string): boolean => tag === 'row' || DECORATED_TAGS.has(tag) || DRAW_TAGS.has(tag)
const decoratedRequired: Record<string, readonly string[]> = {
  changelog: ['version'], 'graph-table': ['headers', 'rows'], 'graph-sheet': ['headers', 'sections'],
  'graph-invoice': ['items'], 'graph-spec': ['rows'], 'graph-matrix': ['columns', 'rows'],
  'graph-compare': ['columns', 'rows'], 'graph-diff': ['rows'], 'graph-tree': ['nodes'],
  'graph-timeline': ['events'], 'graph-check': ['items'], 'graph-board': ['columns'], 'graph-score': ['items']
}
export type Code = 'fence' | 'code' | 'span'
export interface Block {
  start: number
  end: number
  depth: number
  tag: string
  tail: string
  children: Block[]
  body: number
  yaml?: [number, number]
  spec?: DrawSpec
  tasks: number[]
}
export interface BlockIndex {
  lines: string[]
  offsets: number[]
  code: Array<Code | undefined>
  blocks: Block[]
  tasks: Map<number, number>
  /** Original source after ZenNotes' normal Markdown preprocessing. */
  source: string
  sourceLines?: number[]
}

function attributes(tail: string) {
  const props = mapping()
  if (!tail) return props
  if (!tail.startsWith('{') || !tail.endsWith('}')) return
  const s = tail.slice(1, -1)
  let i = 0
  while (i < s.length) {
    i += s.slice(i).match(/^\s*/)![0].length
    if (i === s.length) break
    if (s[i] === '#' || s[i] === '.') {
      const ignored = s.slice(i).match(/^[#.][\w-]+/)
      if (!ignored) return
      i += ignored[0].length
    } else {
      const key = s.slice(i).match(/^[A-Za-z_][\w:.-]*/)?.[0]
      if (!key) return
      i += key.length
      let value: string | boolean = true
      if (s[i] === '=') {
        i++
        const quote = s[i]
        if (quote === '"' || quote === "'") {
          i++
          value = ''
          while (i < s.length && s[i] !== quote) {
            if (s[i] === '\\' && (s[i + 1] === quote || s[i + 1] === '\\')) i++
            value += s[i++]
          }
          if (s[i++] !== quote) return
        } else {
          const raw = s.slice(i).match(/^[^\s{}"']+/)?.[0]
          if (!raw) return
          value = raw
          i += raw.length
        }
      }
      props[key] = value
    }
    if (i < s.length && !/\s/.test(s[i])) return
  }
  return props
}

function codeRanges(lines: string[]): BlockIndex['code'] {
  const code: BlockIndex['code'] = []
  let fence: { char: string; len: number; quote: number; indent: number } | undefined
  let spans: Array<{ row: number; len: number; escaped: boolean; close?: number }> = []
  const flush = (): void => {
    const next = new Map<number, number>()
    for (let i = spans.length - 1; i >= 0; i--) {
      spans[i].close = next.get(spans[i].len)
      next.set(spans[i].len, i)
    }
    for (let i = 0; i < spans.length; i++) {
      const { row, close, escaped } = spans[i]
      if (close == null || escaped) continue
      for (let j = row + 1; j <= spans[close].row; j++) code[j] = 'span'
      i = close
    }
    spans = []
  }
  lines.forEach((line, row) => {
    let [, prefix, test] = line.match(/^( *)(.*)$/) ?? ['', '', line]
    let quote = 0
    while (prefix.length <= 3 && test.startsWith('>')) {
      quote++
      ;[, prefix, test] = test.slice(1).replace(/^ /, '').match(/^( *)(.*)$/) ?? ['', '', test.slice(1)]
    }
    const list = test.match(/^(?:[-+*]|\d+[.)])\s+/)?.[0]
    const token = list ? test.slice(list.length) : test
    const ticks = token.match(/^(`+|~+)/)?.[0]
    if (fence && (quote < fence.quote || (prefix.length < fence.indent && /\S/.test(test)))) fence = undefined
    if (fence) {
      if (!list && ticks && ticks[0] === fence.char && ticks.length >= fence.len && !token.slice(ticks.length).trim()) {
        code[row] = 'fence'
        fence = undefined
      } else code[row] = 'code'
    } else if (ticks && ticks.length >= 3 && prefix.length <= 3 && (ticks[0] !== '`' || !token.slice(ticks.length).includes('`'))) {
      flush()
      code[row] = 'fence'
      fence = { char: ticks[0], len: ticks.length, quote, indent: list ? prefix.length + list.length : 0 }
    } else if (!line.trim() || /^ {0,3}#+\s|^---\s*$/.test(line)) flush()
    else for (const match of line.matchAll(/`+/g)) {
      const slashes = line.slice(0, match.index).match(/\\+$/)?.[0].length ?? 0
      spans.push({ row, len: match[0].length, escaped: slashes % 2 === 1 })
    }
  })
  flush()
  return code
}

function readSpec(block: Block, lines: string[]): void {
  const props = attributes(block.tail)
  if (!props) return
  let first = block.start + 1
  while (first < block.end && !lines[first].trim()) first++
  if (first < block.end && /^---\s*$/.test(lines[first])) {
    let end = first + 1
    while (end < block.end && !/^---\s*$/.test(lines[end])) end++
    if (end === block.end) return
    const extra = parseYaml(lines.slice(first + 1, end))
    if (!extra) return
    Object.assign(props, extra)
    block.yaml = [block.start + 1, end]
    block.body = end + 1
  }
  // The frozen DrawSpec leaves the drawing adapters' coercion and required
  // checks to drawBlock. The decorated adapters only coerce max; row uses cols.
  const numeric = block.tag === 'graph-score' ? 'max' : block.tag === 'row' ? 'cols' : ''
  if (numeric && typeof props[numeric] === 'string' && props[numeric].trim() && Number.isFinite(Number(props[numeric]))) {
    props[numeric] = Number(props[numeric])
  }
  const children = lines.slice(block.body, block.end).join('\n')
  if (!children.trim() && Object.hasOwn(decoratedRequired, block.tag) && decoratedRequired[block.tag].some((k) => {
    const v = props[k]
    return v == null || (typeof v === 'string' && !v.trim()) || (typeof v === 'object' && !Object.keys(v).length)
  })) return
  block.spec = { tag: block.tag, props, children }
}

/** Zero-based source rows; task numbering uses exactly the writeback scanner's fence rules. */
export function taskOrdinals(lines: string[]): Map<number, number> {
  const tasks = new Map<number, number>()
  let fence: string | undefined
  lines.forEach((line, row) => {
    const marker = line.match(FENCE_RE)?.[2]
    if (marker) {
      if (!fence) fence = marker
      else if (fence === marker) fence = undefined
    } else if (!fence && TASK_LINE_RE.test(line)) tasks.set(row, tasks.size)
  })
  return tasks
}

export function scanBlocks(source: string): BlockIndex | undefined {
  if (!/^::/m.test(source)) return
  const raw = source.split(/\r\n|\n|\r/)
  const offsets = [0]
  for (const m of source.matchAll(/\r\n|\n|\r/g)) offsets.push(m.index + m[0].length)
  const code = codeRanges(raw)
  const blocks: Block[] = [], stack: Block[] = []
  const tasks = taskOrdinals(raw)
  raw.forEach((line, row) => {
    if (code[row] || !line.startsWith('::')) return
    const close = line.match(/^(:+)\s*$/)?.[1]
    if (close) {
      const at = stack.findIndex((b) => b.depth === close.length)
      if (at < 0) return
      const block = stack[at]
      stack.length = at
      block.end = row
      if (known(block.tag)) {
        readSpec(block, raw)
        for (let r = block.start + 1; r < block.end; r++) if (tasks.has(r)) block.tasks.push(r)
        ;(stack.at(-1)?.children ?? blocks).push(block)
      }
      return
    }
    const open = line.match(/^(:+)([\w-]+)(.*?)\s*$/)
    if (!open) return
    const [, colons, tag, tail] = open
    const parent = stack.at(-1)
    const depth = colons.length
    if ((!parent && depth === 2) || (parent?.tag === 'row' && depth === parent.depth + 1 && depth <= 64)) {
      stack.push({ start: row, end: row, depth, tag, tail, children: [], body: row + 1, tasks: [] })
    }
  })
  if (blocks.length) return { lines: raw, offsets, code, blocks, tasks, source }
}

export const MARKER = '<!--zen-mdxcn-boundary-->'
export function rewriteBlocks(index: BlockIndex, blocks: Block[]): string {
  const edits = new Map<number, string>()
  const visit = (block: Block): void => {
    edits.set(block.start, MARKER)
    edits.set(block.end, MARKER)
    if (block.yaml) for (let r = block.yaml[0]; r <= block.yaml[1]; r++) edits.set(r, '')
    if (block.spec?.tag === 'row') block.children.forEach(visit)
  }
  blocks.forEach(visit)
  // Preserve line endings as well as line count. Only the parser sees this text.
  let next = 0
  return index.source.replace(/[^\r\n]*(?:\r\n|\r|\n|$)/g, (line) => {
    if (!line) return line
    const row = next++
    return edits.has(row) ? edits.get(row)! + (line.match(/(?:\r\n|\r|\n)$/)?.[0] ?? '') : line
  })
}
