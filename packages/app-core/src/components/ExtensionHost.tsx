import { getLocale, onLocaleChange } from '@shared/i18n'
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as ReactJSXRuntime from 'react/jsx-runtime'
import * as ReactJSXDevRuntime from 'react/jsx-dev-runtime'
import htm from 'htm'
import { create } from 'zustand'
import type { VaultChangeEvent } from '@shared/ipc'
import { useStore } from '../store'
import {
  extensionTabBasePath, globalExtensionTabPath, isWorkbenchExtensionTabPath,
  parseExtensionHash, parseExtensionTab, replaceExtensionHash,
  replaceExtensionTabInLeaf, setWorkbenchExtensionViewIds,
  subscribeExtensionSearch, type ExtensionTabRef,
} from '../lib/extension-path'
import {
  createScopedTabState,
  getTabUiStateSlice,
  resetTabUiStateForTest,
  setTabUiStateSlice,
  useTabInstance,
  type ScopedTabState,
} from '../lib/tab-ui-state'
import {
  formatMaxaLink,
  isInternalHashRoute,
  parseMaxaLink,
  type MaxaLinkPayload,
  type MaxaLinkTarget,
} from '@shared/maxa-links'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { chatKey, chatTabPath } from '@shared/web-chat'
import { APPROVALS_TAB_PATH } from '@shared/workspace-tools'
import {
  isForbiddenGitPath,
  isForbiddenProjectPath,
  parseProjectDiffTab,
  parseProjectTab,
  projectDiffTab,
  projectTab,
  type ProjectDiffScope,
  type ProjectGitPlane,
} from '@shared/workbench'
import { focusEditorNormalMode } from '../lib/editor-focus'
import {
  currentMaxaWorkspaceScope,
  navigateMaxaLink,
  registerMaxaExtensionHostBridge,
} from '../lib/navigate-maxa-link'
import { emptyUriBacklinks, fetchBacklinksByUri } from '../lib/server-links'
import {
  collectExtensionGlobalOnlyKeys,
  extensionSettingPrefKey,
  extensionSettingPrefix,
  resolveExtensionSetting,
  resolveExtensionSettingScope,
} from '@shared/extension-settings'
import {
  editPreferences,
  replaceDynamicGlobalOnlyPreferences,
  resetPreference,
  usePreferences,
  workspaceScope,
} from '../lib/server-preferences'
import { requestSettingsTarget } from '../lib/settings-navigation'
import { webWorkspace } from '../lib/web-workspace'
import { closeKnowledgeDrawer } from '../lib/knowledge-panel'
import { allLeaves, findLeaf, updateLeaf } from '../lib/pane-layout'
import { findExistingTabLeaf, replaceSameSourceTabInLeaf } from '../lib/workspace-tabs'
import { useProjectTerminal } from '../lib/project-terminal-state'
import {
  isProjectFileDirty,
  syncProjectPathMutation,
  type ProjectPathMutation,
} from '../lib/project-files'
import type {
  ExtensionCreateItem,
  ExtensionSettingsManifest,
} from '@zennotes/bridge-contract/extensions'
import type {
  ExtensionHomeCardManifest,
  HomeCardRegistration,
} from '@zennotes/bridge-contract/supervisor'
import { currentBundleIndex } from '../bundles'
import {
  addReviewComment,
  clearReviewComments,
  dispatchToChatFromWorkspace,
  getReviewComments,
  notifyGitMutated,
  onReviewCommentsChange,
  removeReviewComment,
  setExtensionViewBadge,
  subscribeGitChanged,
  useGitSummaryStore,
  type DispatchToChatArgs,
  type ExtensionViewBadge,
  type ReviewComment,
  type ReviewCommentFilter,
  type ReviewCommentInput,
} from '../lib/project-git'
import { currentSupervisor, subscribeSupervisor } from './supervisor/feed'
import { existingChannel, loadChatDraft, seedChatDraft } from './sessions/channel'
import { moveMain, moveSide, showSide, useChatLayout } from './sessions/layout'
import {
  focus, openApprovals, openChatTab, resolveOpenChatKey, resolveTree, setSessionTitle,
  setTreeSelection, useComposerFocus, useTreeSelection,
} from './sessions/navigation'
import { panel } from './sessions/workbench'

export type ExtensionViewSlot = 'tab' | 'sidebar' | 'workbench'
export interface Extension {
  name: string
  source: 'project' | 'global'
  scope?: 'project' | 'singleton'
  owner_project_id?: string
  /** Host-selected namespace, attached during discovery; never a visitor root. */
  apiBase?: string
  title?: string
  title_i18n?: Record<string, string>
  views?: { id: string; title: string; title_i18n?: Record<string,string>; order?: number; slot?: ExtensionViewSlot }[]
  home_cards?: ExtensionHomeCardManifest[]
  create_items?: ExtensionCreateItem[]
  settings?: ExtensionSettingsManifest
  module?: string
  styles?: string[]
  service?: boolean
  version?: string
  order?: number
  error: string | null
}
export interface ExtensionSettingsComponentProps {
  scope: 'global' | 'project'
}
export interface ExtensionConfigWriteOptions {
  /** Defaults to 'global' for singleton extensions or field.scope === 'global', else workspaceScope. */
  scope?: 'global' | 'project'
}
export interface ExtensionConfigAPI {
  get<T = unknown>(key: string, fallback?: T): T
  getAll(): Record<string, unknown>
  inspect<T = unknown>(key: string): {
    effective: T
    global: T | undefined
    override: T | undefined
    isOverridden: boolean
    defaultValue: T | undefined
    effectiveScope: 'global' | 'project'
  }
  set<T = unknown>(key: string, value: T, opts?: ExtensionConfigWriteOptions): void
  patch(values: Record<string, unknown>, opts?: ExtensionConfigWriteOptions): void
  reset(key?: string | string[], opts?: ExtensionConfigWriteOptions): void
  onChange<T = unknown>(key: string, cb: (next: T, prev: T) => void): () => void
  onAnyChange(cb: (snapshot: Record<string, unknown>) => void): () => void
  use<T = unknown>(
    key: string,
    fallback?: T,
  ): [
    T,
    (next: T | ((prev: T) => T), opts?: ExtensionConfigWriteOptions) => void,
    { isOverridden: boolean; reset: (opts?: ExtensionConfigWriteOptions) => void },
  ]
  openSettings(settingKey?: string): void
}
export interface OpenExtensionViewArgs {
  viewId: string
  query?: string | URLSearchParams | Record<string, string | number | boolean | null | undefined>
  preview?: boolean
  split?: 'right' | 'bottom'
}
export interface OpenChatSessionArgs {
  sessionKey: string
  docked?: boolean
  draftPrompt?: string
  title?: string
  focus?: boolean
}
export function isSidebarExtensionView(extension: Extension | undefined, viewId: string): boolean {
  if (!extension || extension.error || extension.scope === 'singleton') return false
  return extension.views?.some((v) => v.id === viewId && v.slot === 'sidebar') === true
}
export function isWorkbenchExtensionView(extension: Extension | undefined, viewId: string): boolean {
  if (!extension || extension.error || extension.scope === 'singleton') return false
  return extension.views?.some((v) => v.id === viewId && v.slot === 'workbench') === true
}
export function resolveExtensionTab(ref: ExtensionTabRef, extensions: Extension[], globalExtensions: Extension[]) {
  return (ref.global ? globalExtensions : extensions).find(e => e.name === ref.name)
}
export const useExtensions = create<{
  extensions: Extension[]
  globalExtensions: Extension[]
  loaded: boolean
  notice: string



}>(() => ({
  extensions: [],
  globalExtensions: [],
  loaded: false,
  notice: '',



}))
function syncWorkbenchExtensionViewIds(extensions: Extension[]): void {
  const ids: string[] = []
  for (const ext of extensions) {
    if (ext.error || ext.scope === 'singleton') continue
    for (const view of ext.views ?? []) {
      if (view.slot === 'workbench') ids.push(`ext:${ext.name}/${view.id}`)
    }
  }
  setWorkbenchExtensionViewIds(ids)
}
function syncExtensionGlobalOnlyPreferences(
  extensions: Extension[],
  globalExtensions: Extension[],
): void {
  replaceDynamicGlobalOnlyPreferences(
    collectExtensionGlobalOnlyKeys([...extensions, ...globalExtensions]),
  )
}
syncWorkbenchExtensionViewIds(useExtensions.getState().extensions)
syncExtensionGlobalOnlyPreferences(
  useExtensions.getState().extensions,
  useExtensions.getState().globalExtensions,
)
useExtensions.subscribe((state, prev) => {
  if (state.extensions !== prev.extensions) syncWorkbenchExtensionViewIds(state.extensions)
  if (state.extensions !== prev.extensions || state.globalExtensions !== prev.globalExtensions) {
    syncExtensionGlobalOnlyPreferences(state.extensions, state.globalExtensions)
  }
})
export interface ExtensionViewProps {
  search: string
  query: URLSearchParams
  replaceSearch: (next: string | URLSearchParams) => void
  tabState?: ScopedTabState
}
type ExtensionViews = Record<string, React.ComponentType<ExtensionViewProps>>
interface ExtensionActivationResult {
  views: ExtensionViews
  homeCards: Record<string, HomeCardRegistration>
  settings?: React.ComponentType<ExtensionSettingsComponentProps>
}
const activations = new Map<string, Promise<ExtensionActivationResult>>()
const activationAttempts = new Map<string, number>()
const styleVersions = new Map<
  string,
  { version: string; links: HTMLLinkElement[] }
