import type { Text } from '@codemirror/state'
import { Change, presentableDiff, type Chunk } from '@codemirror/merge'
import type { GitDiffHunk } from './project-git'

export interface ChunkLineInfo {
  start: number
  end: number
  count: number
  lines: string[]
  lacksFinalNewline: boolean
}

function buildLineStarts(text: string): number[] {
  const starts = [0]
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1)
  }
  return starts
}

function lineOffset(starts: number[], textLength: number, oneBasedLine: number): number {
  if (oneBasedLine <= 1) return 0
  const idx = oneBasedLine - 1
  if (idx >= starts.length) return textLength
  return starts[idx]
}

/**
 * Convert Git unified diff hunks into exact sorted, non-overlapping CodeMirror
 * merge `Change[]` offsets so `@codemirror/merge` never hits its default
 * `scanLimit: 500` heuristic and collapses multi-hunk files into one giant block.
 * Returns `null` if hunks are absent or fail boundary validation.
 */
export function changesFromGitHunks(
  baseText: string,
  modText: string,
  hunks: readonly GitDiffHunk[],
): readonly Change[] | null {
  if (!hunks.length) return null
  const baseStarts = buildLineStarts(baseText)
  const modStarts = buildLineStarts(modText)
  const rawChanges: Change[] = []

  const pushRun = (
    oldStart: number,
    delCount: number,
    newStart: number,
    addCount: number,
    pureInsertHeaderA: boolean,
    pureDeleteHeaderB: boolean,
  ) => {
    if (delCount === 0 && addCount === 0) return

    let fromA: number
    let toA: number
    if (delCount === 0) {
      if (oldStart <= 0) fromA = 0
      else fromA = lineOffset(baseStarts, baseText.length, pureInsertHeaderA ? oldStart + 1 : oldStart)
      toA = fromA
    } else {
      fromA = lineOffset(baseStarts, baseText.length, oldStart)
      toA = Math.min(lineOffset(baseStarts, baseText.length, oldStart + delCount), baseText.length)
    }

    let fromB: number
    let toB: number
    if (addCount === 0) {
      if (newStart <= 0) fromB = 0
      else fromB = lineOffset(modStarts, modText.length, pureDeleteHeaderB ? newStart + 1 : newStart)
      toB = fromB
    } else {
      fromB = lineOffset(modStarts, modText.length, newStart)
      toB = Math.min(lineOffset(modStarts, modText.length, newStart + addCount), modText.length)
    }

    if (fromA < 0 || toA < fromA || toA > baseText.length) return
    if (fromB < 0 || toB < fromB || toB > modText.length) return

    const prev = rawChanges.at(-1)
    if (prev && (fromA < prev.toA || fromB < prev.toB)) {
      return
    }

    // Refine small replacement runs to inline word/char diffs for crisp visual highlights.
    if (delCount > 0 && addCount > 0 && (toA - fromA) + (toB - fromB) <= 2000) {
      const sub = presentableDiff(baseText.slice(fromA, toA), modText.slice(fromB, toB), {
        scanLimit: 2000,
        timeout: 100,
      })
      if (sub.length > 0) {
        for (const ch of sub) {
          rawChanges.push(new Change(ch.fromA + fromA, ch.toA + fromA, ch.fromB + fromB, ch.toB + fromB))
        }
        return
      }
    }
    rawChanges.push(new Change(fromA, toA, fromB, toB))
  }

  for (const hunk of hunks) {
    const patchLines = hunk.patch.split('\n')
    let bodyStarted = false
    let oldLine = hunk.old_start
    let newLine = hunk.new_start
    let runOldStart = oldLine
    let runNewStart = newLine
    let delCount = 0
    let addCount = 0
    let sawContext = false

    const flush = () => {
      if (delCount === 0 && addCount === 0) return
      pushRun(
        runOldStart,
        delCount,
        runNewStart,
        addCount,
        !sawContext && hunk.old_lines === 0,
        !sawContext && hunk.new_lines === 0,
      )
      delCount = 0
      addCount = 0
    }

    for (const rawLine of patchLines) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
      if (!bodyStarted) {
        if (line.startsWith('@@')) bodyStarted = true
        continue
      }
      if (line.startsWith('\\')) continue
      if (line.startsWith(' ')) {
        flush()
        sawContext = true
        oldLine++
        newLine++
      } else if (line.startsWith('-')) {
        if (delCount === 0 && addCount === 0) {
          runOldStart = oldLine
          runNewStart = newLine
        }
        delCount++
        oldLine++
      } else if (line.startsWith('+')) {
        if (delCount === 0 && addCount === 0) {
          runOldStart = oldLine
          runNewStart = newLine
        }
        addCount++
        newLine++
      }
    }
    flush()
  }

  if (!rawChanges.length) return null
  for (let i = 1; i < rawChanges.length; i++) {
    const prev = rawChanges[i - 1]
    const cur = rawChanges[i]
    if (cur.fromA < prev.toA || cur.fromB < prev.toB) return null
  }
  return rawChanges
}

