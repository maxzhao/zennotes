// Adapted from shadcn-labs/mdxcn@884eba5 and Maxa Chat components (MIT; see ../LICENSE.mdxcn).
import * as G from './grid'
import { trim, type Props } from './grid'

const nonempty = (s: string) => s === '' ? undefined : s

function plain(s: string, keepRuns = false): string {
  // Protect repetition operators from the emphasis pass, including inside bold items.
  if (keepRuns) s = s.replace(/([^ \t\r\n\f\v*,/])\*(\d+)(?=[ \t\r\n\f\v,/*]|$)/g, '$1\x01$2')
  s = s.replace(/!?\[([^\]]*)\]\([^\n)]*\)/g, '$1')
    .replace(/(`+)([\s\S]*?)\1/g, '$2')
    .replace(/\*\*([\s\S]*?)\*\*/g, '$1').replace(/__([\s\S]*?)__/g, '$1')
    .replace(/\*([^ \t\r\n\f\v*][^*]*?)\*/g, '$1')
    .replace(/(?<![a-zA-Z0-9_])_([^ \t\r\n\f\v_][^_]*?)_(?![a-zA-Z0-9_])/g, '$1')
    .replace(/~~([\s\S]*?)~~/g, '$1')
  if (keepRuns) s = s.replace(/\x01(\d)/g, '*$1')
  return trim(s.replace(/\\([\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e])/g, '$1'))
}

function splitLabel(s: string): [string, string] {
  // ISO times can contain colons; only the first colon followed by whitespace separates the label.
  const first = /:[ \t\r\n\f\v]+/.exec(s)
  if (first && /^([\s\S]+):[ \t\r\n\f\v]+([\s\S]+)$/.test(s)) {
    return [trim(s.slice(0, first.index)), trim(s.slice(first.index + first[0].length))]
  }
  return [s, '']
}

function splitDash(s: string): [string, string] {
  s = s.replace(/[ \t\r\n\f\v]+–[ \t\r\n\f\v]+/g, ' — ')
    .replace(/[ \t\r\n\f\v]+—[ \t\r\n\f\v]+/g, ' — ')
  const at = s.indexOf(' — ')
  return at < 0 ? [s, ''] : [trim(s.slice(0, at)), trim(s.slice(at + 3))]
}

function first(s: string): [string, string] {
  const match = /^([^ \t\r\n\f\v]+)[ \t\r\n\f\v]*([\s\S]*)$/.exec(s)
  return match ? [match[1], match[2]] : ['', '']
}

function set(p: Props, key: string, value: unknown): void {
  if (p[key] === undefined && value !== undefined) p[key] = value
}

export function number(s: string): number | undefined {
  s = trim(s)
  if (!/^(?:0[bB][01]+|0[oO][0-7]+|0[xX][\da-fA-F]+|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)$/.test(s)) {
    return undefined
  }
  const val = Number(s)
  return Number.isFinite(val) ? val : undefined
}

function parseFloat(s: string): number | undefined {
  const match = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(trim(s))
  return match ? number(match[0]) : undefined
}

function numberOf(value: unknown, fallback?: number): number | undefined {
  if (typeof value === 'string') return parseFloat(value.replace(/,/g, '').replace(/^−/, '-')) ?? fallback
  return value == null ? fallback : G.number(value)
}

function words(value: unknown): unknown[] {
  if (value === undefined) return []
  if (typeof value === 'string') return value.match(/[^ \t\r\n\f\v,]+/g) ?? []
  return G.list(value, 'expected an array or words')
}

function runs<T>(value: unknown, convert: (token: unknown) => T | undefined): T[] {
  const out: T[] = []
  for (const raw of words(value)) {
    let token = raw, count = 1
    if (typeof raw === 'string') {
      const match = /^([\s\S]+)\*(\d+)$/.exec(raw) ?? /^([\s\S]+)×(\d+)$/.exec(raw)
      if (match && match[2].length <= 4) {
        token = match[1]
        count = Math.min(5000, Number(match[2]))
      }
    }
    const converted = convert(token)
    if (converted !== undefined) {
      G.assert(count + out.length <= G.limit, 'too many graph data points')
      for (let i = 0; i < count; i++) out.push(converted)
    }
  }
  return out
}

function numbers(value: unknown): number[] {
  if (value !== null && typeof value === 'object') {
    return G.list(value, 'expected an array of numbers').map(G.number)
  }
  return runs(value, token => typeof token === 'string' ? number(token) : undefined)
}

function itemNumbers(items: unknown, required: string[], optional: string[] = []): Props[] {
  return G.list(items).map(value => {
    const item = G.record(value)
    const copy: Props = { __proto__: null, ...item }
    for (const k of required) copy[k] = numberOf(item[k], 0)
    for (const k of optional) copy[k] = numberOf(item[k])
    return copy
  })
}

type Item = { raw: string; text: string; strong: boolean }
type Markdown = { items: Item[]; lines: string[]; paragraphs: string[]; source: string[] }

// Only graph data grammar: direct list items, paragraphs and GFM tables.
function markdown(body: string, keepRuns: boolean): Markdown {
  const result: Markdown = { items: [], lines: [], paragraphs: [], source: [] }
  let fence: string | undefined, current: number | undefined, indent: number | undefined
  for (const row of body.split('\n')) {
    const mark = /^ {0,3}(`{3,})/.exec(row)?.[1] ?? /^ {0,4}(~{3,})/.exec(row)?.[1]
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && /^[ \t\r\f\v]*[`~]+[ \t\r\f\v]*$/.test(row)) fence = undefined
      continue
    }
    if (mark) {
      fence = mark
      current = undefined
      continue
    }
    const item = /^([ \t\r\f\v]*)(?:[-+*]|\d+[.)])[ \t\r\f\v]+([\s\S]+)$/.exec(row)
    if (item && item[1].length <= 3 && (indent === undefined || item[1].length <= indent)) {
      indent = item[1].length
      current = undefined
      const raw = item[2]
      result.items.push({ raw, text: plain(raw, keepRuns), strong: /\*\*.*?\*\*|__.*?__/.test(raw) })
    } else if (trim(row) === '') {
      current = indent = undefined
    } else if (!item && !/^(?: {4}|\t)/.test(row) && (indent === undefined || !/^[ \t\r\f\v]/.test(row))) {
      const source = trim(row)
      result.source.push(source)
      result.lines.push(plain(row, keepRuns))
      if (current === undefined) current = result.paragraphs.push(source) - 1
      else result.paragraphs[current] += ' ' + source
      indent = undefined
    }
  }
  return result
}

