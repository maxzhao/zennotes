import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Compartment, EditorState, Prec, RangeSetBuilder, StateEffect, StateField, type Extension, type Text } from '@codemirror/state'
import { Decoration, EditorView, lineNumbers, WidgetType, type DecorationSet } from '@codemirror/view'
import { LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { getCM, vim } from '@replit/codemirror-vim'
import type { Chunk, DiffConfig } from '@codemirror/merge'
import { projectDiffTab, type ProjectDiffTarget } from '@shared/workbench'
import { projectHighlightStyle } from './CodeEditorCore'
import { confirmApp } from '../lib/confirm-requests'
import { buildZeroContextChunkPatch, changesFromGitHunks, chunkDocLines } from '../lib/diff-hunks'
import { useProjectTerminal } from '../lib/project-terminal-state'
import { copyMaxaLink } from '../lib/navigate-maxa-link'
import { useToastStore } from '../lib/toast'
import { findExistingTabLeaf } from '../lib/workspace-tabs'
import { useTabUiState } from '../lib/tab-ui-state'
import { useStore } from '../store'
import { useWorktree } from './sessions/workbench'
import { Glyph, glyphPath, type GlyphName } from './supervisor/Glyph'
import { HoverCard, HoverCardContent } from './ui/HoverCard'
import {
  addReviewComment,
  dispatchToChatFromWorkspace,
  fetchGitDiff,
  formatReviewCommentsPrompt,
  GitServiceError,
  mutateGit,
  openGitSourceFile,
  removeReviewComment,
  subscribeGitMutated,
  useGitReviewComments,
  type GitDiffResponse,
} from '../lib/project-git'

type DiffLayout = 'unified' | 'split'
type DiffSide = 'a' | 'b'
const LAYOUT_STORAGE_KEY = 'zen:git-diff-layout'

function loadDiffLayout(): DiffLayout {
  try {
    return localStorage.getItem(LAYOUT_STORAGE_KEY) === 'split' ? 'split' : 'unified'
  } catch {
    return 'unified'
  }
}

function saveDiffLayout(layout: DiffLayout): void {
  try {
    localStorage.setItem(LAYOUT_STORAGE_KEY, layout)
  } catch {
    /* ignore storage limits */
  }
}

interface ChunkMeta {
  index: number
  rawChunk: Chunk
  oldStart: number
  oldEnd: number
  newStart: number
  newEnd: number
  oldLines: number
  newLines: number
  snippet: string
  headerLabel: string
}

type ChunkCommentMeta = Pick<ChunkMeta, 'index' | 'newStart' | 'newEnd' | 'headerLabel' | 'snippet'>

interface HunkWidgetState {
  busyIndex: number | null
  commentCounts: Record<number, number>
}

interface HunkWidgetActions {
  onSelect: (chunkIndex: number) => void
  onMutate: (action: 'stage' | 'unstage' | 'discard', chunk: ChunkMeta) => void
  onComment: (chunk: ChunkMeta) => void
}

interface DiffExtensionMeta {
  side: DiffSide
  isSplit: boolean
  canMutate: boolean
  scope: ProjectDiffTarget['scope']
  protectedLedger: boolean
  getBaseDoc: () => Text
  getModDoc: () => Text
  actionsRef: React.MutableRefObject<HunkWidgetActions>
}

const setActiveChunk = StateEffect.define<number>()
const setHunkWidgetMeta = StateEffect.define<HunkWidgetState>()

const activeChunkField = StateField.define<number>({
  create: () => 0,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setActiveChunk)) return effect.value
    }
    return value
  },
})

const hunkWidgetMetaField = StateField.define<HunkWidgetState>({
  create: () => ({ busyIndex: null, commentCounts: {} }),
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setHunkWidgetMeta)) return effect.value
    }
    return value
  },
})

function formatLineSpan(start: number, end: number, count: number): string {
  if (count <= 0) return `L${start}`
  return end > start ? `L${start}–${end}` : `L${start}`
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart <= bEnd && bStart <= aEnd
}

function extractChunkSnippet(baseLines: string[], modLines: string[]): string {
  const out: string[] = []
  for (const line of baseLines.slice(0, 4)) out.push(`-${line}`)
  for (const line of modLines.slice(0, 4)) out.push(`+${line}`)
  return out.join('\n')
}

function buildChunkMeta(
  chunk: Chunk,
  index: number,
  total: number,
  meta: DiffExtensionMeta,
): ChunkMeta {
  const oldInfo = chunkDocLines(meta.getBaseDoc(), chunk.fromA, chunk.toA)
  const newInfo = chunkDocLines(meta.getModDoc(), chunk.fromB, chunk.toB)
  const activeSpan = meta.side === 'a'
    ? formatLineSpan(oldInfo.start, oldInfo.end, oldInfo.count)
    : formatLineSpan(newInfo.start, newInfo.end, newInfo.count)
  return {
    index,
    rawChunk: chunk,
    oldStart: oldInfo.start,
    oldEnd: oldInfo.end,
    newStart: newInfo.start,
    newEnd: newInfo.end,
    oldLines: oldInfo.count,
    newLines: newInfo.count,
    snippet: extractChunkSnippet(oldInfo.lines, newInfo.lines),
    headerLabel: `Hunk ${index + 1}/${total} · ${activeSpan}`,
  }
}

class HunkWidget extends WidgetType {
  constructor(
    readonly chunk: ChunkMeta,
    readonly total: number,
    readonly active: boolean,
    readonly busy: boolean,
    readonly commentCount: number,
    readonly meta: DiffExtensionMeta,
  ) {
    super()
  }

  eq(other: HunkWidget): boolean {
    return (
      this.chunk.index === other.chunk.index &&
      this.total === other.total &&
      this.chunk.headerLabel === other.chunk.headerLabel &&
      this.chunk.oldLines === other.chunk.oldLines &&
      this.chunk.newLines === other.chunk.newLines &&
      this.active === other.active &&
      this.busy === other.busy &&
      this.commentCount === other.commentCount &&
      this.meta.side === other.meta.side &&
      this.meta.canMutate === other.meta.canMutate &&
      this.meta.scope === other.meta.scope &&
      this.meta.protectedLedger === other.meta.protectedLedger
    )
  }

