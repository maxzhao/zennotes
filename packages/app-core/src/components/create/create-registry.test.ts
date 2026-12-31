// @vitest-environment jsdom
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import type { Extension } from '../ExtensionHost'
import { useExtensions } from '../ExtensionHost'
import {
  executeCreateItem,
  resetCreateNonceForTest,
  resolveCreatableItems,
  type CreateRegistryContext,
} from './create-registry'
import { GlobalCreateMenu } from './GlobalCreateMenu'
import * as navLink from '../../lib/navigate-maxa-link'
import * as projectGit from '../../lib/project-git'
import * as feed from '../supervisor/feed'
import { chatTabPath } from '@shared/web-chat'
import { useStore } from '../../store'
import { acquire, existingChannel } from '../sessions/channel'
import { clearChatLayout, useChatLayout } from '../sessions/layout'
import { setPendingChatDispatch, usePendingChatDispatch } from '../sessions/pending-dispatch'

const project: SupervisorProject = {
  project_id: 'alpha',
  name: 'Alpha',
  project_root: '/alpha',
  zennotes_slug: 'alpha',
  registry_revision: 1,
  automation_tier: 'supervised',
  enabled: true,
  available: true,
  availability_error: null,
  worktree_scope: 'repository',
  checkouts: [
    {
      path: '/alpha',
      branch: 'main',
      label: 'main',
      is_primary: true,
      dirty: false,
      ahead: 0,
      behind: 0,
      available: true,
      error: null,
      responsibility: '',
      host_state: 'ready',
      locked_by_local_nvim: false,
      occupancy: null,
    },
  ],
  approved_checkouts: [{ path: '/alpha', available: true, error: null }],
  open_mandates: 0,
  active_mandates: 0,
}

const pipelineExt: Extension = {
  name: 'pipeline-admin',
  source: 'global',
  scope: 'project',
  title: '流水线',
  views: [
    { id: 'pipelines', title: '流水线', slot: 'sidebar' },
    { id: 'workbench', title: '工作台', slot: 'workbench' },
  ],
  create_items: [
    {
      id: 'pipeline',
      title: '新建流水线',
      description: '从蓝图创建流水线',
      group: 'automation',
      icon: 'pipelines',
      workspaces: ['project'],
      order: 20,
      when: 'writable',
      action: { kind: 'open_view', view: 'pipelines', query: { create: '1' } },
    },
  ],
  error: null,
  version: 'v1',
  apiBase: '/p/alpha/api',
}

const taskExt: Extension = {
  name: 'task-admin',
  source: 'global',
  scope: 'project',
  title: 'TaskAdmin',
  views: [{ id: 'board', title: '任务' }],
  create_items: [
    {
      id: 'task',
      title: '新建任务',
      group: 'automation',
      workspaces: ['global', 'project'],
      order: 10,
      action: {
        kind: 'chat_draft',
        prompt: '帮我拆解并创建一个新任务',
        view: 'board',
        query: { tab: 'all' },
      },
    },
  ],
  error: null,
  version: 'v1',
  apiBase: '/p/alpha/api',
}

function makeCtx(overrides: Partial<CreateRegistryContext> = {}): CreateRegistryContext {
  return {
    workspace: 'project',
    locale: 'zh-CN',
    project,
    tree: project.checkouts[0],
    gitSummary: null,
    projectAdminReady: true,
    extensions: [pipelineExt, taskExt],
    globalExtensions: [],
    hasVault: true,
    workflowsEnabled: false,
    createWorktreePrompt: 'create wt',
    globalInitGitPrompt: 'init git',
    ...overrides,
  }
}

