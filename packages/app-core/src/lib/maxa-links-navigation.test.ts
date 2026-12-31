// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteContent, NoteMeta, VaultInfo } from '@shared/ipc'
import type { SupervisorOverview } from '@zennotes/bridge-contract/supervisor'
import { parseMaxaLink } from '@shared/maxa-links'
import { APPROVALS_TAB_PATH } from '@shared/workspace-tools'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { chatTabPath } from '@shared/web-chat'
import { projectDiffTab, projectTab } from '@shared/workbench'

const supState = vi.hoisted(() => ({
  global: false,
  base: '/p/alpha/api/supervisor/v1',
  overview: undefined as SupervisorOverview | undefined,
  listeners: new Set<() => void>(),
}))

const mockWorkspace = vi.hoisted(() => ({
  mode: 'multi-project' as 'multi-project' | 'legacy',
  scope: 'project' as 'project' | 'global',
  projectId: 'proj-alpha' as string | null,
  deploymentBase: '',
  workspaceBase: '/p/alpha',
  apiBase: '/p/alpha/api',
  hostApiBase: '/api',
  globalURL: '/',
  key: ':proj-alpha',
}))

vi.mock('./web-workspace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./web-workspace')>()
  return {
    ...actual,
    webWorkspace: mockWorkspace,
  }
})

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

import { useStore } from '../store'
import { getShellSnapshot } from '../shell'
import { ExtensionRuntime, useExtensions, type Extension } from '../components/ExtensionHost'
import { useToastStore } from './toast'
import { navigateWorkspace, PopupBlockedError } from './web-workspace'
import { navigateMaxaLink } from './navigate-maxa-link'
import { makeLeaf } from './pane-layout'
import { useApprovalSelection, useScheduleJumpTarget, useSessionJumpTarget } from '../components/sessions/navigation'

const alphaOverview: SupervisorOverview = {
  fleet: [
    {
      project_id: 'proj-alpha',
      name: 'Alpha',
      zennotes_slug: 'alpha',
      project_root: '/alpha',
      enabled: true,
      available: true,
      checkouts: [
        {
          path: '/alpha',
          branch: 'main',
          is_primary: true,
          available: true,
          dirty: false,
        },
      ],
    } as never,
    {
      project_id: 'proj-beta',
      name: 'Beta',
      zennotes_slug: 'beta',
      project_root: '/beta',
      enabled: true,
      available: true,
      checkouts: [
        {
          path: '/beta',
          branch: 'main',
          is_primary: true,
          available: true,
          dirty: false,
        },
      ],
    } as never,
  ],
  needs_you: [],
  active_mandates: [],
} as never

function makeNoteMeta(path: string): NoteMeta {
  return {
    path,
    title: path.split('/').pop()!.replace(/\.md$/, ''),
    folder: 'inbox',
    siblingOrder: 0,
    createdAt: 0,
    updatedAt: 0,
    size: 0,
    tags: [],
    wikilinks: [],
    hasAttachments: false,
    assetEmbeds: [],
    excerpt: '',
  }
}

function makeNoteContent(path: string): NoteContent {
  return { ...makeNoteMeta(path), body: `# ${path}\n` }
}

const vault: VaultInfo = {
  root: '/alpha/.maxa',
  name: 'alpha',
}

const pipelineExt: Extension = {
  name: 'pipeline-admin',
  source: 'global',
  scope: 'project',
  views: [{ id: 'workbench', title: 'Workbench', slot: 'workbench' }],
  error: null,
}

const taskExt: Extension = {
  name: 'task-admin',
  source: 'global',
  scope: 'project',
  views: [{ id: 'board', title: 'Board', slot: 'tab' }],
  error: null,
}

const gitExt: Extension = {
  name: 'project-admin',
  source: 'global',
  scope: 'project',
  views: [
    { id: 'git', title: 'Git', slot: 'sidebar' },
    { id: 'files', title: 'Files', slot: 'sidebar' },
  ],
  error: null,
}

