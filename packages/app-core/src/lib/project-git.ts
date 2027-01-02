import { useEffect } from 'react'
import { create } from 'zustand'
import {
  isForbiddenGitPath,
  type ProjectDiffScope,
  type ProjectDiffTarget,
  type ProjectGitPlane,
  projectTab,
} from '@shared/workbench'
import { assetTabPath } from './asset-tabs'
import { replaceExtensionHash } from './extension-path'
import { closeKnowledgeDrawer } from './knowledge-panel'
import { allLeaves, findLeaf } from './pane-layout'
import { projectAdminServiceUrl, useProjectAdminServiceReady } from './project-files'
import { useExtensions } from '../components/ExtensionHost'
import { useStore } from '../store'

export const PROJECT_ADMIN_GIT_PANEL = 'ext:project-admin/git' as const

export function useProjectAdminGitViewReady(): boolean {
  return useExtensions((s) =>
    s.extensions.some(
      (ext) =>
        ext.name === 'project-admin' &&
        !ext.error &&
        ext.service === true &&
        ext.views?.some((v) => v.id === 'git' && v.slot === 'sidebar'),
    ),
  )
}

export function openProjectGitSidebar(): void {
  useStore.setState({
    sidebarPanel: PROJECT_ADMIN_GIT_PANEL,
    sidebarOpen: true,
    projectDirectoryOpen: false,
    settingsOpen: false,
  })
}

export function toggleProjectGitSidebar(): void {
  const state = useStore.getState()
  if (state.sidebarOpen && state.sidebarPanel === PROJECT_ADMIN_GIT_PANEL) {
    if (typeof location !== 'undefined' && location.hash.startsWith('#ext/')) {
      const hashBase = location.hash.split('?')[0]
      if (hashBase === `#ext/${PROJECT_ADMIN_GIT_PANEL.slice(4)}`) {
        replaceExtensionHash('')
      }
    }
    useStore.setState({ sidebarOpen: false })
    return
  }
  openProjectGitSidebar()
}
import { chatKey } from '@shared/web-chat'
import { currentSupervisor, query } from '../components/supervisor/feed'
import { existingChannel, seedChatDraft } from '../components/sessions/channel'
import { moveSide, showSide, useChatLayout } from '../components/sessions/layout'
import { openChatTab, resolveTree, useComposerFocus, useTreeSelection } from '../components/sessions/navigation'
import { findExistingTabLeaf } from './workspace-tabs'
import { panel } from '../components/sessions/workbench'
import { setPendingChatDispatch } from '../components/sessions/pending-dispatch'

export type GitVaultMode = 'mounted' | 'unmounted_branch' | 'legacy_inline' | 'standalone' | 'global' | 'none'
export type GitDriftState = 'aligned' | 'ahead' | 'historical_view' | 'code_rewound'

export interface GitDrift {
  drift_state: GitDriftState
  current_code_sha: string | null
  last_checkpoint: {
    seq?: number
    reason?: string
    tag?: string
    code_sha?: string
    vault_sha?: string
  } | null
}

export type GitOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'bisect'

export interface GitPlaneSummarySlice {
  available: boolean
  reason: string | null
  is_git: boolean
  branch: string | null
  head_sha: string | null
  detached: boolean
  upstream: string | null
  ahead: number
  behind: number
  operation: GitOperation | null
  changed_count: number
  staged_count: number
  unstaged_count: number
  untracked_count: number
  conflict_count: number
}

export interface GitVaultSummarySlice extends GitPlaneSummarySlice {
  shared_across_worktrees: boolean
  inline_with_code: boolean
  plane_a_changed_count: number
}

export interface GitSummary {
  checkout: string
  primary_root: string
  is_primary: boolean
  vault_mode: GitVaultMode
  drift: GitDrift
  code: GitPlaneSummarySlice
  vault: GitVaultSummarySlice
  badge: {
    total_count: number
    has_conflicts: boolean
  }
}

export interface GitDiffHunk {
  index: number
  header: string
  old_start: number
  old_lines: number
  new_start: number
  new_lines: number
  patch: string
}

export interface GitDiffResponse {
  plane: ProjectGitPlane
  path: string
  old_path: string | null
  scope: ProjectDiffScope
  ref: string | null
  language: string
  base_label: string
  modified_label: string
  base_content: string | null
  modified_content: string | null
  additions: number
  deletions: number
  is_binary: boolean
  truncated: boolean
  readonly_reason?: string | null
  protected_ledger?: boolean
  vault_plane?: 'A' | 'B' | null
  hunks: GitDiffHunk[]
}

