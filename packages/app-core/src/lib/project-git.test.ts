// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  globalHostStatus,
  isForbiddenGitPath,
  isForbiddenVaultGitPath,
  parseProjectDiffTab,
  parseProjectTab,
  projectDiffTab,
} from '@shared/workbench'
import type { SupervisorOverview } from '@zennotes/bridge-contract/supervisor'
import { findLeaf, makeLeaf } from './pane-layout'
import { useStore } from '../store'
import { getConfirmRequest, settleConfirmChoice } from './confirm-requests'
import {
  addReviewComment,
  clearExtensionViewBadges,
  clearReviewComments,
  formatGitSummaryTooltip,
  formatReviewCommentsPrompt,
  getReviewComments,
  openGitSourceFile,
  PROJECT_ADMIN_GIT_PANEL,
  refreshGitSummary,
  removeReviewComment,
  useExtensionViewBadges,
  useGitReviewComments,
  useGitSummaryStore,
  useGitSummarySync,
  ZEN_GIT_MUTATED_EVENT,
  type GitSummary,
} from './project-git'
import { makeExtensionAPI, useExtensions, type Extension } from '../components/ExtensionHost'
import { ActivityBar } from '../components/ActivityBar'
import { WorktreeSwitcher } from '../components/WorktreeSwitcher'
import { acquire, existingChannel } from '../components/sessions/channel'
import { setPendingChatDispatch, usePendingChatDispatch } from '../components/sessions/pending-dispatch'
import { GLOBAL_VIM_PASSTHROUGH_SURFACES, SELF_KEYED_SURFACES } from './self-keyed-surfaces'
import { clearChatLayout, useChatLayout } from '../components/sessions/layout'
import { useTreeSelection } from '../components/sessions/navigation'
import { panel, useWorkbench } from '../components/sessions/workbench'

const supState = vi.hoisted(() => ({
  global: false,
  base: '/host/p/proj-1/api/supervisor/v1',
  overview: undefined as SupervisorOverview | undefined,
  listeners: new Set<() => void>(),
}))

const webWorkspaceMock = vi.hoisted(() => ({
  mode: 'multi-project' as 'multi-project' | 'legacy',
  scope: 'project' as 'project' | 'global',
  projectId: 'proj-1' as string | null,
  key: 'proj-1',
  deploymentBase: '/host',
  workspaceBase: '/host/p/proj-1',
  apiBase: '/host/p/proj-1/api',
  hostApiBase: '/host/api',
  globalURL: '/host/',
}))

vi.mock('../components/supervisor/feed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/supervisor/feed')>()
  const snapshot = () => ({
    global: supState.global,
    base: supState.base,
    overview: supState.overview,
    error: undefined as string | undefined,
    connected: true,
    quota: undefined,
  })
  return {
    ...actual,
    currentSupervisor: snapshot,
    currentOverview: () => supState.overview,
    useSupervisor: snapshot,
    subscribeSupervisor: (cb: () => void) => {
      supState.listeners.add(cb)
      return () => {
        supState.listeners.delete(cb)
      }
    },
  }
})

vi.mock('../lib/web-workspace', () => ({
  webWorkspace: webWorkspaceMock,
  navigateWorkspace: vi.fn(async () => {}),
  listHostProjects: async () => ({ projects: [] }),
}))

const projectAdminExt: Extension = {
  name: 'project-admin',
  source: 'global',
  scope: 'project',
  order: 15,
  apiBase: '/host/p/proj-1/api',
  service: true,
  error: null,
  views: [
    { id: 'files', title: '项目文件', slot: 'sidebar' },
    { id: 'git', title: '版本控制', slot: 'sidebar' },
  ],
}

const singletonExt: Extension = {
  name: 'board',
  source: 'global',
  scope: 'singleton',
  error: null,
  views: [{ id: 'main', title: '看板' }],
}

function makeOverview(): SupervisorOverview {
  return {
    registry_revision: 1,
    needs_you: [],
    needs_you_count: 0,
    global_needs_you_count: 0,
    other_pending_count: 0,
    active_mandates: [],
    global_paused: false,
    project_paused: {},
    agy_quota: {} as SupervisorOverview['agy_quota'],
    channel_health: {} as SupervisorOverview['channel_health'],
    fleet: [
      {
        project_id: 'proj-1',
        name: 'Alpha',
        project_root: '/repo/main',
        zennotes_slug: 'proj-1',
        registry_revision: 1,
        automation_tier: 'supervised',
        enabled: true,
        available: true,
        availability_error: null,
        worktree_scope: 'repository',
        approved_checkouts: [],
        open_mandates: 0,
        active_mandates: 0,
        checkouts: [
          {
            path: '/repo/main',
            label: 'main',
            is_primary: true,
            available: true,
            error: null,
            branch: 'main',
            ahead: 0,
            behind: 0,
            dirty: true,
            responsibility: '',
            host_state: 'ready',
            occupancy: {
              session_key: 'sess-primary',
              title: '主树会话',
              origin_kind: 'manual',
              execution_state: 'running',
            },
          },
          {
            path: '/repo/feat',
            label: 'feat',
            is_primary: false,
            available: true,
            error: null,
            branch: 'feat/git-panel',
            ahead: 2,
            behind: 0,
            dirty: true,
            responsibility: '',
            host_state: 'ready',
            occupancy: null,
          },
        ],
      },
    ],
    unmanaged_candidates: [],
    triggers: [],
    decision_audit: [],
    suite_thresholds: {},
    budget: {
      daily_spend_usd: 0,
      daily_soft_cap_usd: 10,
      monthly_spend_usd: 0,
      monthly_soft_cap_usd: 100,
      daily_tokens: 0,
      budget_exceeded: false,
    },
    store_quarantined: false,
  }
}

const originalStore = useStore.getState()

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('zen', {
    getAppInfo: () => ({ runtime: 'web' }),
    getAppUpdateState: async () => null,
    onAppUpdateState: () => () => {},
    onVaultChange: () => () => {},
  })
  localStorage.clear()
  clearExtensionViewBadges()
  clearReviewComments()
  setPendingChatDispatch(null)
  clearChatLayout()
  useGitSummaryStore.setState({ summary: null, checkout: null, error: null, loading: false, updatedAt: 0 })
  useWorkbench.setState({ panel: undefined, commandQuery: '' })
  useTreeSelection.setState({ projectId: 'proj-1', checkout: '/repo/feat' })
  const leaf = makeLeaf()
  useStore.setState({
    ...originalStore,
    paneLayout: leaf,
    activePaneId: leaf.id,
    vault: { root: '/repo/main/.maxa', name: 'Alpha' },
    notes: [{ path: 'specs/demo.md', name: 'demo.md', title: 'Demo', folder: 'specs', mtime: 1 }] as never,
    assetFiles: [{ path: 'attachments/logo.png', name: 'logo.png', folder: 'attachments', size: 10, mtime: 1 }] as never,
    workspaceRestored: true,
    sidebarOpen: true,
    sidebarPanel: 'knowledge',
  })
  Object.assign(webWorkspaceMock, {
    mode: 'multi-project',
    scope: 'project',
    projectId: 'proj-1',
    key: 'proj-1',
    deploymentBase: '/host',
    workspaceBase: '/host/p/proj-1',
    apiBase: '/host/p/proj-1/api',
    hostApiBase: '/host/api',
    globalURL: '/host/',
  })
  supState.global = false
  supState.base = '/host/p/proj-1/api/supervisor/v1'
  useExtensions.setState({ loaded: true, extensions: [projectAdminExt], globalExtensions: [singletonExt], notice: '' })
  supState.overview = makeOverview()
  for (const cb of supState.listeners) cb()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  clearExtensionViewBadges()
  clearReviewComments()
  setPendingChatDispatch(null)
  clearChatLayout()
  useStore.setState(originalStore, true)
})