function series(md: Markdown): [number[], string[], string?] {
  if (md.items.length === 0) {
    const [s, note] = splitDash(md.lines.join(' '))
    return [numbers(s), [], nonempty(note)]
  }
  const data: number[] = [], labels: string[] = []
  let labeled = false
  for (const item of md.items) {
    const [label, rest] = splitLabel(item.text)
    const value = numberOf(rest || label)
    if (value !== undefined) {
      data.push(value)
      labels.push(rest ? label : '')
      labeled ||= rest !== ''
    }
  }
  return [data, labeled ? labels : []]
}

const arrows = (s: string) => s.split(/—>|->|=>|→/)

function flowNodes(s: string) {
  return {
    nodes: arrows(s).map(trim).filter(part => part !== '').map(part => ({
      label: plain(part),
      tone: /^(?:\*\*[\s\S]*?\*\*|__[\s\S]*?__)$/.test(part) ? 'accent'
        : /^(?:\*[\s\S]*?\*|_[\s\S]*?_)$/.test(part) ? 'muted' : undefined
    }))
  }
}

function tableCells(s: string, keepRuns = false): string[] {
  return s.replace(/\\\|/g, '\x01').replace(/^\|/, '').replace(/\|$/, '').split('|')
    .map(cell => plain(cell.replace(/\x01/g, '|'), keepRuns))
}