  toDOM(): HTMLElement {
    const bar = document.createElement('div')
    bar.className = `zen-diff-hunk-widget${this.active ? ' is-active' : ''}`
    bar.dataset.diffHunkWidget = String(this.chunk.index)
    bar.dataset.diffHunkSide = this.meta.side
    bar.setAttribute('role', 'region')
    bar.setAttribute('aria-label', this.chunk.headerLabel)

    const stopMouse = (e: MouseEvent) => e.stopPropagation()

    const titleBtn = document.createElement('button')
    titleBtn.type = 'button'
    titleBtn.className = 'zen-diff-hunk-title'
    titleBtn.textContent = this.chunk.headerLabel
    titleBtn.title = `旧 L${this.chunk.oldStart}${this.chunk.oldEnd > this.chunk.oldStart ? `–${this.chunk.oldEnd}` : ''} (-${this.chunk.oldLines}) → 新 L${this.chunk.newStart}${this.chunk.newEnd > this.chunk.newStart ? `–${this.chunk.newEnd}` : ''} (+${this.chunk.newLines})`
    titleBtn.addEventListener('mousedown', stopMouse)
    titleBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      this.meta.actionsRef.current.onSelect(this.chunk.index)
    })
    bar.appendChild(titleBtn)

    const stats = document.createElement('span')
    stats.className = 'zen-diff-hunk-stats'
    if (this.meta.side === 'a' && this.meta.isSplit) {
      stats.textContent = `-${this.chunk.oldLines}`
      stats.classList.add('is-del')
    } else {
      const addSpan = document.createElement('span')
      addSpan.className = 'is-add'
      addSpan.textContent = `+${this.chunk.newLines}`
      const delSpan = document.createElement('span')
      delSpan.className = 'is-del'
      delSpan.textContent = `-${this.chunk.oldLines}`
      stats.append(addSpan, document.createTextNode(' '), delSpan)
    }
    bar.appendChild(stats)

    // Keep side A compact and pixel-matched to side B's bar height in split mode.
    if (this.meta.isSplit && this.meta.side === 'a') {
      return bar
    }

    if (this.commentCount > 0) {
      const badge = document.createElement('span')
      badge.className = 'zen-diff-hunk-comment-badge'
      badge.textContent = `${this.commentCount} 条批注`
      bar.appendChild(badge)
    }

    const actions = document.createElement('span')
    actions.className = 'zen-diff-hunk-actions'

    const makeIconSvg = (icon: GlyphName) => {
      const NS = 'http://www.w3.org/2000/svg'
      const el = document.createElementNS(NS, 'svg')
      el.setAttribute('aria-hidden', 'true')
      el.setAttribute('width', '13')
      el.setAttribute('height', '13')
      el.setAttribute('viewBox', '0 0 24 24')
      el.setAttribute('fill', 'none')
      el.setAttribute('stroke', 'currentColor')
      el.setAttribute('stroke-width', '1.75')
      el.setAttribute('stroke-linecap', 'round')
      el.setAttribute('stroke-linejoin', 'round')
      const path = document.createElementNS(NS, 'path')
      path.setAttribute('d', glyphPath(icon))
      el.appendChild(path)
      return el
    }

    const makeBtn = (label: string, icon: GlyphName, cls: string, onClick: () => void, disabled = false) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `zen-diff-hunk-btn inline-flex items-center justify-center ${cls}`
      btn.setAttribute('aria-label', label)
      btn.title = label
      btn.appendChild(makeIconSvg(icon))
      btn.disabled = disabled
      btn.addEventListener('mousedown', stopMouse)
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        onClick()
      })
      return btn
    }

    if (this.meta.canMutate && this.meta.scope === 'unstaged') {
      actions.appendChild(
        makeBtn('暂存此块', 'stage-hunk', '', () => this.meta.actionsRef.current.onMutate('stage', this.chunk), this.busy),
      )
      if (!this.meta.protectedLedger) {
        actions.appendChild(
          makeBtn('丢弃此块', 'discard-hunk', 'is-danger', () => this.meta.actionsRef.current.onMutate('discard', this.chunk), this.busy),
        )
      }
    } else if (this.meta.canMutate && this.meta.scope === 'staged') {
      actions.appendChild(
        makeBtn('取消暂存', 'unstage-hunk', '', () => this.meta.actionsRef.current.onMutate('unstage', this.chunk), this.busy),
      )
    }
    actions.appendChild(
      makeBtn('批注', 'comment-add', 'is-accent', () => this.meta.actionsRef.current.onComment(this.chunk), false),
    )

    bar.appendChild(actions)
    return bar
  }

  ignoreEvent(event: Event): boolean {
    return event instanceof MouseEvent || event instanceof KeyboardEvent
  }

  get estimatedHeight(): number {
    return 28
  }
}

const activeLineDeco = Decoration.line({ class: 'zen-diff-active-hunk' })
const activeLineStartDeco = Decoration.line({ class: 'zen-diff-active-hunk zen-diff-active-hunk-start' })
const activeLineEndDeco = Decoration.line({ class: 'zen-diff-active-hunk zen-diff-active-hunk-end' })
const activeLineBothDeco = Decoration.line({
  class: 'zen-diff-active-hunk zen-diff-active-hunk-start zen-diff-active-hunk-end',
})
const activeMarkerDeco = Decoration.line({ class: 'zen-diff-active-hunk-marker' })

function createHunkDecorationsField(
  getChunksFn: (state: EditorState) => { chunks: readonly Chunk[]; side: 'a' | 'b' | null } | null,
  meta: DiffExtensionMeta,
) {
  function build(state: EditorState): DecorationSet {
    const info = getChunksFn(state)
    const chunks = info?.chunks ?? []
    if (!chunks.length) return Decoration.none
    const activeIdx = Math.max(0, Math.min(state.field(activeChunkField), chunks.length - 1))
    const widgetMeta = state.field(hunkWidgetMetaField)
    const builder = new RangeSetBuilder<Decoration>()

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]
      const isActive = i === activeIdx
      const from = meta.side === 'a' ? chunk.fromA : chunk.fromB
      const to = meta.side === 'a' ? chunk.toA : chunk.toB
      const anchorPos = Math.min(from, state.doc.length)
      const anchorLine = state.doc.lineAt(anchorPos)

      const chunkMeta = buildChunkMeta(chunk, i, chunks.length, meta)
      const comments = widgetMeta.commentCounts[i] ?? 0
      const widget = new HunkWidget(
        chunkMeta,
        chunks.length,
        isActive,
        widgetMeta.busyIndex === i,
        comments,
        meta,
      )
      builder.add(
        anchorLine.from,
        anchorLine.from,
        Decoration.widget({ widget, block: true, side: -1 }),
      )

      if (isActive) {
        if (to <= from) {
          builder.add(anchorLine.from, anchorLine.from, activeMarkerDeco)
        } else {
          const lineInfo = chunkDocLines(state.doc, from, to)
          for (let lineNo = lineInfo.start; lineNo <= lineInfo.end; lineNo++) {
            const line = state.doc.line(lineNo)
            const deco =
              lineInfo.start === lineInfo.end
                ? activeLineBothDeco
                : lineNo === lineInfo.start
                  ? activeLineStartDeco
                  : lineNo === lineInfo.end
                    ? activeLineEndDeco
                    : activeLineDeco
            builder.add(line.from, line.from, deco)
          }
        }
      }
    }
    return builder.finish()
  }

  return StateField.define<DecorationSet>({
    create: build,
    update(deco, tr) {
      const changed =
        tr.docChanged ||
        tr.effects.some((e) => e.is(setActiveChunk) || e.is(setHunkWidgetMeta)) ||
        getChunksFn(tr.state)?.chunks !== getChunksFn(tr.startState)?.chunks
      return changed ? build(tr.state) : deco
    },
    provide: (f) => EditorView.decorations.from(f),
  })
}