describe('projectDiffTab & dual-plane forbidden path guards', () => {
  it('enforces plane-specific forbidden zones', () => {
    for (const bad of ['.maxa', '.maxa/specs/a.md', '.git', '.git/HEAD', '../escape', '/abs/path']) {
      expect(isForbiddenGitPath('code', bad)).toBe(true)
      expect(() =>
        projectDiffTab({ plane: 'code', project_id: 'proj-1', target: '/repo/main', path: bad }),
      ).toThrow()
    }
    expect(isForbiddenGitPath('code', 'src/app.ts')).toBe(false)

    for (const bad of [
      '.git/config',
      'history/2026/a.md',
      'tmp/out.log',
      'upload/x.png',
      'artifacts/run.json',
      'handoff/h.md',
      'e2e/t.spec.ts',
      'translate-cache/a.json',
      'trash/old.md',
      'lastchat.md',
      'lastworks.md',
      'drafts/demo/.zenbundle/meta.json',
      '.zennotes',
      '.zennotes/cache.db',
      '.zennotes/comments',
    ]) {
      expect(isForbiddenVaultGitPath(bad)).toBe(true)
      expect(parseProjectDiffTab(`zen://project-diff/vault/proj-1/maxa-vault/${encodeURIComponent(bad)}`)).toBeNull()
    }
    for (const ok of ['AGENTS.md', 'specs/demo.md', '.zennotes/vault.json', '.zennotes/comments/a.json']) {
      expect(isForbiddenVaultGitPath(ok)).toBe(false)
    }
  })

  it('roundtrips code, vault, staged and commit diff URIs', () => {
    const codeUri = projectDiffTab({
      plane: 'code',
      project_id: 'proj-1',
      target: '/repo/feat',
      path: 'src/app.ts',
    })
    expect(parseProjectDiffTab(codeUri)).toEqual({
      plane: 'code',
      project_id: 'proj-1',
      target: '/repo/feat',
      path: 'src/app.ts',
      scope: 'unstaged',
    })
    expect(parseProjectDiffTab(`${codeUri}?scope=unstaged`)).toEqual({
      plane: 'code',
      project_id: 'proj-1',
      target: '/repo/feat',
      path: 'src/app.ts',
      scope: 'unstaged',
    })
    const commitUri = projectDiffTab({
      plane: 'vault',
      project_id: 'proj-1',
      target: 'maxa-vault',
      path: 'specs/demo.md',
      scope: 'commit',
      ref: 'abc1234',
    })
    expect(parseProjectDiffTab(commitUri)).toEqual({
      plane: 'vault',
      project_id: 'proj-1',
      target: 'maxa-vault',
      path: 'specs/demo.md',
      scope: 'commit',
      ref: 'abc1234',
    })
    expect(() =>
      projectDiffTab({
        plane: 'code',
        project_id: 'proj-1',
        target: '/repo/main',
        path: 'src/app.ts',
        scope: 'commit',
        ref: 'not-a-sha!',
      }),
    ).toThrow()
  })
})

describe('api.workspace dual-plane Git bridge', () => {
  it('blocks singleton extensions from workspace Git methods', () => {
    const api = makeExtensionAPI(singletonExt)
    expect(() => api.workspace.selectWorktree('/repo/main')).toThrow(/singleton/)
    expect(() => api.workspace.openDiff({ plane: 'code', path: 'src/app.ts' })).toThrow(/singleton/)
    expect(() => api.workspace.getActiveDiff()).toThrow(/singleton/)
    expect(() => api.workspace.onActiveDiffChange(() => {})).toThrow(/singleton/)
    expect(() => api.workspace.setViewBadge('git', { count: 1 })).toThrow(/singleton/)
    expect(() => api.workspace.dispatchToChat({ prompt: 'hi' })).toThrow(/singleton/)
    expect(() => api.workspace.getReviewComments()).toThrow(/singleton/)
    expect(() => api.workspace.addReviewComment({ plane: 'code', target: '/repo/main', path: 'a.ts', comment: 'x' })).toThrow(/singleton/)
    expect(() => api.workspace.removeReviewComment('id')).toThrow(/singleton/)
    expect(() => api.workspace.clearReviewComments()).toThrow(/singleton/)
    expect(() => api.workspace.onReviewCommentsChange(() => {})).toThrow(/singleton/)
  })

  it('includes occupancy in getWorktree, syncs selectWorktree, opens dual-plane diff, and tracks active diff', async () => {
    const api = makeExtensionAPI(projectAdminExt)
    const snap = api.workspace.getWorktree()
    expect(snap.checkout).toBe('/repo/feat')
    expect(snap.checkouts[0].occupancy).toEqual({
      sessionKey: 'sess-primary',
      title: '主树会话',
      executionState: 'running',
    })

    expect(() => api.workspace.selectWorktree('/repo/unknown')).toThrow(/checkout/)
    api.workspace.selectWorktree('/repo/main')
    expect(useTreeSelection.getState()).toEqual({ projectId: 'proj-1', checkout: '/repo/main' })

    const activeDiffEvents: unknown[] = []
    const off = api.workspace.onActiveDiffChange((d) => activeDiffEvents.push(d))
    try {
      expect(() => api.workspace.openDiff({ plane: 'code', path: '.maxa/AGENTS.md' })).toThrow()
      expect(() => api.workspace.openDiff({ plane: 'vault', path: 'tmp/scratch.txt' })).toThrow()

      api.workspace.openDiff({ plane: 'vault', path: 'specs/demo.md', scope: 'staged' })
      await new Promise((r) => setTimeout(r, 0))
      expect(api.workspace.getActiveDiff()).toEqual({
        plane: 'vault',
        projectId: 'proj-1',
        target: 'maxa-vault',
        path: 'specs/demo.md',
        scope: 'staged',
      })
      expect(activeDiffEvents.at(-1)).toMatchObject({ plane: 'vault', target: 'maxa-vault', path: 'specs/demo.md' })
    } finally {
      off()
    }
  })

  it('isolates review comments by (projectId, plane, target)', () => {
    const c1 = addReviewComment({ projectId: 'proj-1', plane: 'code', target: '/repo/main', path: 'a.ts', comment: '主树批注' })
    addReviewComment({ projectId: 'proj-1', plane: 'code', target: '/repo/feat', path: 'a.ts', comment: '子树批注' })
    addReviewComment({ projectId: 'proj-1', plane: 'vault', target: 'maxa-vault', path: 'specs/demo.md', comment: '知识库批注' })

    expect(getReviewComments({ projectId: 'proj-1', plane: 'code', target: '/repo/main' })).toHaveLength(1)
    expect(getReviewComments({ projectId: 'proj-1', plane: 'vault', target: 'maxa-vault' })).toHaveLength(1)
    expect(formatReviewCommentsPrompt(getReviewComments({ plane: 'vault' }), 'vault', 'maxa-vault')).toContain('maxa-vault')
    removeReviewComment(c1.id)
    expect(getReviewComments({ projectId: 'proj-1', plane: 'code', target: '/repo/main' })).toHaveLength(0)
    expect(useGitReviewComments.getState().items).toHaveLength(2)
  })

  it('routes dispatchToChat to matching open session draft without auto-sending, and targets primary checkout when required', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    const api = makeExtensionAPI(projectAdminExt)
    const leaf = makeLeaf(['zen://chat/sess-feat'], 'zen://chat/sess-feat')
    useStore.setState({ paneLayout: leaf, activePaneId: leaf.id })
    const featChan = acquire('sess-feat', '/host/p/proj-1/api/supervisor/v1')
    featChan.state.setState({
      session: {
        session_key: 'sess-feat',
        title: '子树会话',
        channel: 'web',
        archived: false,
        project_id: 'proj-1',
        checkout: '/repo/feat',
        checkout_branch: 'feat/git-panel',
        is_primary_checkout: false,
        execution_state: 'idle',
        locked_by_local_nvim: false,
        session_mode: 'chat',
        origin_kind: 'manual',
        action_permissions: {
          can_send: true,
          can_cancel: false,
          can_answer_ask: false,
          read_only_reason: null,
          external_reply_target: null,
        },
      },
    })
    const submitSpy = vi.spyOn(featChan, 'submit')

    const resExisting = api.workspace.dispatchToChat({
      contextChip: { label: '项目 · feat/git-panel · 1 条批注', plane: 'code', target: '/repo/feat', count: 1 },
      prompt: '请修复空指针',
    })
    expect(resExisting).toEqual({ mode: 'existing', sessionKey: 'sess-feat', targetCheckout: '/repo/feat' })
    expect(existingChannel('sess-feat')?.draft).toBe('请修复空指针')
    expect(submitSpy).not.toHaveBeenCalled()

    // No open primary session -> opens ThreadForm pre-bound to primary checkout (/repo/main).
    const resPrimary = api.workspace.dispatchToChat({
      requirePrimaryCheckout: true,
      contextChip: { label: '知识库 · maxa-vault · 主工作树会话', plane: 'vault', target: 'maxa-vault' },
      prompt: '请执行双平面联合提交并记录 Checkpoint',
    })
    expect(resPrimary).toEqual({ mode: 'new', targetCheckout: '/repo/main' })
    expect(usePendingChatDispatch.getState().pending).toMatchObject({
      checkout: '/repo/main',
      requirePrimaryCheckout: true,
      prompt: '请执行双平面联合提交并记录 Checkpoint',
    })
    expect(useWorkbench.getState().panel).toBe('chat')
    expect(submitSpy).not.toHaveBeenCalled()
  })

  it('routes openGitSourceFile to ProjectFileTab for code and native Vault opener for vault', async () => {
    const openSpy = vi.spyOn(useStore.getState(), 'openNoteInPane').mockResolvedValue()
    const paneId = useStore.getState().activePaneId

    openGitSourceFile({ plane: 'code', project_id: 'proj-1', target: '/repo/feat', path: 'src/app.ts', scope: 'unstaged' })
    expect(parseProjectTab(openSpy.mock.calls[0]?.[1])).toEqual({
      project_id: 'proj-1',
      checkout: '/repo/feat',
      path: 'src/app.ts',
    })

    openGitSourceFile({ plane: 'vault', project_id: 'proj-1', target: 'maxa-vault', path: 'specs/demo.md', scope: 'unstaged' })
    expect(openSpy.mock.calls[1]).toEqual([paneId, 'specs/demo.md'])

    openGitSourceFile({ plane: 'vault', project_id: 'proj-1', target: 'maxa-vault', path: 'attachments/logo.png', scope: 'unstaged' })
    expect(openSpy.mock.calls[2]).toEqual([paneId, `zen://asset/${encodeURIComponent('attachments/logo.png')}`])
  })
})