export class GitServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'GitServiceError'
  }
}

export interface ExtensionViewBadge {
  count: number
  tone?: 'neutral' | 'accent' | 'danger'
  tooltip?: string
}

export const useExtensionViewBadges = create<{
  badges: Record<string, ExtensionViewBadge>
}>(() => ({ badges: {} }))

export function setExtensionViewBadge(
  extName: string,
  viewId: string,
  badge: ExtensionViewBadge | null,
): void {
  const key = `ext:${extName}/${viewId}`
  useExtensionViewBadges.setState((state) => {
    const next = { ...state.badges }
    if (!badge) {
      if (!(key in next)) return state
      delete next[key]
      return { badges: next }
    }
    const normalized: ExtensionViewBadge = {
      count: Number.isFinite(badge.count) ? Math.max(0, Math.floor(badge.count)) : 0,
      tone: badge.tone === 'danger' || badge.tone === 'neutral' || badge.tone === 'accent' ? badge.tone : 'accent',
      ...(typeof badge.tooltip === 'string' && badge.tooltip.trim() ? { tooltip: badge.tooltip.trim() } : {}),
    }
    next[key] = normalized
    return { badges: next }
  })
}

export function clearExtensionViewBadges(): void {
  useExtensionViewBadges.setState({ badges: {} })
}

export const GIT_MUTATED_EVENT = 'zen:project-git-mutated'
export const ZEN_GIT_MUTATED_EVENT = 'ZEN_GIT_MUTATED'
type GitChangedEntry = { source?: symbol; cb: () => void }
const gitMutatedListeners = new Set<() => void>()
const gitChangedListeners = new Set<GitChangedEntry>()

function emitGitChanged(source?: symbol): void {
  for (const entry of gitChangedListeners) {
    if (source !== undefined && entry.source === source) continue
    entry.cb()
  }
}

export function notifyGitChanged(): void {
  for (const cb of gitMutatedListeners) cb()
  emitGitChanged()
}

export function notifyGitMutated(source?: symbol): void {
  for (const cb of gitMutatedListeners) cb()
  emitGitChanged(source)
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(GIT_MUTATED_EVENT))
}

export function subscribeGitMutated(cb: () => void): () => void {
  gitMutatedListeners.add(cb)
  return () => {
    gitMutatedListeners.delete(cb)
  }
}

export function subscribeGitChanged(cb: () => void, source?: symbol): () => void {
  const entry: GitChangedEntry = { source, cb }
  gitChangedListeners.add(entry)
  const onWindowEvent = () => {
    entry.cb()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener(ZEN_GIT_MUTATED_EVENT, onWindowEvent)
  }
  return () => {
    gitChangedListeners.delete(entry)
    if (typeof window !== 'undefined') {
      window.removeEventListener(ZEN_GIT_MUTATED_EVENT, onWindowEvent)
    }
  }
}

async function parseGitError(response: Response): Promise<GitServiceError> {
  try {
    const data = (await response.json()) as {
      code?: string
      error?: string | { code?: string; message?: string }
      message?: string
    }
    const code =
      (typeof data.error === 'object' && data.error?.code) ||
      data.code ||
      `HTTP_${response.status}`
    const message =
      (typeof data.error === 'object' && data.error?.message) ||
      (typeof data.error === 'string' && data.error) ||
      data.message ||
      `HTTP ${response.status}`
    return new GitServiceError(code, message, response.status)
  } catch {
    return new GitServiceError(`HTTP_${response.status}`, `HTTP ${response.status}`, response.status)
  }
}

export const useGitSummaryStore = create<{
  summary: GitSummary | null
  checkout: string | null
  error: string | null
  loading: boolean
  updatedAt: number
}>(() => ({
  summary: null,
  checkout: null,
  error: null,
  loading: false,
  updatedAt: 0,
}))

let summaryReqId = 0
let summaryInflight: { key: string; promise: Promise<GitSummary | null> } | null = null

