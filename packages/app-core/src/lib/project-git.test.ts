// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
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
  formatReviewCommentsPrompt,
  getReviewComments,
  openGitSourceFile,
  PROJECT_ADMIN_GIT_PANEL,
  removeReviewComment,
  useExtensionViewBadges,
  useGitReviewComments,
  useGitSummaryStore,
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
  overview: undefined as SupervisorOverview | undefined,
  listeners: new Set<() => void>(),
}))

vi.mock('../components/supervisor/feed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/supervisor/feed')>()
  const snapshot = () => ({
    global: false,
    base: '/host/p/proj-1/api/supervisor/v1',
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
  webWorkspace: {
    mode: 'multi-project',
    scope: 'project',
    projectId: 'proj-1',
    key: 'proj-1',
    deploymentBase: '/host',
    workspaceBase: '/host/p/proj-1',
    apiBase: '/host/p/proj-1/api',
    hostApiBase: '/host/api',
  },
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
            code: { available: true, is_git: true, branch: 'feat/git-panel', detached: false, ahead: 2, behind: 0, changed_count: 4, conflict_count: 0 },
            vault: { available: true, is_git: true, shared_across_worktrees: true, inline_with_code: false, branch: 'maxa-vault', ahead: 0, behind: 0, changed_count: 2, plane_a_changed_count: 1, conflict_count: 0 },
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
            code: { available: isGit, is_git: isGit, branch: isGit ? 'feat/git-panel' : null, detached: false, ahead: 0, behind: 0, changed_count: 0, conflict_count: 0 },
            vault: { available: true, is_git: true, shared_across_worktrees: true, inline_with_code: false, branch: 'maxa-vault', ahead: 0, behind: 0, changed_count: 0, plane_a_changed_count: 0, conflict_count: 0 },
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
          code: { available: false, is_git: false, branch: null, detached: false, ahead: 0, behind: 0, changed_count: 0, conflict_count: 0 },
          vault: { available: true, is_git: true, shared_across_worktrees: true, inline_with_code: false, branch: 'maxa-vault', ahead: 0, behind: 0, changed_count: 0, plane_a_changed_count: 0, conflict_count: 0 },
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
    const discardBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === '丢弃此块')!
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
