// Adapted from Maxa Chat's mdxcn YAML parser and shadcn-labs/mdxcn@884eba5 (MIT; see ./LICENSE.mdxcn).
export type Props = Record<string, unknown>
export const mapping = (): Props => Object.create(null) as Props

const escapes: Record<string, string> = {
  '0': '\0', a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r',
  e: '\x1b', ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\u0085',
  '_': '\u00a0', L: '\u2028', P: '\u2029'
}
const invalid = (): never => { throw new Error('Invalid MDXCN YAML') }
const seq = (s: string): boolean => /^-(?:[ \t]|$)/.test(s)

function quoted(s: string, i: number): [string, number] {
  const quote = s[i++]
  let out = ''
  while (i < s.length) {
    let c = s[i++]
    if (c === quote) {
      if (quote !== "'" || s[i] !== "'") return [out, i]
      i++
    } else if (c === '\\' && quote === '"') {
      const code = s[i++]
      const digits = code === 'x' ? 2 : code === 'u' ? 4 : code === 'U' ? 8 : 0
      if (digits) {
        const hex = s.slice(i, i + digits)
        if (hex.length !== digits || !/^[\da-f]+$/i.test(hex)) invalid()
        const n = parseInt(hex, 16)
        if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) invalid()
        c = String.fromCodePoint(n)
        i += digits
      } else c = escapes[code] ?? invalid()
    }
    out += c
  }
  return invalid()
}

function scalar(s: string): unknown {
  if (!s || /^(?:~|null)$/i.test(s)) return null
  if (/^true$/i.test(s)) return true
  if (/^false$/i.test(s)) return false
  if (/^[+-]?(?:\d|\.\d)/.test(s)) {
    const n = Number(s)
    if (Number.isFinite(n)) return n
  }
  if (/^[&*!>|@`]|:\s/.test(s)) invalid()
  return s
}

function space(s: string, i: number): number {
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++
    if (s[i] !== '#') break
    const end = s.indexOf('\n', i)
    i = end < 0 ? s.length : end + 1
  }
  return i
}

function flow(s: string, i: number, depth: number, inFlow = false, key = false): [unknown, number] {
  if (depth > 64) invalid()
  i = space(s, i)
  const c = s[i]
  if (c === '"' || c === "'") return quoted(s, i)
  if (c !== '[' && c !== '{') {
    const from = i
    while (i < s.length) {
      const next = s[i + 1]
      if ((key && s[i] === ':' && (next == null || /[\s,\]}{\["']/.test(next))) ||
          (inFlow && ',]}'.includes(s[i])) || (s[i] === '#' && (i === from || /\s/.test(s[i - 1])))) break
      i++
    }
    const raw = s.slice(from, i).trim()
    if (inFlow && /[[{]/.test(raw)) invalid()
    return [key ? raw : scalar(raw), i]
  }
  if (key) invalid()
  const closing = c === '{' ? '}' : ']'
  const result = c === '{' ? mapping() : [] as unknown[]
  i = space(s, i + 1)
  while (s[i] !== closing) {
    if (i >= s.length) invalid()
    let name: unknown
    if (!Array.isArray(result)) {
      ;[name, i] = flow(s, i, depth + 1, true, true)
      i = space(s, i)
      if (!name || s[i++] !== ':') invalid()
    } else if (s[i] === ',') invalid()
    let value: unknown
    ;[value, i] = flow(s, i, depth + 1, true)
    if (Array.isArray(result)) result.push(value)
    else result[String(name)] = value
    i = space(s, i)
    if (s[i] === closing) break
    if (s[i++] !== ',') invalid()
    i = space(s, i)
  }
  return [result, i + 1]
}

function pair(s: string): [string, string, number] | undefined {
  let i: number, name: string
  if (s[0] === '"' || s[0] === "'") {
    ;[name, i] = quoted(s, 0)
    i = space(s, i)
    if (!/^:(?:\s|$)/.test(s.slice(i))) return
  } else {
    i = s.search(/:(?:\s|$)/)
    if (i < 0) return
    name = s.slice(0, i).trim()
    if (/[\[\]{},]/.test(name)) return
  }
  if (!name) invalid()
  const rest = s.slice(i + 1)
  return [name, rest.trim(), rest.match(/^ */)![0].length]
}

export function parseYaml(lines: string[]): Props | undefined {
  let i = 0
  const peek = (): [number, string] | undefined => {
    while (i < lines.length && /^\s*(?:#.*)?$/.test(lines[i])) i++
    if (i === lines.length) return
    const indent = lines[i].match(/^ */)![0].length
    if (lines[i][indent] === '\t') invalid()
    return [indent, lines[i].slice(indent).trim()]
  }
  function readValue(s: string, depth: number): unknown {
    if (/^[[{]/.test(s)) {
      let nesting = 0, quote = '', boundary = true
      const count = (line: string): void => {
        for (let j = 0; j < line.length; j++) {
          const c = line[j]
          if (quote) {
            if ((quote === '"' && c === '\\') || (quote === "'" && c === quote && line[j + 1] === quote)) j++
            else if (c === quote) quote = ''
          } else if (boundary && (c === '"' || c === "'")) {
            quote = c
            boundary = false
          } else if (c === '#' && (j === 0 || /\s/.test(line[j - 1]))) break
          else if (c === '{' || c === '[') { nesting++; boundary = true }
          else if (c === '}' || c === ']') { nesting--; boundary = false }
          else if (c === ',' || c === ':') boundary = true
          else if (!/\s/.test(c)) boundary = false
        }
      }
      count(s)
      const start = i
      while (nesting > 0 && i < lines.length) count(lines[i++])
      if (i > start) s += '\n' + lines.slice(start, i).join('\n')
    }
    const [value, end] = flow(s, 0, depth)
    if (space(s, end) < s.length) invalid()
    return value
  }
  function block(indent: number, depth: number, first?: string): Props | unknown[] {
    if (depth > 64) invalid()
    const list = seq(first ?? peek()?.[1] ?? '')
    const result = list ? [] as unknown[] : mapping()
    while (true) {
      const current = first == null ? peek() : [indent, first] as const
      if (!current || current[0] < indent || (current[0] === indent && seq(current[1]) !== list)) break
      if (current[0] !== indent) invalid()
      if (first == null) i++
      first = undefined
      const s = current[1]
      if (Array.isArray(result)) {
        const [, gap, value] = s.match(/^-(\s*)(.*)$/)!
        if (!value || value[0] === '#') {
          const next = peek()
          result.push(next && next[0] > indent ? block(next[0], depth + 1) : null)
        } else if (!/^[[{]/.test(value) && (seq(value) || pair(value))) {
          result.push(block(indent + 1 + gap.length, depth + 1, value))
        } else result.push(readValue(value, depth))
      } else {
        const [name, value, gap] = pair(s) ?? invalid()
        if (!value || value[0] === '#') {
          const next = peek()
          result[name] = next && (next[0] > indent || (next[0] === indent && seq(next[1])))
            ? block(next[0], depth + 1) : null
        } else if (gap === 3 && !/^[[{]/.test(value) && pair(value)) {
          // The pinned serializer writes the first nested mapping key inline.
          result[name] = block(indent + 2, depth + 1, value)
        } else result[name] = readValue(value, depth)
      }
    }
    return result
  }
  try {
    const start = peek()
    if (!start) return mapping()
    if (seq(start[1])) return
    const result = start[1][0] === '{' ? (i++, readValue(start[1], 0)) : block(start[0], 0)
    if (!peek() && result && typeof result === 'object' && !Array.isArray(result)) return result as Props
  } catch { /* An invalid data section falls back as plain Markdown. */ }
}