export async function refreshGitSummary(
  checkout?: string | null,
  opts: { force?: boolean; signal?: AbortSignal } = {},
): Promise<GitSummary | null> {
  const base = projectAdminServiceUrl('git/summary')
  if (!base) {
    useGitSummaryStore.setState({ summary: null, checkout: checkout ?? null, error: null, loading: false, updatedAt: 0 })
    return null
  }
  const key = `${base}::${checkout ?? ''}`
  const state = useGitSummaryStore.getState()
  if (!opts.force && state.summary && state.checkout === (checkout ?? state.checkout) && Date.now() - state.updatedAt < 1800) {
    return state.summary
  }
  if (!opts.force && summaryInflight?.key === key) {
    return summaryInflight.promise
  }
  const id = ++summaryReqId
  useGitSummaryStore.setState({ loading: true })
  const params: Record<string, string> = {}
  if (checkout) params.checkout = checkout
  if (opts.force) params.refresh = '1'
  const url = Object.keys(params).length > 0 ? query(base, params) : base
  const promise = (async () => {
    try {
      const response = await fetch(url, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: opts.signal,
      })
      if (!response.ok) {
        if (id === summaryReqId && !opts.signal?.aborted) {
          const err = await parseGitError(response)
          useGitSummaryStore.setState({ loading: false, error: err.message })
        }
        return null
      }
      const data = (await response.json()) as GitSummary
      if (id === summaryReqId && !opts.signal?.aborted) {
        useGitSummaryStore.setState({
          summary: data,
          checkout: checkout ?? data.checkout,
          error: null,
          loading: false,
          updatedAt: Date.now(),
        })
      }
      return data
    } catch (err) {
      if (id === summaryReqId && !opts.signal?.aborted) {
        useGitSummaryStore.setState({ loading: false, error: err instanceof Error ? err.message : String(err) })
      }
      return null
    } finally {
      if (summaryInflight?.key === key) summaryInflight = null
    }
  })()
  summaryInflight = { key, promise }
  return promise
}

export function formatGitSummaryTooltip(summary: GitSummary): string {
  if (summary.vault_mode === 'global' && !summary.vault.is_git) {
    return '知识库未启用 Git'
  }
  const vaultCount = summary.vault.available ? summary.vault.changed_count : 0
  const base =
    summary.vault_mode === 'global'
      ? `知识库 ${vaultCount}`
      : `项目 ${summary.code.available ? summary.code.changed_count : 0} · 知识库 ${vaultCount}`
  return summary.badge.has_conflicts ? `${base} · 存在冲突` : base
}

let activeSyncCount = 0
let activeSyncCleanup: (() => void) | null = null
let activeSyncCheckout: string | undefined

export function useGitSummarySync(checkout?: string | null): GitSummary | null {
  const ready = useProjectAdminServiceReady()
  const summary = useGitSummaryStore((s) => s.summary)

  useEffect(() => {
    if (!ready) {
      useGitSummaryStore.setState({ summary: null, checkout: null, error: null, loading: false, updatedAt: 0 })
      return
    }
    const controller = new AbortController()
    activeSyncCount++
    activeSyncCheckout = checkout ?? undefined

    const run = (force = false) => {
      void refreshGitSummary(activeSyncCheckout, { force, signal: controller.signal })
    }
    run(true)

    if (activeSyncCount === 1) {
      let vaultTimer: ReturnType<typeof setTimeout> | undefined
      const clearVaultTimer = () => {
        if (vaultTimer !== undefined) {
          clearTimeout(vaultTimer)
          vaultTimer = undefined
        }
      }
      const onVisible = () => {
        if (document.visibilityState === 'visible') {
          void refreshGitSummary(activeSyncCheckout, { force: true })
        }
      }
      const onMutated = () => {
        clearVaultTimer()
        void refreshGitSummary(activeSyncCheckout, { force: true })
      }
      const offVault = window.zen?.onVaultChange?.((ev) => {
        if (ev?.type === 'git_changed' || ev?.scope === 'git_changed') {
          clearVaultTimer()
          notifyGitChanged()
          return
        }
        clearVaultTimer()
        vaultTimer = setTimeout(() => {
          vaultTimer = undefined
          void refreshGitSummary(activeSyncCheckout, { force: true })
        }, 400)
      })
      const offMutated = subscribeGitMutated(onMutated)
      window.addEventListener('focus', onVisible)
      document.addEventListener('visibilitychange', onVisible)
      window.addEventListener(ZEN_GIT_MUTATED_EVENT, onMutated)
      activeSyncCleanup = () => {
        clearVaultTimer()
        offVault?.()
        offMutated()
        window.removeEventListener('focus', onVisible)
        document.removeEventListener('visibilitychange', onVisible)
        window.removeEventListener(ZEN_GIT_MUTATED_EVENT, onMutated)
      }
    }

    return () => {
      controller.abort()
      activeSyncCount = Math.max(0, activeSyncCount - 1)
      if (activeSyncCount === 0) {
        activeSyncCleanup?.()
        activeSyncCleanup = null
      }
    }
  }, [ready, checkout])

  return ready ? summary : null
}