function labeledTable(lines: string[]): [string[], { label: string; values: number[] }[], string?] {
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].includes('-') && /^[|: \t\r\f\v-]+$/.test(lines[i]) && lines[i - 1].includes('|')) {
      const [heading, ...columns] = tableCells(lines[i - 1])
      if (columns.length === 0) continue
      const rows = []
      for (let j = i + 1; j < lines.length && lines[j].includes('|'); j++) {
        const [label, ...cells] = tableCells(lines[j], true)
        if ((!lines[j + 1]?.includes('|')) && (/^[ \t\r\f\v]*\|?[ \t\r\f\v]*\*\*/.test(lines[j]) || label.toLowerCase() === 'total')) break
        rows.push({ label, values: numbers(cells.join(' ')) })
      }
      return [columns, rows, heading]
    }
  }
  return [[], []]
}

function fraction(p: Props, md: Markdown): void {
  const [token, rest] = first(md.lines.join(' '))
  let value = p.value
  if (value === undefined) {
    set(p, 'caption', nonempty(trim(rest.replace(/^—/, '').replace(/^–/, '').replace(/^-/, ''))))
    value = token
  }
  if (typeof value === 'string') {
    const n = parseFloat(value)
    G.assert(n !== undefined, 'invalid fraction')
    p.value = n / (trim(value).endsWith('%') ? 100 : 1)
  } else p.value = G.number(value)
}

function ordered(p: Props, key: string, md: Markdown): void {
  set(p, key, md.items.map(item => {
    const [value, label] = first(item.text)
    return { label, value, display: value }
  }))
  p[key] = itemNumbers(p[key], ['value'])
}

function clock(p: Props, md: Markdown, key: string): void {
  const [label, caption] = splitDash(md.lines.join(' '))
  set(p, key, nonempty(label))
  set(p, 'caption', nonempty(caption))
}

