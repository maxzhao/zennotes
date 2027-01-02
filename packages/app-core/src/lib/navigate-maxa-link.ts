import type { SupervisorOverview, SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import {
  formatMaxaLink,
  isForbiddenVaultLinkPath,
  maxaLinkToHash,
  parseLineRangeFragment,
  parseMaxaLink,
  type MaxaLinkPayload,
  type MaxaLinkTarget,
  type MaxaWorkspaceScope,
} from '@shared/maxa-links'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { chatTabPath } from '@shared/web-chat'
import { isForbiddenGitPath, isForbiddenProjectPath, projectDiffTab, projectTab } from '@shared/workbench'
import { assetTabPath } from './asset-tabs'
import { writeClipboardText } from './clipboard-text'
import { globalExtensionTabPath, isWorkbenchExtensionTabPath, replaceExtensionHash } from './extension-path'
import { closeKnowledgeDrawer } from './knowledge-panel'
import { allLeaves } from './pane-layout'
import { findExistingTabLeaf } from './workspace-tabs'
import { useProjectTerminal } from './project-terminal-state'
import { useToastStore } from './toast'
import { listHostProjects, navigateWorkspace, webWorkspace } from './web-workspace'
import { openWikilinkTarget } from './wikilink-navigation'
import { resolveWikilinkPath } from './wikilinks'
import { resolveInternalNoteHref } from './internal-links'
import { useStore } from '../store'
import { existingChannel, loadChatDraft, seedChatDraft } from '../components/sessions/channel'
import { moveMain, moveSide, showSide, useChatLayout } from '../components/sessions/layout'
import {
  focus,
  openApprovals,
  openChatSessionAt,
  resolveOpenChatKey,
  resolveTree,
  setScheduleJumpTarget,
  stashPendingMaxaLinkJump,
  useTreeSelection,
} from '../components/sessions/navigation'
import { currentSupervisor, markDailyReportReadIfNeeded } from '../components/supervisor/feed'

export type MaxaLinkSource = 'markdown' | 'chat' | 'notice' | 'hash' | 'extension' | 'pending'

export interface NavigateMaxaLinkOptions {
  source?: MaxaLinkSource
  chatSessionKey?: string
  newTab?: boolean
  dedupKey?: string
  markReportRead?: boolean
  hostBase?: string
  projectId?: string | null
  data?: SupervisorOverview
  currentProject?: SupervisorProject
  onBeforeNavigate?: () => void
}

export interface NavigateMaxaLinkResult {
  ok: boolean
  reason?:
    | 'invalid'
    | 'cross_workspace'
    | 'missing_note'
    | 'missing_project_context'
    | 'extension_unavailable'
    | 'project_unreachable'
    | 'pending_extensions'
    | 'pending_supervisor'
}

export interface MaxaExtensionHostBridge {
  isLoaded(): boolean
  resolve(
    name: string,
    view: string,
    preferGlobal: boolean,
  ): { found: boolean; isGlobalTarget: boolean; slot: 'tab' | 'sidebar' | 'workbench' } | null
  openView(path: string, hash?: string): void
}

// Use `var` so circular imports (e.g. RichContent -> ExtensionHost -> navigate-maxa-link)
// can register the bridge during module evaluation without hitting a TDZ error.
var extensionHostBridge: MaxaExtensionHostBridge | null | undefined

export function registerMaxaExtensionHostBridge(bridge: MaxaExtensionHostBridge): void {
  extensionHostBridge = bridge
}

export function isMaxaExtensionHostLoaded(): boolean {
  return extensionHostBridge?.isLoaded() ?? false
}

export function currentProjectSlugFromUrl(): string | null {
  if (webWorkspace.scope !== 'project') return null
  const prefix = `${webWorkspace.deploymentBase}/p/`
  const base = webWorkspace.workspaceBase
  if (base.startsWith(prefix)) {
    const rest = base.slice(prefix.length).replace(/\/+$/, '')
    if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rest)) return rest
  }
  const fleet = currentSupervisor().overview?.fleet[0]
  if (fleet?.zennotes_slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(fleet.zennotes_slug)) {
    return fleet.zennotes_slug
  }
  return null
}