export async function fetchGitDiff(
  target: ProjectDiffTarget,
  opts: { activeCheckout?: string | null; signal?: AbortSignal } = {},
): Promise<GitDiffResponse> {
  const base = projectAdminServiceUrl('git/diff')
  if (!base) {
    throw new GitServiceError('extension_disabled', 'project-admin 服务未启用，无法读取 Diff', 503)
  }
  const checkoutParam =
    target.plane === 'code'
      ? target.target
      : target.target !== 'maxa-vault'
        ? target.target
        : opts.activeCheckout || undefined
  const url = query(base, {
    plane: target.plane,
    ...(checkoutParam ? { checkout: checkoutParam } : {}),
    path: target.path,
    scope: target.scope,
    ...(target.scope === 'commit' && target.ref ? { ref: target.ref } : {}),
  })
  const response = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal: opts.signal,
  })
  if (!response.ok) throw await parseGitError(response)
  return (await response.json()) as GitDiffResponse
}

export interface GitMutationBody {
  plane: ProjectGitPlane
  checkout?: string
  paths?: string[]
  path?: string
  patch?: string
  include_staged?: boolean
}

export async function mutateGit(
  action: 'stage' | 'unstage' | 'discard',
  body: GitMutationBody,
  signal?: AbortSignal,
): Promise<{ ok: true }> {
  const url = projectAdminServiceUrl(`git/${action}`)
  if (!url) {
    throw new GitServiceError('extension_disabled', 'project-admin 服务未启用，无法执行 Git 操作', 503)
  }
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!response.ok) throw await parseGitError(response)
  const data = (await response.json()) as { ok?: boolean }
  notifyGitMutated()
  return { ok: data.ok !== false || true }
}

// Plane-isolated, session-scoped Git review comment queue (never writes to .maxa/.zennotes/comments/).
export interface ReviewComment {
  id: string
  projectId: string
  plane: ProjectGitPlane
  target: string
  path: string
  scope: ProjectDiffScope
  ref?: string
  lineStart?: number
  lineEnd?: number
  hunkHeader?: string
  snippet?: string
  comment: string
  createdAt: number
}

export interface ReviewCommentInput {
  id?: string
  projectId?: string
  plane: ProjectGitPlane
  target: string
  path: string
  scope?: ProjectDiffScope
  ref?: string
  lineStart?: number
  lineEnd?: number
  hunkHeader?: string
  snippet?: string
  comment: string
}

export interface ReviewCommentFilter {
  projectId?: string
  plane?: ProjectGitPlane
  target?: string
  path?: string
}

const MAX_REVIEW_COMMENTS = 200
let reviewSeq = 0

export const useGitReviewComments = create<{
  items: ReviewComment[]
}>(() => ({ items: [] }))

function matchesReviewFilter(item: ReviewComment, filter?: ReviewCommentFilter): boolean {
  if (!filter) return true
  if (filter.projectId !== undefined && item.projectId !== filter.projectId) return false
  if (filter.plane !== undefined && item.plane !== filter.plane) return false
  if (filter.target !== undefined && item.target !== filter.target) return false
  if (filter.path !== undefined && item.path !== filter.path) return false
  return true
}

export function getReviewComments(filter?: ReviewCommentFilter): ReviewComment[] {
  const items = useGitReviewComments.getState().items
  return filter ? items.filter((item) => matchesReviewFilter(item, filter)) : [...items]
}