>()
function basePath(): string { return webWorkspace.workspaceBase }
function extensionAPIBase(extension: Extension): string {
  return extension.apiBase ?? (extension.scope === 'singleton' ? webWorkspace.hostApiBase : webWorkspace.apiBase)
}
export function extensionIdentity(extension: Extension, version = true): string {
  return JSON.stringify([extension.scope ?? 'project',
    extension.scope === 'singleton' ? webWorkspace.deploymentBase : (webWorkspace.projectId ?? useStore.getState().vault?.root ?? webWorkspace.key),
    extension.source, extension.owner_project_id ?? '', extensionAPIBase(extension), extension.name,
    extension.module ?? '', version ? extension.version : ''])
}
export async function discoverWebExtensions(): Promise<{ extensions: Extension[]; globalExtensions: Extension[] }> {
  const list = async (apiBase: string): Promise<Extension[]> => {
    const response = await fetch(`${apiBase}/ext`, { credentials: 'same-origin', cache: 'no-cache' })
    if (response.status === 404) return []
    if (!response.ok) throw new Error(`Extensions: HTTP ${response.status}`)
    const result = await response.json()
    return Array.isArray(result.extensions) ? result.extensions.map((e: Extension) => ({ ...e, apiBase })) : []
  }
  const extensions = await list(webWorkspace.apiBase)
  const globalExtensions = webWorkspace.mode !== 'multi-project' ? [] : webWorkspace.scope === 'global'
    ? extensions : (await list(webWorkspace.hostApiBase)).filter(e => e.scope === 'singleton')
  return { extensions, globalExtensions }
}
function versionURL(path: string, version: string): string {
  return `${webWorkspace.mode === 'multi-project' ? path : basePath() + path}${path.includes('?') ? '&' : '?'}v=${encodeURIComponent(version)}`
}
export function extensionServiceURL(extension: Extension, path: string): string {
  const relative = path.replace(/^\//, '')
  const prefix = `${extensionAPIBase(extension)}/ext/${encodeURIComponent(extension.name)}/svc/`
  const url = new URL(prefix + relative, location.origin)
  if (url.origin !== location.origin || !url.pathname.startsWith(prefix)) throw new Error('Invalid extension service path')
  return url.pathname + url.search
}
function getEffectiveProjectId(): string | null {
  return currentSupervisor().overview?.fleet[0]?.project_id ?? webWorkspace.projectId ?? null
}

function getWorktreeSnapshot() {
  if (webWorkspace.scope === 'global') {
    return {
      projectId: '__global__',
      projectName: null as string | null,
      checkout: null as string | null,
      branch: null as string | null,
      isPrimary: false,
      dirty: false,
      lockedByLocalNvim: false,
      checkouts: [] as Array<{
        path: string
        branch: string | null
        isPrimary: boolean
        dirty: boolean
        ahead: number
        behind: number
        hostState: 'sleeping' | 'starting' | 'ready' | 'degraded' | null
        lockedByLocalNvim: boolean
        occupancy: {
          sessionKey: string
          title: string
          executionState: string
        } | null
      }>,
    }
  }
  const sup = currentSupervisor()
  const project = !sup.global ? sup.overview?.fleet[0] : undefined
  const selection = useTreeSelection.getState()
  const tree = resolveTree(project, selection)
  const checkouts = (project?.checkouts ?? [])
    .filter((c) => c.available)
    .map((c) => ({
      path: c.path,
      branch: c.branch ?? null,
      isPrimary: !!c.is_primary,
      dirty: !!c.dirty,
      ahead: c.ahead ?? 0,
      behind: c.behind ?? 0,
      hostState: c.host_state ?? null,
      lockedByLocalNvim: !!c.locked_by_local_nvim,
      occupancy: c.occupancy
        ? {
            sessionKey: c.occupancy.session_key,
            title: c.occupancy.title ?? '',
            executionState: c.occupancy.execution_state,
          }
        : null,
    }))
  return {
    projectId: project?.project_id ?? webWorkspace.projectId ?? null,
    projectName: project?.name ?? null,
    checkout: tree?.path ?? null,
    branch: tree?.branch ?? null,
    isPrimary: !!tree?.is_primary,
    dirty: !!tree?.dirty,
    lockedByLocalNvim: !!tree?.locked_by_local_nvim,
    checkouts,
  }
}

function getActiveProjectFileSnapshot() {
  const state = useStore.getState()
  const activeTab = findLeaf(state.paneLayout, state.activePaneId)?.activeTab
  const parsed = parseProjectTab(activeTab)
  if (!parsed) return null
  return {
    projectId: parsed.project_id,
    checkout: parsed.checkout,
    path: parsed.path,
    ...(parsed.line !== undefined ? { line: parsed.line } : {}),
  }
}

function getActiveProjectDiffSnapshot() {
  const state = useStore.getState()
  const activeTab = findLeaf(state.paneLayout, state.activePaneId)?.activeTab
  const parsed = parseProjectDiffTab(activeTab)
  if (!parsed) return null
  return {
    plane: parsed.plane,
    projectId: parsed.project_id,
    target: parsed.target,
    path: parsed.path,
    scope: parsed.scope,
    ...(parsed.ref !== undefined ? { ref: parsed.ref } : {}),
  }
}

function openWorkspaceVirtualTab(
  tabPath: string,
  opts: { preview?: boolean; split?: 'right' | 'bottom' },
) {
  const state = useStore.getState()
  state.recordNoteJump?.(tabPath)
  if (opts.split === 'right' || opts.split === 'bottom') {
    void state.splitPaneWithTab({
      targetPaneId: state.activePaneId,
      edge: opts.split,
      path: tabPath,
    })
    closeKnowledgeDrawer()
    return
  }
  const existingLeaf = findExistingTabLeaf(state.paneLayout, tabPath, state.activePaneId)
  const paneId = existingLeaf?.id ?? state.activePaneId
  if (opts.preview) {
    useStore.setState((cur) => {
      const targetLeaf =
        findExistingTabLeaf(cur.paneLayout, tabPath, paneId) ?? findLeaf(cur.paneLayout, paneId)
      if (!targetLeaf) return cur
      const targetPaneId = targetLeaf.id
      const replaced = replaceSameSourceTabInLeaf(targetLeaf, tabPath, false)
      if (replaced) {
        const nextLayout = updateLeaf(cur.paneLayout, targetPaneId, () => replaced) ?? cur.paneLayout
        return { paneLayout: nextLayout, activePaneId: targetPaneId, selectedPath: tabPath, projectDirectoryOpen: false }
      }
      if (targetLeaf.tabs.includes(tabPath)) {
        const nextLayout = updateLeaf(cur.paneLayout, targetPaneId, (l) => ({ ...l, activeTab: tabPath })) ?? cur.paneLayout
        return { paneLayout: nextLayout, activePaneId: targetPaneId, selectedPath: tabPath, projectDirectoryOpen: false }
      }
      const prevPreview = targetLeaf.previewTab
      const replacePrev =
        prevPreview &&
        prevPreview !== tabPath &&
        !targetLeaf.pinnedTabs.includes(prevPreview) &&
        !cur.noteDirty[prevPreview] &&
        !isProjectFileDirty(parseProjectTab(prevPreview))
      const nextLayout =
        updateLeaf(cur.paneLayout, targetPaneId, (l) => {
          const tabs = replacePrev
            ? l.tabs.map((t) => (t === prevPreview ? tabPath : t))
            : [...l.tabs, tabPath]
          return { ...l, tabs, activeTab: tabPath, previewTab: tabPath }
        }) ?? cur.paneLayout
      return { paneLayout: nextLayout, activePaneId: targetPaneId, selectedPath: tabPath, projectDirectoryOpen: false }
    })
  } else {
    useStore.setState({ projectDirectoryOpen: false })
    void state.openNoteInPane(paneId, tabPath).then(() => {
      const curState = useStore.getState()
      const curLeaf =
        findExistingTabLeaf(curState.paneLayout, tabPath, paneId) ??
        findLeaf(curState.paneLayout, paneId)
      if (curLeaf?.previewTab === tabPath) {
        curState.promoteTabInPane(curLeaf.id, tabPath)
      }
    })
  }
  closeKnowledgeDrawer()
}

function openProjectFileFromExtension(args: {
  checkout: string
  path: string
  line?: number
  preview?: boolean
  split?: 'right' | 'bottom'
}) {
  if (!args || typeof args.checkout !== 'string' || !args.checkout) {
    throw new Error('checkout is required')
  }
  if (typeof args.path !== 'string' || isForbiddenProjectPath(args.path)) {
    throw new Error('Invalid or forbidden project file path')
  }
  const projectId = getEffectiveProjectId()
  if (!projectId || projectId === '__global__') {
    throw new Error('No project context for opening project file')
  }
  const tabPath = projectTab({
    project_id: projectId,
    checkout: args.checkout,
    path: args.path,
    line: args.line,
  })
  openWorkspaceVirtualTab(tabPath, args)
}

function openProjectDiffFromExtension(args: {
  plane: ProjectGitPlane
  checkout?: string
  path: string
  scope?: ProjectDiffScope
  ref?: string
  preview?: boolean
  split?: 'right' | 'bottom'
}) {
  if (!args || (args.plane !== 'code' && args.plane !== 'vault')) {
    throw new Error('Invalid git plane: must be "code" or "vault"')
  }
  if (typeof args.path !== 'string' || isForbiddenGitPath(args.plane, args.path)) {
    throw new Error(`Invalid or forbidden ${args.plane} git path`)
  }
  const projectId = getEffectiveProjectId()
  if (!projectId) {
    throw new Error('No project context for opening project diff')
  }
  if (projectId === '__global__' && args.plane !== 'vault') {
    throw new Error('Global workspace only supports vault git diff')
  }
  const snapshot = getWorktreeSnapshot()
  const target =
    projectId === '__global__'
      ? 'global-vault'
      : args.plane === 'code'
        ? args.checkout || snapshot.checkout || ''
        : args.checkout && args.checkout !== 'maxa-vault'
          ? args.checkout
          : 'maxa-vault'
  if (!target) {
    throw new Error('No target checkout available for opening diff')
  }
  const tabPath = projectDiffTab({
    plane: args.plane,
    project_id: projectId,
    target,
    path: args.path,
    scope: args.scope ?? 'unstaged',
    ref: args.ref,
  })
  openWorkspaceVirtualTab(tabPath, args)
}

function normalizeViewQuery(
  query: OpenExtensionViewArgs['query'],
): string {
  if (query == null) return ''
  if (typeof query === 'string') {
    const raw = query.replace(/^\?/, '')
    return raw ? `?${raw}` : ''
  }
  if (query instanceof URLSearchParams) {
    const raw = query.toString()
    return raw ? `?${raw}` : ''
  }
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) params.set(key, String(value))
  }
  const raw = params.toString()
  return raw ? `?${raw}` : ''
}