describe('create-registry and GlobalCreateMenu', () => {
  let host: HTMLElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    resetCreateNonceForTest()
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    useExtensions.setState({ extensions: [pipelineExt, taskExt], globalExtensions: [], loaded: true, notice: '' })
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useExtensions.setState({ extensions: [], globalExtensions: [], loaded: false, notice: '' })
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('merges core and extension create_items by workspace without singleton leakage', () => {
    const singleton: Extension = {
      name: 'media-use',
      source: 'global',
      scope: 'singleton',
      title: 'Media',
      views: [{ id: 'home', title: 'Home' }],
      create_items: [
        {
          id: 'bad-project-item',
          title: '不应出现在项目',
          workspaces: ['project'],
          action: { kind: 'open_view', view: 'home' },
        },
      ],
      error: null,
    }
    const projectItems = resolveCreatableItems(makeCtx({ workspace: 'project', globalExtensions: [singleton] }))
    expect(projectItems.some((i) => i.id === 'core:chat')).toBe(true)
    expect(projectItems.some((i) => i.id === 'ext:pipeline-admin:pipeline')).toBe(true)
    expect(projectItems.some((i) => i.id === 'ext:task-admin:task')).toBe(true)
    expect(projectItems.some((i) => i.id.includes('media-use'))).toBe(false)

    const globalItems = resolveCreatableItems(makeCtx({ workspace: 'global', extensions: [pipelineExt, taskExt] }))
    expect(globalItems.some((i) => i.id === 'ext:pipeline-admin:pipeline')).toBe(false)
    expect(globalItems.some((i) => i.id === 'ext:task-admin:task')).toBe(true)
  })

  it('disables writable items on observe-tier projects', () => {
    const items = resolveCreatableItems(
      makeCtx({ project: { ...project, automation_tier: 'observe' } }),
    )
    const pipeline = items.find((i) => i.id === 'ext:pipeline-admin:pipeline')
    expect(pipeline?.disabled).toBe(true)
    expect(pipeline?.disabledReason).toContain('只读')
  })

  it('dispatches open_view with create_nonce and chat_draft without auto-sending', async () => {
    const navSpy = vi.spyOn(navLink, 'navigateMaxaLink').mockReturnValue({ ok: true })
    const dispatchSpy = vi
      .spyOn(projectGit, 'dispatchToChatFromWorkspace')
      .mockReturnValue({ mode: 'existing', sessionKey: 'web:chat:1', targetCheckout: '/alpha' })
    const ctx = makeCtx()
    const items = resolveCreatableItems(ctx)

    await executeCreateItem(items.find((i) => i.id === 'ext:pipeline-admin:pipeline')!, ctx)
    expect(navSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          kind: 'ext',
          name: 'pipeline-admin',
          view: 'pipelines',
          search: expect.stringMatching(/^\?create=1&create_nonce=/),
        }),
      }),
      { source: 'extension' },
    )

    await executeCreateItem(items.find((i) => i.id === 'ext:task-admin:task')!, ctx)
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: '帮我拆解并创建一个新任务', dockSide: true }),
      'alpha',
    )
    expect(navSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          kind: 'ext',
          name: 'task-admin',
          view: 'board',
          search: '?tab=all',
        }),
      }),
      { source: 'extension' },
    )
  })

  it('docks a main-pane chat session into right ChatSide and omits default ?create query on chat_draft companion views', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    vi.spyOn(feed, 'currentSupervisor').mockReturnValue({
      global: false,
      base: '/p/alpha/api/supervisor/v1',
      overview: { fleet: [project] },
    } as never)
    const navSpy = vi.spyOn(navLink, 'navigateMaxaLink').mockReturnValue({ ok: true })
    const closeTabSpy = vi.spyOn(useStore.getState(), 'closeTabInPane').mockResolvedValue()
    const prevLayout = useStore.getState().paneLayout
    const prevActivePane = useStore.getState().activePaneId
    clearChatLayout()
    setPendingChatDispatch(null)

    const taskNoQueryExt: Extension = {
      ...taskExt,
      create_items: [
        {
          id: 'task',
          title: '新建任务',
          group: 'automation',
          workspaces: ['global', 'project'],
          order: 10,
          action: {
            kind: 'chat_draft',
            prompt: '帮我拆解并创建一个新任务',
            view: 'board',
          },
        },
      ],
    }
    const sessionKey = 'web:chat:main-only'
    const chan = acquire(sessionKey, '/p/alpha/api/supervisor/v1')
    chan.state.setState({
      session: {
        session_key: sessionKey,
        title: '主窗格会话',
        channel: 'web',
        archived: false,
        project_id: 'alpha',
        checkout: '/alpha',
        checkout_branch: 'main',
        is_primary_checkout: true,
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
    const tabPath = chatTabPath(sessionKey)
    useStore.setState({
      paneLayout: {
        kind: 'leaf',
        id: 'pane-main',
        tabs: [tabPath],
        activeTab: tabPath,
        pinnedTabs: [],
      },
      activePaneId: 'pane-main',
    })

    try {
      const ctx = makeCtx({ extensions: [taskNoQueryExt] })
      const items = resolveCreatableItems(ctx)
      await executeCreateItem(items.find((i) => i.id === 'ext:task-admin:task')!, ctx)

      expect(useChatLayout.getState().sides[sessionKey]).toBe('dock')
      expect(useChatLayout.getState().visible).toBe(sessionKey)
      expect(useChatLayout.getState().sideFocused).toBe(true)
      expect(existingChannel(sessionKey)?.draft).toBe('帮我拆解并创建一个新任务')
      expect(closeTabSpy).toHaveBeenCalledWith('pane-main', tabPath)
      expect(navSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({
            kind: 'ext',
            name: 'task-admin',
            view: 'board',
            search: '',
          }),
        }),
        { source: 'extension' },
      )

      // When no matching open session exists, pending dispatch also preserves dockSide: true.
      clearChatLayout()
      useStore.setState({
        paneLayout: {
          kind: 'leaf',
          id: 'pane-main',
          tabs: [],
          activeTab: null,
          pinnedTabs: [],
        },
        activePaneId: 'pane-main',
      })
      await executeCreateItem(items.find((i) => i.id === 'ext:task-admin:task')!, ctx)
      expect(usePendingChatDispatch.getState().pending).toMatchObject({
        prompt: '帮我拆解并创建一个新任务',
        dockSide: true,
      })
    } finally {
      clearChatLayout()
      setPendingChatDispatch(null)
      useStore.setState({ paneLayout: prevLayout, activePaneId: prevActivePane })
    }
  })

  it('opens GlobalCreateMenu and filters items interactively', async () => {
    await act(async () => {
      root.render(h(GlobalCreateMenu))
    })
    const trigger = host.querySelector<HTMLButtonElement>('[data-global-create-trigger]')!
    expect(trigger).not.toBeNull()
    await act(async () => {
      trigger.click()
    })
    const popover = host.querySelector('[data-global-create-popover]')
    expect(popover).not.toBeNull()
    expect(host.querySelector('[data-create-item="ext:pipeline-admin:pipeline"]')).not.toBeNull()

    const input = host.querySelector<HTMLInputElement>('[data-global-create-filter]')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, '流水线')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host.querySelector('[data-create-item="ext:pipeline-admin:pipeline"]')).not.toBeNull()
    expect(host.querySelector('[data-create-item="core:chat"]')).toBeNull()
  })
})