export function addReviewComment(input: ReviewCommentInput, fallbackProjectId?: string): ReviewComment {
  const projectId = input.projectId || fallbackProjectId || ''
  if (!projectId) throw new Error('projectId is required for review comment')
  if (input.plane !== 'code' && input.plane !== 'vault') {
    throw new Error(`Invalid review comment plane: ${String(input.plane)}`)
  }
  if (!input.target) throw new Error('target is required for review comment')
  if (isForbiddenGitPath(input.plane, input.path)) {
    throw new Error(`Forbidden ${input.plane} git path: ${input.path}`)
  }
  const text = input.comment.trim()
  if (!text) throw new Error('Review comment cannot be empty')
  const entry: ReviewComment = {
    id: input.id?.trim() || `rev-${Date.now()}-${++reviewSeq}`,
    projectId,
    plane: input.plane,
    target: input.target,
    path: input.path,
    scope: input.scope ?? 'unstaged',
    ...(input.ref ? { ref: input.ref } : {}),
    ...(typeof input.lineStart === 'number' ? { lineStart: input.lineStart } : {}),
    ...(typeof input.lineEnd === 'number' ? { lineEnd: input.lineEnd } : {}),
    ...(input.hunkHeader ? { hunkHeader: input.hunkHeader } : {}),
    ...(input.snippet ? { snippet: input.snippet.slice(0, 600) } : {}),
    comment: text,
    createdAt: Date.now(),
  }
  useGitReviewComments.setState((state) => ({
    items: [...state.items, entry].slice(-MAX_REVIEW_COMMENTS),
  }))
  return entry
}

export function removeReviewComment(id: string): boolean {
  let removed = false
  useGitReviewComments.setState((state) => {
    const next = state.items.filter((item) => item.id !== id)
    if (next.length === state.items.length) return state
    removed = true
    return { items: next }
  })
  return removed
}

export function clearReviewComments(filter?: ReviewCommentFilter): number {
  let removed = 0
  useGitReviewComments.setState((state) => {
    if (!filter) {
      removed = state.items.length
      return removed ? { items: [] } : state
    }
    const next = state.items.filter((item) => !matchesReviewFilter(item, filter))
    removed = state.items.length - next.length
    return removed ? { items: next } : state
  })
  return removed
}

export function onReviewCommentsChange(
  cb: (items: ReviewComment[]) => void,
  filter?: ReviewCommentFilter,
): () => void {
  let lastKey = JSON.stringify(getReviewComments(filter))
  return useGitReviewComments.subscribe(() => {
    const next = getReviewComments(filter)
    const nextKey = JSON.stringify(next)
    if (nextKey === lastKey) return
    lastKey = nextKey
    cb(next)
  })
}

export function formatReviewCommentsPrompt(
  comments: readonly ReviewComment[],
  plane: ProjectGitPlane,
  target: string,
): string {
  const header =
    plane === 'vault'
      ? `请按以下共享知识库（${target === 'maxa-vault' ? 'maxa-vault' : `同分支 ${target}`}）Diff 审阅批注逐条修订对应文档：`
      : `请按以下项目代码（工作树 ${target}）Diff 审阅批注逐条修改对应文件：`
  const lines = comments.map((item, idx) => {
    const loc = item.hunkHeader
      ? `${item.path} (${item.hunkHeader})`
      : item.lineStart
        ? `${item.path}:${item.lineStart}${item.lineEnd && item.lineEnd !== item.lineStart ? `-${item.lineEnd}` : ''}`
        : item.path
    return `${idx + 1}. \`${loc}\`：${item.comment}`
  })
  return [header, '', ...lines].join('\n')
}

export interface DispatchToChatArgs {
  targetCheckout?: string
  requirePrimaryCheckout?: boolean
  /** Deprecated: kept for caller compatibility and intentionally ignored (no visual chips). */
  contextChip?: unknown
  chip?: unknown
  chips?: unknown
  prompt: string
  preferRole?: string
  newSession?: boolean
  dockSide?: boolean
}

export interface DispatchToChatResult {
  mode: 'existing' | 'new'
  sessionKey?: string
  targetCheckout: string
}

function collectCandidateSessionKeys(): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const add = (key: string | null | undefined) => {
    if (!key || seen.has(key)) return
    seen.add(key)
    out.push(key)
  }
  const layout = useChatLayout.getState()
  add(layout.visible)
  const state = useStore.getState()
  add(chatKey(findLeaf(state.paneLayout, state.activePaneId)?.activeTab))
  for (const key of Object.keys(layout.sides)) add(key)
  for (const leaf of allLeaves(state.paneLayout)) {
    for (const tab of leaf.tabs) add(chatKey(tab))
  }
  return out
}