/** Extract exact 1-based line metadata for one side of a `@codemirror/merge` Chunk. */
export function chunkDocLines(doc: Text, from: number, to: number): ChunkLineInfo {
  if (to <= from) {
    const pos = Math.min(from, doc.length)
    const lineNo = doc.lineAt(pos).number
    return { start: lineNo, end: lineNo, count: 0, lines: [], lacksFinalNewline: false }
  }
  const safeFrom = Math.min(from, doc.length)
  // Avoid counting the phantom empty line created by a trailing '\n' at EOF.
  let safeEnd = Math.min(Math.max(safeFrom, to - 1), doc.length)
  if (safeEnd > safeFrom && safeEnd === doc.length && doc.sliceString(doc.length - 1, doc.length) === '\n') {
    safeEnd -= 1
  }
  const startLine = doc.lineAt(safeFrom)
  const endLine = doc.lineAt(safeEnd)
  const lines: string[] = []
  for (let n = startLine.number; n <= endLine.number; n++) {
    lines.push(doc.line(n).text)
  }
  const endsAtEof = endLine.to === doc.length
  const hasTrailingNewline = doc.length === 0 || doc.sliceString(doc.length - 1, doc.length) === '\n'
  return {
    start: startLine.number,
    end: endLine.number,
    count: lines.length,
    lines,
    lacksFinalNewline: endsAtEof && !hasTrailingNewline && lines.length > 0,
  }
}

/**
 * Build a self-contained single-hunk `-U0` unified patch directly from a
 * `@codemirror/merge` `Chunk` so stage/unstage/discard always affects ONLY the
 * exact lines displayed under that chunk widget (1:1 correspondence).
 */
export function buildZeroContextChunkPatch(args: {
  path: string
  oldPath?: string | null
  baseDoc: Text
  modDoc: Text
  chunk: Chunk
}): string {
  const { path, baseDoc, modDoc, chunk } = args
  const oldPath = args.oldPath || path
  const oldInfo = chunkDocLines(baseDoc, chunk.fromA, chunk.toA)
  const newInfo = chunkDocLines(modDoc, chunk.fromB, chunk.toB)

  const headerOldStart =
    oldInfo.count === 0
      ? chunk.fromA <= 0 || baseDoc.length === 0
        ? 0
        : Math.max(0, baseDoc.lineAt(Math.min(chunk.fromA, baseDoc.length)).number - 1)
      : oldInfo.start

  const headerNewStart =
    newInfo.count === 0
      ? chunk.fromB <= 0 || modDoc.length === 0
        ? 0
        : Math.max(0, modDoc.lineAt(Math.min(chunk.fromB, modDoc.length)).number - 1)
      : newInfo.start

  const isNewFile = baseDoc.length === 0 && oldInfo.count === 0
  const isDeletedFile = modDoc.length === 0 && newInfo.count === 0

  const out: string[] = [
    `diff --git a/${oldPath} b/${path}`,
    isNewFile ? '--- /dev/null' : `--- a/${oldPath}`,
    isDeletedFile ? '+++ /dev/null' : `+++ b/${path}`,
    `@@ -${headerOldStart},${oldInfo.count} +${headerNewStart},${newInfo.count} @@`,
  ]
  for (const line of oldInfo.lines) out.push(`-${line}`)
  if (oldInfo.lacksFinalNewline) out.push('\\ No newline at end of file')
  for (const line of newInfo.lines) out.push(`+${line}`)
  if (newInfo.lacksFinalNewline) out.push('\\ No newline at end of file')
  return out.join('\n') + '\n'
}