describe('maxa:// same-workspace Back/Forward history and cross-workspace new-tab cold start', () => {
  const prevZen = window.zen
  let originalState: ReturnType<typeof useStore.getState>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    originalState = useStore.getState()
    supState.global = false
    supState.overview = alphaOverview
    supState.listeners.clear()
    sessionStorage.clear()
    useToastStore.setState({ toasts: [] })
    useApprovalSelection.setState({ id: '', all: false })
    useScheduleJumpTarget.setState({ target: null })
    useSessionJumpTarget.setState({ target: null })
    Object.assign(mockWorkspace, {
      mode: 'multi-project',
      scope: 'project',
      projectId: 'proj-alpha',
      deploymentBase: '',
      workspaceBase: '/p/alpha',
      apiBase: '/p/alpha/api',
      hostApiBase: '/api',
      globalURL: '/',
      key: ':proj-alpha',
    })
    history.replaceState(null, '', '/p/alpha/')
    Object.defineProperty(window, 'zen', {
      configurable: true,
      value: {
        ...prevZen,
        getAppInfo: () => ({ runtime: 'web', version: 'test' }),
        readNote: vi.fn(async (path: string) => makeNoteContent(path)),
      },
    })
    const pane = makeLeaf()
    useStore.setState({
      vault,
      workspaceRestored: true,
      workspaceTransitioning: false,
      notes: [makeNoteMeta('inbox/A.md'), makeNoteMeta('inbox/B.md')],
      assetFiles: [],
      paneLayout: pane,
      activePaneId: pane.id,
      selectedPath: null,
      activeNote: null,
      noteContents: {},
      noteDirty: {},
      noteBackstack: [],
      noteForwardstack: [],
    })
    useExtensions.setState({
      loaded: true,
      extensions: [pipelineExt, taskExt, gitExt],
      globalExtensions: [],
      notice: '',
    })
  })

  afterEach(() => {
    useStore.setState(originalState, true)
    Object.defineProperty(window, 'zen', { configurable: true, value: prevZen })
    useExtensions.setState({ loaded: false, extensions: [], globalExtensions: [], notice: '' })
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('pushes notes, code files, diffs, chats, approvals, and workbench tabs onto Back/Forward history', async () => {
    const fileTab = projectTab({
      project_id: 'proj-alpha',
      checkout: '/alpha',
      path: 'src/app.ts',
      line: 12,
    })
    const diffTab = projectDiffTab({
      plane: 'code',
      project_id: 'proj-alpha',
      target: '/alpha',
      path: 'src/app.ts',
      scope: 'unstaged',
    })
    const chatTab = chatTabPath('sess-1')
    const pipeA = 'ext:pipeline-admin/workbench?slug=pipe-a&phase=p1'
    const pipeB = 'ext:pipeline-admin/workbench?slug=pipe-b&phase=p2'

    await useStore.getState().selectNote('inbox/A.md')
    expect(getShellSnapshot().canGoBack).toBe(false)
    expect(getShellSnapshot().canGoForward).toBe(false)

    expect(navigateMaxaLink('maxa://note/inbox/B.md', { source: 'markdown' })).toEqual({ ok: true })
    await vi.waitFor(() => {
      expect(useStore.getState().selectedPath).toBe('inbox/B.md')
    })
    expect(getShellSnapshot().canGoBack).toBe(true)

    expect(navigateMaxaLink('maxa://file/src/app.ts#L12', { source: 'markdown' })).toEqual({ ok: true })
    expect(useStore.getState().selectedPath).toBe(fileTab)

    expect(navigateMaxaLink('maxa://git/diff/src/app.ts?scope=unstaged', { source: 'markdown' })).toEqual({ ok: true })
    expect(useStore.getState().selectedPath).toBe(diffTab)

    expect(navigateMaxaLink('maxa://chat/sess-1', { source: 'markdown' })).toEqual({ ok: true })
    expect(useStore.getState().selectedPath).toBe(chatTab)

    expect(navigateMaxaLink('maxa://approvals?tab=unread', { source: 'markdown' })).toEqual({ ok: true })
    expect(useStore.getState().selectedPath).toBe(APPROVALS_TAB_PATH)

    expect(navigateMaxaLink('maxa://pipeline/pipe-a?phase=p1', { source: 'markdown' })).toEqual({ ok: true })
    expect(useStore.getState().selectedPath).toBe(pipeA)

    expect(navigateMaxaLink('maxa://pipeline/pipe-b?phase=p2', { source: 'markdown' })).toEqual({ ok: true })
    expect(useStore.getState().selectedPath).toBe(pipeB)
    expect(getShellSnapshot().canGoBack).toBe(true)
    expect(getShellSnapshot().canGoForward).toBe(false)

    const expectedTrail = [pipeA, APPROVALS_TAB_PATH, chatTab, diffTab, fileTab, 'inbox/B.md', 'inbox/A.md']
    for (const expected of expectedTrail) {
      await useStore.getState().jumpToPreviousNote()
      expect(useStore.getState().selectedPath).toBe(expected)
      expect(getShellSnapshot().canGoForward).toBe(true)
    }
    expect(getShellSnapshot().canGoBack).toBe(false)
    expect(location.hash).not.toContain('pipe-b')

    const expectedForward = ['inbox/B.md', fileTab, diffTab, chatTab, APPROVALS_TAB_PATH, pipeA, pipeB]
    for (const expected of expectedForward) {
      await useStore.getState().jumpToNextNote()
      expect(useStore.getState().selectedPath).toBe(expected)
      expect(getShellSnapshot().canGoBack).toBe(true)
    }
    expect(getShellSnapshot().canGoForward).toBe(false)
    expect(location.hash).toBe('#ext/pipeline-admin/workbench?slug=pipe-b&phase=p2')
  })

  it('tracks query hash changes on non-workbench extension tabs across Back/Forward', async () => {
    expect(navigateMaxaLink('maxa://task/T-1?view=board', { source: 'markdown' })).toEqual({ ok: true })
    expect(useStore.getState().selectedPath).toBe('ext:task-admin/board')
    expect(location.hash).toBe('#ext/task-admin/board?task=T-1&view=board')

    expect(navigateMaxaLink('maxa://task/T-2?view=gantt', { source: 'markdown' })).toEqual({ ok: true })
    expect(useStore.getState().selectedPath).toBe('ext:task-admin/board')
    expect(location.hash).toBe('#ext/task-admin/board?task=T-2&view=gantt')
    expect(getShellSnapshot().canGoBack).toBe(true)

    await useStore.getState().jumpToPreviousNote()
    expect(useStore.getState().selectedPath).toBe('ext:task-admin/board')
    expect(location.hash).toBe('#ext/task-admin/board?task=T-1&view=board')
    expect(getShellSnapshot().canGoForward).toBe(true)

    await useStore.getState().jumpToNextNote()
    expect(location.hash).toBe('#ext/task-admin/board?task=T-2&view=gantt')
    expect(getShellSnapshot().canGoForward).toBe(false)
  })

  it('records history when selectNote opens a virtual tab directly', async () => {
    await useStore.getState().selectNote('inbox/A.md')
    await useStore.getState().selectNote(SCHEDULE_TAB_PATH)
    expect(useStore.getState().selectedPath).toBe(SCHEDULE_TAB_PATH)
    expect(getShellSnapshot().canGoBack).toBe(true)

    await useStore.getState().jumpToPreviousNote()
    expect(useStore.getState().selectedPath).toBe('inbox/A.md')
    expect(getShellSnapshot().canGoForward).toBe(true)
  })

  it('opens all cross-workspace maxa:// target kinds in a new tab with complete cold-start URLs and no sessionStorage', () => {
    const mockWin = { opener: window }
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(mockWin as unknown as Window)

    const cases: Array<[string, string]> = [
      [
        'maxa://p/beta/note/specs/a.md#Details',
        `${location.origin}/p/beta/?open=specs%2Fa.md#Details`,
      ],
      [
        'maxa://p/beta/file/src/main.ts?reveal=1#L10-L20',
        `${location.origin}/p/beta/#file/src/main.ts?line=10-20&reveal=1`,
      ],
      [
        'maxa://p/beta/git/commit/abcdef12?plane=vault',
        `${location.origin}/p/beta/#ext/project-admin/git?commit=abcdef12&plane=vault`,
      ],
      [
        'maxa://p/beta/git/diff/src/main.ts?scope=staged',
        `${location.origin}/p/beta/#git/diff/src/main.ts?scope=staged`,
      ],
      [
        'maxa://p/beta/chat/s-1?msg=m-2&pane=side',
        `${location.origin}/p/beta/#chat/s-1?msg=m-2&pane=side`,
      ],
      [
        'maxa://p/beta/approvals?tab=unread&id=ap-1',
        `${location.origin}/p/beta/#approvals?tab=unread&id=ap-1`,
      ],
      [
        'maxa://global/schedule?date=2026-12-31',
        `${location.origin}/#schedule?date=2026-12-31`,
      ],
      [
        'maxa://p/beta/pipeline/combat-v2?phase=p2&tab=stages',
        `${location.origin}/p/beta/#ext/pipeline-admin/workbench?slug=combat-v2&phase=p2&tab=stages`,
      ],
    ]

    for (const [uri, expectedUrl] of cases) {
      openSpy.mockClear()
      mockWin.opener = window
      const res = navigateMaxaLink(parseMaxaLink(uri)!, { source: 'markdown' })
      expect(res).toEqual({ ok: true, reason: 'cross_workspace' })
      expect(openSpy).toHaveBeenCalledWith(expectedUrl, '_blank')
      expect(mockWin.opener).toBeNull()
      expect(sessionStorage.getItem('zen:pending-maxa-link-jump:v1')).toBeNull()
    }
  })

  it('throws PopupBlockedError in navigateWorkspace and shows a fallback toast in navigateMaxaLink when window.open returns null', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    await expect(
      navigateWorkspace('/p/beta/#approvals?tab=unread', { newTab: true }),
    ).rejects.toBeInstanceOf(PopupBlockedError)

    navigateMaxaLink('maxa://p/beta/approvals?tab=unread', { source: 'markdown' })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    const toast = useToastStore.getState().toasts[0]
    expect(toast?.message).toContain('拦截')
    expect(toast?.action?.label).toBe('当前页打开')
  })

  it('retries cold-start #file/ hash route once supervisor overview loads without premature toast', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ extensions: [] })),
    )
    supState.overview = undefined
    const host = document.body.appendChild(document.createElement('div'))
    const root: Root = createRoot(host)
    history.replaceState(null, '', '/p/alpha/#file/src/cold.ts?line=9')
    try {
      await act(async () => {
        root.render(createElement(ExtensionRuntime))
      })
      await act(async () => {
        await vi.waitFor(() => expect(useExtensions.getState().loaded).toBe(true))
      })
      expect(useToastStore.getState().toasts).toEqual([])
      expect(useStore.getState().selectedPath).toBeNull()

      supState.overview = alphaOverview
      await act(async () => {
        for (const listener of supState.listeners) listener()
      })
      expect(useStore.getState().selectedPath).toBe(
        projectTab({
          project_id: 'proj-alpha',
          checkout: '/alpha',
          path: 'src/cold.ts',
          line: 9,
        }),
      )
      expect(useToastStore.getState().toasts).toEqual([])
    } finally {
      act(() => root.unmount())
      host.remove()
    }
  })
})
