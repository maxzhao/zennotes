import { create } from 'zustand'
import type { ProjectFile, ProjectFileTarget } from '@zennotes/bridge-contract/supervisor'
import { isForbiddenProjectPath, parseProjectTab, projectTab } from '@shared/workbench'
import { useExtensions, extensionServiceURL } from '../components/ExtensionHost'
import { currentSupervisor, enc, query } from '../components/supervisor/feed'
import { allLeaves, mapLeaves } from './pane-layout'
import { useToastStore } from './toast'
import { useStore } from '../store'

export type ProjectFileReadOnlyReason =
  | 'binary'
  | 'file_too_large'
  | 'extension_disabled'
  | 'readonly'
  | 'sensitive_file_protected'
  | null

export interface ProjectFileConflict {
  version: string
  body: string
  mtimeMs?: number | null
}

export interface ProjectFileBuffer {
  key: string
  projectId: string
  checkout: string
  path: string
  content: string
  savedContent: string
  baseVersion: string | null
  kind: 'text' | 'binary'
  mime: string
  language: string
  size: number
  mtimeMs: number | null
  truncated: boolean
  readonly: boolean
  readonlyReason: string | null
  dirty: boolean
  saving: boolean
  loading: boolean
  error: string | null
  errorCode: string | null
  source: 'extension' | 'supervisor' | null
  conflict: ProjectFileConflict | null
  externalChanged: boolean
  diskDeleted: boolean
}

export type ProjectPathMutation =
  | { checkout: string; kind: 'rename' | 'move'; oldPath: string; newPath: string; isDir: boolean }
  | { checkout: string; kind: 'delete'; oldPath: string; isDir: boolean }

export function projectFileKey(projectId: string, checkout: string, path: string): string {
  return `${projectId}\0${checkout}\0${path}`
}

function emptyBuffer(target: ProjectFileTarget): ProjectFileBuffer {
  return {
    key: projectFileKey(target.project_id, target.checkout, target.path),
    projectId: target.project_id,
    checkout: target.checkout,
    path: target.path,
    content: '',
    savedContent: '',
    baseVersion: null,
    kind: 'text',
    mime: 'text/plain',
    language: 'plaintext',
    size: 0,
    mtimeMs: null,
    truncated: false,
    readonly: false,
    readonlyReason: null,
    dirty: false,
    saving: false,
    loading: true,
    error: null,
    errorCode: null,
    source: null,
    conflict: null,
    externalChanged: false,
    diskDeleted: false,
  }
}

function pathMatches(candidate: string, oldPath: string, isDir: boolean): boolean {
  return candidate === oldPath || (isDir && candidate.startsWith(`${oldPath}/`))
}

function rewritePath(candidate: string, oldPath: string, newPath: string, isDir: boolean): string {
  if (candidate === oldPath) return newPath
  if (isDir && candidate.startsWith(`${oldPath}/`)) {
    return `${newPath}${candidate.slice(oldPath.length)}`
  }
  return candidate
}

interface ProjectFileStoreState {
  files: Record<string, ProjectFileBuffer>
  setBuffer: (key: string, patch: Partial<ProjectFileBuffer>, target?: ProjectFileTarget) => void
  updateContent: (target: ProjectFileTarget, content: string) => void
  markSaved: (key: string, payload: { content: string; version: string | null; size?: number; mtimeMs?: number | null }) => void
  removeBuffer: (key: string) => void
  rewritePaths: (projectId: string, checkout: string, oldPath: string, newPath: string, isDir: boolean) => void
  markDeletedPaths: (projectId: string, checkout: string, oldPath: string, isDir: boolean) => void
}