function openExtensionViewFromExtension(extension: Extension, args: OpenExtensionViewArgs): { path: string } {
  if (!args || typeof args.viewId !== 'string' || !args.viewId.trim()) {
    throw new Error('viewId is required')
  }
  const viewId = args.viewId.trim()
  const view = extension.views?.find((v) => v.id === viewId)
  if (!view) {
    throw new Error(`Unknown extension view: ${viewId}`)
  }
  if (view.slot === 'sidebar') {
    throw new Error(`Sidebar view "${viewId}" cannot be opened as an editor tab`)
  }
  const search = normalizeViewQuery(args.query)
  const tabPath = `ext:${extension.name}/${viewId}${search}`
  if (view.slot === 'workbench') {
    openWorkbenchExtensionTab(tabPath, { preview: args.preview, split: args.split })
  } else {
    openWorkspaceVirtualTab(tabPath, { preview: args.preview, split: args.split })
  }
  return { path: tabPath }
}

function openWorkbenchExtensionTab(
  tabPath: string,
  opts: { preview?: boolean; split?: 'right' | 'bottom' } = {},
): void {
  const parsed = parseExtensionTab(tabPath)
  const base = extensionTabBasePath(tabPath)
  if (!parsed || !base) {
    openWorkspaceVirtualTab(tabPath, opts)
    return
  }
  if (opts.split === 'right' || opts.split === 'bottom') {
    openWorkspaceVirtualTab(tabPath, opts)
    return
  }
  let replaced = false
  const curBefore = useStore.getState()
  const existingBefore = findExistingTabLeaf(curBefore.paneLayout, tabPath, curBefore.activePaneId)
  if (existingBefore && replaceExtensionTabInLeaf(existingBefore, tabPath, opts.preview !== true)) {
    curBefore.recordNoteJump?.(tabPath)
  }
  useStore.setState((cur) => {
    const leaf = findExistingTabLeaf(cur.paneLayout, tabPath, cur.activePaneId)
    const nextLeaf = leaf ? replaceExtensionTabInLeaf(leaf, tabPath, opts.preview !== true) : null
    if (!leaf || !nextLeaf) return cur
    replaced = true
    const nextLayout = updateLeaf(cur.paneLayout, leaf.id, () => nextLeaf) ?? cur.paneLayout
    return {
      paneLayout: nextLayout,
      activePaneId: leaf.id,
      selectedPath: tabPath,
      projectDirectoryOpen: false,
    }
  })
  if (replaced) {
    const registry = useExtensions.getState()
    const route = parseExtensionHash(location.hash)
    if (route && hashTabPath(route, registry.extensions, registry.globalExtensions) === base) {
      const nextHash = `#ext/${base.slice(4)}${parsed.search}`
      if (location.hash !== nextHash) replaceExtensionHash(nextHash)
    }
    closeKnowledgeDrawer()
    return
  }
  openWorkspaceVirtualTab(tabPath, opts)
}