const parsers = {
  stat(p, md) {
    set(p, 'items', md.items.map(item => {
      const [value, rest] = first(item.text)
      const [label, hint] = splitDash(rest)
      return { value, label, hint: nonempty(hint), accent: item.strong }
    }))
  },
  kpi(p, md) {
    const [value, rest] = first(md.lines[0] ?? '')
    const [label, hint] = splitDash(rest)
    set(p, 'value', value)
    set(p, 'label', label)
    set(p, 'hint', nonempty(hint))
    p.data = numbers(G.truthy(p.data) ? p.data : md.lines.slice(1).join(' '))
  },
  spark(p, md) {
    const [data, , caption] = series(md)
    if (p.data === undefined) {
      p.data = data
      set(p, 'caption', caption)
    } else p.data = numbers(p.data)
  },
  plot(p, md) {
    const [data, labels] = series(md)
    p.data = p.data === undefined ? data : numbers(p.data)
    set(p, 'labels', labels)
  },
  bars(p, md) {
    for (const [i, key] of ['from', 'to'].entries()) {
      let props = p[key]
      const item = md.items[i]
      if (props === undefined && item) {
        const [label, values] = splitLabel(item.text)
        props = { label, values, size: item.strong ? 'lg' : undefined }
      }
      const entry = G.record(props, 'bars need two series')
      p[key] = { __proto__: null, ...entry, values: numbers(entry.values) }
    }
  },
  slope(p, md) {
    set(p, 'items', md.items.map(item => {
      const [label, rest] = splitLabel(item.text)
      const [from, to] = arrows(rest)
      return { label, from, to }
    }))
    p.items = itemNumbers(p.items, ['from', 'to'])
  },
  cells(p, md) {
    set(p, 'items', md.items.map(item => {
      const [label, rest] = splitLabel(item.text)
      return { label, cells: rest.split('/').map(numbers) }
    }))
  },
  meter: fraction,
  waffle: fraction,
  stack(p, md) {
    set(p, 'rows', md.items.map(item => {
      const [label, rest] = splitLabel(item.text)
      const segments = Array.from(rest.matchAll(/([\d,.]+)[ \t\r\n\f\v]+([^ \t\r\n\f\v]+)/g),
        ([, value, name]) => ({ label: name.replace(/,$/, ''), value }))
      return { label, segments }
    }))
    p.rows = G.list(p.rows).map(value => {
      const row = G.record(value)
      return { label: row.label, segments: itemNumbers(row.segments, ['value']) }
    })
  },
  funnel(p, md) { ordered(p, 'steps', md) },
  rank(p, md) { ordered(p, 'items', md) },
  waterfall(p, md) {
    set(p, 'items', md.items.map(item => {
      const [label, rest] = splitLabel(item.text)
      const raw = (rest || item.text).replace(/−/g, '-')
      const match = /^([\s\S]*?)([+-]?[\d,]+\.?\d*)[ \t\r\n\f\v]*$/.exec(raw)
      return { label: rest ? label : trim(match?.[1] ?? label), value: match?.[2] ?? rest }
    }))
    p.items = itemNumbers(p.items, ['value'])
  },
  bullet(p, md) {
    set(p, 'items', md.items.map(item => {
      const [label, rest] = splitLabel(item.text)
      const [value, rawTarget] = rest.split('/')
      const match = /^([\s\S]*?)[ \t\r\n\f\v]+[oO][fF][ \t\r\n\f\v]+([\s\S]+)$/.exec(rawTarget ?? '')
      return { label, value, target: match?.[1] ?? rawTarget, max: match?.[2] }
    }))
    p.items = itemNumbers(p.items, ['value'], ['target', 'max'])
  },
  uptime(p, md) {
    const allowed = new Set(['ok', 'degraded', 'down', 'empty'])
    p.days = runs(G.truthy(p.days) ? p.days : md.lines.join(' '), token =>
      typeof token === 'string' && allowed.has(token) ? token : undefined)
  },
  gantt(p, md) {
    set(p, 'items', md.items.map(item => {
      let [label, rest] = splitLabel(item.text)
      const [start, end = start, complete] = (rest || item.text).match(/[\d.]+/g) ?? []
      if (!rest) label = trim(label.replace(/[\d.]+/g, ' ').replace(/[ \t\r\n\f\v]+/g, ' '))
      return { label, start, end, complete, accent: item.strong }
    }))
    p.items = itemNumbers(p.items, ['start', 'end'], ['complete'])
    p.ticks = words(p.ticks)
  },
  heatmap(p, md) {
    const [columns, rows, labelHeader] = labeledTable(md.source)
    p.columns = words(G.truthy(p.columns) ? p.columns : columns)
    p.label_header = labelHeader
    set(p, 'rows', rows)
  },
  activity(p, md) {
    if (p.days !== undefined) return
    const rows = md.items.length > 0 ? md.items.map(item => item.text) : md.lines
    const days = []
    for (const s of rows) {
      const [date, rest] = splitLabel(s)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
      for (const [offset, count] of numbers(rest).entries()) {
        G.assert(days.length < G.limit, 'too many activity days')
        days.push({ date, offset, count })
      }
    }
    p.days = days
  },
  calendar(p, md) {
    const marks = []
    for (const item of md.items) {
      const [label, rest] = splitLabel(item.text)
      const digits = /^[+-]?\d+/.exec(label)?.[0]
      if (digits !== undefined) {
        const day = Number(digits)
        marks.push({ day, accent: true, label: nonempty(rest), strong: item.strong })
        if (item.strong) set(p, 'today', day)
      }
    }
    if (typeof p.marks === 'string') p.marks = numbers(p.marks)
    set(p, 'marks', marks)
  },
  flow(p, md) {
    if (p.rows === undefined) p.rows = (md.items.length > 0 ? md.items.map(item => item.raw) : md.paragraphs).map(flowNodes)
  },
  timer(p, md) { clock(p, md, 'at') },
  countdown(p, md) { clock(p, md, 'to') }
} satisfies Record<string, (p: Props, md: Markdown) => void>

export type Tag = keyof typeof parsers
const sequenceChildren = new Set<Tag>(['uptime', 'activity', 'bars', 'cells', 'spark', 'kpi', 'plot'])

export function parse(tag: Tag, props: Props, body: string): void {
  parsers[tag](props, markdown(body, sequenceChildren.has(tag)))
}