export const useProjectFileStore = create<ProjectFileStoreState>((set) => ({
  files: {},
  setBuffer: (key, patch, target) =>
    set((state) => {
      const prev = state.files[key] ?? (target ? emptyBuffer(target) : undefined)
      if (!prev) return state
      return { files: { ...state.files, [key]: { ...prev, ...patch } } }
    }),
  updateContent: (target, content) =>
    set((state) => {
      const key = projectFileKey(target.project_id, target.checkout, target.path)
      const prev = state.files[key]
      if (!prev || prev.readonly) return state
      if (prev.content === content) return state
      return {
        files: {
          ...state.files,
          [key]: {
            ...prev,
            content,
            dirty: content !== prev.savedContent,
          },
        },
      }
    }),
  markSaved: (key, { content, version, size, mtimeMs }) =>
    set((state) => {
      const prev = state.files[key]
      if (!prev) return state
      const stillCurrent = prev.content === content
      return {
        files: {
          ...state.files,
          [key]: {
            ...prev,
            savedContent: content,
            baseVersion: version,
            size: size ?? prev.size,
            mtimeMs: mtimeMs ?? prev.mtimeMs,
            dirty: !stillCurrent,
            saving: false,
            conflict: null,
            externalChanged: false,
            diskDeleted: false,
            error: null,
            errorCode: null,
          },
        },
      }
    }),
  removeBuffer: (key) =>
    set((state) => {
      if (!(key in state.files)) return state
      const next = { ...state.files }
      delete next[key]
      return { files: next }
    }),
  rewritePaths: (projectId, checkout, oldPath, newPath, isDir) =>
    set((state) => {
      let changed = false
      const next: Record<string, ProjectFileBuffer> = {}
      for (const [k, buf] of Object.entries(state.files)) {
        if (buf.projectId === projectId && buf.checkout === checkout && pathMatches(buf.path, oldPath, isDir)) {
          const updatedPath = rewritePath(buf.path, oldPath, newPath, isDir)
          const updatedKey = projectFileKey(projectId, checkout, updatedPath)
          next[updatedKey] = { ...buf, key: updatedKey, path: updatedPath }
          changed = true
        } else {
          next[k] = buf
        }
      }
      return changed ? { files: next } : state
    }),
  markDeletedPaths: (projectId, checkout, oldPath, isDir) =>
    set((state) => {
      let changed = false
      const next: Record<string, ProjectFileBuffer> = {}
      for (const [k, buf] of Object.entries(state.files)) {
        if (buf.projectId === projectId && buf.checkout === checkout && pathMatches(buf.path, oldPath, isDir)) {
          changed = true
          if (buf.dirty) {
            next[k] = { ...buf, diskDeleted: true }
          }
          // Clean buffers are dropped immediately alongside their closed tabs.
        } else {
          next[k] = buf
        }
      }
      return changed ? { files: next } : state
    }),
}))

export function hasDirtyProjectFiles(): boolean {
  return Object.values(useProjectFileStore.getState().files).some((buf) => buf.dirty || buf.saving)
}

export function isProjectFileDirty(target: ProjectFileTarget | null | undefined): boolean {
  if (!target) return false
  const key = projectFileKey(target.project_id, target.checkout, target.path)
  return !!useProjectFileStore.getState().files[key]?.dirty
}

export function getProjectAdminExtension() {
  const { extensions } = useExtensions.getState()
  return extensions.find((ext) => ext.name === 'project-admin' && !ext.error && ext.service === true) ?? null
}

export function useProjectAdminServiceReady(): boolean {
  return useExtensions((s) => s.extensions.some((ext) => ext.name === 'project-admin' && !ext.error && ext.service === true))
}

export function projectAdminServiceUrl(path: string): string | null {
  const ext = getProjectAdminExtension()
  if (!ext) return null
  return extensionServiceURL(ext, path)
}

export function projectRawUrl(target: ProjectFileTarget, download = false): string | null {
  const base = projectAdminServiceUrl('raw')
  if (!base) return null
  return query(base, {
    checkout: target.checkout,
    path: target.path,
    ...(download ? { download: '1' } : {}),
  })
}

export function projectRelativeRawUrl(target: ProjectFileTarget, rawHref: string): string | null {
  const clean = rawHref.split('#')[0]?.split('?')[0] ?? ''
  if (!clean || /^[a-z]+:/i.test(clean) || clean.startsWith('//')) return null
  const resolved = resolveRelativeProjectPath(target.path, clean)
  if (!resolved || isForbiddenProjectPath(resolved)) return null
  return projectRawUrl({ project_id: target.project_id, checkout: target.checkout, path: resolved })
}

export function resolveRelativeProjectPath(fromFilePath: string, href: string): string | null {
  let decoded = href
  try {
    decoded = decodeURIComponent(href)
  } catch {
    return null
  }
  const clean = decoded.split('#')[0]?.split('?')[0]?.replace(/\\/g, '/') ?? ''
  if (!clean || clean.startsWith('/') || /^[a-z]+:/i.test(clean)) return null
  const parts = fromFilePath.includes('/') ? fromFilePath.split('/').slice(0, -1) : []
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (parts.length === 0) return null
      parts.pop()
    } else {
      parts.push(seg)
    }
  }
  const joined = parts.join('/')
  return isForbiddenProjectPath(joined) ? null : joined
}

interface ExtensionFileResponse {
  path: string
  kind: 'text' | 'binary'
  mime?: string
  language?: string
  size?: number
  mtime_ms?: number | null
  version?: string | null
  content?: string
  truncated?: boolean
  readonly?: boolean
  readonly_reason?: string | null
}