function openChatSessionFromExtension(args: OpenChatSessionArgs): { sessionKey: string; docked: boolean } {
  if (!args || typeof args.sessionKey !== 'string' || !args.sessionKey.trim()) {
    throw new Error('sessionKey is required')
  }
  const rawKey = args.sessionKey.trim()
  const sessionKey = resolveOpenChatKey(rawKey)
  if (args.title && sessionKey === rawKey) setSessionTitle(sessionKey, args.title)
  useStore.setState({ projectDirectoryOpen: false })
  let docked: boolean
  if (args.docked === true) {
    docked = true
    const path = chatTabPath(sessionKey)
    const hasMainTab = allLeaves(useStore.getState().paneLayout).some((l) => l.tabs.includes(path))
    if (useChatLayout.getState().sides[sessionKey] === 'dock' && !hasMainTab) {
      showSide(sessionKey)
    } else {
      void moveSide(sessionKey, 'dock')
    }
    useStore.getState().setFocusedPanel?.('chatside')
  } else if (args.docked === false) {
    docked = false
    if (useChatLayout.getState().sides[sessionKey]) {
      void moveMain(sessionKey)
    } else {
      useChatLayout.setState({ sideFocused: false })
      focus(chatTabPath(sessionKey))
    }
  } else {
    docked = !!useChatLayout.getState().sides[sessionKey]
    openChatTab(sessionKey, sessionKey === rawKey ? args.title : undefined)
  }
  const prompt = typeof args.draftPrompt === 'string' ? args.draftPrompt.trim() : ''
  if (prompt) {
    const channel = existingChannel(sessionKey)
    const existingDraft = channel ? channel.draft : loadChatDraft(sessionKey)
    const nextDraft = !existingDraft.trim()
      ? prompt
      : existingDraft.includes(prompt)
        ? existingDraft
        : `${existingDraft.trimEnd()}\n\n${prompt}`
    if (channel) channel.replaceDraft(nextDraft)
    else seedChatDraft(sessionKey, nextDraft)
  }
  if (prompt || args.focus !== false) {
    useComposerFocus.setState({ key: sessionKey })
  }
  closeKnowledgeDrawer()
  return { sessionKey, docked }
}

const EXTENSION_FIELD_KEY_RE = /^[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*$/

function createExtensionConfigAPI(extension: Extension): ExtensionConfigAPI {
  const name = extension.name
  const prefix = extensionSettingPrefix(name)
  const fieldsByKey = new Map(
    (extension.settings?.fields ?? []).map((field) => [field.key, field]),
  )
  const assertKey = (key: string): string => {
    if (typeof key !== 'string' || key.length > 64 || !EXTENSION_FIELD_KEY_RE.test(key)) {
      throw new Error(`Invalid extension setting key: ${String(key)}`)
    }
    return key
  }
  const resolveValue = <T = unknown>(key: string, raw: unknown, fallback?: T): T => {
    const field = fieldsByKey.get(key)
    if (field) return resolveExtensionSetting<T>(field, raw)
    return (raw === undefined ? fallback : raw) as T
  }
  const resolveWriteScope = (
    key: string,
    opts?: ExtensionConfigWriteOptions,
  ): 'global' | 'project' | null => {
    const field = fieldsByKey.get(key)
    const target = resolveExtensionSettingScope(
      extension.scope,
      field?.scope,
      opts?.scope,
      workspaceScope,
    )
    if (target === 'project' && workspaceScope === 'global') {
      console.warn(`[zen] Ignored write to project-scoped setting "${name}.${key}" in global workspace`)
      return null
    }
    return target
  }
  const readSnapshot = (effective: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = {}
    for (const [key, field] of fieldsByKey) {
      out[key] = resolveExtensionSetting(field, effective[extensionSettingPrefKey(name, key)])
    }
    for (const [fullKey, val] of Object.entries(effective)) {
      if (!fullKey.startsWith(prefix)) continue
      const key = fullKey.slice(prefix.length)
      if (!key || Object.hasOwn(out, key)) continue
      out[key] = val
    }
    return out
  }
  const rawEntriesEqual = (a: Record<string, unknown>, b: Record<string, unknown>): boolean => {
    const keysA = Object.keys(a).filter((k) => k.startsWith(prefix))
    const keysB = Object.keys(b).filter((k) => k.startsWith(prefix))
    if (keysA.length !== keysB.length) return false
    for (const k of keysA) {
      if (!Object.hasOwn(b, k) || !Object.is(a[k], b[k])) return false
    }
    return true
  }

  const config: ExtensionConfigAPI = {
    get<T = unknown>(key: string, fallback?: T): T {
      const k = assertKey(key)
      const fullKey = extensionSettingPrefKey(name, k)
      return resolveValue<T>(k, usePreferences.getState().effective[fullKey], fallback)
    },
    getAll(): Record<string, unknown> {
      return readSnapshot(usePreferences.getState().effective)
    },
    inspect<T = unknown>(key: string) {
      const k = assertKey(key)
      const field = fieldsByKey.get(k)
      const fullKey = extensionSettingPrefKey(name, k)
      const prefs = usePreferences.getState()
      const hasGlobal = Object.hasOwn(prefs.global, fullKey)
      const hasOverride = Object.hasOwn(prefs.overrides, fullKey)
      return {
        effective: resolveValue<T>(k, prefs.effective[fullKey]),
        global: hasGlobal ? resolveValue<T>(k, prefs.global[fullKey]) : undefined,
        override: hasOverride ? resolveValue<T>(k, prefs.overrides[fullKey]) : undefined,
        isOverridden: hasOverride,
        defaultValue: field ? (field.default as T) : undefined,
        effectiveScope: resolveExtensionSettingScope(
          extension.scope,
          field?.scope,
          undefined,
          workspaceScope,
        ),
      }
    },
    set<T = unknown>(key: string, value: T, opts?: ExtensionConfigWriteOptions): void {
      const k = assertKey(key)
      const targetScope = resolveWriteScope(k, opts)
      if (!targetScope) return
      const field = fieldsByKey.get(k)
      const fullKey = extensionSettingPrefKey(name, k)
      const resolvedValue = field ? resolveExtensionSetting(field, value) : value
      editPreferences({ [fullKey]: resolvedValue }, targetScope)
    },
    patch(values: Record<string, unknown>, opts?: ExtensionConfigWriteOptions): void {
      if (!values || typeof values !== 'object') return
      const globalPatch: Record<string, unknown> = {}
      const projectPatch: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(values)) {
        const k = assertKey(key)
        const targetScope = resolveWriteScope(k, opts)
        if (!targetScope) continue
        const field = fieldsByKey.get(k)
        const fullKey = extensionSettingPrefKey(name, k)
        const resolvedValue = field ? resolveExtensionSetting(field, value) : value
        if (targetScope === 'global') globalPatch[fullKey] = resolvedValue
        else projectPatch[fullKey] = resolvedValue
      }
      if (Object.keys(globalPatch).length) editPreferences(globalPatch, 'global')
      if (Object.keys(projectPatch).length) editPreferences(projectPatch, 'project')
    },
    reset(key?: string | string[], opts?: ExtensionConfigWriteOptions): void {
      const keysToReset: string[] = []
      if (key === undefined) {
        const seen = new Set<string>()
        for (const fieldKey of fieldsByKey.keys()) {
          seen.add(fieldKey)
          keysToReset.push(fieldKey)
        }
        const prefs = usePreferences.getState()
        for (const layer of [prefs.global, prefs.overrides]) {
          for (const fullKey of Object.keys(layer)) {
            if (!fullKey.startsWith(prefix)) continue
            const sub = fullKey.slice(prefix.length)
            if (sub && !seen.has(sub)) {
              seen.add(sub)
              keysToReset.push(sub)
            }
          }
        }
      } else {
        const list = Array.isArray(key) ? key : [key]
        for (const item of list) keysToReset.push(assertKey(item))
      }
      const globalKeys: string[] = []
      const projectKeys: string[] = []
      for (const k of keysToReset) {
        const targetScope = resolveWriteScope(k, opts)
        if (!targetScope) continue
        const fullKey = extensionSettingPrefKey(name, k)
        if (targetScope === 'global') globalKeys.push(fullKey)
        else projectKeys.push(fullKey)
      }
      if (globalKeys.length) resetPreference(globalKeys, 'global')
      if (projectKeys.length) resetPreference(projectKeys, 'project')
    },
    onChange<T = unknown>(key: string, cb: (next: T, prev: T) => void): () => void {
      const k = assertKey(key)
      const fullKey = extensionSettingPrefKey(name, k)
      let prev = resolveValue<T>(k, usePreferences.getState().effective[fullKey])
      return usePreferences.subscribe((next) => {
        const val = resolveValue<T>(k, next.effective[fullKey])
        if (Object.is(val, prev)) return
        const old = prev
        prev = val
        cb(val, old)
      })
    },
    onAnyChange(cb: (snapshot: Record<string, unknown>) => void): () => void {
      let prev = usePreferences.getState().effective
      return usePreferences.subscribe((next) => {
        if (rawEntriesEqual(prev, next.effective)) return
        prev = next.effective
        cb(readSnapshot(next.effective))
      })
    },
    use<T = unknown>(
      key: string,
      fallback?: T,
    ): [
      T,
      (next: T | ((prev: T) => T), opts?: ExtensionConfigWriteOptions) => void,
      { isOverridden: boolean; reset: (opts?: ExtensionConfigWriteOptions) => void },
    ] {
      const k = assertKey(key)
      const fullKey = extensionSettingPrefKey(name, k)
      const raw = usePreferences((s) => s.effective[fullKey])
      const isOverridden = usePreferences((s) => Object.hasOwn(s.overrides, fullKey))
      const value = resolveValue<T>(k, raw, fallback)
      const setter = React.useCallback(
        (next: T | ((prev: T) => T), opts?: ExtensionConfigWriteOptions) => {
          const current = resolveValue<T>(
            k,
            usePreferences.getState().effective[fullKey],
            fallback,
          )
          const resolvedNext =
            typeof next === 'function' ? (next as (prev: T) => T)(current) : next
          config.set(k, resolvedNext, opts)
        },
        [k, fullKey, fallback],
      )
      const resetFn = React.useCallback(
        (opts?: ExtensionConfigWriteOptions) => config.reset(k, opts),
        [k],
      )
      const meta = React.useMemo(
        () => ({ isOverridden, reset: resetFn }),
        [isOverridden, resetFn],
      )
      return [value, setter, meta]
    },
    openSettings(settingKey?: string): void {
      requestSettingsTarget({
        category: 'extensions',
        subTab: name,
        ...(settingKey ? { settingId: `ext-setting:${name}:${settingKey}` } : {}),
      })
      useStore.getState().setSettingsOpen(true)
    },
  }
  return config
}

