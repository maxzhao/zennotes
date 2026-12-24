// Adapted from Maxa Chat's decorate.lua and shadcn-labs/mdxcn@884eba5 (MIT; see ./LICENSE.mdxcn).
import type { Block, BlockIndex } from './blocks'
import { A, F, N, T, U, Layout, array, emphasis, label, pad, plain, record, run, spaces, stateTone, text, width, type Item, type Tone } from './layout'
import { GLYPHS, type Line } from './types'
import { tables } from './tables'

const titles = new Map(Object.entries({ terminal: 'shell', decision: 'decision', chat: 'chat', env: '.env', endpoint: 'endpoint', keys: 'keys', faq: 'faq' }))
const callouts = new Map<string, [string, Tone]>([['note', ['i', U]], ['tip', ['+', A]], ['warning', ['!', A]], ['danger', ['×', A]]])
const changes = new Map<string, [string, string]>()
for (const [key, glyph, name] of [['add', '+', 'added'], ['change', '~', 'changed'], ['fix', '*', 'fixed'], ['remove', '-', 'removed']]) {
  const entry: [string, string] = [glyph, name]
  for (const k of [key, glyph, name]) changes.set(k, entry)
}
const tableTags = new Set(['graph-table', 'graph-sheet', 'graph-invoice', 'graph-matrix', 'graph-compare', 'endpoint'])
const scoreGlyphs = new Map(Object.entries({ shade: ['·', '░', '█'], ascii: ['.', '-', '@'], hash: ['.', ':', '█'], bar: ['▁', '▂', '█'] }))