/** Resolve the current workspace scope with an explicit project slug when known. */
export function currentMaxaWorkspaceScope(project?: SupervisorProject): MaxaWorkspaceScope {
  if (webWorkspace.mode === 'legacy') return { kind: 'current' }
  if (webWorkspace.scope === 'global') return { kind: 'global' }
  const slug = project?.zennotes_slug || currentProjectSlugFromUrl()
  if (slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return { kind: 'project', slug }
  return { kind: 'current' }
}

export function buildCurrentMaxaLink(
  payload: MaxaLinkPayload,
  project?: SupervisorProject,
): string {
  const workspace = payload.kind === 'schedule' ? { kind: 'global' as const } : currentMaxaWorkspaceScope(project)
  return formatMaxaLink({ workspace, payload })
}

export function copyMaxaLink(
  target: MaxaLinkTarget | MaxaLinkPayload,
  label?: string,
): boolean {
  let uri: string
  try {
    const normalized: MaxaLinkTarget =
      'payload' in target ? target : { workspace: currentMaxaWorkspaceScope(), payload: target }
    uri = formatMaxaLink(normalized)
  } catch {
    useToastStore.getState().addToast('无法生成有效的 Maxa 深链', 'error')
    return false
  }
  const ok = writeClipboardText(uri)
  useToastStore
    .getState()
    .addToast(ok ? `已复制${label ? ` ${label}` : ''}深链` : '复制深链失败', ok ? 'success' : 'error')
  return ok
}

export interface MaxaLinkBadgeMeta {
  kind: string
  badge: string
  label: string
}

export function describeMaxaLink(target: MaxaLinkTarget): MaxaLinkBadgeMeta {
  const { workspace, payload } = target
  const wsPrefix = workspace.kind === 'project' ? `${workspace.slug} · ` : workspace.kind === 'global' ? '全局 · ' : ''
  switch (payload.kind) {
    case 'workspace':
      return {
        kind: 'workspace',
        badge: '工作区',
        label: workspace.kind === 'global' ? '全局工作区' : workspace.kind === 'project' ? workspace.slug : '当前工作区',
      }
    case 'note': {
      const base = payload.path.split('/').pop() || payload.path
      return {
        kind: 'note',
        badge: '笔记',
        label: `${wsPrefix}${base}${payload.anchor ? `#${payload.anchor}` : ''}`,
      }
    }
    case 'file': {
      const base = payload.path.split('/').pop() || payload.path
      const line = payload.startLine
        ? payload.endLine && payload.endLine > payload.startLine
          ? `#L${payload.startLine}-L${payload.endLine}`
          : `#L${payload.startLine}`
        : ''
      return { kind: 'file', badge: '代码', label: `${wsPrefix}${base}${line}` }
    }
    case 'git_commit':
      return {
        kind: 'git_commit',
        badge: '提交',
        label: `${wsPrefix}${payload.plane === 'vault' ? '知识库 · ' : ''}${payload.sha.slice(0, 8)}`,
      }
    case 'git_diff': {
      const base = payload.path.split('/').pop() || payload.path
      return {
        kind: 'git_diff',
        badge: 'Diff',
        label: `${wsPrefix}${base}${payload.ref ? ` @ ${payload.ref.slice(0, 8)}` : ''}`,
      }
    }
    case 'chat':
      return {
        kind: 'chat',
        badge: '会话',
        label: `${wsPrefix}${payload.sessionKey}${payload.msg ? ` · ${payload.msg}` : ''}`,
      }
    case 'approvals': {
      const tabLabel =
        payload.tab === 'unread' ? '未读通知' : payload.tab === 'all_notifications' ? '全部通知' : '审批'
      return {
        kind: 'approvals',
        badge: '审批',
        label: `${wsPrefix}${tabLabel}${payload.id ? ` · ${payload.id}` : ''}`,
      }
    }
    case 'schedule':
      return {
        kind: 'schedule',
        badge: '日程',
        label: payload.date || payload.booking || '全局日程',
      }
    case 'ext': {
      const params = new URLSearchParams(payload.search.replace(/^\?/, ''))
      if (payload.name === 'zenbundle' && payload.view === 'apps') {
        const app = params.get('app') ?? params.get('pkg') ?? ''
        const short = app.split('/').filter(Boolean).pop() || app || '小应用'
        return { kind: 'app', badge: '小应用', label: `${wsPrefix}${short}` }
      }
      if (payload.name === 'pipeline-admin' && payload.view === 'workbench') {
        const slug = params.get('slug') || '流水线'
        const phase = params.get('phase')
        return { kind: 'pipeline', badge: '流水线', label: `${wsPrefix}${slug}${phase ? ` · ${phase}` : ''}` }
      }
      if (payload.name === 'task-admin' && payload.view === 'board') {
        const task = params.get('task') || params.get('tag') || '看板'
        return { kind: 'task', badge: '任务', label: `${wsPrefix}${task}` }
      }
      if (payload.name === 'supervisor-admin' && payload.view === 'cron') {
        const job = params.get('job') ?? params.get('job_id') ?? '定时任务'
        const run = params.get('run')
        return { kind: 'cron', badge: '定时任务', label: `${wsPrefix}${job}${run ? ` · ${run}` : ''}` }
      }
      const item = params.get('item') || params.get('commit') || params.get('q')
      return {
        kind: 'ext',
        badge: payload.name,
        label: `${wsPrefix}${payload.view}${item ? ` · ${item}` : ''}`,
      }
    }
  }
}

function activeProjectContext(opts: NavigateMaxaLinkOptions): {
  projectId: string | null
  checkout: string | null
  project?: SupervisorProject
} {
  const sup = currentSupervisor()
  const project =
    opts.currentProject ??
    (!sup.global ? sup.overview?.fleet[0] : undefined) ??
    (opts.projectId ? opts.data?.fleet.find((p) => p.project_id === opts.projectId) : undefined) ??
    undefined
  const projectId =
    project?.project_id ?? opts.projectId ?? webWorkspace.projectId ?? null
  const tree = resolveTree(project, useTreeSelection.getState())
  return { projectId, checkout: tree?.path ?? null, project }
}

function openSplitFromChat(chatSessionKey: string, tabPath: string, nextHash?: string): void {
  const state = useStore.getState()
  state.recordNoteJump?.(tabPath, nextHash)
  if (nextHash && typeof location !== 'undefined' && location.hash !== nextHash) {
    replaceExtensionHash(nextHash)
  }
  const existing = findExistingTabLeaf(state.paneLayout, tabPath, state.activePaneId)
  if (existing) {
    void state.openNoteInPane(existing.id, tabPath)
    return
  }
  const panes = allLeaves(state.paneLayout)
  const chatPane = panes.find((p) => p.tabs.includes(chatTabPath(chatSessionKey)))
  void state.splitPaneWithTab({
    targetPaneId: chatPane?.id ?? state.activePaneId,
    edge: 'right',
    path: tabPath,
  })
}

function notifyProjectUnreachable(slug: string): void {
  useToastStore.getState().addToast(
    `目标项目 ${slug} 未注册或无权限访问`,
    'info',
    {
      label: '打开项目列表',
      onClick: () => useStore.setState({ projectDirectoryOpen: true }),
    },
    8000,
  )
}

function destinationWithNewTabAnchor(baseUrl: string, target: MaxaLinkTarget): string {
  if (target.payload.kind === 'workspace') return baseUrl
  if (target.payload.kind === 'note') {
    const url = new URL(baseUrl, location.origin)
    url.searchParams.set('open', target.payload.path)
    if (target.payload.anchor) url.hash = encodeURIComponent(target.payload.anchor)
    return url.href
  }
  const hash = maxaLinkToHash(target)
  return hash ? `${baseUrl}${hash}` : baseUrl
}

function performCrossWorkspaceNavigation(
  destination: string,
  target: MaxaLinkTarget,
  opts: NavigateMaxaLinkOptions,
): NavigateMaxaLinkResult {
  if (opts.newTab !== false) {
    const fullUrl = destinationWithNewTabAnchor(destination, target)
    opts.onBeforeNavigate?.()
    void navigateWorkspace(fullUrl, { newTab: true }).catch((err) => {
      const blocked =
        err instanceof Error &&
        (err.name === 'PopupBlockedError' || err.message === 'POPUP_BLOCKED')
      if (blocked) {
        useToastStore.getState().addToast(
          '浏览器拦截了新标签页打开，请允许弹窗或选择在当前页打开',
          'info',
          {
            label: '当前页打开',
            onClick: () => {
              void navigateWorkspace(fullUrl, { newTab: false }).catch((fallbackErr) => {
                useToastStore.getState().addToast(
                  `打开目标工作区失败：${fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)}`,
                  'error',
                )
              })
            },
          },
          10000,
        )
        return
      }
      useToastStore.getState().addToast(
        `打开目标工作区失败：${err instanceof Error ? err.message : String(err)}`,
        'error',
      )
    })
    return { ok: true, reason: 'cross_workspace' }
  }
  const currentTarget: MaxaLinkTarget = {
    workspace: target.payload.kind === 'schedule' ? { kind: 'global' } : { kind: 'current' },
    payload: target.payload,
  }
  if (currentTarget.payload.kind !== 'workspace') {
    stashPendingMaxaLinkJump(destination, currentTarget, { dedupKey: opts.dedupKey })
  }
  opts.onBeforeNavigate?.()
  void navigateWorkspace(destination)
  return { ok: true, reason: 'cross_workspace' }
}

function shouldNavigateCrossWorkspace(
  target: MaxaLinkTarget,
  opts: NavigateMaxaLinkOptions,
): { cross: boolean; destination: string; slug?: string } {
  const { workspace } = target
  if (workspace.kind === 'current') return { cross: false, destination: '' }
  if (workspace.kind === 'global') {
    if (webWorkspace.mode === 'legacy' || webWorkspace.scope === 'global') {
      return { cross: false, destination: '' }
    }
    return { cross: true, destination: webWorkspace.globalURL }
  }
  // Project workspace target
  if (webWorkspace.mode === 'legacy') {
    return { cross: true, destination: '', slug: workspace.slug }
  }
  const currentSlug = opts.currentProject?.zennotes_slug || currentProjectSlugFromUrl()
  if (webWorkspace.scope === 'project' && currentSlug === workspace.slug) {
    return { cross: false, destination: '' }
  }
  return {
    cross: true,
    destination: `${webWorkspace.deploymentBase}/p/${encodeURIComponent(workspace.slug)}/`,
    slug: workspace.slug,
  }
}

function applyChatDraft(sessionKey: string, draft: string): void {
  const prompt = draft.trim()
  if (!prompt) return
  const channel = existingChannel(sessionKey)
  const existing = channel ? channel.draft : loadChatDraft(sessionKey)
  const next = !existing.trim()
    ? prompt
    : existing.includes(prompt)
      ? existing
      : `${existing.trimEnd()}\n\n${prompt}`
  if (channel) channel.replaceDraft(next)
  else seedChatDraft(sessionKey, next)
}

function dispatchExtensionTarget(
  payload: Extract<MaxaLinkPayload, { kind: 'ext' }>,
  opts: NavigateMaxaLinkOptions,
): NavigateMaxaLinkResult {
  if (!extensionHostBridge) {
    if (opts.source === 'pending' || opts.source === 'hash') {
      return { ok: false, reason: 'pending_extensions' }
    }
    void import('../components/ExtensionHost').then(() => {
      if (extensionHostBridge?.isLoaded()) {
        dispatchExtensionTarget(payload, opts)
      } else {
        useToastStore.getState().addToast(`扩展 ${payload.name} 在当前工作区未启用或不可用`, 'info')
      }
    })
    return { ok: true }
  }
  if (!extensionHostBridge.isLoaded()) {
    return { ok: false, reason: 'pending_extensions' }
  }
  const resolved = extensionHostBridge.resolve(payload.name, payload.view, payload.global)
  if (!resolved || !resolved.found) {
    useToastStore.getState().addToast(`扩展 ${payload.name} 在当前工作区未启用或不可用`, 'info')
    return { ok: false, reason: 'extension_unavailable' }
  }
  const baseTab = resolved.isGlobalTarget
    ? globalExtensionTabPath(payload.name, payload.view)
    : `ext:${payload.name}/${payload.view}`
  const search = payload.search ? `?${payload.search.replace(/^\?/, '')}` : ''
  const fullTab = `${baseTab}${search}`
  const hash = `#ext/${resolved.isGlobalTarget ? 'global:' : ''}${payload.name}/${payload.view}${search}`
  opts.onBeforeNavigate?.()
  if (resolved.slot === 'sidebar') {
    useProjectTerminal.getState().setOpen(false)
    useStore.setState({
      sidebarPanel: `ext:${payload.name}/${payload.view}`,
      sidebarOpen: true,
      projectDirectoryOpen: false,
      settingsOpen: false,
    })
    if (location.hash !== hash) replaceExtensionHash(hash)
    return { ok: true }
  }
  // Regular tab views keep a query-free tab key and read search reactively from location.hash;
  // workbench views carry ?search so replaceExtensionTabInLeaf updates them in place.
  const tabPath = resolved.slot === 'workbench' || isWorkbenchExtensionTabPath(baseTab) ? fullTab : baseTab
  if (opts.source === 'chat' && opts.chatSessionKey && resolved.slot !== 'workbench') {
    openSplitFromChat(opts.chatSessionKey, tabPath, hash)
  } else {
    extensionHostBridge.openView(tabPath, hash)
  }
  return { ok: true }
}

/**
 * Pure-navigation dispatcher for `maxa://` URIs and isomorphic internal `#hash` routes.
 * Never executes side-effectful actions (auto-send, auto-approve, terminal commands),
 * and never falls through to "create new note".
 */
export function navigateMaxaLink(
  input: MaxaLinkTarget | string,
  opts: NavigateMaxaLinkOptions = {},
): NavigateMaxaLinkResult {
  const toast = useToastStore.getState().addToast
  const target = typeof input === 'string' ? parseMaxaLink(input) : input
  if (!target) {
    toast('无法识别或不允许访问的 Maxa 链接', 'error')
    return { ok: false, reason: 'invalid' }
  }

  // Schedule always lives in global workspace.
  const normalizedTarget: MaxaLinkTarget =
    target.payload.kind === 'schedule'
      ? { workspace: { kind: 'global' }, payload: target.payload }
      : target

  const xws = shouldNavigateCrossWorkspace(normalizedTarget, opts)
  if (xws.cross) {
    if (!xws.destination) {
      toast('当前单项目模式不支持跨项目跳转', 'info')
      return { ok: false, reason: 'project_unreachable' }
    }
    if (xws.slug) {
      const knownFleet = opts.data?.fleet ?? currentSupervisor().overview?.fleet ?? []
      const knownProject = knownFleet.find((p) => p.zennotes_slug === xws.slug)
      if (knownProject || opts.source === 'notice') {
        return performCrossWorkspaceNavigation(xws.destination, normalizedTarget, opts)
      }
      // Verify slug registration asynchronously before triggering full page navigation.
      void listHostProjects()
        .then((dir) => {
          const exists = dir.projects.some((p) => p.slug === xws.slug && p.enabled && p.available)
          if (!exists) {
            notifyProjectUnreachable(xws.slug!)
            return
          }
          performCrossWorkspaceNavigation(xws.destination, normalizedTarget, opts)
        })
        .catch(() => {
          notifyProjectUnreachable(xws.slug!)
        })
      return { ok: true, reason: 'cross_workspace' }
    }
    return performCrossWorkspaceNavigation(xws.destination, normalizedTarget, opts)
  }

  const { payload } = normalizedTarget
  const state = useStore.getState()

  switch (payload.kind) {
    case 'workspace':
      opts.onBeforeNavigate?.()
      useStore.setState({ projectDirectoryOpen: false })
      return { ok: true }

    case 'note': {
      if (isForbiddenVaultLinkPath(payload.path)) {
        toast('该知识库路径受限，不允许访问', 'error')
        return { ok: false, reason: 'invalid' }
      }
      const cleanPath = payload.path.replace(/^\/+/, '').replace(/^\.maxa\//, '')
      const exactNote = state.notes.find((n) => n.path === cleanPath)?.path
      const resolvedNote =
        exactNote ??
        resolveInternalNoteHref(state.selectedPath, cleanPath, state.notes)?.path ??
        resolveWikilinkPath(state.notes, cleanPath, state.selectedPath) ??
        null
      const openResolvedNote = (notePath: string) => {
        opts.onBeforeNavigate?.()
        if (opts.markReportRead || opts.dedupKey) {
          markDailyReportReadIfNeeded(notePath, opts.hostBase, opts.dedupKey)
        }
        if (opts.source === 'chat' && opts.chatSessionKey) {
          openSplitFromChat(opts.chatSessionKey, notePath)
          if (payload.anchor) void openWikilinkTarget(notePath, `#${payload.anchor}`)
        } else if (payload.anchor) {
          void openWikilinkTarget(notePath, `#${payload.anchor}`)
        } else {
          focus(notePath)
        }
      }
      if (resolvedNote) {
        openResolvedNote(resolvedNote)
        return { ok: true }
      }
      if (state.assetFiles?.some((a) => a.path === cleanPath)) {
        opts.onBeforeNavigate?.()
        const tab = assetTabPath(cleanPath)
        if (opts.source === 'chat' && opts.chatSessionKey) openSplitFromChat(opts.chatSessionKey, tab)
        else focus(tab)
        return { ok: true }
      }
      if (opts.source === 'notice' || opts.source === 'pending') {
        openResolvedNote(cleanPath)
        return { ok: true }
      }
      toast(`未找到知识库笔记：${cleanPath}`, 'info')
      return { ok: false, reason: 'missing_note' }
    }

    case 'file': {
      if (isForbiddenProjectPath(payload.path)) {
        toast('该代码路径受限，不允许访问', 'error')
        return { ok: false, reason: 'invalid' }
      }
      const ctx = activeProjectContext(opts)
      if (!ctx.projectId || ctx.projectId === '__global__' || !ctx.checkout) {
        const sup = currentSupervisor()
        if (opts.source === 'hash' && !sup.global && !sup.overview) {
          return { ok: false, reason: 'pending_supervisor' }
        }
        toast(`请在项目工作区内打开代码文件：${payload.path}`, 'info')
        return { ok: false, reason: 'missing_project_context' }
      }
      const tabPath = projectTab({
        project_id: ctx.projectId,
        checkout: ctx.checkout,
        path: payload.path,
        line: payload.startLine,
        ...(payload.endLine && payload.startLine && payload.endLine > payload.startLine
          ? { endLine: payload.endLine }
          : {}),
      })
      opts.onBeforeNavigate?.()
      if (opts.source === 'chat' && opts.chatSessionKey) openSplitFromChat(opts.chatSessionKey, tabPath)
      else focus(tabPath)
      if (payload.reveal) {
        void dispatchExtensionTarget(
          {
            kind: 'ext',
            global: false,
            name: 'project-admin',
            view: 'files',
            search: `?reveal=${encodeURIComponent(payload.path)}`,
          },
          { ...opts, onBeforeNavigate: undefined },
        )
      }
      return { ok: true }
    }

    case 'git_commit':
      return dispatchExtensionTarget(
        {
          kind: 'ext',
          global: false,
          name: 'project-admin',
          view: 'git',
          search: `?commit=${encodeURIComponent(payload.sha)}${payload.plane === 'vault' ? '&plane=vault' : ''}`,
        },
        opts,
      )

    case 'git_diff': {
      if (isForbiddenGitPath(payload.plane, payload.path)) {
        toast('该 Git 路径受限，不允许访问', 'error')
        return { ok: false, reason: 'invalid' }
      }
      const ctx = activeProjectContext(opts)
      const isGlobalVault = webWorkspace.scope === 'global' || ctx.projectId === '__global__'
      if (payload.plane === 'code' && (isGlobalVault || !ctx.projectId || !ctx.checkout)) {
        const sup = currentSupervisor()
        if (opts.source === 'hash' && !isGlobalVault && !sup.global && !sup.overview) {
          return { ok: false, reason: 'pending_supervisor' }
        }
        toast(`请在项目工作区内查看代码 Diff：${payload.path}`, 'info')
        return { ok: false, reason: 'missing_project_context' }
      }
      const projectId = ctx.projectId ?? (isGlobalVault ? '__global__' : null)
      if (!projectId) {
        toast('当前没有可用的项目上下文', 'info')
        return { ok: false, reason: 'missing_project_context' }
      }
      const targetRef =
        payload.plane === 'vault'
          ? projectId === '__global__'
            ? 'global-vault'
            : 'maxa-vault'
          : ctx.checkout!
      const tabPath = projectDiffTab({
        plane: payload.plane,
        project_id: projectId,
        target: targetRef,
        path: payload.path,
        scope: payload.scope,
        ...(payload.ref ? { ref: payload.ref } : {}),
      })
      opts.onBeforeNavigate?.()
      if (opts.source === 'chat' && opts.chatSessionKey) openSplitFromChat(opts.chatSessionKey, tabPath)
      else focus(tabPath)
      return { ok: true }
    }

    case 'chat': {
      opts.onBeforeNavigate?.()
      const targetKey = resolveOpenChatKey(payload.sessionKey)
      if (payload.pane === 'side') {
        const path = chatTabPath(targetKey)
        const inMain = allLeaves(useStore.getState().paneLayout).some((l) => l.tabs.includes(path))
        if (useChatLayout.getState().sides[targetKey] === 'dock' && !inMain) {
          showSide(targetKey)
        } else {
          void moveSide(targetKey, 'dock')
        }
      } else if (payload.pane === 'tab' && useChatLayout.getState().sides[targetKey]) {
        void moveMain(targetKey)
      }
      openChatSessionAt(targetKey, {
        messageId: payload.msg,
        requestId: payload.req,
      })
      if (payload.draft) applyChatDraft(targetKey, payload.draft)
      closeKnowledgeDrawer()
      return { ok: true }
    }

    case 'approvals':
      opts.onBeforeNavigate?.()
      openApprovals(payload.id ?? '', webWorkspace.scope === 'global', payload.tab)
      return { ok: true }

    case 'schedule':
      opts.onBeforeNavigate?.()
      setScheduleJumpTarget({
        date: payload.date,
        booking: payload.booking,
        create: payload.create,
        project: payload.project,
      })
      focus(SCHEDULE_TAB_PATH)
      return { ok: true }

    case 'ext':
      return dispatchExtensionTarget(payload, opts)
  }
}

interface RelativeLinkInspection {
  path: string
  forbidden: boolean
  isNonMarkdownFile: boolean
  startLine?: number
  endLine?: number
}

function inspectRelativeLink(rawHref: string): RelativeLinkInspection | null {
  const trimmed = rawHref.trim()
  if (!trimmed) return null
  if (
    trimmed.startsWith('#') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('~') ||
    trimmed.startsWith('/') ||
    /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed) ||
    /^[a-zA-Z]:[\\/]/.test(trimmed)
  ) {
    return null
  }
  const hashIdx = trimmed.indexOf('#')
  const beforeHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed
  const fragment = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : ''
  const queryIdx = beforeHash.indexOf('?')
  const rawPath = queryIdx >= 0 ? beforeHash.slice(0, queryIdx) : beforeHash
  let decoded = rawPath
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    return { path: rawPath, forbidden: true, isNonMarkdownFile: false }
  }
  const relPath = decoded.replace(/^\.\//, '')
  if (!relPath) return null
  const forbidden = relPath.startsWith('/') || isForbiddenProjectPath(relPath)
  const base = relPath.split('/').pop() || ''
  const dot = base.lastIndexOf('.')
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
  const isNonMarkdownFile = !!ext && ext !== 'md' && ext !== 'markdown'
  if (!forbidden && !isNonMarkdownFile) return null
  const lines = parseLineRangeFragment(fragment)
  return { path: relPath, forbidden, isNonMarkdownFile, ...lines }
}

/**
 * Determine if a scheme-less Markdown relative href is an allowed project code file
 * (non-`.md`, has an extension, and outside forbidden directories).
 * `.md` and extensionless links stay on the missing-note creation path.
 */
export function isProjectCodeLinkCandidate(rawHref: string): { path: string; startLine?: number; endLine?: number } | null {
  const info = inspectRelativeLink(rawHref)
  if (!info || info.forbidden || !info.isNonMarkdownFile) return null
  return {
    path: info.path,
    ...(info.startLine !== undefined ? { startLine: info.startLine, endLine: info.endLine } : {}),
  }
}

/**
 * Guard against falling through to "create new note" for forbidden relative paths
 * (`.git/**`, `.maxa/**`, `../...`) or unopenable non-Markdown file links.
 * When `onlyForbidden` is true (wikilinks), only forbidden paths are blocked so
 * dated wikilinks such as `[[2025.12.31]]` continue creating notes.
 */
export function shouldBlockNonNoteLink(
  rawHref: string,
  onlyForbidden = false,
): { path: string; forbidden: boolean } | null {
  const info = inspectRelativeLink(rawHref)
  if (!info) return null
  if (info.forbidden) return { path: info.path, forbidden: true }
  if (!onlyForbidden && info.isNonMarkdownFile) return { path: info.path, forbidden: false }
  return null
}

/** Attempt to open a scheme-less project code file link in a project workspace. */
export function tryOpenProjectCodeLink(rawHref: string, source: MaxaLinkSource = 'markdown'): boolean {
  const candidate = isProjectCodeLinkCandidate(rawHref)
  if (!candidate) return false
  const ctx = activeProjectContext({})
  if (webWorkspace.scope !== 'project' || !ctx.projectId || ctx.projectId === '__global__' || !ctx.checkout) {
    return false
  }
  navigateMaxaLink(
    {
      workspace: { kind: 'current' },
      payload: {
        kind: 'file',
        path: candidate.path,
        ...(candidate.startLine !== undefined
          ? { startLine: candidate.startLine, endLine: candidate.endLine }
          : {}),
      },
    },
    { source },
  )
  return true
}