export function makeExtensionAPI(extension: Extension) {
  const name = extension.name
  const gitEventSource = Symbol(name)
  const config = createExtensionConfigAPI(extension)
  const projectOnly = () => { if (extension.scope === 'singleton') throw new Error('No project context: singleton has no implicit Vault') }
  const workspaceOnly = () => { if (extension.scope === 'singleton') throw new Error('No project context: singleton has no implicit workspace') }
  return {
    i18n: { get locale() { return getLocale() }, onChange: onLocaleChange },
    config,
    preferences: {
      get<T = unknown>(key: string): T | undefined {
        return usePreferences.getState().effective[key] as T | undefined
      },
      onChange(key: string, cb: (value: unknown) => void) {
        let prev = usePreferences.getState().effective[key]
        return usePreferences.subscribe((next) => {
          const val = next.effective[key]
          if (Object.is(val, prev)) return
          prev = val
          cb(val)
        })
      },
    },
    React,
    // Optional module bridge for extension libraries with React peer imports.
    modules: {
      react: React,
      'react-dom': ReactDOM,
      'react/jsx-runtime': ReactJSXRuntime,
      'react/jsx-dev-runtime': ReactJSXDevRuntime,
    },
    html: htm.bind(React.createElement),
    name,
    scope: extension.scope ?? 'project',
    vault: {
      async list(prefix: string) {
        projectOnly()
        const [notes, assets] = await Promise.all([
          window.zen.listNotes(),
          window.zen.listAssets(),
        ])
        return [
          ...notes.map((n) => ({ path: n.path, kind: 'note' as const })),
          ...assets.map((a) => ({ path: a.path, kind: 'asset' as const })),
        ].filter((f) => f.path.startsWith(prefix))
      },
      async read(path: string) {
        projectOnly()
        return (await window.zen.readNote(path)).body
      },
      open(path: string) {
        projectOnly()
        return useStore.getState().selectNote(path)
      },
      reveal(dirPath: string) {
        projectOnly()
        useStore.getState().revealVaultDirectory(dirPath)
        if (location.hash.startsWith('#ext/')) replaceExtensionHash('')
      },
      onChange(prefix: string, cb: (event: VaultChangeEvent) => void) {
        projectOnly()
        return window.zen.onVaultChange((event) => {
          if (event.scope === 'git_changed' || event.type === 'git_changed') return
          if (!event.path || event.path.startsWith(prefix)) cb(event)
        })
      },
      getBundleIndex() {
        projectOnly()
        return currentBundleIndex(useStore.getState())
      },
      async getBacklinksByUri(uri: string) {
        if (typeof uri !== 'string' || !uri.trim()) return emptyUriBacklinks('')
        return fetchBacklinksByUri(uri.trim())
      },
    },
    service: {
      url(path: string) {
        return extensionServiceURL(extension, path)
      },
      fetch(path: string, init?: RequestInit) {
        return fetch(extensionServiceURL(extension, path), {
          ...init,
          credentials: 'same-origin',
        })
      },
      events(path: string, onMessage: (event: MessageEvent) => void) {
        const source = new EventSource(extensionServiceURL(extension, path))
        source.onmessage = onMessage
        return () => source.close()
      },
    },
    workspace: {
      getWorktree() {
        workspaceOnly()
        return getWorktreeSnapshot()
      },
      onWorktreeChange(cb: (snapshot: ReturnType<typeof getWorktreeSnapshot>) => void) {
        workspaceOnly()
        let lastKey = JSON.stringify(getWorktreeSnapshot())
        const emit = () => {
          const next = getWorktreeSnapshot()
          const nextKey = JSON.stringify(next)
          if (nextKey === lastKey) return
          lastKey = nextKey
          cb(next)
        }
        const offTree = useTreeSelection.subscribe(emit)
        const offSup = subscribeSupervisor(emit)
        return () => {
          offTree()
          offSup()
        }
      },
      selectWorktree(checkout: string) {
        workspaceOnly()
        if (typeof checkout !== 'string' || !checkout) {
          throw new Error('checkout is required')
        }
        const snapshot = getWorktreeSnapshot()
        if (!snapshot.projectId || snapshot.projectId === '__global__') {
          throw new Error('No project context for worktree selection')
        }
        if (!snapshot.checkouts.some((c) => c.path === checkout)) {
          throw new Error(`Unknown or unavailable checkout: ${checkout}`)
        }
        setTreeSelection(snapshot.projectId, checkout)
      },
      openTreeSwitcher() {
        workspaceOnly()
        panel('trees')
      },
      openFile(args: { checkout: string; path: string; line?: number; preview?: boolean; split?: 'right' | 'bottom' }) {
        workspaceOnly()
        openProjectFileFromExtension(args)
      },
      getActiveFile() {
        workspaceOnly()
        return getActiveProjectFileSnapshot()
      },
      onActiveFileChange(cb: (file: ReturnType<typeof getActiveProjectFileSnapshot>) => void) {
        workspaceOnly()
        let lastKey = JSON.stringify(getActiveProjectFileSnapshot())
        return useStore.subscribe(() => {
          const next = getActiveProjectFileSnapshot()
          const nextKey = JSON.stringify(next)
          if (nextKey === lastKey) return
          lastKey = nextKey
          cb(next)
        })
      },
      openDiff(args: {
        plane: ProjectGitPlane
        checkout?: string
        path: string
        scope?: ProjectDiffScope
        ref?: string
        preview?: boolean
        split?: 'right' | 'bottom'
      }) {
        workspaceOnly()
        openProjectDiffFromExtension(args)
      },
      getActiveDiff() {
        workspaceOnly()
        return getActiveProjectDiffSnapshot()
      },
      onActiveDiffChange(cb: (diff: ReturnType<typeof getActiveProjectDiffSnapshot>) => void) {
        workspaceOnly()
        let lastKey = JSON.stringify(getActiveProjectDiffSnapshot())
        return useStore.subscribe(() => {
          const next = getActiveProjectDiffSnapshot()
          const nextKey = JSON.stringify(next)
          if (nextKey === lastKey) return
          lastKey = nextKey
          cb(next)
        })
      },
      setViewBadge(viewId: string, badge: ExtensionViewBadge | null) {
        workspaceOnly()
        if (typeof viewId !== 'string' || !viewId.trim()) {
          throw new Error('viewId is required')
        }
        setExtensionViewBadge(name, viewId.trim(), badge)
      },
      dispatchToChat(args: DispatchToChatArgs) {
        workspaceOnly()
        return dispatchToChatFromWorkspace(args, getEffectiveProjectId())
      },
      getReviewComments(filter?: ReviewCommentFilter): ReviewComment[] {
        workspaceOnly()
        const projectId = getEffectiveProjectId()
        return getReviewComments({
          ...filter,
          projectId: filter?.projectId ?? (projectId && projectId !== '__global__' ? projectId : undefined),
        })
      },
      addReviewComment(comment: ReviewCommentInput): ReviewComment {
        workspaceOnly()
        const projectId = getEffectiveProjectId()
        if (!projectId || projectId === '__global__') {
          throw new Error('No project context for review comment')
        }
        return addReviewComment(comment, projectId)
      },
      removeReviewComment(id: string): boolean {
        workspaceOnly()
        return removeReviewComment(id)
      },
      clearReviewComments(targetFilter?: ReviewCommentFilter): number {
        workspaceOnly()
        const projectId = getEffectiveProjectId()
        return clearReviewComments({
          ...targetFilter,
          projectId: targetFilter?.projectId ?? (projectId && projectId !== '__global__' ? projectId : undefined),
        })
      },
      onReviewCommentsChange(cb: (items: ReviewComment[]) => void, filter?: ReviewCommentFilter) {
        workspaceOnly()
        const projectId = getEffectiveProjectId()
        return onReviewCommentsChange(cb, {
          ...filter,
          projectId: filter?.projectId ?? (projectId && projectId !== '__global__' ? projectId : undefined),
        })
      },
      syncPathMutation(mutation: ProjectPathMutation) {
        workspaceOnly()
        const projectId = getEffectiveProjectId()
        if (!projectId || projectId === '__global__') {
          throw new Error('No project context for path mutation sync')
        }
        syncProjectPathMutation(projectId, mutation)
      },
      getGitSummary() {
        workspaceOnly()
        return useGitSummaryStore.getState().summary
      },
      notifyGitMutated() {
        workspaceOnly()
        notifyGitMutated(gitEventSource)
      },
      onGitChanged(cb: () => void) {
        workspaceOnly()
        return subscribeGitChanged(cb, gitEventSource)
      },
      getBundleIndex() {
        workspaceOnly()
        return currentBundleIndex(useStore.getState())
      },
      openView(args: OpenExtensionViewArgs) {
        workspaceOnly()
        return openExtensionViewFromExtension(extension, args)
      },
      openChatSession(args: OpenChatSessionArgs) {
        workspaceOnly()
        return openChatSessionFromExtension(args)
      },
      openTerminal() {
        workspaceOnly()
        useProjectTerminal.getState().setOpen(true)
      },
      openLink(uri: string) {
        workspaceOnly()
        if (typeof uri !== 'string' || !uri.trim()) {
          throw new Error('uri is required')
        }
        const parsed = parseMaxaLink(uri)
        if (!parsed) {
          throw new Error(`Invalid or forbidden link: ${uri}`)
        }
        return navigateMaxaLink(parsed, { source: 'extension' })
      },
      buildLink(target: MaxaLinkTarget | MaxaLinkPayload) {
        workspaceOnly()
        const normalized: MaxaLinkTarget =
          'payload' in target
            ? target
            : {
                workspace:
                  target.kind === 'schedule' ? { kind: 'global' } : currentMaxaWorkspaceScope(),
                payload: target,
              }
        return formatMaxaLink(normalized)
      },
    },
    vim: {
      enabled(): boolean {
        return useStore.getState().vimMode
      },
      onChange(cb: (enabled: boolean) => void) {
        let prev = useStore.getState().vimMode
        return useStore.subscribe((next) => {
          if (next.vimMode === prev) return
          prev = next.vimMode
          cb(prev)
        })
      },
      focusEditor() {
        const state = useStore.getState()
        state.setFocusedPanel('editor')
        requestAnimationFrame(() => {
          const cur = useStore.getState()
          const activeId = cur.activePaneId
          const escaped =
            typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
              ? CSS.escape(activeId)
              : activeId
          const activePane = document.querySelector<HTMLElement>(`[data-pane-id="${escaped}"]`)
          const projectCm = activePane?.querySelector<HTMLElement>(
            '[data-project-diff-tab] .cm-content, [data-code-editor-core] .cm-content',
          )
          if (projectCm) {
            projectCm.focus({ preventScroll: true })
            return
          }
          if (cur.editorViewRef && activePane?.contains(cur.editorViewRef.dom)) {
            focusEditorNormalMode()
            return
          }
          const anyPaneCm = activePane?.querySelector<HTMLElement>('.cm-content')
          if (anyPaneCm) {
            anyPaneCm.focus({ preventScroll: true })
            return
          }
          focusEditorNormalMode()
        })
      },
    },
    theme: {
      get mode() {
        return useStore.getState().themeMode
      },
    },
  }
}
async function activateRaw(extension: Extension): Promise<ExtensionActivationResult> {
  const key = extensionIdentity(extension)
  let activation = activations.get(key)
  if (!activation) {
    activation = (async () => {
      const previous = styleVersions.get(extensionIdentity(extension, false))
      if (previous?.version !== extension.version) {
        previous?.links.forEach((link) => link.remove())
        const links = (extension.styles ?? []).map((path) => {
          const link = document.createElement('link')
          link.rel = 'stylesheet'
          link.href = versionURL(path, extension.version!)
          document.head.appendChild(link)
          return link
        })
        styleVersions.set(extensionIdentity(extension, false), {
          version: extension.version!,
          links,
        })
      }
      const attempt = activationAttempts.get(key) ?? 0
      const module = await import(
        /* @vite-ignore */ versionURL(extension.module!, extension.version!) +
          (attempt ? `&retry=${attempt}` : '')
      )
      if (typeof module.activate !== 'function')
        throw new Error('Extension must export activate(api)')
      const result = await module.activate(makeExtensionAPI(extension))
      // Schema 1 returns a view map directly; also accept an explicit wrapper.
      const views = result?.views ?? result
      if (!views || typeof views !== 'object')
        throw new Error('Extension activate(api) did not return views')
      const homeCards =
        result && typeof result === 'object' && result.homeCards && typeof result.homeCards === 'object'
          ? (result.homeCards as Record<string, HomeCardRegistration>)
          : {}
      const settings =
        result && typeof result === 'object' && typeof result.settings === 'function'
          ? (result.settings as React.ComponentType<ExtensionSettingsComponentProps>)
          : undefined
      return { views, homeCards, settings }
    })()
    activations.set(key, activation)
    // A failed import/activation can be retried; a successful activation is never repeated.
    void activation.catch(() => {
      if (activations.get(key) === activation) {
        activations.delete(key)
        activationAttempts.set(key, (activationAttempts.get(key) ?? 0) + 1)
      }
    })
  }
  return activation
}