export function dispatchToChatFromWorkspace(
  args: DispatchToChatArgs,
  fallbackProjectId?: string | null,
): DispatchToChatResult {
  if (!args || typeof args.prompt !== 'string' || !args.prompt.trim()) {
    throw new Error('prompt is required for dispatchToChat')
  }
  const prompt = args.prompt.trim()
  const sup = currentSupervisor()
  const isGlobal = sup.global || fallbackProjectId === '__global__'
  const project = !isGlobal ? sup.overview?.fleet[0] : undefined
  const activeTree = resolveTree(project, useTreeSelection.getState())

  let targetCheckout: string | undefined
  if (isGlobal) {
    targetCheckout = args.targetCheckout || useGitSummaryStore.getState().summary?.checkout || undefined
  } else if (args.requirePrimaryCheckout) {
    const primary = project?.checkouts.find((c) => c.available && c.is_primary)
    targetCheckout = primary?.path || project?.project_root || undefined
    if (!targetCheckout) {
      throw new Error('No primary checkout available for Vault lifecycle delegation')
    }
  } else {
    targetCheckout = args.targetCheckout || activeTree?.path || project?.project_root || undefined
    if (!targetCheckout) {
      throw new Error('No target checkout available for dispatchToChat')
    }
  }

  if (!args.newSession && !args.preferRole) {
    const candidates = collectCandidateSessionKeys()
    for (const key of candidates) {
      const channel = existingChannel(key)
      const session = channel?.state.getState().session
      if (!channel || !session) continue
      if (session.archived || session.locked_by_local_nvim) continue
      if (!session.action_permissions?.can_send) continue
      if (isGlobal) {
        if (session.project_id && session.project_id !== '__global__') continue
      } else if (session.checkout !== targetCheckout) {
        continue
      }

      if (args.dockSide) {
        if (useChatLayout.getState().sides[key]) {
          showSide(key)
        } else {
          void moveSide(key, 'dock')
        }
      } else {
        openChatTab(key, session.title)
      }
      const existingDraft = channel.draft
      const nextDraft = !existingDraft.trim()
        ? prompt
        : existingDraft.includes(prompt)
          ? existingDraft
          : `${existingDraft.trimEnd()}\n\n${prompt}`
      channel.replaceDraft(nextDraft)
      useComposerFocus.setState({ key })
      return { mode: 'existing', sessionKey: key, targetCheckout: targetCheckout ?? '' }
    }
  }

  setPendingChatDispatch({
    projectId: isGlobal ? '__global__' : (project?.project_id ?? fallbackProjectId ?? null),
    checkout: targetCheckout,
    prompt,
    preferRole: args.preferRole?.trim() || undefined,
    requirePrimaryCheckout: isGlobal ? false : !!args.requirePrimaryCheckout,
    ...(args.dockSide ? { dockSide: true } : {}),
  })
  panel('chat')
  return { mode: 'new', targetCheckout: targetCheckout ?? '' }
}

const VAULT_NOTE_EXT_RE = /\.(md|mdx|markdown|canvas|excalidraw|mmd|mermaid)$/i

export function openGitSourceFile(target: ProjectDiffTarget): void {
  const state = useStore.getState()
  if (target.plane === 'code') {
    const tabPath = projectTab({
      project_id: target.project_id,
      checkout: target.target,
      path: target.path,
    })
    const existing = findExistingTabLeaf(state.paneLayout, tabPath, state.activePaneId)
    useStore.setState({ projectDirectoryOpen: false })
    void state.openNoteInPane(existing?.id ?? state.activePaneId, tabPath)
    closeKnowledgeDrawer()
    return
  }
  useStore.setState({ projectDirectoryOpen: false })
  const isKnownNote = state.notes.some((n) => n.path === target.path)
  const isKnownAsset = state.assetFiles.some((a) => a.path === target.path)
  const nextPath =
    isKnownNote || (!isKnownAsset && VAULT_NOTE_EXT_RE.test(target.path))
      ? target.path
      : assetTabPath(target.path)
  const existing = findExistingTabLeaf(state.paneLayout, nextPath, state.activePaneId)
  void state.openNoteInPane(existing?.id ?? state.activePaneId, nextPath)
  closeKnowledgeDrawer()
}

export function seedNewSessionDispatch(
  sessionKey: string,
  payload: { prompt?: string; contextChip?: unknown },
): void {
  if (payload.prompt?.trim()) {
    const text = payload.prompt.trim()
    const channel = existingChannel(sessionKey)
    if (channel) channel.replaceDraft(text)
    else seedChatDraft(sessionKey, text)
    useComposerFocus.setState({ key: sessionKey })
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('zn:workspace-logout', () => {
    clearExtensionViewBadges()
    useGitReviewComments.setState({ items: [] })
    useGitSummaryStore.setState({ summary: null, checkout: null, error: null, loading: false, updatedAt: 0 })
  })
}