type VimStateLike = {
  insertMode?: boolean
  visualMode?: boolean
  inputState?: { operator?: unknown; keyBuffer?: unknown[] }
}

function getVimState(view: EditorView): VimStateLike | null {
  return (getCM(view)?.state?.vim as VimStateLike | undefined) ?? null
}

function isVimIdle(vimState: VimStateLike): boolean {
  if (vimState.insertMode || vimState.visualMode) return false
  const input = vimState.inputState
  return !input?.operator && !(input?.keyBuffer && input.keyBuffer.length > 0)
}

function expandNearestCollapsed(view: EditorView): boolean {
  const buttons = Array.from(view.dom.querySelectorAll<HTMLElement>('.cm-collapsedLines'))
  if (!buttons.length) return false
  const cursor = view.coordsAtPos(view.state.selection.main.head)
  const targetY = cursor?.top ?? view.scrollDOM.getBoundingClientRect().top
  let best = buttons[0]
  let bestDist = Infinity
  for (const el of buttons) {
    const rect = el.getBoundingClientRect()
    const dist = Math.abs(rect.top + rect.height / 2 - targetY)
    if (dist < bestDist) {
      bestDist = dist
      best = el
    }
  }
  best.click()
  return true
}

const TONE_AMBER_STYLE = {
  backgroundColor: 'rgb(var(--z-yellow) / 0.16)',
  color: 'color-mix(in srgb, rgb(var(--z-yellow)) 75%, rgb(var(--z-fg-1)))',
}
const TONE_RED_STYLE = {
  backgroundColor: 'rgb(var(--z-red) / 0.15)',
  color: 'color-mix(in srgb, rgb(var(--z-red)) 78%, rgb(var(--z-fg-1)))',
}
const TONE_GREEN_TEXT = {
  color: 'color-mix(in srgb, rgb(var(--z-green)) 78%, rgb(var(--z-fg-1)))',
}
const TONE_RED_TEXT = {
  color: 'color-mix(in srgb, rgb(var(--z-red)) 78%, rgb(var(--z-fg-1)))',
}