async function activate(extension: Extension): Promise<ExtensionViews> {
  return (await activateRaw(extension)).views
}

export async function activateExtensionHomeCard(
  extension: Extension,
  cardId: string,
): Promise<HomeCardRegistration | null> {
  const { homeCards } = await activateRaw(extension)
  return Object.hasOwn(homeCards, cardId) ? homeCards[cardId] : null
}

export async function activateExtensionSettings(
  extension: Extension,
): Promise<React.ComponentType<ExtensionSettingsComponentProps> | null> {
  const { settings } = await activateRaw(extension)
  return settings ?? null
}

export function resetExtensionActivationsForTest(): void {
  activations.clear()
  activationAttempts.clear()
}
function ExtensionError({
  error,
  retry,
}: {
  error: unknown
  retry: () => void
}): JSX.Element {
  return (
    <div role="alert" className="p-4 text-sm">
      <p>扩展加载失败</p>
      <details className="my-2">
        <summary>详情</summary>
        <pre className="whitespace-pre-wrap break-words text-xs">
          {error instanceof Error ? error.message : String(error)}
        </pre>
      </details>
      <button
        className="rounded border border-paper-300 px-3 py-1 hover:bg-paper-200"
        onClick={retry}
      >
        重试
      </button>
    </div>
  )
}
class ExtensionBoundary extends React.Component<
  { children: React.ReactNode; retry: () => void },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    return this.state.error ? (
      <ExtensionError error={this.state.error} retry={this.props.retry} />
    ) : (
      this.props.children
    )
  }
}
// Use the same registry precedence for routing and view props. A project
// and a singleton can have identical IDs in two visible panes.
function hashTabPath(ref: ExtensionTabRef, extensions: Extension[], globalExtensions: Extension[]) {
  const matches = (e: Extension) => e.name === ref.name && !e.error && e.views?.some(v => v.id === ref.view)
  const path = `ext:${ref.name}/${ref.view}`
  if (!ref.global && extensions.some(matches)) return path
  if (globalExtensions.some(matches)) return webWorkspace.scope === 'project'
    ? globalExtensionTabPath(ref.name, ref.view) : path
  return null
}