async function parseErrorBody(response: Response): Promise<{ code: string; message: string; raw: Record<string, unknown> }> {
  let raw: Record<string, unknown> = {}
  try {
    const parsed = await response.json()
    if (parsed && typeof parsed === 'object') raw = parsed as Record<string, unknown>
  } catch {
    // Non-JSON error body falls back to HTTP status.
  }
  const nested = raw.error && typeof raw.error === 'object' ? (raw.error as Record<string, unknown>) : null
  const code =
    (typeof nested?.code === 'string' && nested.code) ||
    (typeof raw.code === 'string' && raw.code) ||
    `HTTP_${response.status}`
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof raw.error === 'string' && raw.error) ||
    (typeof raw.detail === 'string' && raw.detail) ||
    `HTTP ${response.status}`
  return { code, message, raw }
}

function guessLanguage(path: string): string {
  const lower = path.toLowerCase()
  const ext = lower.includes('.') ? lower.split('.').pop() ?? '' : ''
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', mjs: 'javascript', cjs: 'javascript',
    json: 'json', md: 'markdown', mdx: 'markdown', py: 'python', go: 'go', rs: 'rust', lua: 'lua',
    sh: 'bash', bash: 'bash', zsh: 'bash', yml: 'yaml', yaml: 'yaml', toml: 'toml', css: 'css',
    html: 'html', htm: 'html', svg: 'xml', xml: 'xml', sql: 'sql', csv: 'csv', tsv: 'tsv',
  }
  return map[ext] || 'plaintext'
}

export async function loadProjectFile(
  target: ProjectFileTarget,
  opts: { recheckOnly?: boolean; forceReload?: boolean; signal?: AbortSignal } = {},
): Promise<void> {
  const key = projectFileKey(target.project_id, target.checkout, target.path)
  const store = useProjectFileStore.getState()
  const existing = store.files[key]
  if (isForbiddenProjectPath(target.path)) {
    store.setBuffer(key, {
      loading: false,
      readonly: true,
      readonlyReason: 'forbidden_zone',
      error: '该路径属于受保护目录，禁止访问。',
      errorCode: 'forbidden_zone',
    }, target)
    return
  }

  const extUrl = projectAdminServiceUrl('file')
  if (!opts.recheckOnly) {
    store.setBuffer(key, {
      loading: !existing || !!opts.forceReload,
      error: null,
      errorCode: null,
      ...(opts.forceReload ? { conflict: null, externalChanged: false } : {}),
    }, target)
  }

  try {
    if (extUrl) {
      const response = await fetch(query(extUrl, { checkout: target.checkout, path: target.path }), {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: opts.signal,
      })
      if (opts.signal?.aborted) return
      if (!response.ok) {
        const err = await parseErrorBody(response)
        if (opts.recheckOnly && response.status === 404 && existing?.dirty) {
          useProjectFileStore.getState().setBuffer(key, { diskDeleted: true })
          return
        }
        useProjectFileStore.getState().setBuffer(key, {
          loading: false,
          source: 'extension',
          readonly: true,
          readonlyReason: err.code === 'sensitive_file_protected' ? 'sensitive_file_protected' : null,
          error: err.message,
          errorCode: err.code,
        }, target)
        return
      }
      const data = (await response.json()) as ExtensionFileResponse
      if (opts.signal?.aborted) return
      const latest = useProjectFileStore.getState().files[key]
      const nextVersion = data.version ?? null
      if (opts.recheckOnly && latest && latest.source === 'extension') {
        if (nextVersion && latest.baseVersion && nextVersion !== latest.baseVersion) {
          if (latest.dirty) {
            useProjectFileStore.getState().setBuffer(key, { externalChanged: true, diskDeleted: false })
            return
          }
        } else if (!latest.diskDeleted && latest.error === null) {
          return
        }
      }
      const nextContent = data.kind === 'text' ? (data.content ?? '') : ''
      useProjectFileStore.getState().setBuffer(key, {
        loading: false,
        source: 'extension',
        kind: data.kind,
        mime: data.mime ?? 'application/octet-stream',
        language: data.language || guessLanguage(target.path),
        size: data.size ?? nextContent.length,
        mtimeMs: data.mtime_ms ?? null,
        baseVersion: nextVersion,
        content: nextContent,
        savedContent: nextContent,
        truncated: !!data.truncated,
        readonly: data.kind === 'binary' ? true : !!data.readonly,
        readonlyReason: data.readonly_reason ?? (data.kind === 'binary' ? 'binary' : null),
        dirty: false,
        saving: false,
        conflict: null,
        externalChanged: false,
        diskDeleted: false,
        error: null,
        errorCode: null,
      }, target)
      return
    }

    // Fallback: project-admin disabled or unavailable -> read-only Supervisor endpoint.
    if (opts.recheckOnly) return
    const supBase = currentSupervisor().base
    const supUrl = query(`${supBase}/projects/${enc(target.project_id)}/file`, {
      checkout: target.checkout,
      path: target.path,
    })
    const response = await fetch(supUrl, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: opts.signal,
    })
    if (opts.signal?.aborted) return
    if (!response.ok) {
      const err = await parseErrorBody(response)
      if (response.status === 415) {
        useProjectFileStore.getState().setBuffer(key, {
          loading: false,
          source: 'supervisor',
          kind: 'binary',
          readonly: true,
          readonlyReason: 'binary',
          error: null,
          errorCode: null,
        }, target)
        return
      }
      useProjectFileStore.getState().setBuffer(key, {
        loading: false,
        source: 'supervisor',
        readonly: true,
        readonlyReason: 'extension_disabled',
        error: err.message,
        errorCode: err.code,
      }, target)
      return
    }
    const data = (await response.json()) as ProjectFile
    if (opts.signal?.aborted) return
    useProjectFileStore.getState().setBuffer(key, {
      loading: false,
      source: 'supervisor',
      kind: 'text',
      mime: 'text/plain',
      language: guessLanguage(target.path),
      size: data.content.length,
      mtimeMs: null,
      baseVersion: null,
      content: data.content,
      savedContent: data.content,
      truncated: !!data.truncated,
      readonly: true,
      readonlyReason: 'extension_disabled',
      dirty: false,
      saving: false,
      conflict: null,
      externalChanged: false,
      diskDeleted: false,
      error: null,
      errorCode: null,
    }, target)
  } catch (err) {
    if (opts.signal?.aborted) return
    if (opts.recheckOnly) return
    useProjectFileStore.getState().setBuffer(key, {
      loading: false,
      error: err instanceof Error ? err.message : String(err),
      errorCode: 'NETWORK_ERROR',
    }, target)
  }
}

