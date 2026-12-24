// Adapted from Maxa Chat's decorate/tables.lua (MIT; see ./LICENSE.mdxcn).
import { A, F, N, T, U, array, emphasis, pad, plain, record, run, text, width, type Layout } from './layout'
import type { Line, Role } from './types'
import type { Props } from './yaml'

type Group = { head: string[]; sep: string[]; line?: number; title?: string; rows: { line?: number; cells: string[]; footer?: boolean }[] }
function cells(line: string): { value: string; from: number; to: number }[] {
  const parts = [], bars = []
  let ticks = 0
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++
    else if (line[i] === '`') {
      const len = line.slice(i).match(/^`+/)![0].length
      if (ticks === len) ticks = 0; else if (!ticks) ticks = len
      i += len - 1
    } else if (line[i] === '|' && !ticks) bars.push(i)
  }
  if (!bars.length) return []
  let a = 0
  for (const b of [...bars, line.length]) {
    const s = line.slice(a, b), value = s.trim()
    if (value || (a > 0 && b < line.length)) {
      const from = a + s.length - s.trimStart().length
      parts.push({ value, from, to: from + value.length })
    }
    a = b + 1
  }
  // A leading empty cell without outer pipes is distinguishable from a leading pipe
  // only by its explicit pair of adjacent separators.
  return parts
}
const values = (s: string): string[] => cells(s).map((p) => p.value)
const separator = (a: string[]): boolean => a.length > 0 && a.every((x) => /^:?-+:?$/.test(x))
function scan(h: Layout): Group[] {
  const out: Group[] = []
  for (let r = h.first; r < h.last;) {
    const head = values(h.lines[r]), sep = values(h.lines[r + 1])
    if (h.code[r] || h.code[r + 1] || head.length !== sep.length || !separator(sep)) { r++; continue }
    const t: Group = { head, sep, line: r, rows: [] }
    out.push(t); r += 2
    while (r <= h.last && !h.code[r]) {
      const row = values(h.lines[r])
      if (row.length !== head.length || separator(row)) break
      t.rows.push({ line: r++, cells: row })
    }
  }
  return out
}
const compare = (s: string): string => /^(?:yes|true|x|✓)$/i.test(s) ? '✓' : /^(?:no|false|—|–|-)$/i.test(s) ? '–' : s
const cellText = (v: unknown): string => typeof v === 'boolean' ? String(v) : text(v)
function yamlGroups(tag: string, p: Props): Group[] {
  let head = array(p.headers ?? p.columns), rows = p.rows
  if (tag === 'graph-invoice' && Array.isArray(p.items)) {
    head = ['Description', 'Qty', 'Rate', 'Amount']
    rows = p.items.map((raw) => { const v = record(raw); return [v.description ?? v.label, v.qty, v.rate, v.amount] })
  } else if (head.length && (tag === 'graph-matrix' || tag === 'graph-compare')) head = ['', ...head]
  if (!head.length) return []
  const group = (raw: unknown, headings: unknown[], title?: string): Group => ({
    head: headings.map(text), title,
    sep: headings.map((_, i) => array(p.align)[i] === 'right' || (i > 0 && (tag === 'graph-matrix' || tag === 'graph-invoice')) ? '---:' : '---'),
    rows: array(raw).filter((v) => v && typeof v === 'object').map((v) => {
      const r = record(v), data = Array.isArray(r.values) ? [r.label, ...r.values] : array(v)
      return { cells: headings.map((_, i) => cellText(data[i])) }
    })
  })
  const out = tag === 'graph-sheet' ? array(p.sections).map((v) => {
    const s = record(v)
    return group(s.rows, Array.isArray(s.headers) ? s.headers : head, text(s.title))
  }) : Array.isArray(rows) ? [group(rows, head)] : []
  if (out.length && Array.isArray(p.footer)) out.at(-1)!.rows.push({ cells: p.footer.map(cellText), footer: true })
  return out
}

export function tables(h: Layout, tag: string, p: Props): number | undefined {
  const groups = scan(h), source = groups.length > 0
  if (!source && tag !== 'endpoint') groups.push(...yamlGroups(tag, p))
  if (!groups.length) return
  const widths: number[] = [], right: boolean[] = []
  for (const group of groups) {
    for (const [i, s] of group.sep.entries()) right[i] ||= s.endsWith(':') || (tag === 'graph-compare' && i > 0)
    for (const [j, columns] of [group.head, ...group.rows.map((r) => r.cells)].entries()) {
      columns.forEach((raw, i) => {
        const s = plain(raw)
        widths[i] = Math.max(widths[i] ?? 1, width(j && i && tag === 'graph-compare' ? compare(s) : s))
      })
    }
  }
  if (tag === 'endpoint') {
    for (const t of groups) {
      if (t.head.length < 2) continue
      h.hide(t.line!); h.hide(t.line! + 1)
      for (const r of t.rows) {
        const required = emphasis(r.cells[0]).state === 'strong', desc = r.cells.slice(2).join('  ')
        const chunks = [run(required ? '*  ' : '   ', required ? A : F), run(pad(plain(r.cells[0]), widths[0]) + '  '), run(pad(plain(r.cells[1]), widths[1]) + (desc ? '  ' : ''), U)]
        const parts = cells(h.lines[r.line!])
        if (parts.length === 3 && desc) {
          h.span(r.line!, 0, parts[2].from, chunks)
          h.span(r.line!, parts[2].to, h.lines[r.line!].length)
          h.indent(r.line!, chunks.reduce((n, c) => n + width(c.text), 0))
        } else h.overlay(r.line!, [...chunks, run(plain(desc))])
      }
    }
    return
  }
  const line: Line = [run(widths.map((w, i) => '-'.repeat(w + Number(i > 0) + Number(i < widths.length - 1))).join('+'), F)]
  const formatted = (parts: string[], head: boolean, footer = false, headings?: string[]): Line => {
    const out: Line = []
    const name = plain(parts[0] ?? '')
    for (const [i, w] of widths.entries()) {
      if (i) out.push(run(' | ', F))
      const raw = parts[i] ?? '', state = emphasis(raw).state
      let value = plain(raw)
      let role: Role | undefined = head ? T : footer || state === 'strong' ? A : state === 'em' ? U : undefined
      if (!role && tag === 'graph-matrix' && p.accent === name) role = A
      if (!head && tag === 'graph-compare' && i) {
        value = compare(value)
        const focused = !p.accent || plain(headings?.[i] ?? '') === p.accent
        const count = p.palette === 'duo' ? 2 : p.palette === 'multi' ? 3 : 0
        role ??= value === '–' ? F : value === '✓' ? (count ? ([A, 'accent2', 'accent3'] as const)[(i - 1) % count] : focused ? A : undefined) : !focused ? U : undefined
      }
      out.push(run(pad(value, w, right[i] && !(head && tag === 'graph-compare')), role ?? N))
    }
    return out
  }
  const formatSource = (row: number, parts: string[], head: boolean, footer = false, headings?: string[]): void => {
    const raw = h.lines[row], positioned = cells(raw), chunks = formatted(parts, head, footer, headings)
    if (positioned.length !== widths.length) { h.overlay(row, chunks); return }
    h.row(row).short = true
    let at = 0, sep: Line = []
    positioned.forEach(({ from, to, value }, i) => {
      const chunk = chunks[2 * i], original = plain(value)
      const leading = chunk.text.match(/^ */)![0], trailing = chunk.text.match(/ *$/)![0]
      if (chunk.text.trim() !== original || !original) {
        h.span(row, at, to, [...sep, chunk]); sep = []
      } else {
        h.span(row, at, from, [...sep, run(leading, chunk.role)]);
        h.tint(row, from, to, chunk.role ?? N)
        sep = [run(trailing, chunk.role)]
      }
      if (i + 1 < positioned.length) sep.push(run(' | ', F))
      at = to
    })
    h.span(row, at, raw.length, sep)
  }
  if (!source) {
    const anchor = h.block.end
    h.extra(anchor, formatted(groups[0].head, true), true); h.extra(anchor, line, true)
    groups.forEach((g, i) => {
      if (g.title) { if (i) h.extra(anchor, line, true); h.extra(anchor, [run(g.title, T)], true) }
      for (const r of g.rows) {
        if (r.footer) h.extra(anchor, line, true)
        h.extra(anchor, formatted(r.cells, false, r.footer, g.head), true)
      }
    })
  } else {
    let previous = h.first - 1
    groups.forEach((g, i) => {
      const r = g.line!
      let section: number | undefined
      if (tag === 'graph-sheet') {
        for (let j = previous + 1; j < r; j++) if (/^\s*#+\s/.test(h.lines[j])) section = j
        if (section != null) {
          for (let j = previous + 1; j < r; j++) if (!h.lines[j].trim()) h.hide(j)
          h.overlay(section, [run(plain(h.lines[section].replace(/^\s*#+\s+/, '')), T)])
          if (!i) h.extra(section, formatted(g.head, true), true)
          h.extra(section, line, true)
        }
      }
      if (tag === 'graph-sheet' && (section != null || i)) { h.hide(r); h.hide(r + 1) }
      else { formatSource(r, g.head, true); h.overlay(r + 1, line) }
      g.rows.forEach((row, j) => {
        const footer = plain(row.cells[0]).toLowerCase() === 'total' || (j === g.rows.length - 1 && row.cells.some((c) => emphasis(c).state === 'strong'))
        if (footer) h.extra(row.line!, line, true)
        formatSource(row.line!, row.cells, false, footer, g.head)
      })
      previous = g.rows.at(-1)?.line ?? r + 1
    })
  }
  return width(line[0].text)
}