function currentHash() { return location.hash }

// Preserve each mounted tab view's active search string when another route
// (such as a sidebar extension) takes over the single global location.hash.
export function resetExtensionTabSearchCacheForTest(): void {
  resetTabUiStateForTest()
}

export function ExtensionTab({ path }: { path: string }): JSX.Element {
  const parsed = parseExtensionTab(path)!
  const tabInstance = useTabInstance()
  const hash = React.useSyncExternalStore(subscribeExtensionSearch, currentHash)
  const route = parseExtensionHash(hash)
  const { extensions, globalExtensions } = useExtensions.getState()
  const base = `ext:${parsed.global ? 'global:' : ''}${parsed.name}/${parsed.view}`
  const stateInstanceId = tabInstance?.instanceId ?? `ext-fallback::${base}`
  const namespace = `${parsed.global ? 'global:' : ''}${parsed.name}/${parsed.view}`
  const routeMatchesBase = !!route && hashTabPath(route, extensions, globalExtensions) === base
  const prevBaseRef = React.useRef(base)
  const prevPropSearchRef = React.useRef(parsed.search)
  const baseChanged = prevBaseRef.current !== base
  const propSearchChanged = !baseChanged && parsed.search !== prevPropSearchRef.current
  const shouldPersistSearch = routeMatchesBase || propSearchChanged
  let search: string
  if (routeMatchesBase) {
    search = route.search
  } else if (propSearchChanged) {
    search = parsed.search
  } else {
    search = getTabUiStateSlice<string | undefined>(stateInstanceId, 'ext:search', undefined, 'session')
      ?? parsed.search
  }
  prevBaseRef.current = base
  prevPropSearchRef.current = parsed.search
  React.useLayoutEffect(() => {
    if (!shouldPersistSearch) return
    setTabUiStateSlice(stateInstanceId, 'ext:search', search, 'session')
  }, [shouldPersistSearch, stateInstanceId, search])
  const query = React.useMemo(() => new URLSearchParams(search), [search])
  const replaceSearch = React.useCallback((next: string | URLSearchParams) => {
    const raw = next.toString().replace(/^\?/, '')
    const formatted = raw ? `?${raw}` : ''
    setTabUiStateSlice(stateInstanceId, 'ext:search', formatted, 'session')
    replaceExtensionHash(`#ext/${base.slice(4)}${formatted}`)
  }, [base, stateInstanceId])
  const tabState = React.useMemo(
    () => createScopedTabState(stateInstanceId, namespace),
    [stateInstanceId, namespace],
  )
  const extension = useExtensions(s => resolveExtensionTab(parsed, s.extensions, s.globalExtensions))
  const loaded = useExtensions((s) => s.loaded)
  const themeMode = useStore((s) => s.themeMode)
  const [attempt, setAttempt] = React.useState(0)
  const [View, setView] = React.useState<React.ComponentType<ExtensionViewProps> | null>(null)
  const [error, setError] = React.useState<unknown>(null)
  React.useEffect(() => {
    let current = true
    setView(null)
    setError(null)
    if (!loaded) return
    if (
      !extension ||
      extension.error ||
      !extension.views?.some((v) => v.id === parsed.view)
    ) {
      setError(new Error(extension?.error || 'Unknown extension or view'))
      return
    }
    void activate(extension)
      .then((views) => {
        if (!views[parsed.view]) throw new Error('Extension view not exported')
        if (current) setView(() => views[parsed.view])
      })
      .catch((err) => {
        if (current) setError(err)
      })
    return () => {
      current = false
    }
  }, [extension, loaded, parsed.view, attempt])
  const retry = async () => {
    try {
      const result = await discoverWebExtensions()
      useExtensions.setState({ ...result, loaded: true })
    } catch {
      /* Retry the current version when discovery is temporarily unavailable. */
    } finally {
      setAttempt((n) => n + 1)
    }
  }
  return (
    <div
      data-extension={parsed.name}
      data-theme-mode={themeMode}
      className="min-h-0 min-w-0 flex-1 overflow-auto"
      style={{ background: 'var(--ext-bg)', color: 'var(--ext-fg)' }}
    >
      <ExtensionBoundary key={`${extension?.version}:${attempt}`} retry={retry}>
        {error ? (
          <ExtensionError error={error} retry={retry} />
        ) : View ? (
          <View search={search} query={query} replaceSearch={replaceSearch} tabState={tabState} />
        ) : (
          <p className="p-4 text-sm text-ink-400">Loading…</p>
        )}
      </ExtensionBoundary>
    </div>
  )
}
export function ExtensionSidebarPanel({ panelId }: { panelId: string }): JSX.Element {
  const parsed = parseExtensionTab(panelId)
  const hash = React.useSyncExternalStore(subscribeExtensionSearch, currentHash)
  const route = parseExtensionHash(hash)
  const { extensions, globalExtensions } = useExtensions.getState()
  const base = parsed ? `ext:${parsed.global ? 'global:' : ''}${parsed.name}/${parsed.view}` : ''
  const search =
    parsed && route && hashTabPath(route, extensions, globalExtensions) === base
      ? route.search
      : (parsed?.search ?? '')
  const query = React.useMemo(() => new URLSearchParams(search), [search])
  const replaceSearch = React.useCallback(
    (next: string | URLSearchParams) => {
      if (!base) return
      const raw = next.toString().replace(/^\?/, '')
      replaceExtensionHash(`#ext/${base.slice(4)}${raw ? `?${raw}` : ''}`)
    },
    [base],
  )
  const sidebarTabState = React.useMemo(
    () => (base ? createScopedTabState(`sidebar::${base}`, base.slice(4)) : undefined),
    [base],
  )
  const extension = useExtensions((s) =>
    parsed ? resolveExtensionTab(parsed, s.extensions, s.globalExtensions) : undefined,
  )
  const loaded = useExtensions((s) => s.loaded)
  const themeMode = useStore((s) => s.themeMode)
  const [attempt, setAttempt] = React.useState(0)
  const [View, setView] = React.useState<React.ComponentType<ExtensionViewProps> | null>(null)
  const [error, setError] = React.useState<unknown>(null)

  React.useEffect(() => {
    let current = true
    setView(null)
    setError(null)
    if (!loaded || !parsed) return
    if (!extension || extension.error || !isSidebarExtensionView(extension, parsed.view)) {
      setError(new Error(extension?.error || 'Unknown sidebar extension view'))
      return
    }
    void activate(extension)
      .then((views) => {
        if (!views[parsed.view]) throw new Error('Extension view not exported')
        if (current) setView(() => views[parsed.view])
      })
      .catch((err) => {
        if (current) setError(err)
      })
    return () => {
      current = false
    }
  }, [extension, loaded, parsed?.name, parsed?.view, attempt])

  const retry = async () => {
    try {
      const result = await discoverWebExtensions()
      useExtensions.setState({ ...result, loaded: true })
    } catch {
      /* Retry the current version when discovery is temporarily unavailable. */
    } finally {
      setAttempt((n) => n + 1)
    }
  }

  return (
    <div
      data-extension={parsed?.name ?? ''}
      data-extension-slot="sidebar"
      data-theme-mode={themeMode}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      style={{ color: 'var(--ext-fg)' }}
    >
      <ExtensionBoundary key={`${extension?.version}:${attempt}`} retry={retry}>
        {error ? (
          <ExtensionError error={error} retry={retry} />
        ) : View ? (
          <View search={search} query={query} replaceSearch={replaceSearch} tabState={sidebarTabState} />
        ) : (
          <p className="p-4 text-sm text-ink-400">Loading…</p>
        )}
      </ExtensionBoundary>
    </div>
  )
}
export function openExtensionView(path: string, nextHash?: string): void {
  if (isWorkbenchExtensionTabPath(path)) {
    openWorkbenchExtensionTab(path)
    if (nextHash && typeof location !== 'undefined' && location.hash !== nextHash) {
      replaceExtensionHash(nextHash)
    }
    return
  }
  const state = useStore.getState()
  state.recordNoteJump?.(path, nextHash)
  if (nextHash && typeof location !== 'undefined' && location.hash !== nextHash) {
    replaceExtensionHash(nextHash)
  }
  const existingLeaf = findExistingTabLeaf(state.paneLayout, path, state.activePaneId)
  void state
    .openNoteInPane(existingLeaf?.id ?? state.activePaneId, path)
    .then(() => focusEditorNormalMode())
}

