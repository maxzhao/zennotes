export interface ReplySuggestion {
  label: string
  sendText: string
}

export interface ExtractedSuggestions {
  body: string
  suggestions: ReplySuggestion[]
}

const MAX_SUGGESTIONS = 4
const MAX_NO_PIPE_LEN = 80
const MAX_FALLBACK_LABEL_CHARS = 10
const LIST_PREFIX_RE = /^(?:[-*]|\d+[.)])\s+/
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/
const STREAMING_PARTIAL_PREFIX_RE = /^ {0,3}(`{3,}|~{3,})\s*maxa(?:-(?:s(?:u(?:g(?:g(?:e(?:s(?:t(?:i(?:o(?:n(?:s)?)?)?)?)?)?)?)?)?)?)?)?$/i

interface FenceRange {
  startLine: number
  endLine: number | null
  char: string
  len: number
  lang: string
}

function scanTopLevelFences(lines: string[]): FenceRange[] {
  const ranges: FenceRange[] = []
  let open: FenceRange | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!open) {
      const m = FENCE_OPEN_RE.exec(line)
      if (!m) continue
      const marker = m[1]
      const info = m[2].trim()
      // Backtick info strings may not contain backticks (CommonMark).
      if (marker[0] === '`' && info.includes('`')) continue
      const lang = info.split(/\s+/)[0] ?? ''
      open = { startLine: i, endLine: null, char: marker[0], len: marker.length, lang }
    } else {
      const closeRe = new RegExp(`^ {0,3}${open.char}{${open.len},}\\s*$`)
      if (closeRe.test(line)) {
        open.endLine = i
        ranges.push(open)
        open = null
      }
    }
  }
  if (open) ranges.push(open)
  return ranges
}

function fallbackLabel(text: string): string {
  const chars = Array.from(text)
  return chars.length > MAX_FALLBACK_LABEL_CHARS
    ? `${chars.slice(0, MAX_FALLBACK_LABEL_CHARS).join('')}…`
    : text
}

function parseSuggestionLines(innerLines: string[]): ReplySuggestion[] {
  const items: ReplySuggestion[] = []
  for (const raw of innerLines) {
    if (items.length >= MAX_SUGGESTIONS) break
    let line = raw.trim()
    if (!line) continue
    line = line.replace(LIST_PREFIX_RE, '').trim()
    if (!line) continue
    const pipeIdx = line.indexOf('|')
    if (pipeIdx >= 0) {
      const rawLabel = line.slice(0, pipeIdx).trim()
      const sendText = line.slice(pipeIdx + 1).trim()
      if (!sendText) continue
      const label = rawLabel || fallbackLabel(sendText)
      items.push({ label, sendText })
    } else if (Array.from(line).length <= MAX_NO_PIPE_LEN) {
      items.push({ label: fallbackLabel(line), sendText: line })
    }
  }
  return items
}

export function extractReplySuggestions(text: string, streaming = false): ExtractedSuggestions {
  if (!text) return { body: text, suggestions: [] }
  const normalized = text.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  const fences = scanTopLevelFences(lines)
  const last = fences.at(-1)

  if (last) {
    const isSuggestionsFence = last.lang.toLowerCase() === 'maxa-suggestions'
    if (last.endLine === null) {
      // Unclosed top-level fence at the tail: hide while streaming if it is
      // maxa-suggestions or a partially streamed "```maxa-" opening line.
      const isPartialOpening =
        last.startLine === lines.length - 1 ||
        lines.slice(last.startLine + 1).every((line) => !line.trim())
      if (
        streaming &&
        (isSuggestionsFence ||
          (isPartialOpening && STREAMING_PARTIAL_PREFIX_RE.test(lines[last.startLine])))
      ) {
        const body = lines.slice(0, last.startLine).join('\n').replace(/\s+$/, '')
        return { body, suggestions: [] }
      }
      return { body: text, suggestions: [] }
    }
    if (isSuggestionsFence) {
      const trailingBlank = lines.slice(last.endLine + 1).every((line) => !line.trim())
      if (trailingBlank) {
        const body = lines.slice(0, last.startLine).join('\n').replace(/\s+$/, '')
        const suggestions = streaming
          ? []
          : parseSuggestionLines(lines.slice(last.startLine + 1, last.endLine))
        return { body, suggestions }
      }
    }
  }

  // Hide a partially streamed opening fence like "```maxa-" before the newline arrives.
  if (streaming) {
    let lastNonEmpty = lines.length - 1
    while (lastNonEmpty >= 0 && !lines[lastNonEmpty].trim()) lastNonEmpty--
    if (lastNonEmpty >= 0 && (!last || last.endLine !== null && lastNonEmpty > last.endLine)) {
      if (STREAMING_PARTIAL_PREFIX_RE.test(lines[lastNonEmpty])) {
        const body = lines.slice(0, lastNonEmpty).join('\n').replace(/\s+$/, '')
        return { body, suggestions: [] }
      }
    }
  }

  return { body: text, suggestions: [] }
}

export function stripSuggestionsTail(text: string, streaming = false): string {
  return extractReplySuggestions(text, streaming).body
}