export async function saveProjectFile(
  target: ProjectFileTarget,
  opts: { force?: boolean } = {},
): Promise<boolean> {
  const key = projectFileKey(target.project_id, target.checkout, target.path)
  const buf = useProjectFileStore.getState().files[key]
  if (!buf || buf.readonly || buf.kind === 'binary') return false
  const extUrl = projectAdminServiceUrl('file')
  if (!extUrl) {
    useToastStore.getState().addToast('project-admin 服务未启用，当前为只读模式', 'error')
    return false
  }
  const writtenContent = buf.content
  useProjectFileStore.getState().setBuffer(key, { saving: true, error: null, errorCode: null })
  try {
    const response = await fetch(extUrl, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        checkout: target.checkout,
        path: target.path,
        content: writtenContent,
        ...(buf.baseVersion && !opts.force ? { base_version: buf.baseVersion } : {}),
        ...(opts.force ? { force: true } : {}),
      }),
    })
    if (response.status === 409) {
      const err = await parseErrorBody(response)
      if (err.code === 'VERSION_CONFLICT') {
        useProjectFileStore.getState().setBuffer(key, {
          saving: false,
          conflict: {
            version: typeof err.raw.version === 'string' ? err.raw.version : '',
            body: typeof err.raw.body === 'string' ? err.raw.body : '',
            mtimeMs: typeof err.raw.mtime_ms === 'number' ? err.raw.mtime_ms : null,
          },
        })
        return false
      }
      useProjectFileStore.getState().setBuffer(key, { saving: false })
      useToastStore.getState().addToast(`保存失败：${err.message}`, 'error')
      return false
    }
    if (!response.ok) {
      const err = await parseErrorBody(response)
      useProjectFileStore.getState().setBuffer(key, { saving: false })
      useToastStore.getState().addToast(`保存失败：${err.message}`, 'error')
      return false
    }
    const result = (await response.json()) as { version?: string; size?: number; mtime_ms?: number }
    useProjectFileStore.getState().markSaved(key, {
      content: writtenContent,
      version: result.version ?? null,
      size: result.size,
      mtimeMs: result.mtime_ms ?? null,
    })
    return true
  } catch (err) {
    useProjectFileStore.getState().setBuffer(key, { saving: false })
    useToastStore.getState().addToast(`保存失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    return false
  }
}

export function syncProjectPathMutation(projectId: string, mutation: ProjectPathMutation): void {
  const { checkout, kind, oldPath, isDir } = mutation
  const matchesTargetTab = (tab: string): boolean => {
    const parsed = parseProjectTab(tab)
    return !!parsed && parsed.project_id === projectId && parsed.checkout === checkout && pathMatches(parsed.path, oldPath, isDir)
  }

  if (kind === 'rename' || kind === 'move') {
    const { newPath } = mutation
    useProjectFileStore.getState().rewritePaths(projectId, checkout, oldPath, newPath, isDir)
    const mapTab = (tab: string): string => {
      const parsed = parseProjectTab(tab)
      if (!parsed || parsed.project_id !== projectId || parsed.checkout !== checkout) return tab
      if (!pathMatches(parsed.path, oldPath, isDir)) return tab
      const updatedPath = rewritePath(parsed.path, oldPath, newPath, isDir)
      return projectTab({ ...parsed, path: updatedPath })
    }
    useStore.setState((state) => {
      let changed = false
      const nextLayout = mapLeaves(state.paneLayout, (leaf) => {
        const tabs = leaf.tabs.map((t) => {
          const next = mapTab(t)
          if (next !== t) changed = true
          return next
        })
        const pinnedTabs = leaf.pinnedTabs.map(mapTab)
        const activeTab = leaf.activeTab ? mapTab(leaf.activeTab) : leaf.activeTab
        const previewTab = leaf.previewTab ? mapTab(leaf.previewTab) : leaf.previewTab
        return { ...leaf, tabs, pinnedTabs, activeTab, previewTab }
      })
      const mapEntry = <T extends { path: string }>(entries: T[]): T[] =>
        entries.map((entry) => {
          const next = mapTab(entry.path)
          if (next !== entry.path) {
            changed = true
            return { ...entry, path: next }
          }
          return entry
        })
      const noteBackstack = mapEntry(state.noteBackstack)
      const noteForwardstack = mapEntry(state.noteForwardstack)
      const closedTabStack = mapEntry(state.closedTabStack)
      const nextSelected = state.selectedPath ? mapTab(state.selectedPath) : state.selectedPath
      if (nextSelected !== state.selectedPath) changed = true
      if (!changed || !nextLayout) return state
      const activeLeaf = allLeaves(nextLayout).find((l) => l.id === state.activePaneId)
      return {
        paneLayout: nextLayout,
        noteBackstack,
        noteForwardstack,
        closedTabStack,
        selectedPath: activeLeaf?.activeTab ?? nextSelected,
      }
    })
    return
  }

  // Delete: close clean matching tabs, keep dirty tabs open with diskDeleted banner,
  // and always purge deleted entries from backstack/forwardstack/closedTabStack so Ctrl+P won't offer 404 items.
  useProjectFileStore.getState().markDeletedPaths(projectId, checkout, oldPath, isDir)
  const shouldCloseTab = (tab: string): boolean => matchesTargetTab(tab) && !isProjectFileDirty(parseProjectTab(tab))
  useStore.setState((state) => {
    let changed = false
    const nextLayout = mapLeaves(state.paneLayout, (leaf) => {
      const tabs = leaf.tabs.filter((t) => {
        if (shouldCloseTab(t)) {
          changed = true
          return false
        }
        return true
      })
      if (tabs.length === leaf.tabs.length) return leaf
      const pinnedTabs = leaf.pinnedTabs.filter((t) => tabs.includes(t))
      const previewTab = leaf.previewTab && tabs.includes(leaf.previewTab) ? leaf.previewTab : null
      const activeTab =
        leaf.activeTab && tabs.includes(leaf.activeTab) ? leaf.activeTab : (tabs[0] ?? null)
      return { ...leaf, tabs, pinnedTabs, previewTab, activeTab }
    })
    const filterEntries = <T extends { path: string }>(entries: T[]): T[] => {
      const next = entries.filter((entry) => !matchesTargetTab(entry.path))
      if (next.length !== entries.length) changed = true
      return next
    }
    const noteBackstack = filterEntries(state.noteBackstack)
    const noteForwardstack = filterEntries(state.noteForwardstack)
    const closedTabStack = filterEntries(state.closedTabStack)
    if (!changed || !nextLayout) return state
    const activeLeaf = allLeaves(nextLayout).find((l) => l.id === state.activePaneId)
    return {
      paneLayout: nextLayout,
      noteBackstack,
      noteForwardstack,
      closedTabStack,
      selectedPath: activeLeaf?.activeTab ?? null,
    }
  })
}

export function isProjectTabOpenElsewhere(tabPath: string, excludingPaneId: string): boolean {
  return allLeaves(useStore.getState().paneLayout).some(
    (leaf) => leaf.id !== excludingPaneId && leaf.tabs.includes(tabPath),
  )
}