registerMaxaExtensionHostBridge({
  isLoaded: () => useExtensions.getState().loaded,
  resolve: (name, view, preferGlobal) => {
    const { extensions, globalExtensions } = useExtensions.getState()
    const matches = (e: Extension) =>
      e.name === name && !e.error && e.views?.some((v) => v.id === view)
    const localExt = !preferGlobal ? extensions.find(matches) : undefined
    const globalExt = globalExtensions.find(matches)
    const chosen = localExt ?? globalExt
    if (!chosen) return null
    const isGlobalTarget = !localExt && !!globalExt && webWorkspace.scope === 'project'
    const viewMeta = chosen.views?.find((v) => v.id === view)
    const slot: ExtensionViewSlot =
      chosen.scope === 'singleton' ? 'tab' : (viewMeta?.slot ?? 'tab')
    return { found: true, isGlobalTarget, slot }
  },
  openView: (path, hash) => openExtensionView(path, hash),
})
export function extensionIconURL(extension: Extension, view: string): string {
  const path = webWorkspace.mode === 'multi-project'
    ? `${extensionAPIBase(extension)}/ext/${encodeURIComponent(extension.name)}/web/icons/${encodeURIComponent(view)}.svg`
    : `/api/ext/${encodeURIComponent(extension.name)}/web/icons/${encodeURIComponent(view)}.svg`
  return versionURL(path, extension.version || '')
}
export function ExtensionRuntime(): JSX.Element | null {
  const vault = useStore((s) => s.vault)
  const restored = useStore((s) => s.workspaceRestored)
  const transitioning = useStore((s) => s.workspaceTransitioning)
  const extensions = useExtensions((s) => s.extensions)
  const globalExtensions = useExtensions((s) => s.globalExtensions)
  const loaded = useExtensions((s) => s.loaded)
  const notice = useExtensions((s) => s.notice)
  // The initial hash is a launch request, not a second persisted selection.
  // Watch committed navigation only, never the initial workspace hydration.
  React.useLayoutEffect(() => {
    if (window.zen.getAppInfo().runtime !== 'web' || !restored || transitioning) return
    return useStore.subscribe((next, previous) => {
      if (!next.workspaceRestored || next.workspaceTransitioning || next.selectedPath === previous.selectedPath) return
      const rawHash = location.hash
      const route = parseExtensionHash(rawHash)
      if (route) {
        const registry = useExtensions.getState()
        const target = hashTabPath(route, registry.extensions, registry.globalExtensions)
          ?? `ext:${route.global ? 'global:' : ''}${route.name}/${route.view}`
        const targetParsed = parseExtensionTab(target)
        const targetExt = targetParsed && resolveExtensionTab(targetParsed, registry.extensions, registry.globalExtensions)
        if (targetParsed && !targetParsed.global && isSidebarExtensionView(targetExt ?? undefined, targetParsed.view)) {
          return
        }
        if (target !== extensionTabBasePath(next.selectedPath)) replaceExtensionHash('')
        return
      }
      if (!isInternalHashRoute(rawHash)) return
      const parsedHash = parseMaxaLink(rawHash)
      if (!parsedHash) {
        replaceExtensionHash('')
        return
      }
      const { payload } = parsedHash
      if (payload.kind === 'git_commit') return
      const sel = next.selectedPath
      const stillMatches =
        (payload.kind === 'approvals' && sel === APPROVALS_TAB_PATH) ||
        (payload.kind === 'schedule' && sel === SCHEDULE_TAB_PATH) ||
        (payload.kind === 'chat' && chatKey(sel) === payload.sessionKey) ||
        (payload.kind === 'file' && parseProjectTab(sel)?.path === payload.path) ||
        (payload.kind === 'git_diff' && parseProjectDiffTab(sel)?.path === payload.path)
      if (!stillMatches) replaceExtensionHash('')
    })
  }, [restored, transitioning])
  // Fall back to knowledge panel if an active sidebar extension disappears or is prohibited.
  React.useEffect(() => {
    if (!loaded) return
    const currentPanel = useStore.getState().sidebarPanel
    if (!currentPanel.startsWith('ext:')) return
    const parsed = parseExtensionTab(currentPanel)
    const ext = parsed ? resolveExtensionTab(parsed, extensions, globalExtensions) : undefined
    if (!parsed || parsed.global || !isSidebarExtensionView(ext, parsed.view)) {
      useStore.setState({ sidebarPanel: 'knowledge' })
    }
  }, [loaded, extensions, globalExtensions])
  React.useEffect(() => {
    if (window.zen.getAppInfo().runtime !== 'web' || (!vault && !(webWorkspace.mode === 'multi-project' && webWorkspace.scope === 'global'))) return
    let current = true
    useExtensions.setState({
      loaded: false,
      extensions: [],
      globalExtensions: [],
      notice: '',



    })
    void discoverWebExtensions()
      .then((result) => {
        if (current) useExtensions.setState({ ...result, loaded: true })
      })
      .catch((error) => {
        if (current)
          useExtensions.setState({ loaded: true, notice: String(error) })
      })
    return () => {
      current = false
    }
  }, [vault?.root])
  React.useEffect(() => {
    if (
      window.zen.getAppInfo().runtime !== 'web' ||
      !loaded ||
      !restored ||
      transitioning
    )
      return
    let waitingSupervisor = false
    const openHash = () => {
      const rawHash = location.hash
      if (!rawHash || !isInternalHashRoute(rawHash)) {
        waitingSupervisor = false
        return
      }
      const target = parseMaxaLink(rawHash)
      if (!target) {
        waitingSupervisor = false
        useExtensions.setState({ notice: rawHash.startsWith('#ext/') ? '未知扩展或视图' : '无效或受限的链接' })
        return
      }
      const res = navigateMaxaLink(target, { source: 'hash' })
      waitingSupervisor = !res.ok && res.reason === 'pending_supervisor'
      if (!res.ok && res.reason === 'extension_unavailable') {
        useExtensions.setState({ notice: '未知扩展或视图' })
      }
    }
    const stopSup = subscribeSupervisor(() => {
      if (waitingSupervisor) openHash()
    })
    const showApprovals = () => openApprovals('', webWorkspace.scope === 'global')
    openHash()
    window.addEventListener('hashchange', openHash)
    window.addEventListener('zennotes:open-approvals', showApprovals)
    return () => {
      stopSup()
      window.removeEventListener('hashchange', openHash)
      window.removeEventListener('zennotes:open-approvals', showApprovals)
    }
  }, [loaded, restored, transitioning, extensions, globalExtensions])
  return notice ? (
    <div
      role="status"
      className="fixed bottom-4 right-4 z-toast max-w-sm rounded-lg border border-paper-300 bg-paper-50 p-3 text-sm shadow-panel"
    >
      {notice}
      <button
        type="button"
        className="ml-3 p-2"
        aria-label="Dismiss notice"
        onClick={() => useExtensions.setState({ notice: '' })}
      >
        ×
      </button>
    </div>
  ) : null
}