export default function ProjectDiffTab({ target }: { target: ProjectDiffTarget }): JSX.Element {
  const { project, tree } = useWorktree()
  const vimMode = useStore((s) => s.vimMode)
  const editorFontSize = useStore((s) => s.editorFontSize)
  const editorLineHeight = useStore((s) => s.editorLineHeight)
  const allReviewComments = useGitReviewComments((s) => s.items)

  const [layout, setLayout] = useState<DiffLayout>(loadDiffLayout)
  const [diff, setDiff] = useState<GitDiffResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<GitServiceError | null>(null)
  const [busyChunk, setBusyChunk] = useState<number | null>(null)
  const [activeChunkIndex, setActiveChunkIndex] = useTabUiState<number>('projectDiff.activeChunkIndex', 0)
  const [chunkTotal, setChunkTotal] = useState(0)
  const [commentTarget, setCommentTarget] = useTabUiState<{ mode: 'file' | 'chunk'; chunk?: ChunkCommentMeta } | null>('projectDiff.commentTarget', null)
  const [commentDraft, setCommentDraft] = useTabUiState<string>('projectDiff.commentDraft', '')
  const [queueExpanded, setQueueExpanded] = useTabUiState<boolean>('projectDiff.queueExpanded', false)
  const [reloadTick, setReloadTick] = useState(0)

  const rootRef = useRef<HTMLElement | null>(null)
  const viewerMountRef = useRef<HTMLDivElement | null>(null)
  const viewARef = useRef<EditorView | null>(null)
  const viewBRef = useRef<EditorView | null>(null)
  const lastFocusedSideRef = useRef<DiffSide>('b')
  const vimCompARef = useRef<Compartment | null>(null)
  const vimCompBRef = useRef<Compartment | null>(null)
  const chunksRef = useRef<readonly Chunk[]>([])
  const chunkMetasRef = useRef<ChunkMeta[]>([])
  const activeChunkRef = useRef(activeChunkIndex)
  const keySeqRef = useRef('')

  const fileName = target.path.split('/').pop() || target.path
  const isVault = target.plane === 'vault'
  const isGlobalVault = isVault && target.target === 'global-vault'
  const isSharedVault = isVault && target.target === 'maxa-vault'
  const crossWorktree = !isVault && !!tree?.path && tree.path !== target.target
  const checkoutBranch = useMemo(() => {
    if (isVault) return null
    const found = project?.checkouts.find((c) => c.path === target.target)
    return found?.branch || target.target.split('/').pop() || target.target
  }, [isVault, project?.checkouts, target.target])
  const checkoutOccupancy = useMemo(() => {
    if (isVault) return null
    return project?.checkouts.find((c) => c.path === target.target)?.occupancy ?? null
  }, [isVault, project?.checkouts, target.target])
  const agentBusy =
    checkoutOccupancy?.execution_state === 'running' ||
    checkoutOccupancy?.execution_state === 'waiting_ask' ||
    checkoutOccupancy?.execution_state === 'queued'

  const scopeLabel =
    target.scope === 'staged'
      ? '已暂存 vs HEAD'
      : target.scope === 'commit'
        ? `提交 ${target.ref?.slice(0, 7) || ''}`
        : '工作区 vs HEAD'

  const planeComments = useMemo(
    () =>
      allReviewComments.filter(
        (item) =>
          item.projectId === target.project_id &&
          item.plane === target.plane &&
          item.target === target.target,
      ),
    [allReviewComments, target.project_id, target.plane, target.target],
  )
  const fileComments = useMemo(
    () => planeComments.filter((item) => item.path === target.path),
    [planeComments, target.path],
  )

  const mutationCheckout = useMemo(() => {
    if (!isVault) return target.target
    if (isGlobalVault) return undefined
    return target.target !== 'maxa-vault' ? target.target : tree?.path || undefined
  }, [isVault, isGlobalVault, target.target, tree?.path])

  const canMutateHunks =
    !!diff && !diff.is_binary && !diff.truncated && (target.scope === 'unstaged' || target.scope === 'staged')

  const focusActiveEditor = useCallback(() => {
    const view =
      layout === 'split'
        ? lastFocusedSideRef.current === 'a'
          ? viewARef.current ?? viewBRef.current
          : viewBRef.current ?? viewARef.current
        : viewBRef.current
    if (useStore.getState().focusedPanel !== 'editor') {
      useStore.getState().setFocusedPanel('editor')
    }
    view?.focus()
  }, [layout])

  const syncActiveChunkHighlight = useCallback((index: number, scroll = false) => {
    const chunks = chunksRef.current
    if (!chunks.length) return
    const clamped = ((index % chunks.length) + chunks.length) % chunks.length
    activeChunkRef.current = clamped
    setActiveChunkIndex(clamped)

    const chunk = chunks[clamped]
    const viewA = viewARef.current
    const viewB = viewBRef.current
    if (viewA) {
      const posA = Math.min(chunk.fromA, viewA.state.doc.length)
      viewA.dispatch({
        effects: [
          setActiveChunk.of(clamped),
          ...(scroll ? [EditorView.scrollIntoView(posA, { y: 'center' })] : []),
        ],
        ...(scroll ? { selection: { anchor: posA } } : {}),
      })
    }
    if (viewB) {
      const posB = Math.min(chunk.fromB, viewB.state.doc.length)
      viewB.dispatch({
        effects: [
          setActiveChunk.of(clamped),
          ...(scroll ? [EditorView.scrollIntoView(posB, { y: 'center' })] : []),
        ],
        ...(scroll ? { selection: { anchor: posB } } : {}),
      })
    }
  }, [])

  const computeCommentCounts = useCallback((): Record<number, number> => {
    const counts: Record<number, number> = {}
    const metas = chunkMetasRef.current
    for (let i = 0; i < metas.length; i++) {
      const m = metas[i]
      const count = fileComments.filter((c) => {
        if (c.hunkHeader === m.headerLabel) return true
        if (c.lineStart != null) {
          return rangesOverlap(c.lineStart, c.lineEnd ?? c.lineStart, m.newStart, m.newEnd)
        }
        return false
      }).length
      if (count > 0) counts[i] = count
    }
    return counts
  }, [fileComments])

  const loadDiff = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      try {
        const res = await fetchGitDiff(target, { activeCheckout: tree?.path, signal })
        if (signal?.aborted) return
        setDiff(res)
      } catch (err) {
        if (signal?.aborted) return
        setDiff(null)
        if (err instanceof GitServiceError) setError(err)
        else setError(new GitServiceError('NETWORK_ERROR', err instanceof Error ? err.message : String(err), 0))
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [target.plane, target.project_id, target.target, target.path, target.scope, target.ref, tree?.path],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadDiff(controller.signal)
    return () => controller.abort()
  }, [loadDiff, reloadTick])

  useEffect(() => {
    return subscribeGitMutated(() => {
      setReloadTick((n) => n + 1)
    })
  }, [])

  const handleChunkMutation = useCallback(
    async (action: 'stage' | 'unstage' | 'discard', chunk: ChunkMeta) => {
      if (!diff) return
      if (action === 'discard') {
        if (diff.protected_ledger) {
          useToastStore.getState().addToast('checkpoints.tsv 账本受只读保护，禁止丢弃', 'error')
          return
        }
        const ok = await confirmApp({
          title: '确认丢弃此变更块？',
          description: `${target.path} (${chunk.headerLabel}) 将被不可逆地还原${agentBusy ? '。注意：当前工作树有 Agent 正在执行，操作可能产生冲突。' : '。'}`,
          confirmLabel: '丢弃此块',
          danger: true,
        })
        if (!ok) return
      }

      const baseDoc = viewARef.current?.state.doc ?? EditorState.create({ doc: diff.base_content ?? '' }).doc
      const modDoc = viewBRef.current?.state.doc ?? EditorState.create({ doc: diff.modified_content ?? '' }).doc
      const patch = buildZeroContextChunkPatch({
        path: target.path,
        oldPath: diff.old_path,
        baseDoc,
        modDoc,
        chunk: chunk.rawChunk,
      })

      setBusyChunk(chunk.index)
      try {
        await mutateGit(action, {
          plane: target.plane,
          ...(mutationCheckout ? { checkout: mutationCheckout } : {}),
          path: target.path,
          patch,
        })
        useToastStore.getState().addToast(
          action === 'stage' ? '已暂存该块' : action === 'unstage' ? '已取消暂存该块' : '已丢弃该块',
          'info',
        )
      } catch (err) {
        const code = err instanceof GitServiceError ? err.code : ''
        const message = err instanceof Error ? err.message : String(err)
        useToastStore.getState().addToast(
          code === 'patch_conflict'
            ? '块已过期，正在刷新 Diff…'
            : code === 'vault_locked'
              ? '知识库正在执行生命周期锁操作，请稍后再试'
              : code === 'ledger_protected'
                ? 'checkpoints.tsv 账本受保护，禁止丢弃'
                : `操作失败：${message}`,
          'error',
        )
        if (code === 'patch_conflict') setReloadTick((n) => n + 1)
      } finally {
        setBusyChunk(null)
      }
    },
    [agentBusy, diff, mutationCheckout, target.path, target.plane],
  )

  const handleOpenChunkComment = useCallback((chunk: ChunkMeta) => {
    syncActiveChunkHighlight(chunk.index, false)
    setCommentTarget({
      mode: 'chunk',
      chunk: {
        index: chunk.index,
        newStart: chunk.newStart,
        newEnd: chunk.newEnd,
        headerLabel: chunk.headerLabel,
        snippet: chunk.snippet,
      },
    })
    setCommentDraft('')
  }, [syncActiveChunkHighlight])

  const actionsRef = useRef<HunkWidgetActions>({
    onSelect: (idx) => syncActiveChunkHighlight(idx, true),
    onMutate: (action, chunk) => void handleChunkMutation(action, chunk),
    onComment: handleOpenChunkComment,
  })
  actionsRef.current = {
    onSelect: (idx) => syncActiveChunkHighlight(idx, true),
    onMutate: (action, chunk) => void handleChunkMutation(action, chunk),
    onComment: handleOpenChunkComment,
  }

  const vimActionsRef = useRef({
    jump: (delta: number) => syncActiveChunkHighlight(activeChunkRef.current + delta, true),
    stageOrUnstage: () => {
      const chunk = chunkMetasRef.current[activeChunkRef.current]
      if (!canMutateHunks || !chunk) return
      void handleChunkMutation(target.scope === 'staged' ? 'unstage' : 'stage', chunk)
    },
    discard: () => {
      const chunk = chunkMetasRef.current[activeChunkRef.current]
      if (!canMutateHunks || target.scope !== 'unstaged' || !chunk || diff?.protected_ledger) return
      void handleChunkMutation('discard', chunk)
    },
    comment: () => {
      const chunk = chunkMetasRef.current[activeChunkRef.current]
      if (chunk) handleOpenChunkComment(chunk)
      else {
        setCommentTarget({ mode: 'file' })
        setCommentDraft('')
      }
    },
    openSource: () => openGitSourceFile(target),
  })
  vimActionsRef.current = {
    jump: (delta: number) => syncActiveChunkHighlight(activeChunkRef.current + delta, true),
    stageOrUnstage: () => {
      const chunk = chunkMetasRef.current[activeChunkRef.current]
      if (!canMutateHunks || !chunk) return
      void handleChunkMutation(target.scope === 'staged' ? 'unstage' : 'stage', chunk)
    },
    discard: () => {
      const chunk = chunkMetasRef.current[activeChunkRef.current]
      if (!canMutateHunks || target.scope !== 'unstaged' || !chunk || diff?.protected_ledger) return
      void handleChunkMutation('discard', chunk)
    },
    comment: () => {
      const chunk = chunkMetasRef.current[activeChunkRef.current]
      if (chunk) handleOpenChunkComment(chunk)
      else {
        setCommentTarget({ mode: 'file' })
        setCommentDraft('')
      }
    },
    openSource: () => openGitSourceFile(target),
  }

  // Handle Ctrl+w h/l between split panes A and B when dispatched by VimNav.
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const onDiffPaneNav = (event: Event) => {
      if (layout !== 'split' || !viewARef.current || !viewBRef.current) return
      const dir = (event as CustomEvent<{ direction?: string }>).detail?.direction
      const activeEl = document.activeElement as HTMLElement | null
      const currentSide = activeEl?.closest<HTMLElement>('[data-diff-split-side]')?.dataset.diffSplitSide as DiffSide | undefined
      if (dir === 'h' && currentSide === 'b') {
        event.preventDefault()
        lastFocusedSideRef.current = 'a'
        viewARef.current.focus()
      } else if (dir === 'l' && currentSide === 'a') {
        event.preventDefault()
        lastFocusedSideRef.current = 'b'
        viewBRef.current.focus()
      }
    }
    el.addEventListener('zen:diff-pane-nav', onDiffPaneNav)
    return () => el.removeEventListener('zen:diff-pane-nav', onDiffPaneNav)
  }, [layout])

  // Mount lazy @codemirror/merge viewer with exact Git hunk override, inline chunk widgets,
  // active range highlight, focusable read-only content, and Vim diff keys.
  useEffect(() => {
    const mount = viewerMountRef.current
    if (!mount || !diff || diff.is_binary) return
    let cancelled = false
    let cleanup: (() => void) | undefined

    const baseDoc = diff.base_content ?? ''
    const modDoc = diff.modified_content ?? ''
    const initialVim = useStore.getState().vimMode

    void (async () => {
      const [{ getChunks, MergeView, unifiedMergeView }, matchedLang] = await Promise.all([
        import('@codemirror/merge'),
        LanguageDescription.matchFilename(languages, target.path)?.load().catch(() => null) ?? Promise.resolve(null),
      ])
      if (cancelled) return

      mount.innerHTML = ''

      const vimCompA = new Compartment()
      const vimCompB = new Compartment()
      vimCompARef.current = vimCompA
      vimCompBRef.current = vimCompB

      // Prefer exact Git hunk offsets so large/multi-hunk files never degrade under scanLimit: 500.
      const gitChanges = !diff.truncated && diff.hunks.length > 0
        ? changesFromGitHunks(baseDoc, modDoc, diff.hunks)
        : null
      const diffConfig: DiffConfig = gitChanges
        ? { override: () => gitChanges }
        : { scanLimit: 4000, timeout: 400 }

      const baseTheme = EditorView.theme({
        '&': {
          fontSize: `${editorFontSize || 13}px`,
          backgroundColor: 'transparent',
          color: 'rgb(var(--z-fg))',
        },
        '.cm-scroller': {
          fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace)',
          lineHeight: String(editorLineHeight || 1.55),
        },
      })

      const vimDiffKeys = (side: DiffSide): Extension =>
        Prec.highest(
          EditorView.domEventHandlers({
            focus: () => {
              lastFocusedSideRef.current = side
              if (useStore.getState().focusedPanel !== 'editor') {
                useStore.getState().setFocusedPanel('editor')
              }
              return false
            },
            keydown: (event, view) => {
              if (event.key === 'Escape' && keySeqRef.current) {
                keySeqRef.current = ''
                event.preventDefault()
                return true
              }
              if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey) {
                if (expandNearestCollapsed(view)) {
                  event.preventDefault()
                  return true
                }
              }
              if (event.ctrlKey || event.metaKey || event.altKey) {
                keySeqRef.current = ''
                return false
              }
              const vimState = getVimState(view)
              const activeVim = !!vimState
              if (activeVim && !isVimIdle(vimState)) {
                keySeqRef.current = ''
                return false
              }
              if (event.key.length !== 1) return false

              const nextSeq = keySeqRef.current + event.key
              const twoCharActions: Record<string, () => void> = {
                ']c': () => vimActionsRef.current.jump(1),
                '[c': () => vimActionsRef.current.jump(-1),
                gs: () => vimActionsRef.current.stageOrUnstage(),
                dp: () => vimActionsRef.current.stageOrUnstage(),
                gx: () => vimActionsRef.current.discard(),
                do: () => vimActionsRef.current.discard(),
                gc: () => vimActionsRef.current.comment(),
                gf: () => vimActionsRef.current.openSource(),
                za: () => expandNearestCollapsed(view),
              }

              if (Object.hasOwn(twoCharActions, nextSeq)) {
                keySeqRef.current = ''
                event.preventDefault()
                twoCharActions[nextSeq]()
                return true
              }
              if (['[', ']', 'g', 'd', 'z'].includes(event.key) && (activeVim || event.key === '[' || event.key === ']')) {
                keySeqRef.current = event.key
                event.preventDefault()
                return true
              }
              keySeqRef.current = ''
              return false
            },
          }),
        )

      let getBaseText = () => EditorState.create({ doc: baseDoc }).doc
      let getModText = () => EditorState.create({ doc: modDoc }).doc

      const makeMeta = (side: DiffSide): DiffExtensionMeta => ({
        side,
        isSplit: layout === 'split',
        canMutate: canMutateHunks,
        scope: target.scope,
        protectedLedger: !!diff.protected_ledger,
        getBaseDoc: () => getBaseText(),
        getModDoc: () => getModText(),
        actionsRef,
      })

      const sharedBase = (side: DiffSide, vimComp: Compartment): Extension[] => [
        vimComp.of(initialVim ? vim({ status: false }) : []),
        lineNumbers(),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        // Match ReadonlyVimSurface so read-only Diff editors remain focusable by click, Ctrl+w l, and Vim motions.
        EditorView.contentAttributes.of({ tabindex: '0', 'aria-readonly': 'true' }),
        EditorView.editorAttributes.of({
          class: 'zen-git-diff',
          ...(layout === 'split' ? { 'data-diff-split-side': side } : {}),
        }),
        syntaxHighlighting(projectHighlightStyle),
        baseTheme,
        activeChunkField,
        hunkWidgetMetaField,
        createHunkDecorationsField(getChunks, makeMeta(side)),
        vimDiffKeys(side),
        ...(matchedLang ? [matchedLang] : []),
      ]

      const captureChunks = (view: EditorView) => {
        const info = getChunks(view.state)
        const chunks = info?.chunks ?? []
        chunksRef.current = chunks
        const metaB = makeMeta('b')
        chunkMetasRef.current = chunks.map((chunk, i) => buildChunkMeta(chunk, i, chunks.length, metaB))
        setChunkTotal(chunks.length)
        const clamped = chunks.length ? Math.min(activeChunkRef.current, chunks.length - 1) : 0
        activeChunkRef.current = clamped
        setActiveChunkIndex(clamped)
      }

      const observeViewportWidth = (views: EditorView[]) => {
        const sync = (v: EditorView) => {
          const gutterW = Math.round(v.dom.querySelector<HTMLElement>('.cm-gutters')?.getBoundingClientRect().width ?? 0)
          v.dom.style.setProperty('--zen-diff-gutter-w', `${gutterW}px`)
          v.dom.style.setProperty('--zen-diff-viewport-w', `${Math.max(0, v.scrollDOM.clientWidth - gutterW)}px`)
        }
        views.forEach(sync)
        if (typeof ResizeObserver === 'undefined') return () => {}
        const observer = new ResizeObserver(() => views.forEach(sync))
        for (const v of views) {
          observer.observe(v.scrollDOM)
          const gutter = v.dom.querySelector('.cm-gutters')
          if (gutter) observer.observe(gutter)
        }
        return () => observer.disconnect()
      }

      if (layout === 'split') {
        const mergeView = new MergeView({
          a: { doc: baseDoc, extensions: sharedBase('a', vimCompA) },
          b: { doc: modDoc, extensions: sharedBase('b', vimCompB) },
          diffConfig,
          collapseUnchanged: { margin: 3, minSize: 6 },
          parent: mount,
        })
        getBaseText = () => mergeView.a.state.doc
        getModText = () => mergeView.b.state.doc
        viewARef.current = mergeView.a
        viewBRef.current = mergeView.b
        const stopObserve = observeViewportWidth([mergeView.a, mergeView.b])
        captureChunks(mergeView.b)
        const initialCounts = computeCommentCounts()
        const restoredIdx = activeChunkRef.current
        const restoredChunk = restoredIdx > 0 ? chunksRef.current[restoredIdx] : undefined
        const scrollA = restoredChunk
          ? [EditorView.scrollIntoView(Math.min(restoredChunk.fromA, mergeView.a.state.doc.length), { y: 'center' })]
          : []
        const scrollB = restoredChunk
          ? [EditorView.scrollIntoView(Math.min(restoredChunk.fromB, mergeView.b.state.doc.length), { y: 'center' })]
          : []
        mergeView.a.dispatch({ effects: [setActiveChunk.of(restoredIdx), setHunkWidgetMeta.of({ busyIndex: busyChunk, commentCounts: initialCounts }), ...scrollA] })
        mergeView.b.dispatch({ effects: [setActiveChunk.of(restoredIdx), setHunkWidgetMeta.of({ busyIndex: busyChunk, commentCounts: initialCounts }), ...scrollB] })
        cleanup = () => {
          stopObserve()
          viewARef.current = null
          viewBRef.current = null
          vimCompARef.current = null
          vimCompBRef.current = null
          chunksRef.current = []
          chunkMetasRef.current = []
          mergeView.destroy()
        }
      } else {
        const view = new EditorView({
          doc: modDoc,
          extensions: [
            ...sharedBase('b', vimCompB),
            unifiedMergeView({
              original: baseDoc,
              diffConfig,
              mergeControls: false,
              gutter: true,
              syntaxHighlightDeletions: true,
              collapseUnchanged: { margin: 3, minSize: 6 },
            }),
          ],
          parent: mount,
        })
        getModText = () => view.state.doc
        viewARef.current = null
        viewBRef.current = view
        const stopObserve = observeViewportWidth([view])
        captureChunks(view)
        const initialCounts = computeCommentCounts()
        const restoredIdx = activeChunkRef.current
        const restoredChunk = restoredIdx > 0 ? chunksRef.current[restoredIdx] : undefined
        const scrollB = restoredChunk
          ? [EditorView.scrollIntoView(Math.min(restoredChunk.fromB, view.state.doc.length), { y: 'center' })]
          : []
        view.dispatch({ effects: [setActiveChunk.of(restoredIdx), setHunkWidgetMeta.of({ busyIndex: busyChunk, commentCounts: initialCounts }), ...scrollB] })
        cleanup = () => {
          stopObserve()
          viewBRef.current = null
          vimCompBRef.current = null
          chunksRef.current = []
          chunkMetasRef.current = []
          view.destroy()
        }
      }
    })()

    return () => {
      cancelled = true
      cleanup?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diff, layout, target.path, target.scope, canMutateHunks, editorFontSize, editorLineHeight])

  // Dynamically toggle vimMode without rebuilding the MergeView.
  useEffect(() => {
    if (viewARef.current && vimCompARef.current) {
      viewARef.current.dispatch({ effects: vimCompARef.current.reconfigure(vimMode ? vim({ status: false }) : []) })
    }
    if (viewBRef.current && vimCompBRef.current) {
      viewBRef.current.dispatch({ effects: vimCompBRef.current.reconfigure(vimMode ? vim({ status: false }) : []) })
    }
  }, [vimMode])

  // Push busyChunk and comment counts into inline hunk widgets without rebuilding editors.
  useEffect(() => {
    const commentCounts = computeCommentCounts()
    const effect = setHunkWidgetMeta.of({ busyIndex: busyChunk, commentCounts })
    viewARef.current?.dispatch({ effects: effect })
    viewBRef.current?.dispatch({ effects: effect })
  }, [busyChunk, computeCommentCounts, chunkTotal])

  const handleLayoutChange = (next: DiffLayout) => {
    setLayout(next)
    saveDiffLayout(next)
  }

  const handleSubmitComment = () => {
    const trimmed = commentDraft.trim()
    if (!trimmed || !commentTarget) return
    const chunk = commentTarget.mode === 'chunk' ? commentTarget.chunk : undefined
    try {
      addReviewComment({
        projectId: target.project_id,
        plane: target.plane,
        target: target.target,
        path: target.path,
        scope: target.scope,
        ...(target.ref ? { ref: target.ref } : {}),
        ...(chunk
          ? {
              lineStart: chunk.newStart,
              lineEnd: chunk.newEnd,
              hunkHeader: chunk.headerLabel,
              snippet: chunk.snippet,
            }
          : {}),
        comment: trimmed,
      })
      setCommentDraft('')
      setCommentTarget(null)
      useToastStore.getState().addToast('已加入审阅批注队列', 'info')
      requestAnimationFrame(() => focusActiveEditor())
    } catch (err) {
      useToastStore.getState().addToast(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  const handleDispatchQueue = () => {
    if (!planeComments.length) return
    try {
      dispatchToChatFromWorkspace(
        {
          targetCheckout: isVault ? tree?.path : target.target,
          prompt: formatReviewCommentsPrompt(planeComments, target.plane, target.target),
        },
        target.project_id,
      )
    } catch (err) {
      useToastStore.getState().addToast(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  const handleOpenInCurrentTree = () => {
    if (!tree?.path || isVault) return
    const nextTab = projectDiffTab({
      plane: 'code',
      project_id: target.project_id,
      target: tree.path,
      path: target.path,
      scope: target.scope,
      ...(target.ref ? { ref: target.ref } : {}),
    })
    const state = useStore.getState()
    const existing = findExistingTabLeaf(state.paneLayout, nextTab, state.activePaneId)
    void state.openNoteInPane(existing?.id ?? state.activePaneId, nextTab)
  }

  const btnClass = 'rounded px-2 py-1 text-xs transition hover:bg-paper-200 disabled:opacity-40'
  const activeBtnClass = 'bg-accent/15 font-medium text-accent'

  return (
    <section
      ref={rootRef}
      tabIndex={-1}
      aria-label={`Diff ${fileName}`}
      data-project-diff-tab=""
      data-plane={target.plane}
      onFocusCapture={() => {
        if (useStore.getState().focusedPanel !== 'editor') {
          useStore.getState().setFocusedPanel('editor')
        }
      }}
      className="flex h-full min-h-0 flex-col outline-none"
    >
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-paper-300 bg-paper-50/70 px-3 py-1.5 text-xs">
        <span
          data-diff-plane-badge=""
          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
            isVault ? '' : 'bg-accent/12 text-accent'
          }`}
          style={isVault ? TONE_AMBER_STYLE : undefined}
        >
          {isVault
            ? isGlobalVault
              ? '全局知识库'
              : isSharedVault
                ? '知识库 · maxa-vault'
                : '知识库 · 同分支'
            : `项目 · ${checkoutBranch}`}
        </span>
        {diff?.vault_plane && (
          <span
            data-vault-plane-tag={diff.vault_plane}
            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
              diff.vault_plane === 'A' ? '' : 'bg-paper-200 text-ink-600'
            }`}
            style={diff.vault_plane === 'A' ? TONE_AMBER_STYLE : undefined}
          >
            Plane {diff.vault_plane}
          </span>
        )}
        {diff?.protected_ledger && (
          <span
            data-protected-ledger=""
            className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
            style={TONE_RED_STYLE}
          >
            只读账本
          </span>
        )}
        {crossWorktree && (
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px]"
            style={TONE_AMBER_STYLE}
          >
            来自 {target.target.split('/').pop() || target.target}
            <button
              type="button"
              className="underline hover:opacity-80"
              onClick={handleOpenInCurrentTree}
            >
              在当前工作树打开
            </button>
          </span>
        )}
        <span className="min-w-0 truncate font-mono text-ink-900" title={target.path}>
          {target.path}
        </span>
        <span className="shrink-0 text-ink-500">{scopeLabel}</span>
        {diff && !diff.is_binary && (
          <span className="shrink-0 tabular-nums">
            <span style={TONE_GREEN_TEXT}>+{diff.additions}</span>{' '}
            <span style={TONE_RED_TEXT}>-{diff.deletions}</span>
          </span>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {chunkTotal > 0 && (
            <>
              <button
                type="button"
                className={btnClass}
                title="上一处变更 ([c)"
                onClick={() => syncActiveChunkHighlight(activeChunkIndex - 1, true)}
              >
                ↑
              </button>
              <span className="px-1 text-[11px] tabular-nums text-ink-500" data-diff-chunk-counter="">
                {activeChunkIndex + 1}/{chunkTotal}
              </span>
              <button
                type="button"
                className={btnClass}
                title="下一处变更 (]c)"
                onClick={() => syncActiveChunkHighlight(activeChunkIndex + 1, true)}
              >
                ↓
              </button>
            </>
          )}
          {vimMode && (
            <span
              data-diff-vim-badge=""
              className="rounded bg-paper-200 px-1.5 py-0.5 text-[10px] font-medium text-ink-700"
              title="Vim 快捷键：]c/[c 跳块 · gs 暂存/取消 · gx 确认丢弃 · gc 批注 · za 展开折叠 · gf 打开源文件 · Ctrl+w h/l 切分栏"
            >
              VIM
            </span>
          )}
          <div className="inline-flex rounded border border-paper-300 bg-paper-100 p-0.5" role="group" aria-label="Diff 视图模式">
            <button
              type="button"
              aria-pressed={layout === 'unified'}
              className={`rounded px-2 py-0.5 text-[11px] ${layout === 'unified' ? activeBtnClass : 'text-ink-600 hover:bg-paper-200'}`}
              onClick={() => handleLayoutChange('unified')}
            >
              行内
            </button>
            <button
              type="button"
              aria-pressed={layout === 'split'}
              className={`rounded px-2 py-0.5 text-[11px] ${layout === 'split' ? activeBtnClass : 'text-ink-600 hover:bg-paper-200'}`}
              onClick={() => handleLayoutChange('split')}
            >
              分栏
            </button>
          </div>
          {!error && (
            <HoverCard content={<HoverCardContent title="批注" icon={<Glyph name="comment-add" size={12} />} />}>
              <button
                type="button"
                className={`${btnClass} inline-flex h-6 w-6 items-center justify-center !p-0`}
                aria-label="批注"
                onClick={() => {
                  setCommentTarget({ mode: 'file' })
                  setCommentDraft('')
                }}
              >
                <Glyph name="comment-add" size={13} />
              </button>
            </HoverCard>
          )}
          <HoverCard content={<HoverCardContent title="复制 Diff 深链" icon={<Glyph name="link" size={12} />} />}>
            <button
              type="button"
              data-copy-diff-link=""
              className={`${btnClass} inline-flex h-6 w-6 items-center justify-center !p-0`}
              aria-label="复制 Diff 深链"
              onClick={() =>
                copyMaxaLink(
                  {
                    kind: 'git_diff',
                    plane: target.plane,
                    path: target.path,
                    scope: target.scope,
                    ...(target.ref ? { ref: target.ref } : {}),
                  },
                  'Diff',
                )
              }
            >
              <Glyph name="link" size={13} />
            </button>
          </HoverCard>
          <HoverCard content={<HoverCardContent title="刷新" icon={<Glyph name="refresh" size={12} />} />}>
            <button
              type="button"
              className={`${btnClass} inline-flex h-6 w-6 items-center justify-center !p-0`}
              aria-label="刷新"
              onClick={() => setReloadTick((n) => n + 1)}
            >
              <Glyph name="refresh" size={13} />
            </button>
          </HoverCard>
          <HoverCard content={<HoverCardContent title={isVault ? '在知识库打开' : '打开源文件'} />}>
            <button
              type="button"
              className="inline-flex h-6 items-center gap-1 rounded border border-paper-300 px-2 text-xs font-medium text-ink-800 hover:bg-paper-200"
              aria-label={isVault ? '在知识库打开' : '打开源文件'}
              onClick={() => openGitSourceFile(target)}
            >
              <Glyph name="git-branch" size={12} />
              <span>{isVault ? '打开' : '源文件'}</span>
            </button>
          </HoverCard>
        </div>
      </header>

      {agentBusy && !isVault && (
        <div
          className="shrink-0 border-b border-paper-300/60 px-3 py-1 text-[11px]"
          style={TONE_AMBER_STYLE}
        >
          Agent 正在修改此工作树（{checkoutOccupancy?.title || '未命名会话'}），暂存或丢弃块前请留意并发冲突。
        </div>
      )}

      {diff?.truncated && (
        <div
          className="shrink-0 border-b border-paper-300/60 px-3 py-1.5 text-xs"
          style={TONE_AMBER_STYLE}
        >
          文件超过 2 MiB，仅展示前 256 KiB 只读预览；已禁用 Hunk 级暂存与丢弃。
        </div>
      )}

      {commentTarget && (
        <div
          data-diff-comment-box=""
          className="flex shrink-0 items-start gap-2 border-b border-accent/35 bg-paper-50 px-3 py-2 text-xs"
        >
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-[11px] font-medium text-ink-700">
              {commentTarget.mode === 'chunk' && commentTarget.chunk
                ? `批注 ${commentTarget.chunk.headerLabel}`
                : `批注文件 ${fileName}`}
            </div>
            <textarea
              rows={2}
              autoFocus
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault()
                  handleSubmitComment()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  setCommentTarget(null)
                  requestAnimationFrame(() => focusActiveEditor())
                }
              }}
              placeholder="写下修改建议（仅存会话队列，不写入 Vault，Ctrl/Cmd+Enter 保存）…"
              className="w-full rounded border border-paper-300 bg-paper-100 px-2 py-1 text-xs text-ink-900 outline-none focus:border-accent"
            />
          </div>
          <div className="flex shrink-0 flex-col gap-1 pt-4">
            <button
              type="button"
              className="rounded bg-accent px-2.5 py-1 text-[11px] font-medium text-paper-50 hover:opacity-90"
              onClick={handleSubmitComment}
            >
              保存
            </button>
            <button
              type="button"
              className="rounded px-2 py-0.5 text-[11px] text-ink-500 hover:bg-paper-200"
              onClick={() => {
                setCommentTarget(null)
                requestAnimationFrame(() => focusActiveEditor())
              }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex flex-1 items-center justify-center p-6 text-sm text-ink-500" role="status">
          读取 Diff 中…
        </div>
      ) : error?.code === 'sensitive_file_protected' ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="max-w-md space-y-2 rounded-lg border border-paper-300 bg-paper-50 p-5">
            <h3 className="text-sm font-semibold text-ink-900">受保护的敏感文件</h3>
            <p className="font-mono text-xs text-ink-500">{target.path}</p>
            <p className="text-xs text-ink-600">
              为防止凭证泄漏，Web 端禁止读取或回滚此敏感文件的 Diff 明文。如需核对，请使用终端或本地 Neovim。
            </p>
            <button
              type="button"
              className="mt-2 rounded bg-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
              onClick={() => useProjectTerminal.getState().setOpen(true)}
            >
              在终端中打开
            </button>
          </div>
        </div>
      ) : error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm" style={TONE_RED_TEXT} role="alert">
            {error.code === 'forbidden_zone'
              ? `禁止访问受隔离路径：${target.path}`
              : error.message}
          </p>
          <p className="font-mono text-xs text-ink-500">{target.path}</p>
          <button
            type="button"
            className="rounded border border-paper-300 px-3 py-1 text-xs hover:bg-paper-200"
            onClick={() => setReloadTick((n) => n + 1)}
          >
            重试
          </button>
        </div>
      ) : diff?.is_binary ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-ink-600">
          <p className="text-sm font-medium text-ink-900">二进制文件</p>
          <p className="font-mono">{target.path}</p>
          <p>不支持文本 Diff 对比，可点击右上角「{isVault ? '在知识库打开' : '打开源文件'}」查看。</p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div ref={viewerMountRef} className="min-h-0 flex-1 overflow-hidden" data-diff-viewer={layout} />
        </div>
      )}

      {planeComments.length > 0 && (
        <footer
          data-review-queue-bar=""
          className="shrink-0 border-t border-paper-300 bg-paper-50 px-3 py-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <HoverCard
              content={
                <HoverCardContent
                  title={`${planeComments.length} 条待发审阅批注`}
                  rows={[
                    ['当前文件', `${fileComments.length}`],
                    ['作用域', isVault ? (isGlobalVault ? '全局知识库' : 'maxa-vault') : checkoutBranch],
                  ]}
                  actionHint={queueExpanded ? '点击收起' : '点击展开'}
                />
              }
            >
              <button
                type="button"
                className="inline-flex items-center gap-1 font-medium text-ink-900 hover:text-accent"
                onClick={() => setQueueExpanded((v) => !v)}
              >
                <Glyph name="comment-add" size={13} />
                <span className="font-mono tabular-nums">{planeComments.length}</span>
                <Glyph name={queueExpanded ? 'chevron-down' : 'chevron-right'} size={11} />
              </button>
            </HoverCard>
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ink-500">
              <Glyph name="git-branch" size={11} />
              <span>{isVault ? (isGlobalVault ? 'global' : 'maxa-vault') : checkoutBranch}</span>
            </span>
            <HoverCard content={<HoverCardContent title="发给会话 Agent" icon={<Glyph name="send" size={12} />} />}>
              <button
                type="button"
                aria-label="发给会话 Agent"
                className="ml-auto inline-flex h-6 items-center gap-1 rounded-md bg-accent px-2.5 text-xs font-medium text-paper-50 hover:opacity-90"
                onClick={handleDispatchQueue}
              >
                <Glyph name="send" size={12} />
                <span>发送</span>
              </button>
            </HoverCard>
          </div>
          {queueExpanded && (
            <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto">
              {planeComments.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start gap-2 rounded border border-paper-300/70 bg-paper-100/70 px-2 py-1"
                >
                  <span className="min-w-0 flex-1 break-words text-[11px] text-ink-800">
                    <span className="font-mono text-ink-500">{item.path}</span>
                    {item.hunkHeader ? <span className="ml-1 text-ink-500">({item.hunkHeader})</span> : null}
                    {' · '}
                    {item.comment}
                  </span>
                  <button
                    type="button"
                    aria-label="删除批注"
                    className="shrink-0 rounded px-1 text-ink-500 hover:bg-paper-200 hover:text-ink-900"
                    onClick={() => removeReviewComment(item.id)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </footer>
      )}
    </section>
  )
}