describe('ActivityBar badges, WorktreeSwitcher dual-plane summary & ProjectDiffTab guards', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('renders extension view badges with conflict danger tone and hides at zero', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })))
    const api = makeExtensionAPI(projectAdminExt)
    await act(async () => {
      root.render(createElement(ActivityBar, { projectName: 'Alpha', canOpenProjectMenu: true, openProjectMenu: vi.fn() }))
    })
    act(() => api.workspace.setViewBadge('git', { count: 6, tone: 'accent', tooltip: '项目 4 · 知识库 2' }))
    const badge = host.querySelector<HTMLElement>('[data-extension-view-badge]')
    expect(badge?.textContent).toBe('6')
    expect(badge?.dataset.badgeTone).toBe('accent')
    expect(host.querySelector('button[title*="项目 4 · 知识库 2"]')).not.toBeNull()

    act(() => api.workspace.setViewBadge('git', { count: 1, tone: 'danger', tooltip: '存在冲突' }))
    expect(host.querySelector<HTMLElement>('[data-extension-view-badge]')?.dataset.badgeTone).toBe('danger')

    act(() => api.workspace.setViewBadge('git', { count: 0 }))
    expect(host.querySelector('[data-extension-view-badge]')).toBeNull()
  })

  it('shows dual-plane summary and shared vault footer in WorktreeSwitcher and redirects panel(diff) to git sidebar', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        if (String(url).includes('/svc/git/summary')) {
          return Response.json({
            checkout: '/repo/feat',
            primary_root: '/repo/main',
            is_primary: false,
            vault_mode: 'mounted',
            drift: { drift_state: 'ahead', current_code_sha: 'abc1234', last_checkpoint: null },
            code: { available: true, reason: null, is_git: true, branch: 'feat/git-panel', head_sha: 'abc1234000000000000000000000000000000000', detached: false, upstream: 'origin/feat/git-panel', ahead: 2, behind: 0, operation: null, changed_count: 4, staged_count: 1, unstaged_count: 2, untracked_count: 1, conflict_count: 0 },
            vault: { available: true, reason: null, is_git: true, shared_across_worktrees: true, inline_with_code: false, branch: 'maxa-vault', head_sha: 'def5678000000000000000000000000000000000', detached: false, upstream: null, ahead: 0, behind: 0, operation: null, changed_count: 2, staged_count: 0, unstaged_count: 2, untracked_count: 0, plane_a_changed_count: 1, conflict_count: 0 },
            badge: { total_count: 6, has_conflicts: false },
          })
        }
        return Response.json({})
      }),
    )

    await act(async () => {
      root.render(createElement(WorktreeSwitcher))
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const summaryBtn = host.querySelector<HTMLButtonElement>('[data-worktree-git-summary]')
    expect(summaryBtn?.textContent).toContain('项目 4 · 知识库 2')

    expect(host.querySelector('[data-other-worktrees-indicator]')).not.toBeNull()
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="切换工作树"]')?.click()
    })
    expect(host.querySelector('[data-worktree-dirty]')).not.toBeNull()
    expect(host.querySelector('[data-worktree-busy]')).not.toBeNull()
    expect(host.querySelector('[data-worktree-ab]')?.textContent).toBe('↑2 ↓0')
    expect(host.querySelector('[data-worktree-vault-footer]')?.textContent).toContain('共享知识库：maxa-vault（所有工作树共享）')

    act(() => panel('diff'))
    await act(async () => {
      await Promise.resolve()
    })
    expect(useStore.getState().sidebarPanel).toBe(PROJECT_ADMIN_GIT_PANEL)
    expect(useStore.getState().sidebarOpen).toBe(true)
    expect(useWorkbench.getState().panel).toBeUndefined()
  })

  it('renders no fixed floating restore handle in WorktreeSwitcher when collapsed (Option 2 inline flow)', async () => {
    const { setWorktreeBarCollapsed } = await import('../components/WorktreeSwitcher')
    const { clearChatLayout, useChatLayout } = await import('../components/sessions/layout')
    try {
      setWorktreeBarCollapsed(true)
      for (const state of [
        { sides: { s1: 'dock' as const }, visible: null, collapsed: 's1' },
        { sides: { s1: 'dock' as const }, visible: 's1', collapsed: undefined },
        { sides: { s1: 'overlay' as const }, visible: 's1', collapsed: undefined },
      ]) {
        useChatLayout.setState(state)
        await act(async () => {
          root.render(createElement(WorktreeSwitcher))
        })
        expect(host.querySelector('[data-worktree-bar-restore]')).toBeNull()
        expect(host.querySelector('.fixed')).toBeNull()
      }
    } finally {
      setWorktreeBarCollapsed(false)
      clearChatLayout()
    }
  })

  it('adds 创建新 Worktree action in dropdown matching Version Control delegation and guards non-git and observe repos', async () => {
    const { CREATE_WORKTREE_PROMPT } = await import('../components/WorktreeSwitcher')
    const { usePendingChatDispatch, setPendingChatDispatch } = await import('../components/sessions/pending-dispatch')
    const { clearChatLayout } = await import('../components/sessions/layout')
    const hadShowModal = Object.hasOwn(HTMLDialogElement.prototype, 'showModal')
    const hadClose = Object.hasOwn(HTMLDialogElement.prototype, 'close')
    const origShowModal = HTMLDialogElement.prototype.showModal
    const origClose = HTMLDialogElement.prototype.close
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) {
        this.open = true
      },
      close(this: HTMLDialogElement) {
        this.open = false
      },
    })
    let isGit = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        if (String(url).includes('/svc/git/summary')) {
          return Response.json({
            checkout: '/repo/feat',
            primary_root: '/repo/main',
            is_primary: false,
            vault_mode: 'mounted',
            drift: { drift_state: 'aligned', current_code_sha: 'abc1234', last_checkpoint: null },
            code: { available: isGit, reason: isGit ? null : 'not_git_repo', is_git: isGit, branch: isGit ? 'feat/git-panel' : null, head_sha: isGit ? 'abc1234000000000000000000000000000000000' : null, detached: false, upstream: null, ahead: 0, behind: 0, operation: null, changed_count: 0, staged_count: 0, unstaged_count: 0, untracked_count: 0, conflict_count: 0 },
            vault: { available: true, reason: null, is_git: true, shared_across_worktrees: true, inline_with_code: false, branch: 'maxa-vault', head_sha: 'def5678000000000000000000000000000000000', detached: false, upstream: null, ahead: 0, behind: 0, operation: null, changed_count: 0, staged_count: 0, unstaged_count: 0, untracked_count: 0, plane_a_changed_count: 0, conflict_count: 0 },
            badge: { total_count: 0, has_conflicts: false },
          })
        }
        return Response.json({})
      }),
    )
    try {
      setPendingChatDispatch(null)
      await act(async () => {
        root.render(createElement(WorktreeSwitcher))
      })
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      await act(async () => {
        host.querySelector<HTMLButtonElement>('button[aria-label="切换工作树"]')?.click()
      })
      const createBtn = host.querySelector<HTMLButtonElement>('[data-worktree-create]')
      expect(createBtn).not.toBeNull()
      expect(createBtn!.disabled).toBe(false)
      expect(createBtn!.textContent).toContain('创建新 Worktree')
      await act(async () => {
        createBtn!.click()
      })
      expect(usePendingChatDispatch.getState().pending).toMatchObject({
        checkout: '/repo/feat',
        prompt: CREATE_WORKTREE_PROMPT,
      })
      expect(useWorkbench.getState().panel).toBe('chat')

      // Non-git repo disables the button with explanation.
      isGit = false
      useGitSummaryStore.setState({
        summary: {
          checkout: '/repo/feat',
          primary_root: '/repo/main',
          is_primary: false,
          vault_mode: 'mounted',
          drift: { drift_state: 'aligned', current_code_sha: null, last_checkpoint: null },
          code: { available: false, reason: 'not_git_repo', is_git: false, branch: null, head_sha: null, detached: false, upstream: null, ahead: 0, behind: 0, operation: null, changed_count: 0, staged_count: 0, unstaged_count: 0, untracked_count: 0, conflict_count: 0 },
          vault: { available: true, reason: null, is_git: true, shared_across_worktrees: true, inline_with_code: false, branch: 'maxa-vault', head_sha: 'def5678000000000000000000000000000000000', detached: false, upstream: null, ahead: 0, behind: 0, operation: null, changed_count: 0, staged_count: 0, unstaged_count: 0, untracked_count: 0, plane_a_changed_count: 0, conflict_count: 0 },
          badge: { total_count: 0, has_conflicts: false },
        },
      })
      act(() => panel('trees'))
      const disabledBtn = host.querySelector<HTMLButtonElement>('[data-worktree-create]')
      expect(disabledBtn?.disabled).toBe(true)
      expect(disabledBtn?.title).toContain('不是 Git 仓库')
    } finally {
      setPendingChatDispatch(null)
      act(() => panel(undefined))
      clearChatLayout()
      if (hadShowModal) HTMLDialogElement.prototype.showModal = origShowModal
      else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
      if (hadClose) HTMLDialogElement.prototype.close = origClose
      else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
    }
  })

  it('protects checkpoints.tsv from discard, blocks sensitive diff plaintext, and requires confirmation on hunk discard', async () => {
    const { default: ProjectDiffTab } = await import('../components/ProjectDiffTab')
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/svc/git/discard') && init?.method === 'POST') {
        return Response.json({ ok: true })
      }
      if (url.includes('checkpoints.tsv')) {
        return Response.json({
          plane: 'vault',
          path: 'checkpoints.tsv',
          old_path: null,
          scope: 'unstaged',
          ref: null,
          language: 'plaintext',
          base_label: 'HEAD',
          modified_label: 'worktree',
          base_content: '1\ta\tb\n',
          modified_content: '1\ta\tb\n2\tc\td\n',
          additions: 1,
          deletions: 0,
          is_binary: false,
          truncated: false,
          protected_ledger: true,
          vault_plane: 'B',
          hunks: [{ index: 0, header: '@@ -1 +1,2 @@', old_start: 1, old_lines: 1, new_start: 1, new_lines: 2, patch: '@@ -1 +1,2 @@\n 1\ta\tb\n+2\tc\td\n' }],
        })
      }
      if (url.includes('.env')) {
        return new Response(
          JSON.stringify({ error: { code: 'sensitive_file_protected', message: 'protected' } }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return Response.json({
        plane: 'code',
        path: 'src/app.ts',
        old_path: null,
        scope: 'unstaged',
        ref: null,
        language: 'typescript',
        base_label: 'HEAD',
        modified_label: 'worktree',
        base_content: 'export const a = 1\n',
        modified_content: 'export const a = 2\n',
        additions: 1,
        deletions: 1,
        is_binary: false,
        truncated: false,
        hunks: [{ index: 0, header: '@@ -1 +1 @@', old_start: 1, old_lines: 1, new_start: 1, new_lines: 1, patch: '@@ -1 +1 @@\n-export const a = 1\n+export const a = 2\n' }],
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    // 1. Vault protected_ledger hides discard button.
    await act(async () => {
      root.render(createElement(ProjectDiffTab, { target: { plane: 'vault', project_id: 'proj-1', target: 'maxa-vault', path: 'checkpoints.tsv', scope: 'unstaged' } }))
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10))
    })
    expect(host.querySelector('[data-protected-ledger]')).not.toBeNull()
    expect(host.textContent).toContain('知识库 · maxa-vault')
    expect(host.textContent).not.toContain('丢弃此块')

    // 2. Sensitive file hides plaintext.
    await act(async () => {
      root.render(createElement(ProjectDiffTab, { target: { plane: 'code', project_id: 'proj-1', target: '/repo/feat', path: '.env', scope: 'unstaged' } }))
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10))
    })
    expect(host.textContent).toContain('受保护的敏感文件')
    expect(host.textContent).toContain('在终端中打开')

    // 3. Normal code diff discard requires confirmApp confirmation.
    await act(async () => {
      root.render(createElement(ProjectDiffTab, { target: { plane: 'code', project_id: 'proj-1', target: '/repo/feat', path: 'src/app.ts', scope: 'unstaged' } }))
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10))
    })
    const discardBtn = [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === '丢弃此块')!
    expect(discardBtn).toBeTruthy()
    await act(async () => {
      discardBtn.click()
    })
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/svc/git/discard'))).toBe(false)
    const pendingConfirm = getConfirmRequest()
    expect(pendingConfirm?.options.danger).toBe(true)
    await act(async () => {
      settleConfirmChoice(pendingConfirm!, 'confirm')
      await new Promise((r) => setTimeout(r, 10))
    })
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/svc/git/discard'))).toBe(true)
  })

  it('renders no decorative context chips above Composer and keeps api.vim + passthrough surfaces wired', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    const { Composer } = await import('../components/sessions/Composer')
    const { ChatVim } = await import('../components/sessions/chat-vim')
    const chan = acquire('sess-chip-test', '/host/p/proj-1/api/supervisor/v1')
    chan.replaceDraft('检查此批注')
    const submitSpy = vi.spyOn(chan, 'submit')
    const handle = { current: undefined }
    await act(async () => {
      root.render(
        createElement(
          ChatVim.Provider,
          { value: { mode: () => {}, delivery: () => {}, read: () => {}, compose: () => {} } },
          createElement(Composer, { channel: chan, handle }),
        ),
      )
    })
    expect(host.querySelector('[data-chat-context-chip]')).toBeNull()
    expect(host.querySelector('[data-chat-context-chips]')).toBeNull()
    expect(submitSpy).not.toHaveBeenCalled()

    expect(GLOBAL_VIM_PASSTHROUGH_SURFACES).toContain('[data-extension-vim-surface]')
    expect(GLOBAL_VIM_PASSTHROUGH_SURFACES).toContain('[data-project-diff-tab]')
    expect(SELF_KEYED_SURFACES).not.toContain('[data-extension-vim-surface]')
    expect(SELF_KEYED_SURFACES).not.toContain('[data-project-diff-tab]')

    const api = makeExtensionAPI(projectAdminExt)
    const changes: boolean[] = []
    const off = api.vim.onChange((enabled) => changes.push(enabled))
    try {
      const initial = api.vim.enabled()
      act(() => useStore.setState({ vimMode: !initial }))
      expect(api.vim.enabled()).toBe(!initial)
      expect(changes).toEqual([!initial])
    } finally {
      off()
    }
  })

  it('splits large multi-hunk files via Git diff override and builds isolated 1:1 -U0 patches', async () => {
    const { EditorState } = await import('@codemirror/state')
    const { Chunk } = await import('@codemirror/merge')
    const { buildZeroContextChunkPatch, changesFromGitHunks } = await import('./diff-hunks')

    const filler = Array.from({ length: 60 }, (_, i) => `const line_${i + 1} = "padding-value-${i + 1}-abcdefghij";`)
    const baseLines = [...filler]
    const modLines = [...filler]
    modLines[5] = 'const line_6 = "UPDATED_FIRST_BLOCK";'
    modLines[45] = 'const line_46 = "UPDATED_SECOND_BLOCK";'
    const baseText = baseLines.join('\n') + '\n'
    const modText = modLines.join('\n') + '\n'

    const hunks = [
      {
        index: 0,
        header: '@@ -3,7 +3,7 @@',
        old_start: 3,
        old_lines: 7,
        new_start: 3,
        new_lines: 7,
        patch: [
          '@@ -3,7 +3,7 @@',
          ` ${baseLines[2]}`,
          ` ${baseLines[3]}`,
          ` ${baseLines[4]}`,
          `-${baseLines[5]}`,
          `+${modLines[5]}`,
          ` ${baseLines[6]}`,
          ` ${baseLines[7]}`,
          ` ${baseLines[8]}`,
        ].join('\n'),
      },
      {
        index: 1,
        header: '@@ -43,7 +43,7 @@',
        old_start: 43,
        old_lines: 7,
        new_start: 43,
        new_lines: 7,
        patch: [
          '@@ -43,7 +43,7 @@',
          ` ${baseLines[42]}`,
          ` ${baseLines[43]}`,
          ` ${baseLines[44]}`,
          `-${baseLines[45]}`,
          `+${modLines[45]}`,
          ` ${baseLines[46]}`,
          ` ${baseLines[47]}`,
          ` ${baseLines[48]}`,
        ].join('\n'),
      },
    ]

    const changes = changesFromGitHunks(baseText, modText, hunks)
    expect(changes).not.toBeNull()
    const baseDoc = EditorState.create({ doc: baseText }).doc
    const modDoc = EditorState.create({ doc: modText }).doc
    const chunks = Chunk.build(baseDoc, modDoc, { override: () => changes! })
    expect(chunks).toHaveLength(2)

    const p0 = buildZeroContextChunkPatch({ path: 'big.ts', baseDoc, modDoc, chunk: chunks[0] })
    const p1 = buildZeroContextChunkPatch({ path: 'big.ts', baseDoc, modDoc, chunk: chunks[1] })
    expect(p0).toContain('@@ -6,1 +6,1 @@')
    expect(p0).toContain('UPDATED_FIRST_BLOCK')
    expect(p0).not.toContain('UPDATED_SECOND_BLOCK')
    expect(p1).toContain('@@ -46,1 +46,1 @@')
    expect(p1).toContain('UPDATED_SECOND_BLOCK')
    expect(p1).not.toContain('UPDATED_FIRST_BLOCK')
  })

  it('produces isolated 1:1 -U0 patches when one Git hunk contains multiple separated sub-blocks', async () => {
    const { EditorState } = await import('@codemirror/state')
    const { Chunk } = await import('@codemirror/merge')
    const { buildZeroContextChunkPatch, changesFromGitHunks } = await import('./diff-hunks')

    const baseLines = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    const modLines = ['a', 'B', 'c', 'd', 'E', 'f', 'g']
    const baseText = baseLines.join('\n') + '\n'
    const modText = modLines.join('\n') + '\n'
    const singleGitHunk = [
      {
        index: 0,
        header: '@@ -1,7 +1,7 @@',
        old_start: 1,
        old_lines: 7,
        new_start: 1,
        new_lines: 7,
        patch: ['@@ -1,7 +1,7 @@', ' a', '-b', '+B', ' c', ' d', '-e', '+E', ' f', ' g'].join('\n'),
      },
    ]

    const changes = changesFromGitHunks(baseText, modText, singleGitHunk)!
    const baseDoc = EditorState.create({ doc: baseText }).doc
    const modDoc = EditorState.create({ doc: modText }).doc
    const chunks = Chunk.build(baseDoc, modDoc, { override: () => changes })
    expect(chunks).toHaveLength(2)

    const p0 = buildZeroContextChunkPatch({ path: 'doc.md', baseDoc, modDoc, chunk: chunks[0] })
    const p1 = buildZeroContextChunkPatch({ path: 'doc.md', baseDoc, modDoc, chunk: chunks[1] })
    expect(p0).toContain('@@ -2,1 +2,1 @@\n-b\n+B\n')
    expect(p0).not.toContain('+E')
    expect(p1).toContain('@@ -5,1 +5,1 @@\n-e\n+E\n')
    expect(p1).not.toContain('+B')
  })

  it('sets tabindex=0 and aria-readonly=true on ProjectDiffTab read-only .cm-content', async () => {
    const { default: ProjectDiffTab } = await import('../components/ProjectDiffTab')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          plane: 'code',
          path: 'src/app.ts',
          old_path: null,
          scope: 'unstaged',
          ref: null,
          language: 'typescript',
          base_label: 'HEAD',
          modified_label: 'worktree',
          base_content: 'export const a = 1\n',
          modified_content: 'export const a = 2\n',
          additions: 1,
          deletions: 1,
          is_binary: false,
          truncated: false,
          hunks: [{ index: 0, header: '@@ -1 +1 @@', old_start: 1, old_lines: 1, new_start: 1, new_lines: 1, patch: '@@ -1 +1 @@\n-export const a = 1\n+export const a = 2\n' }],
        }),
      ),
    )
    await act(async () => {
      root.render(createElement(ProjectDiffTab, { target: { plane: 'code', project_id: 'proj-1', target: '/repo/feat', path: 'src/app.ts', scope: 'unstaged' } }))
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15))
    })
    const cmContent = host.querySelector<HTMLElement>('.cm-content')
    expect(cmContent?.getAttribute('tabindex')).toBe('0')
    expect(cmContent?.getAttribute('aria-readonly')).toBe('true')
  })

  it('excludes ghost notelist from getVisiblePanelsNow when an extension sidebar is active', async () => {
    const { getVisiblePanelsNow, resolveNextPanel } = await import('./vim-nav')
    const panels = getVisiblePanelsNow({
      sidebarOpen: true,
      noteListOpen: true,
      sidebarPanel: 'ext:project-admin/git',
      unifiedSidebar: false,
      tasksViewOpen: false,
    })
    expect(panels).toEqual(['sidebar', 'editor'])
    expect(resolveNextPanel('editor', 'left', panels)).toBe('sidebar')
    expect(resolveNextPanel('sidebar', 'right', panels)).toBe('editor')

    const knowledgePanels = getVisiblePanelsNow({
      sidebarOpen: true,
      noteListOpen: true,
      sidebarPanel: 'knowledge',
      unifiedSidebar: false,
      tasksViewOpen: false,
    })
    expect(knowledgePanels).toEqual(['sidebar', 'notelist', 'editor'])
  })

  it('focuses inner [data-extension-vim-surface] rather than outer [data-extension-slot="sidebar"] in focusPanel', async () => {
    const { focusPanel } = await import('./pane-nav')
    const wrapper = document.createElement('div')
    wrapper.innerHTML =
      '<div data-extension-slot="sidebar"><div data-extension-vim-surface="true" tabindex="0"></div></div>'
    document.body.appendChild(wrapper)
    const inner = wrapper.querySelector<HTMLElement>('[data-extension-vim-surface]')!
    useStore.setState({ sidebarOpen: true, sidebarPanel: 'ext:project-admin/git' })
    const origRaf = globalThis.requestAnimationFrame
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
    try {
      focusPanel('sidebar', 'h')
      expect(document.activeElement).toBe(inner)
    } finally {
      vi.stubGlobal('requestAnimationFrame', origRaf)
      wrapper.remove()
    }
  })

  it('persists and validates sidebarPanel and sidebarOpen per workspace', async () => {
    const { isValidSidebarPanelId, loadPersistedSidebarState, savePersistedSidebarState } = await import('./knowledge-panel')
    localStorage.clear()
    expect(loadPersistedSidebarState()).toBeNull()
    expect(isValidSidebarPanelId('knowledge')).toBe(true)
    expect(isValidSidebarPanelId('sessions')).toBe(true)
    expect(isValidSidebarPanelId('ext:project-admin/git')).toBe(true)
    expect(isValidSidebarPanelId('ext:../bad')).toBe(false)
    expect(isValidSidebarPanelId('invalid')).toBe(false)

    savePersistedSidebarState('ext:project-admin/git', true)
    expect(loadPersistedSidebarState()).toEqual({ sidebarPanel: 'ext:project-admin/git', sidebarOpen: true })
    savePersistedSidebarState('sessions', false)
    expect(loadPersistedSidebarState()).toEqual({ sidebarPanel: 'sessions', sidebarOpen: false })

    localStorage.setItem('zen:sidebar-state:proj-1', JSON.stringify({ sidebarPanel: 'bad', sidebarOpen: true }))
    expect(loadPersistedSidebarState()).toBeNull()
  })
})