export function decorate(index: BlockIndex, block: Block): Layout {
  const h = new Layout(index, block), { props: p, tag } = block.spec!
  const line = (r: number): string => h.lines[r] ?? ''
  const first = (): number | undefined => [...h.body()].find((r) => h.row(r).output === undefined && line(r).trim())
  const whole = (r: number, tone: Tone): void => h.tint(r, 0, line(r).length, tone)
  const meta = (left: unknown, right: unknown): void => {
    const a = text(left), b = text(right)
    if (a || b) h.extra(block.start, [run(a), run((a && b ? '  ' : '') + b, U)])
  }
  const connect = (items: Item[], useBlank = false): void => {
    items.slice(1).forEach((item, i) => {
      const mark = [run('│', F)]
      if (useBlank && item.row - 1 > items[i].row && !line(item.row - 1).trim()) h.overlay(item.row - 1, mark)
      else h.extra(item.row, mark, true)
    })
  }
  let caption = titles.get(tag) ?? ''
  if (tag === 'callout') caption = text(p.type) || 'note'
  if (tag === 'changelog') caption = text(p.version)
  if (tag === 'annotate') {
    caption = 'code'
    for (const r of h.body()) {
      const lang = h.code[r] === 'fence' && /[`~]+\s*([\w+-]+)/.exec(line(r))?.[1]
      if (lang) { caption = lang; break }
    }
  }
  h.caption = (typeof p.title === 'string' || typeof p.title === 'number' ? text(p.title) : caption).toUpperCase()
  for (const r of h.body()) if (h.code[r] === 'fence') h.hide(r)
  const tableWidth = tableTags.has(tag) ? tables(h, tag, p) : undefined

  switch (tag) {
    case 'callout': case 'quote': {
      const r = first()
      if (r == null) break
      if (tag === 'callout') {
        const [mark, tone] = callouts.get(text(p.type)) ?? callouts.get('note')!
        h.span(r, 0, 0, [run(mark + '  ', tone)]); h.indent(r, 3)
      } else {
        const lead = line(r).match(/^\s*>\s*/)?.[0].length ?? 0
        h.span(r, 0, lead, [run('“  ', A)]); h.indent(r, 3)
        const by = text(p.by), src = text(p.source)
        let last = h.last
        while (last > r && !line(last).trim()) last--
        if (by || src) h.extra(last, [run('—  ' + by), run((by && src ? '  ' : '') + src, U)])
      }
      break
    }
    case 'steps': {
      connect(h.roots, true)
      let n = 0, state: Item['state']
      for (const r of h.body()) {
        const item = h.at.get(r)
        if (item && !item.parent) {
          state = item.state
          h.prefix(item, `${++n}  `, state === 'strong' ? A : state === 'em' ? F : U)
          h.tone(item, stateTone(state))
        } else if (!item && n && !h.code[r] && line(r).trim()) {
          const start = line(r).match(/^\s*/)?.[0].length ?? 0
          h.span(r, 0, start, [run(spaces(Math.max(3, start)))]); h.indent(r, Math.max(start, 3))
          whole(r, state === 'em' ? U : N)
          if (!line(r - 1).trim() && h.row(r - 1).output === undefined) h.hide(r - 1)
        }
      }
      break
    }
    case 'terminal': {
      const prompt = typeof p.prompt === 'string' ? p.prompt : '$'
      for (const r of h.body()) {
        if (h.code[r] === 'fence') continue
        if (prompt && (line(r).trimEnd() === prompt || line(r).startsWith(prompt + ' '))) h.tint(r, 0, prompt.length, A)
        else whole(r, /^[✓✔√]/.test(line(r)) ? A : U)
      }
      break
    }
    case 'changelog': {
      meta(p.version, p.date)
      for (const item of h.items) {
        const l = label(item.text), found = changes.get(l?.name.toLowerCase() ?? '')
        const [glyph, name] = found ?? changes.get('change')!
        const start = item.stop + (found ? l!.to : 0)
        h.span(item.row, item.col, start, [run(glyph + '  ', glyph === '+' ? A : glyph === '-' ? U : N), run(pad(name, 7) + '  ', U)])
        h.indent(item.row, item.indent + 12)
        h.tint(item.row, start, line(item.row).length, glyph === '-' ? U : N)
      }
      break
    }
    case 'annotate': {
      const notes: Item[] = [], marked = new Set<number>()
      for (const r of h.body()) {
        if (h.code[r] === 'code') {
          const m = /\s*(?:\/\/|#|--|;|%|\/\*|<!--)\s*\((\d{1,2})\)\s*[*\/>-]*\s*$/.exec(line(r))
          h.span(r, 0, 0, [run(m ? `[${m[1]}]  ` : '     ', m ? A : F)])
          if (m) { h.span(r, m.index, line(r).length); marked.add(Number(m[1])) }
          h.tint(r, 0, m?.index ?? line(r).length, m ? N : U)
        } else { const item = h.at.get(r); if (item) notes.push(item) }
      }
      notes.forEach((item, i) => h.prefix(item, `[${i + 1}]  `, marked.has(i + 1) ? A : U))
      break
    }
    case 'decision': case 'chat': case 'graph-timeline': case 'graph-spec': {
      const decision = tag === 'decision', chat = tag === 'chat', timeline = tag === 'graph-timeline'
      const max = Math.max(0, ...h.items.map((i) => width(label(i.text, decision)?.name ?? '')))
      if (decision) meta(p.status, p.date)
      if (timeline) connect(h.items)
      let asker = text(p.you).toLowerCase(), speaker: string | undefined
      for (const i of h.items) {
        const l = label(i.text, decision), tone = stateTone(i.state)
        let left = tone, right = tone
        if (decision) { h.prefix(i, (i.state === 'strong' ? GLYPHS.dot_full : i.state === 'em' ? '×' : GLYPHS.dot_empty) + '  ', tone === N ? U : tone); right = U }
        else if (timeline) { h.prefix(i, (i.state === 'em' ? GLYPHS.dot_empty : GLYPHS.dot_full) + '  ', tone); left = i.state === 'em' ? U : N }
        else if (chat) {
          const name = l?.name, prompt = text(p.prompt) || '>'
          if (!asker && name) asker = name.toLowerCase()
          const mine = name?.toLowerCase() === asker && name !== speaker
          h.prefix(i, (mine ? prompt : spaces(width(prompt))) + '  ', mine ? A : F); speaker = name
          const message = l ? i.text.slice(l.to).trim() : '', em = emphasis(message)
          left = U
          right = em.state === 'em' && em.ranges.length === 2 && em.ranges[0][0] === 0 && em.ranges[1][1] === message.length && (i.row === h.last || h.at.has(i.row + 1) || !line(i.row + 1).trim()) ? U : N
        } else { h.prefix(i, ''); left = U; right = i.state === 'strong' ? A : N }
        if (l) {
          h.split(i, decision, max, left, right)
          if (timeline) { const aside = label(i.text.slice(l.to), true); if (aside) h.tint(i.row, i.stop + l.to + aside.to, line(i.row).length, U) }
        } else h.tone(i, left)
      }
      if (tag === 'graph-spec') for (const r of h.body()) if (!h.at.has(r) && !h.code[r]) whole(r, U)
      break
    }
    case 'env': {
      const vars: { row?: number; name: string; value: string; required: boolean; notes: string[] }[] = []
      let comments: { row: number; note: string }[] = []
      for (const r of h.body()) {
        if (h.code[r] === 'fence') { comments = []; continue }
        const s = line(r), note = /^\s*#\s*(.+)/.exec(s)?.[1]
        if (note) { comments.push({ row: r, note }); continue }
        const m = /^\s*(?:export\s+)?([A-Za-z_][\w.]*)\s*=\s*(.*)$/.exec(s), i = h.at.get(r), l = i && label(i.text)
        if (m || l) {
          let value = m?.[2] ?? l?.value ?? ''
          const desc = !m && label(value, true), notes: string[] = []
          if (desc) { value = desc.name; notes.push(desc.value) }
          for (const c of comments) { h.hide(c.row); notes.push(c.note) }
          vars.push({ row: r, name: m?.[1] ?? l!.name, value: value.trim().replace(/^(['"])(.*)\1$/, '$2'), required: (!m && i?.state === 'strong') || notes.some((n) => /\brequired\b/i.test(n)), notes })
          comments = []
        } else if (s.trim()) comments = []
      }
      if (!vars.length) for (const v of array(p.vars)) {
        const x = record(v)
        vars.push({ name: text(x.name), value: text(x.value), required: !!x.required, notes: [text(x.note)] })
      }
      const cells = Math.max(0, ...vars.map((v) => width(v.name)))
      for (const v of vars) {
        const chunks = [run(v.required ? '*  ' : '   ', v.required ? A : F), run(pad(v.name, cells) + '  '), run(v.value || '—', v.value ? U : F)]
        if (v.row == null) h.extra(block.end, chunks, true); else h.overlay(v.row, chunks)
        for (const n of v.notes) if (n) h.extra(v.row ?? block.end, [run('   ' + n, U)], v.row == null)
      }
      if (vars.some((v) => v.required)) h.extra(block.end, [run('*', A), run(' required', U)], true)
      break
    }
    case 'endpoint': {
      const r = first(), method = r == null ? null : /^([A-Z]+)\s+(\/\S+)$/.exec(line(r).trim().replace(/^`(.*?)`$/, '$1'))
      if (method && r != null) h.overlay(r, [run(method[1], A), run('  ' + method[2])])
      else if (p.method && p.path) h.extra(block.start, [run(text(p.method), A), run('  ' + text(p.path))])
      for (const j of h.body()) if (j !== r && !line(j).includes('|')) whole(j, h.code[j] ? N : U)
      break
    }
    case 'keys': {
      const list: { item: Item; parts: Line; cells: number; to: number; tone: Tone }[] = []
      for (const i of h.items) {
        const l = label(i.text)
        if (!l) continue
        const tone = i.state === 'strong' ? A : N, parts: Line = []
        const key = (s: string): void => { parts.push(run('[', F), run(s, tone), run(']', F)) }
        for (let word of l.name.split(/[+\s]+/).filter(Boolean)) {
          if (word === 'then') { parts.push(run(' then ', U)); continue }
          while (/^[⌘⌃⌥⇧]/.test(word)) { key(word[0]); word = word.slice(1) }
          if (word) key(word)
        }
        list.push({ item: i, parts, cells: parts.reduce((s, c) => s + width(c.text), 0), to: l.to, tone })
      }
      const max = Math.max(0, ...list.map((k) => k.cells))
      for (const k of list) {
        h.span(k.item.row, k.item.col, k.item.stop + k.to, [...k.parts, run(spaces(max - k.cells + 2), k.tone)])
        h.tint(k.item.row, k.item.stop + k.to, line(k.item.row).length, k.tone)
        h.indent(k.item.row, k.item.indent + max + 2)
      }
      break
    }
    case 'faq': {
      let active = false
      for (const r of h.body()) {
        const lead = !h.code[r] && line(r).match(/^\s*#+\s+/)?.[0]
        if (lead) {
          active = true
          const tone = emphasis(line(r).slice(lead.length)).state === 'strong' ? A : N
          h.span(r, 0, lead.length, [run('?  ', tone === A ? A : U)]); h.indent(r, 3); whole(r, tone)
        } else if (active && line(r).trim()) {
          h.span(r, 0, 0, [run('   ')]); h.indent(r, 3)
          if (!line(r - 1).trim() && /^\s*#+\s/.test(line(r - 2))) h.hide(r - 1)
        }
      }
      break
    }
    case 'graph-tree': {
      const last = (i: Item): boolean => i === i.siblings.at(-1), single = (i: Item): boolean => !i.parent && i.siblings.length === 1
      for (const i of h.items) {
        let branch = single(i) ? '' : last(i) ? '└─ ' : '├─ '
        for (let parent = i.parent; parent; parent = parent.parent) if (!single(parent)) branch = (last(parent) ? '   ' : '│  ') + branch
        h.prefix(i, branch, F, true)
        const tone = i.state === 'strong' ? A : N
        if (label(i.text, true)) h.split(i, true, 0, tone, U); else h.tone(i, tone)
      }
      break
    }
    case 'graph-check': {
      for (const i of h.items) {
        const box = /^\[([ xX/\->])\]\s*/.exec(i.text), done = box?.[1].toLowerCase() === 'x'
        const real = index.tasks.has(i.row)
        h.span(i.row, i.col, i.stop + (box?.[0].length ?? 0), real ? [] : [run((done ? '[x]' : '[ ]') + '  ', done ? A : U)])
        h.indent(i.row, i.indent + 5)
        const aside = label(i.text, true)
        h.tint(i.row, i.stop + (box?.[0].length ?? 0), aside ? i.stop + aside.from : line(i.row).length, done ? N : U)
        if (aside) { h.span(i.row, i.stop + aside.from, i.stop + aside.to, [run('  ')]); h.tint(i.row, i.stop + aside.to, line(i.row).length, U) }
      }
      break
    }
    case 'graph-board': {
      const sections: { row: number; name: string; items: Item[] }[] = []
      for (const r of h.body()) {
        const m = !h.code[r] && /^\s*#+\s+(.+)$/.exec(line(r))
        if (m) sections.push({ row: r, name: plain(m[1]), items: [] })
        else { const i = h.at.get(r); if (i) sections.at(-1)?.items.push(i) }
      }
      sections.forEach((s, j) => {
        h.overlay(s.row, [run(`${s.name}  ${s.items.length}`, T)]); h.extra(s.row, [run('----', F)])
        const next = sections[j + 1]?.row
        for (let r = s.row + 1; r < (next ?? h.last + 1); r++) if (r !== (next ?? 0) - 1 && !line(r).trim()) h.hide(r)
        if (next && line(next - 1).trim()) h.extra(next, [], true)
        for (const i of s.items) {
          h.prefix(i, i.state === 'strong' ? GLYPHS.dot_full + ' ' : '- ', i.state === 'strong' ? A : F)
          const aside = label(i.text, true)
          if (aside) { h.tint(i.row, i.stop, i.stop + aside.from, stateTone(i.state)); h.tint(i.row, i.stop + aside.from, line(i.row).length, U) }
          else h.tone(i, stateTone(i.state))
        }
      })
      break
    }
    case 'graph-score': {
      let max = typeof p.max === 'number' ? p.max : undefined, anyAccent = false, cells = 0
      const rows: { i: Item; name: string; value: number; max?: number }[] = []
      for (const i of h.items) {
        const l = label(i.text), m = l && /^([+-]?[\d.]+)\s*\/?\s*([\d.]*)$/.exec(l.value)
        if (!l || !m || !Number.isFinite(Number(m[1]))) continue
        const n = m[2] && Number.isFinite(Number(m[2])) ? Number(m[2]) : undefined
        rows.push({ i, name: l.name, value: Number(m[1]), max: n }); max ??= n
        cells = Math.max(cells, width(l.name)); anyAccent ||= i.state === 'strong'
      }
      const custom = array(p.glyphs), set = typeof custom[0] === 'string' ? [custom[0], text(custom[1] ?? custom[0]), text(custom.at(-1))] : p.glyphs ? scoreGlyphs.get(text(p.glyphs)) ?? scoreGlyphs.get('shade')! : [GLYPHS.dot_empty, GLYPHS.dot_half, GLYPHS.dot_full]
      for (const r of rows) {
        const total = Math.max(1, Math.round(r.max ?? max ?? 5)), value = Math.min(total, Math.max(0, r.value))
        if (total > 10000 || total * Math.max(...set.map(width), 1) > 10000) continue
        const full = Math.floor(value), half = Number(value - full >= 0.5), accent = r.i.state === 'strong'
        h.overlay(r.i.row, [run(pad(r.name, cells) + '  ', accent ? A : N), run(set[2].repeat(full) + set[1].repeat(half), accent || !anyAccent ? A : U), run(set[0].repeat(total - full - half), F), run(`  ${value}/${total}`, U)])
      }
      break
    }
    case 'graph-diff': {
      const rows: { i: Item; name: string; sign: string; value: string }[] = []
      let lw = 0, vw = 0
      for (const i of h.items) {
        const old = /~~(.*?)~~/.exec(i.text), l = label(i.text)
        if (old) {
          const prefix = i.text.slice(0, old.index), next = plain(prefix + i.text.slice(old.index + old[0].length))
          h.overlay(i.row, [run('- ' + plain(prefix + old[1]), U)]); if (next) h.extra(i.row, [run('+ ' + next, A)])
        } else if (l) {
          const sign = l.value.match(/^[+−-]/)?.[0].replace('−', '-') ?? '', value = l.value.replace(/^[+−-]\s*/, '')
          rows.push({ i, name: l.name, sign, value }); lw = Math.max(lw, width(l.name)); vw = Math.max(vw, width(value))
        }
      }
      for (const r of rows) {
        const tone = r.sign === '+' ? A : r.sign === '-' ? U : N
        h.overlay(r.i.row, [run((r.sign || ' ') + ' ', r.sign ? tone : F), run(pad(r.name, lw) + '  ' + pad(r.value, vw, true), tone)])
      }
      break
    }
    case 'graph-invoice': {
      if (p.from && typeof p.from === 'object' || p.to && typeof p.to === 'object') {
        const from = record(p.from), to = record(p.to), left = array(from.lines), right = array(to.lines)
        const col = Math.max(24, ...['FROM', from.name, ...left].map((v) => width(text(v)) + 4))
        const band = (l: unknown, r: unknown, tone: Tone): void => h.extra(block.start, [run(pad(text(l), col) + text(r), tone)])
        band('FROM', 'BILL TO', T); band(from.name, to.name, N)
        for (let j = 0; j < Math.max(left.length, right.length); j++) band(left[j], right[j], U)
        h.extra(block.start, [])
      }
      const fields = h.items.flatMap((i) => { const l = label(i.text); return l ? [{ name: l.name, value: l.value, row: i.row }] : [] })
      const data = fields.length ? fields : array(p.meta).map((v) => { const m = record(v); return { name: text(m.label), value: text(m.value) } })
      if (data.length) {
        const header = [run(data.map((m) => pad(m.name, width(m.value))).join('  '), T)]
        const values = [run(data.map((m) => pad(m.value, width(m.name))).join('  '))]
        if (fields.length) {
          h.extra(fields[0].row, header, true); h.overlay(fields[0].row, values)
          for (const field of fields.slice(1)) h.hide(field.row)
        } else { h.extra(block.start, header); h.extra(block.start, values) }
      }
      const total = (l: string, v: string, accent: boolean): Line => [run(spaces((tableWidth ?? 0) - width(l + '  ' + v)) + l + '  ', accent ? N : U), run(v, accent ? A : N)]
      for (const r of h.body()) {
        const m = /^\s*\*\*(.*?)\*\*\s+(\S.*?)\s*$/.exec(line(r))
        if (m && tableWidth && width(m[1] + '  ' + m[2]) <= tableWidth) h.overlay(r, total(m[1], m[2], true))
      }
      for (const x of array(p.totals)) { const r = record(x); h.extra(block.end, total(text(r.label), text(r.value), !!r.accent), true) }
      if (text(p.note)) h.extra(block.end, [run(text(p.note), U)], true)
      break
    }
  }
  return h
}