describe('Global status bar, globalHostStatus, tooltip & legacy guard', () => {
  let host: HTMLDivElement
  let root: Root

  const makeGlobalSummary = (vaultOverrides: Partial<GitSummary['vault']> = {}): GitSummary => {
    const vault: GitSummary['vault'] = {
      available: true,
      reason: null,
      is_git: true,
      shared_across_worktrees: false,
      inline_with_code: false,
      branch: 'master',
      head_sha: '0123456789abcdef0123456789abcdef01234567',
      detached: false,
      upstream: 'origin/master',
      ahead: 0,
      behind: 0,
      operation: null,
      changed_count: 0,
      staged_count: 0,
      unstaged_count: 0,
      untracked_count: 0,
      plane_a_changed_count: 0,
      conflict_count: 0,
      ...vaultOverrides,
    }
    return {
      checkout: '/home/u/.maxa',
      primary_root: '/home/u/.maxa',
      is_primary: true,
      vault_mode: 'global',
      drift: { drift_state: 'aligned', current_code_sha: null, last_checkpoint: null },
      code: {
        available: false,
        reason: 'global_vault_only',
        is_git: false,
        branch: null,
        head_sha: null,
        detached: false,
        upstream: null,
        ahead: 0,
        behind: 0,
        operation: null,
        changed_count: 0,
        staged_count: 0,
        unstaged_count: 0,
        untracked_count: 0,
        conflict_count: 0,
      },
      vault,
      badge: {
        total_count: vault.changed_count,
        has_conflicts: vault.conflict_count > 0,
      },
    }
  }

  const switchToGlobal = (
    hostPatch: Partial<NonNullable<SupervisorOverview['global_host']>> | null = null,
    omitOverview = false,
  ) => {
    Object.assign(webWorkspaceMock, {
      mode: 'multi-project',
      scope: 'global',
      projectId: null,
      key: '/host:global',
      workspaceBase: '/host',
      apiBase: '/host/api',
    })
    supState.global = true
    supState.base = '/host/api/supervisor/v1'
    supState.overview = omitOverview
      ? undefined
      : {
          ...makeOverview(),
          fleet: [],
          global_host:
            hostPatch === null
              ? { host_state: 'ready', occupancy: null, occupying_sessions: [] }
              : { host_state: 'ready', occupancy: null, occupying_sessions: [], ...hostPatch },
        }
    for (const cb of supState.listeners) cb()
  }

  const flush = async () => {
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
  }

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    setPendingChatDispatch(null)
    act(() => panel(undefined))
  })

  it('formats globalHostStatus and global formatGitSummaryTooltip correctly', () => {
    expect(globalHostStatus(undefined)).toBe('空闲')
    expect(globalHostStatus({ host_state: 'sleeping', occupancy: null })).toBe('空闲')
    expect(globalHostStatus({ host_state: 'starting', occupancy: null })).toBe('启动中')
    expect(globalHostStatus({ host_state: 'degraded', occupancy: null })).toBe('宿主异常')
    expect(
      globalHostStatus({
        host_state: 'ready',
        occupancy: { session_key: 's1', origin_kind: 'manual', title: '全局梳理', execution_state: 'running' },
        occupying_sessions: [
          { session_key: 's1', origin_kind: 'manual', title: '全局梳理', execution_state: 'running' },
          { session_key: 's2', origin_kind: 'manual', title: '其他任务', execution_state: 'queued' },
        ],
      }),
    ).toBe('正在运行 · 全局梳理 (+1)')
    expect(
      globalHostStatus({
        host_state: 'ready',
        occupancy: { session_key: 's3', origin_kind: 'manual', title: '审批门', execution_state: 'waiting_ask' },
      }),
    ).toBe('等待拍板 · 审批门')

    expect(formatGitSummaryTooltip(makeGlobalSummary({ available: false, is_git: false, reason: 'vault_not_git' }))).toBe(
      '知识库未启用 Git',
    )
    expect(formatGitSummaryTooltip(makeGlobalSummary({ changed_count: 3 }))).toBe('知识库 3')
    expect(formatGitSummaryTooltip(makeGlobalSummary({ changed_count: 2, conflict_count: 1 }))).toBe('知识库 2 · 存在冲突')
  })

  it('renders clean global bar with upstream, popover details and no worktree controls', async () => {
    switchToGlobal()
    const summary = makeGlobalSummary({ ahead: 1, behind: 0, upstream: 'origin/master' })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(summary)))

    await act(async () => {
      root.render(createElement(WorktreeSwitcher))
    })
    await flush()

    expect(host.querySelector('[data-global-status-bar]')).not.toBeNull()
    expect(host.querySelector('button[aria-label="切换工作树"]')).toBeNull()
    expect(host.querySelector('[data-global-host-status]')?.textContent).toBe('空闲')
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="查看全局工作区与 Git 状态"]')!
    expect(trigger.textContent).toContain('全局')
    expect(trigger.textContent).toContain('master')
    const summaryBtn = host.querySelector<HTMLButtonElement>('[data-worktree-git-summary]')!
    expect(summaryBtn.textContent).toContain('干净')
    expect(summaryBtn.textContent).toContain('↑1 ↓0')
    expect(host.querySelector('[data-worktree-bar-collapse]')?.getAttribute('aria-label')).toBe('隐藏全局状态栏')

    await act(async () => {
      trigger.click()
    })
    expect(host.querySelector('[data-worktree-create]')).toBeNull()
    expect(host.textContent).toContain('/home/u/.maxa')
    expect(host.textContent).toContain('上游：origin/master（↑1 ↓0）')
    expect(host.textContent).toContain('已暂存 0 · 未暂存 0 · 未追踪 0')
    expect(host.querySelector('[data-worktree-vault-footer]')?.textContent).toContain('独立于各项目工作树')
  })

  it('renders dirty counts, opens git sidebar on click, and prioritizes conflicts with active operation', async () => {
    switchToGlobal({
      occupancy: { session_key: 's1', origin_kind: 'manual', title: '整理规则', execution_state: 'running' },
    })
    const dirtySummary = makeGlobalSummary({
      changed_count: 4,
      staged_count: 1,
      unstaged_count: 2,
      untracked_count: 1,
      plane_a_changed_count: 2,
    })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(dirtySummary)))

    await act(async () => {
      root.render(createElement(WorktreeSwitcher))
    })
    await flush()

    expect(host.querySelector('[data-global-host-status]')?.textContent).toContain('正在运行 · 整理规则')
    const summaryBtn = host.querySelector<HTMLButtonElement>('[data-worktree-git-summary]')!
    expect(summaryBtn.textContent).toContain('4 项改动')
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="查看全局工作区与 Git 状态"]')!.click()
    })
    expect(host.textContent).toContain('已暂存 1 · 未暂存 2 · 未追踪 1')
    expect(host.textContent).toContain('治理面 2')

    await act(async () => {
      summaryBtn.click()
    })
    expect(useStore.getState().sidebarPanel).toBe(PROJECT_ADMIN_GIT_PANEL)
    expect(useStore.getState().sidebarOpen).toBe(true)

    const conflictSummary = makeGlobalSummary({
      operation: 'rebase',
      changed_count: 5,
      conflict_count: 2,
      unstaged_count: 5,
    })
    act(() => {
      useGitSummaryStore.setState({ summary: conflictSummary, checkout: '/home/u/.maxa', error: null, loading: false, updatedAt: Date.now() })
    })
    expect(host.querySelector('[data-git-operation]')?.textContent).toBe('rebase 中')
    expect(host.querySelector('[data-worktree-git-summary]')?.textContent).toContain('2 项冲突')
    expect(host.querySelector('[data-worktree-git-summary]')?.textContent).not.toContain('项改动')
  })

  it('handles detached HEAD, unborn branch, vault_not_git init dispatch and unavailable service', async () => {
    const { GLOBAL_VAULT_INIT_GIT_PROMPT } = await import('../components/WorktreeSwitcher')
    switchToGlobal()
    const detachedSummary = makeGlobalSummary({
      branch: null,
      detached: true,
      upstream: null,
      head_sha: 'abcdef0123456789abcdef0123456789abcdef01',
    })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(detachedSummary)))

    await act(async () => {
      root.render(createElement(WorktreeSwitcher))
    })
    await flush()

    expect(host.querySelector('button[aria-label="查看全局工作区与 Git 状态"]')?.textContent).toContain('HEAD@abcdef0')
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="查看全局工作区与 Git 状态"]')!.click()
    })
    expect(host.textContent).toContain('分离头指针 · abcdef0')
    expect(host.textContent).toContain('未配置远端上游')
    act(() => panel(undefined))

    // Unborn branch
    act(() => {
      useGitSummaryStore.setState({
        summary: makeGlobalSummary({ branch: 'main', head_sha: null, upstream: null }),
        error: null,
        loading: false,
      })
    })
    expect(host.querySelector('[data-worktree-git-summary]')?.textContent).toContain('尚无提交')

    // Non-git global vault -> init dispatch
    const hadShowModal = Object.hasOwn(HTMLDialogElement.prototype, 'showModal')
    const hadClose = Object.hasOwn(HTMLDialogElement.prototype, 'close')
    const origShowModal = HTMLDialogElement.prototype.showModal
    const origClose = HTMLDialogElement.prototype.close
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) {
        this.open = true
      },
      close(this: HTMLDialogElement) {
        this.open = false
      },
    })
    try {
      act(() => {
        useGitSummaryStore.setState({
          summary: makeGlobalSummary({ available: false, is_git: false, reason: 'vault_not_git', branch: null, head_sha: null }),
          error: null,
          loading: false,
        })
      })
      expect(host.querySelector('button[aria-label="查看全局工作区与 Git 状态"]')?.textContent).toContain('未启用 Git')
      const initBtn = host.querySelector<HTMLButtonElement>('[data-worktree-git-summary]')!
      expect(initBtn.textContent).toBe('初始化 Git')
      await act(async () => {
        initBtn.click()
      })
      expect(usePendingChatDispatch.getState().pending?.prompt).toBe(GLOBAL_VAULT_INIT_GIT_PROMPT)
      expect(useWorkbench.getState().panel).toBe('chat')
      act(() => {
        panel(undefined)
      })
    } finally {
      if (hadShowModal) HTMLDialogElement.prototype.showModal = origShowModal
      else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
      if (hadClose) HTMLDialogElement.prototype.close = origClose
      else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
    }

    // Service unavailable (DirectoryWorkspace / project-admin absent) keeps global bar visible.
    act(() => {
      useExtensions.setState({ loaded: true, extensions: [], globalExtensions: [], notice: '' })
    })
    expect(host.querySelector('[data-global-status-bar]')).not.toBeNull()
    expect(host.querySelector('[data-worktree-git-summary]')).toBeNull()
    expect(host.querySelector('[data-global-host-status]')?.textContent).toBe('空闲')
  })

  it('persists global collapse state, updates command title, and avoids rendering global bar in legacy mode', async () => {
    const { setWorktreeBarCollapsed, WORKTREE_BAR_COLLAPSED_KEY } = await import('../components/WorktreeSwitcher')
    const { buildCommands } = await import('./commands')

    vi.stubGlobal('zen', {
      getAppInfo: () => ({ runtime: 'web' }),
      getCapabilities: () => ({}),
      getAppUpdateState: async () => null,
      onAppUpdateState: () => () => {},
      onVaultChange: () => () => {},
    })
    switchToGlobal(null, true)
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    try {
      await act(async () => {
        root.render(createElement(WorktreeSwitcher))
      })
      // Avoid fake idle flash before overview arrives.
      expect(host.querySelector('[data-global-host-status]')).toBeNull()
      expect(buildCommands().find((c) => c.id === 'app.worktreeBar')?.title).toBe('显示/隐藏全局状态栏')

      const collapseBtn = host.querySelector<HTMLButtonElement>('[data-worktree-bar-collapse]')!
      await act(async () => {
        collapseBtn.click()
      })
      expect(localStorage.getItem(WORKTREE_BAR_COLLAPSED_KEY)).toBe('true')
      expect(host.querySelector('[data-global-status-bar]')).toBeNull()
    } finally {
      setWorktreeBarCollapsed(false)
    }

    // Legacy mode (sup.global=true, webWorkspace.scope='project', no project/retained/section) stays null.
    Object.assign(webWorkspaceMock, { mode: 'legacy', scope: 'project', projectId: null })
    supState.global = true
    supState.overview = { ...makeOverview(), fleet: [] }
    for (const cb of supState.listeners) cb()
    await act(async () => {
      root.render(createElement(WorktreeSwitcher))
    })
    expect(host.querySelector('[data-global-status-bar]')).toBeNull()
    expect(host.firstChild).toBeNull()
  })

  it('toggles git sidebar consistently in project and global modes while keeping popover action explicit open', async () => {
    const { useProjectTerminal } = await import('./project-terminal-state')

    // 1. Project mode toggle cycle
    const projSummary: GitSummary = {
      checkout: '/repo/feat',
      primary_root: '/repo/main',
      is_primary: false,
      vault_mode: 'mounted',
      drift: { drift_state: 'aligned', current_code_sha: 'abc1234', last_checkpoint: null },
      code: { available: true, reason: null, is_git: true, branch: 'feat/git-panel', head_sha: 'abc1234000000000000000000000000000000000', detached: false, upstream: null, ahead: 0, behind: 0, operation: null, changed_count: 2, staged_count: 0, unstaged_count: 2, untracked_count: 0, conflict_count: 0 },
      vault: { available: true, reason: null, is_git: true, shared_across_worktrees: true, inline_with_code: false, branch: 'maxa-vault', head_sha: 'def5678000000000000000000000000000000000', detached: false, upstream: null, ahead: 0, behind: 0, operation: null, changed_count: 1, staged_count: 0, unstaged_count: 1, untracked_count: 0, plane_a_changed_count: 0, conflict_count: 0 },
      badge: { total_count: 3, has_conflicts: false },
    }
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(projSummary)))
    act(() => {
      useStore.setState({ sidebarOpen: false, sidebarPanel: 'knowledge' })
      useProjectTerminal.getState().setOpen(true)
    })
    await act(async () => {
      root.render(createElement(WorktreeSwitcher))
    })
    await flush()

    const projBtn = host.querySelector<HTMLButtonElement>('[data-worktree-git-summary]')!
    expect(projBtn.getAttribute('aria-pressed')).toBe('false')
    expect(projBtn.title).toContain('点击打开版本控制')

    // Closed -> opens git sidebar and closes terminal popover
    await act(async () => { projBtn.click() })
    expect(useStore.getState().sidebarOpen).toBe(true)
    expect(useStore.getState().sidebarPanel).toBe(PROJECT_ADMIN_GIT_PANEL)
    expect(useProjectTerminal.getState().open).toBe(false)
    expect(projBtn.getAttribute('aria-pressed')).toBe('true')
    expect(projBtn.title).toContain('点击收起版本控制')

    // Open on git -> hides sidebar without reopening terminal popover
    act(() => { useProjectTerminal.getState().setOpen(true) })
    await act(async () => { projBtn.click() })
    expect(useStore.getState().sidebarOpen).toBe(false)
    expect(useProjectTerminal.getState().open).toBe(true)
    expect(projBtn.getAttribute('aria-pressed')).toBe('false')
    expect(projBtn.title).toContain('点击打开版本控制')

    // Open on another sidebar view -> switches to git, second click hides
    act(() => { useStore.setState({ sidebarOpen: true, sidebarPanel: 'knowledge' }) })
    await act(async () => { projBtn.click() })
    expect(useStore.getState().sidebarOpen).toBe(true)
    expect(useStore.getState().sidebarPanel).toBe(PROJECT_ADMIN_GIT_PANEL)
    expect(useProjectTerminal.getState().open).toBe(false)
    await act(async () => { projBtn.click() })
    expect(useStore.getState().sidebarOpen).toBe(false)

    // 2. Global mode toggle cycle (plus hash cleanup and explicit popover open)
    switchToGlobal()
    const gSummary = makeGlobalSummary({ changed_count: 1, untracked_count: 1 })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(gSummary)))
    act(() => {
      useGitSummaryStore.setState({ summary: gSummary, checkout: '/home/u/.maxa', error: null, loading: false, updatedAt: Date.now() })
      useStore.setState({ sidebarOpen: true, sidebarPanel: 'knowledge' })
      useProjectTerminal.getState().setOpen(true)
    })
    await flush()

    const globalBtn = host.querySelector<HTMLButtonElement>('[data-worktree-git-summary]')!
    expect(globalBtn.getAttribute('aria-pressed')).toBe('false')
    expect(globalBtn.title).toContain('点击打开版本控制')

    // Open on knowledge -> switches to git and closes terminal
    await act(async () => { globalBtn.click() })
    expect(useStore.getState().sidebarOpen).toBe(true)
    expect(useStore.getState().sidebarPanel).toBe(PROJECT_ADMIN_GIT_PANEL)
    expect(useProjectTerminal.getState().open).toBe(false)
    expect(globalBtn.getAttribute('aria-pressed')).toBe('true')
    expect(globalBtn.title).toContain('点击收起版本控制')

    // Popover "打开版本控制" stays explicit open even when git sidebar is already open
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="查看全局工作区与 Git 状态"]')!.click()
    })
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-global-open-git]')!.click()
    })
    expect(useStore.getState().sidebarOpen).toBe(true)
    expect(useStore.getState().sidebarPanel).toBe(PROJECT_ADMIN_GIT_PANEL)

    // Open on git with matching hash -> hides sidebar and clears hash
    history.replaceState(history.state, '', '#ext/project-admin/git')
    await act(async () => { globalBtn.click() })
    expect(useStore.getState().sidebarOpen).toBe(false)
    expect(location.hash).toBe('')
    expect(globalBtn.getAttribute('aria-pressed')).toBe('false')
    expect(globalBtn.title).toContain('点击打开版本控制')

    // Re-click from closed -> opens git sidebar again
    await act(async () => { globalBtn.click() })
    expect(useStore.getState().sidebarOpen).toBe(true)
    expect(useStore.getState().sidebarPanel).toBe(PROJECT_ADMIN_GIT_PANEL)

    useProjectTerminal.getState().setOpen(false)
  })

  it('aligns project git summary styling (clean, per-plane dirty, conflict, operation, pressed) with global bar', async () => {
    const makeProjSummary = (
      codePatch: Partial<GitSummary['code']> = {},
      vaultPatch: Partial<GitSummary['vault']> = {},
    ): GitSummary => {
      const code: GitSummary['code'] = {
        available: true,
        reason: null,
        is_git: true,
        branch: 'master',
        head_sha: 'abc1234000000000000000000000000000000000',
        detached: false,
        upstream: null,
        ahead: 0,
        behind: 0,
        operation: null,
        changed_count: 0,
        staged_count: 0,
        unstaged_count: 0,
        untracked_count: 0,
        conflict_count: 0,
        ...codePatch,
      }
      const vault: GitSummary['vault'] = {
        available: true,
        reason: null,
        is_git: true,
        shared_across_worktrees: true,
        inline_with_code: false,
        branch: 'maxa-vault',
        head_sha: 'def5678000000000000000000000000000000000',
        detached: false,
        upstream: null,
        ahead: 0,
        behind: 0,
        operation: null,
        changed_count: 0,
        staged_count: 0,
        unstaged_count: 0,
        untracked_count: 0,
        plane_a_changed_count: 0,
        conflict_count: 0,
        ...vaultPatch,
      }
      return {
        checkout: '/repo/feat',
        primary_root: '/repo/main',
        is_primary: false,
        vault_mode: 'mounted',
        drift: { drift_state: 'aligned', current_code_sha: null, last_checkpoint: null },
        code,
        vault,
        badge: {
          total_count: code.changed_count + vault.changed_count,
          has_conflicts: code.conflict_count + vault.conflict_count > 0,
        },
      }
    }

    const clean = makeProjSummary()
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(clean)))
    act(() => {
      useStore.setState({ sidebarOpen: false, sidebarPanel: 'knowledge' })
    })
    await act(async () => {
      root.render(createElement(WorktreeSwitcher))
    })
    await flush()

    const btn = () => host.querySelector<HTMLButtonElement>('[data-worktree-git-summary]')!
    const codeEl = () => btn().querySelector<HTMLElement>('[data-git-plane="code"]')!
    const vaultEl = () => btn().querySelector<HTMLElement>('[data-git-plane="vault"]')!

    // Clean state
    expect(btn().className).toContain('inline-flex')
    expect(btn().className).toContain('text-ink-500')
    expect(btn().className).not.toContain('bg-paper-200/70')
    expect(codeEl().dataset.gitState).toBe('clean')
    expect(vaultEl().dataset.gitState).toBe('clean')
    expect(btn().querySelector('[data-git-dirty-dot]')).toBeNull()
    expect(btn().querySelector('[data-git-conflict-dot]')).toBeNull()
    expect(btn().textContent).toBe('项目 0 · 知识库 0')

    // Single-plane dirty (code dirty, vault clean)
    act(() => {
      useGitSummaryStore.setState({ summary: makeProjSummary({ changed_count: 3 }), checkout: '/repo/feat', error: null, loading: false, updatedAt: Date.now() })
    })
    expect(btn().className).toContain('text-ink-700')
    expect(codeEl().dataset.gitState).toBe('dirty')
    expect(codeEl().className).toContain('text-ink-700')
    expect(codeEl().querySelector('[data-git-dirty-dot]')).not.toBeNull()
    expect(vaultEl().dataset.gitState).toBe('clean')
    expect(vaultEl().className).toContain('text-ink-500')
    expect(vaultEl().querySelector('[data-git-dirty-dot]')).toBeNull()

    // Conflict on code + dirty on vault + deduplicated active operation pill + pressed highlight
    act(() => {
      useStore.setState({ sidebarOpen: true, sidebarPanel: PROJECT_ADMIN_GIT_PANEL })
      useGitSummaryStore.setState({
        summary: makeProjSummary(
          { changed_count: 2, conflict_count: 1, operation: 'rebase' },
          { changed_count: 1, operation: 'rebase' },
        ),
        checkout: '/repo/feat',
        error: null,
        loading: false,
        updatedAt: Date.now(),
      })
    })
    expect(btn().className).toContain('font-medium')
    expect(btn().className).toContain('text-red-600')
    expect(btn().className).toContain('bg-paper-200/70')
    expect(btn().querySelectorAll('[data-git-operation]')).toHaveLength(1)
    expect(btn().querySelector('[data-git-operation]')?.textContent).toBe('rebase 中')
    expect(codeEl().dataset.gitState).toBe('conflict')
    expect(codeEl().className).toContain('text-red-600')
    expect(codeEl().querySelector('[data-git-conflict-dot]')).not.toBeNull()
    expect(vaultEl().dataset.gitState).toBe('dirty')
    expect(vaultEl().className).toContain('text-ink-700')
    expect(vaultEl().querySelector('[data-git-dirty-dot]')).not.toBeNull()
    expect(btn().textContent).toContain('项目 2 · 知识库 1 · 冲突')
  })

  it('appends refresh=1 on force refresh, reacts to visibilitychange/git_changed/400ms vault debounce, and bridges notifyGitMutated/onGitChanged without self-loop', async () => {
    vi.useFakeTimers()
    const prevExtensions = useExtensions.getState().extensions
    const prevVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    const prevOnVaultChange = window.zen.onVaultChange
    const vaultCbs = new Set<(ev: import('@shared/ipc').VaultChangeEvent) => void>()
    const emitVault = (ev: import('@shared/ipc').VaultChangeEvent) => {
      for (const cb of vaultCbs) cb(ev)
    }
    window.zen.onVaultChange = (cb) => {
      vaultCbs.add(cb)
      return () => {
        vaultCbs.delete(cb)
      }
    }
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })

    const fetchUrls: string[] = []
    const makeSummary = (count: number): GitSummary => ({
      checkout: '/repo/main',
      primary_root: '/repo/main',
      is_primary: true,
      vault_mode: 'mounted',
      drift: { drift_state: 'aligned', current_code_sha: null, last_checkpoint: null },
      code: { available: true, reason: null, is_git: true, branch: 'master', head_sha: 'abc1234', detached: false, upstream: null, changed_count: count, staged_count: 0, unstaged_count: count, untracked_count: 0, conflict_count: 0, ahead: 0, behind: 0, operation: null },
      vault: { available: true, reason: null, is_git: true, shared_across_worktrees: true, inline_with_code: false, branch: 'maxa-vault', head_sha: 'def5678', detached: false, upstream: null, changed_count: 0, staged_count: 0, unstaged_count: 0, untracked_count: 0, plane_a_changed_count: 0, conflict_count: 0, ahead: 0, behind: 0, operation: null },
      badge: { total_count: count, has_conflicts: false },
    })
    let seq = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      fetchUrls.push(String(input))
      return Response.json(makeSummary(++seq))
    }))

    const projectAdminExt: Extension = {
      name: 'project-admin',
      source: 'project',
      error: null,
      service: true,
      views: [{ id: 'git', title: 'Git', slot: 'sidebar' }],
    }
    const otherExt: Extension = {
      name: 'other-ext',
      source: 'project',
      error: null,
      views: [],
    }

    function SyncHarness({ checkout }: { checkout: string }) {
      useGitSummarySync(checkout)
      return null
    }

    try {
      act(() => {
        useExtensions.setState({ extensions: [projectAdminExt, otherExt], loaded: true })
        useGitSummaryStore.setState({ summary: null, checkout: null, error: null, loading: false, updatedAt: 0 })
      })

      // 1. Direct refreshGitSummary query param contract: force adds refresh=1, non-force omits it.
      await act(async () => {
        await refreshGitSummary('/repo/main', { force: false })
      })
      expect(fetchUrls.at(-1)).toContain('checkout=%2Frepo%2Fmain')
      expect(fetchUrls.at(-1)).not.toContain('refresh=1')
      await act(async () => {
        await refreshGitSummary('/repo/main', { force: true })
      })
      expect(fetchUrls.at(-1)).toContain('checkout=%2Frepo%2Fmain')
      expect(fetchUrls.at(-1)).toContain('refresh=1')

      // 2. Mount useGitSummarySync and verify initial forced fetch.
      await act(async () => {
        root.render(createElement(SyncHarness, { checkout: '/repo/main' }))
      })
      expect(fetchUrls.length).toBeGreaterThanOrEqual(3)
      expect(fetchUrls.at(-1)).toContain('refresh=1')

      // 3. ExtensionHost bridge: self-loop guard + cross-extension delivery + api.vault.onChange ignores git_changed.
      const apiAdmin = makeExtensionAPI(projectAdminExt)
      const apiOther = makeExtensionAPI(otherExt)
      const adminGitCb = vi.fn()
      const otherGitCb = vi.fn()
      const adminVaultCb = vi.fn()
      const offAdmin = apiAdmin.workspace.onGitChanged(adminGitCb)
      const offOther = apiOther.workspace.onGitChanged(otherGitCb)
      const offAdminVault = apiAdmin.vault.onChange('', adminVaultCb)
      void offAdminVault

      const beforeNotify = fetchUrls.length
      act(() => {
        apiAdmin.workspace.notifyGitMutated()
      })
      expect(fetchUrls.length).toBe(beforeNotify + 1)
      expect(fetchUrls.at(-1)).toContain('refresh=1')
      expect(adminGitCb).not.toHaveBeenCalled()
      expect(otherGitCb).toHaveBeenCalledTimes(1)

      // 4. WebSocket git_changed event triggers immediate force refresh + notifies ALL onGitChanged listeners (not api.vault.onChange).
      const beforeWs = fetchUrls.length
      act(() => {
        emitVault({ kind: 'change', path: '', folder: 'inbox', scope: 'git_changed', type: 'git_changed' })
      })
      expect(fetchUrls.length).toBe(beforeWs + 1)
      expect(fetchUrls.at(-1)).toContain('refresh=1')
      expect(adminGitCb).toHaveBeenCalledTimes(1)
      expect(otherGitCb).toHaveBeenCalledTimes(2)
      expect(adminVaultCb).not.toHaveBeenCalled()

      // 5. Normal vault change event is debounced 400ms then force-refreshes with refresh=1.
      const beforeVault = fetchUrls.length
      act(() => {
        emitVault({ kind: 'change', path: 'inbox/a.md', folder: 'inbox', scope: 'content' })
        vi.advanceTimersByTime(399)
      })
      expect(fetchUrls.length).toBe(beforeVault)
      act(() => {
        vi.advanceTimersByTime(2)
      })
      expect(fetchUrls.length).toBe(beforeVault + 1)
      expect(fetchUrls.at(-1)).toContain('refresh=1')

      // 6. visibilitychange to visible triggers immediate force refresh.
      const beforeVis = fetchUrls.length
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
      expect(fetchUrls.length).toBe(beforeVis + 1)
      expect(fetchUrls.at(-1)).toContain('refresh=1')

      // 7. Window ZEN_GIT_MUTATED triggers force refresh and notifies remaining subscribers; unsubscribe stops delivery.
      offOther()
      const beforeWin = fetchUrls.length
      act(() => {
        window.dispatchEvent(new Event(ZEN_GIT_MUTATED_EVENT))
      })
      expect(fetchUrls.length).toBe(beforeWin + 1)
      expect(adminGitCb).toHaveBeenCalledTimes(2)
      expect(otherGitCb).toHaveBeenCalledTimes(2)
      offAdmin()
      offAdminVault()
    } finally {
      vi.useRealTimers()
      window.zen.onVaultChange = prevOnVaultChange
      if (prevVisibility) Object.defineProperty(document, 'visibilityState', prevVisibility)
      act(() => {
        useExtensions.setState({ extensions: prevExtensions })
        useGitSummaryStore.setState({ summary: null, checkout: null, error: null, loading: false, updatedAt: 0 })
      })
    }
  })
})
