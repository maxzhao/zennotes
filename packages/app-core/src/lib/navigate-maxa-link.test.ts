// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatTabPath } from '@shared/web-chat'
import { projectTab } from '@shared/workbench'
import { useStore } from '../store'
import { allLeaves, makeLeaf } from './pane-layout'
import { useToastStore } from './toast'
import {
  ExtensionRuntime,
  ExtensionSidebarPanel,
  ExtensionTab,
  makeExtensionAPI,
  resetExtensionActivationsForTest,
  resetExtensionTabSearchCacheForTest,
  useExtensions,
  type Extension,
} from '../components/ExtensionHost'
import { replaceExtensionHash } from './extension-path'
import { openChatTab, resolveOpenChatKey, useApprovalSelection, useScheduleJumpTarget } from '../components/sessions/navigation'
import { clearChatLayout, moveMain, useChatLayout } from '../components/sessions/layout'
import { resetSummaries, summarize } from '../components/sessions/summary'
import { PlaneContext } from '../components/supervisor/controls'
import { NotificationsPanel } from '../components/supervisor/NotificationsPanel'
import { clientActions } from '../components/sessions/actions'
import { navigateMaxaLink, shouldBlockNonNoteLink } from './navigate-maxa-link'

const sidebarQuerySpy = vi.fn()
let sidebarReplace: ((next: string | URLSearchParams) => void) | null = null

vi.mock('/host/p/demo/api/ext/project-admin/web/index.js?v=test', () => ({
  activate: () => ({
    git: ({ search, query, replaceSearch }: { search: string; query: URLSearchParams; replaceSearch: (next: string | URLSearchParams) => void }) => {
      sidebarReplace = replaceSearch
      sidebarQuerySpy({ search, commit: query.get('commit'), plane: query.get('plane') })
      return createElement(
        'div',
        { 'data-git-panel': '', 'data-commit': query.get('commit') ?? '', 'data-plane': query.get('plane') ?? '' },
        search,
      )
    },
  }),
}))

vi.mock('/host/p/demo/api/ext/zenbundle/web/index.js?v=test', () => ({
  activate: () => ({
    apps: ({ search, query }: { search: string; query: URLSearchParams }) =>
      createElement('div', { 'data-apps-panel': '', 'data-app': query.get('app') ?? '' }, search),
  }),
}))

describe('ExtensionHost reactive sidebar query, tab search cache, hash routes, and link guards', () => {
  let host: HTMLElement
  let root: Root
  const prevZen = window.zen

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    resetExtensionActivationsForTest()
    resetExtensionTabSearchCacheForTest()
    sidebarQuerySpy.mockClear()
    sidebarReplace = null
    useToastStore.setState({ toasts: [] })
    useApprovalSelection.setState({ id: '', all: false })
    useScheduleJumpTarget.setState({ target: null })
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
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
    Object.defineProperty(window, 'zen', {
      configurable: true,
      value: {
        ...prevZen,
        getAppInfo: () => ({ runtime: 'web', version: 'test' }),
        readNote: vi.fn(() => Promise.resolve({ path: '', title: '', body: '' })),
      },
    })
    history.replaceState(null, '', '/host/p/demo/')
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    history.replaceState(null, '', '/')
    useExtensions.setState({ loaded: false, extensions: [], globalExtensions: [], notice: '' })
    Object.defineProperty(window, 'zen', { configurable: true, value: prevZen })
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('passes reactive search, query, plane=vault, and replaceSearch to ExtensionSidebarPanel', async () => {
    const gitExt: Extension = {
      name: 'project-admin',
      source: 'global',
      scope: 'project',
      title: 'Git',
      module: '/host/p/demo/api/ext/project-admin/web/index.js',
      version: 'test',
      views: [{ id: 'git', title: 'Git', slot: 'sidebar' }],
      error: null,
    }
    useExtensions.setState({ loaded: true, extensions: [gitExt], globalExtensions: [], notice: '' })
    history.replaceState(null, '', '/host/p/demo/')

    await act(async () => {
      root.render(createElement(ExtensionSidebarPanel, { panelId: 'ext:project-admin/git' }))
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })

    await act(async () => {
      const res = navigateMaxaLink('maxa://git/commit/6a274390?plane=vault', { source: 'markdown' })
      expect(res).toEqual({ ok: true })
    })
    expect(location.hash).toBe('#ext/project-admin/git?commit=6a274390&plane=vault')
    expect(host.querySelector('[data-git-panel]')?.getAttribute('data-commit')).toBe('6a274390')
    expect(host.querySelector('[data-git-panel]')?.getAttribute('data-plane')).toBe('vault')
    expect(sidebarReplace).not.toBeNull()

    await act(async () => {
      sidebarReplace!(new URLSearchParams({ commit: 'deadbeef', plane: 'vault' }))
    })
    expect(location.hash).toBe('#ext/project-admin/git?commit=deadbeef&plane=vault')
    expect(host.querySelector('[data-git-panel]')?.getAttribute('data-commit')).toBe('deadbeef')
  })

  it('preserves ExtensionTab search across sidebar hash changes and tab switches until the tab closes', async () => {
    const { TabInstanceContext, tabInstanceIdForPaneTab } = await import('./tab-ui-state')
    const appsExt: Extension = {
      name: 'zenbundle',
      source: 'global',
      scope: 'project',
      title: 'Apps',
      module: '/host/p/demo/api/ext/zenbundle/web/index.js',
      version: 'test',
      views: [{ id: 'apps', title: 'Apps', slot: 'tab' }],
      error: null,
    }
    const leaf = makeLeaf(['ext:zenbundle/apps'], 'ext:zenbundle/apps')
    useStore.setState({ paneLayout: leaf, activePaneId: leaf.id })
    const tabCtx = {
      instanceId: tabInstanceIdForPaneTab(leaf.id, 'ext:zenbundle/apps'),
      paneId: leaf.id,
      path: 'ext:zenbundle/apps',
      canonicalPath: 'ext:zenbundle/apps',
      kind: 'pane' as const,
    }
    useExtensions.setState({ loaded: true, extensions: [appsExt], globalExtensions: [], notice: '' })
    history.replaceState(null, '', '/host/p/demo/#ext/zenbundle/apps?app=apps%2Fdemo')

    await act(async () => {
      root.render(createElement(TabInstanceContext.Provider, { value: tabCtx }, createElement(ExtensionTab, { path: 'ext:zenbundle/apps' })))
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(host.querySelector('[data-apps-panel]')?.getAttribute('data-app')).toBe('apps/demo')

    await act(async () => {
      replaceExtensionHash('#ext/project-admin/git?commit=6a274390&plane=vault')
    })
    expect(host.querySelector('[data-apps-panel]')?.getAttribute('data-app')).toBe('apps/demo')

    // Unmount (switch tab) preserves search in tab-ui-state
    act(() => root.unmount())
    root = createRoot(host)
    history.replaceState(null, '', '/host/p/demo/')
    await act(async () => {
      root.render(createElement(TabInstanceContext.Provider, { value: tabCtx }, createElement(ExtensionTab, { path: 'ext:zenbundle/apps' })))
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(host.querySelector('[data-apps-panel]')?.getAttribute('data-app')).toBe('apps/demo')

    // Real tab close clears search
    await useStore.getState().closeTabInPane(leaf.id, 'ext:zenbundle/apps')
    act(() => root.unmount())
    root = createRoot(host)
    await act(async () => {
      root.render(createElement(TabInstanceContext.Provider, { value: tabCtx }, createElement(ExtensionTab, { path: 'ext:zenbundle/apps' })))
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(host.querySelector('[data-apps-panel]')?.getAttribute('data-app')).toBe('')
  })

  it('handles #approvals hash route, clears stale launch hashes on tab switch, and exposes openLink/buildLink', async () => {
    const openSpy = vi.spyOn(useStore.getState(), 'openNoteInPane').mockImplementation(async (_paneId, p) => {
      useStore.setState({ selectedPath: p })
    })
    useStore.setState({ workspaceRestored: true, workspaceTransitioning: false, selectedPath: 'notes/start.md' })
    useExtensions.setState({ loaded: true, extensions: [], globalExtensions: [], notice: '' })
    history.replaceState(null, '', '/host/p/demo/#approvals?tab=unread&id=ap_7')

    await act(async () => {
      root.render(createElement(ExtensionRuntime))
    })
    expect(useApprovalSelection.getState()).toEqual({ id: 'ap_7', all: false, tab: 'unread' })
    expect(openSpy).toHaveBeenCalledWith(expect.any(String), 'zen://approvals')
    expect(location.hash).toBe('#approvals?tab=unread&id=ap_7')

    await act(async () => {
      useStore.setState({ selectedPath: 'notes/other.md' })
    })
    expect(location.hash).toBe('')

    const api = makeExtensionAPI({
      name: 'task-admin',
      source: 'global',
      scope: 'project',
      views: [{ id: 'board', title: 'Board', slot: 'tab' }],
      error: null,
    })
    expect(api.workspace.buildLink({ kind: 'approvals', tab: 'all_notifications', id: 'n_1' })).toBe(
      'maxa://approvals?tab=all_notifications&id=n_1',
    )
    expect(api.workspace.buildLink({ kind: 'schedule', date: '2026-12-31' })).toBe(
      'maxa://global/schedule?date=2026-12-31',
    )
    expect(() => api.workspace.openLink('maxa://file/../secret.ts')).toThrow(/Invalid or forbidden link/)

    const res = navigateMaxaLink('maxa://git/commit/6a274390', { source: 'markdown' })
    expect(res).toEqual({ ok: false, reason: 'extension_unavailable' })
    expect(useToastStore.getState().toasts[0]?.message).toContain('project-admin')
  })

  it('blocks forbidden relative paths and non-markdown files via shouldBlockNonNoteLink', () => {
    expect(shouldBlockNonNoteLink('.git/config')).toEqual({ path: '.git/config', forbidden: true })
    expect(shouldBlockNonNoteLink('.maxa/tmp/a.json')).toEqual({ path: '.maxa/tmp/a.json', forbidden: true })
    expect(shouldBlockNonNoteLink('../secret.ts')).toEqual({ path: '../secret.ts', forbidden: true })
    expect(shouldBlockNonNoteLink('../escape.md', true)).toEqual({ path: '../escape.md', forbidden: true })
    expect(shouldBlockNonNoteLink('src/missing.ts')).toEqual({ path: 'src/missing.ts', forbidden: false })
    expect(shouldBlockNonNoteLink('2025.12.31', true)).toBeNull()
    expect(shouldBlockNonNoteLink('notes/missing.md')).toBeNull()
    expect(shouldBlockNonNoteLink('NoExtension')).toBeNull()
  })

  it('scrolls to and highlights the target notification_id in NotificationsPanel', async () => {
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
    vi.stubGlobal('fetch', vi.fn(async () =>
      Response.json({
        items: [
          {
            notification_id: 'n_1',
            dedup_key: 'd1',
            kind: 'run_notice',
            project_id: '__global__',
            title: 'First',
            summary: 'One',
            status: 'unread',
            content_sha256: 'a',
            created_at: '2026-12-31T00:00:00Z',
            updated_at: '2026-12-31T00:00:00Z',
            read_at: null,
          },
          {
            notification_id: 'n_target',
            dedup_key: 'd2',
            kind: 'run_notice',
            project_id: '__global__',
            title: 'Target',
            summary: 'Two',
            status: 'unread',
            content_sha256: 'b',
            created_at: '2026-12-31T00:00:00Z',
            updated_at: '2026-12-31T00:00:00Z',
            read_at: null,
          },
        ],
        next_cursor: null,
        unread_count: 2,
      }),
    ))

    await act(async () => {
      root.render(
        createElement(
          PlaneContext.Provider,
          {
            value: {
              base: '/host/api/maxa/supervisor/v1',
              data: { fleet: [], needs_you: [], active_mandates: [], unread_notifications_count: 2 } as never,
              filter: '',
              id: 'n_target',
              run: () => {},
              busy: false,
            } as never,
          },
          createElement(NotificationsPanel, { statusMode: 'unread' }),
        ),
      )
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(host.querySelector('[data-notification-highlighted="true"] [data-notification-id="n_target"]')).not.toBeNull()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
  })

  it('handles web_ui_navigate target: "maxa" and rejects invalid or unavailable URIs', async () => {
    const openSpy = vi.spyOn(useStore.getState(), 'openNoteInPane').mockResolvedValue(undefined)
    const actions = clientActions('sess-1', vi.fn(), async () => ({}))

    const okRes = await actions.execute({
      callId: 'c1',
      name: 'web_ui_navigate',
      args: { target: 'maxa', uri: 'maxa://approvals?tab=unread&id=ap_9' },
    })
    expect(okRes).toEqual({ opened: 'maxa://approvals?tab=unread&id=ap_9' })
    expect(useApprovalSelection.getState()).toEqual({ id: 'ap_9', all: false, tab: 'unread' })
    expect(openSpy).toHaveBeenCalledWith(expect.any(String), 'zen://approvals')

    await expect(
      actions.execute({
        callId: 'c2',
        name: 'web_ui_navigate',
        args: { target: 'maxa', uri: 'maxa://file/../secret.ts' },
      }),
    ).rejects.toThrow(/Invalid or forbidden/)

    useExtensions.setState({ loaded: true, extensions: [], globalExtensions: [], notice: '' })
    await expect(
      actions.execute({
        callId: 'c3',
        name: 'web_ui_navigate',
        args: { target: 'maxa', uri: 'maxa://git/commit/6a274390' },
      }),
    ).rejects.toThrow(/extension_unavailable/)
  })
})

describe('same-source tab deduplication and chat alias resolution', () => {
  const prevZen = window.zen
  let originalStore: ReturnType<typeof useStore.getState>

  beforeEach(() => {
    originalStore = useStore.getState()
    resetSummaries()
    clearChatLayout()
    useToastStore.setState({ toasts: [] })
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
    Object.defineProperty(window, 'zen', {
      configurable: true,
      value: {
        ...prevZen,
        getAppInfo: () => ({ runtime: 'web', version: 'test' }),
        readNote: vi.fn(async (path: string) => ({ path, title: path, body: `# ${path}` })),
      },
    })
  })

  afterEach(() => {
    resetSummaries()
    clearChatLayout()
    useStore.setState(originalStore, true)
    useExtensions.setState({ loaded: false, extensions: [], globalExtensions: [], notice: '' })
    Object.defineProperty(window, 'zen', { configurable: true, value: prevZen })
    vi.unstubAllGlobals()
  })

  it('deduplicates nvim:<save_id> and web: session aliases sharing the same leaf_save_id across main tab and side dock', () => {
    const saveId = '20270101_213739_204_000001_pueb9z'
    const supKey = 'web:project:rggame:abc123def456'
    const altSupKey = 'web:project:rggame:dup987654321'
    const nvimKey = `nvim:${saveId}`
    const leaf1 = makeLeaf([chatTabPath(supKey)], chatTabPath(supKey))
    const leaf2 = makeLeaf(['inbox/a.md'], 'inbox/a.md')

    summarize(supKey, { leaf_save_id: saveId })
    summarize(altSupKey, { leaf_save_id: saveId })
    useStore.setState({
      paneLayout: { kind: 'split', id: 'sp-1', direction: 'row', children: [leaf1, leaf2], sizes: [0.5, 0.5] },
      activePaneId: leaf2.id,
    })

    expect(resolveOpenChatKey(nvimKey)).toBe(supKey)
    expect(resolveOpenChatKey(altSupKey)).toBe(supKey)

    const pipeExt: Extension = {
      name: 'pipeline-admin',
      source: 'global',
      scope: 'project',
      title: 'Pipelines',
      views: [{ id: 'workbench', title: 'Workbench', slot: 'workbench' }],
      error: null,
    }
    const api = makeExtensionAPI(pipeExt)

    expect(navigateMaxaLink(`maxa://chat/${encodeURIComponent(nvimKey)}`, { source: 'extension' })).toEqual({ ok: true })
    const tabsAfterBanner = allLeaves(useStore.getState().paneLayout).flatMap((l) => l.tabs)
    expect(tabsAfterBanner.filter((t) => t.startsWith('zen://chat/'))).toEqual([chatTabPath(supKey)])
    expect(useStore.getState().activePaneId).toBe(leaf1.id)

    const docked = api.workspace.openChatSession({ sessionKey: altSupKey, docked: true, focus: true })
    expect(docked).toEqual({ sessionKey: supKey, docked: true })
    expect(useChatLayout.getState().sides[supKey]).toBe('dock')
    expect(useChatLayout.getState().sides[altSupKey]).toBeUndefined()

    clearChatLayout()
    const nvimLeaf = makeLeaf([chatTabPath(nvimKey)], chatTabPath(nvimKey))
    useStore.setState({ paneLayout: nvimLeaf, activePaneId: nvimLeaf.id })
    openChatTab(supKey, 'Alias Title')
    expect(allLeaves(useStore.getState().paneLayout).flatMap((l) => l.tabs)).toEqual([chatTabPath(nvimKey)])
  })

  it('reuses existing tabs across split panes for moveMain, workbench views, and project-file line variants', async () => {
    const supKey = 'web:project:rggame:move1'
    const fileL10 = projectTab({ project_id: 'proj-1', checkout: '/repo', path: 'src/app.ts', line: 10 })
    const fileL25 = projectTab({ project_id: 'proj-1', checkout: '/repo', path: 'src/app.ts', line: 25 })
    const wbA = 'ext:pipeline-admin/workbench?slug=pipe-a'
    const wbB = 'ext:pipeline-admin/workbench?slug=pipe-b'

    const pipeExt: Extension = {
      name: 'pipeline-admin',
      source: 'global',
      scope: 'project',
      title: 'Pipelines',
      views: [
        { id: 'workbench', title: 'Workbench', slot: 'workbench' },
        { id: 'pipelines', title: 'Pipelines', slot: 'sidebar' },
      ],
      error: null,
    }
    useExtensions.setState({ loaded: true, extensions: [pipeExt], globalExtensions: [], notice: '' })

    const leaf1 = makeLeaf([chatTabPath(supKey), wbA, fileL10], fileL10)
    const leaf2 = makeLeaf(['inbox/note.md'], 'inbox/note.md')
    useStore.setState({
      paneLayout: { kind: 'split', id: 'sp-2', direction: 'row', children: [leaf1, leaf2], sizes: [0.5, 0.5] },
      activePaneId: leaf2.id,
      selectedPath: 'inbox/note.md',
    })
    useChatLayout.setState({ sides: { [supKey]: 'dock' }, visible: supKey, sideFocused: true })

    await moveMain(supKey)
    expect(useStore.getState().activePaneId).toBe(leaf1.id)
    expect(allLeaves(useStore.getState().paneLayout).flatMap((l) => l.tabs).filter((t) => t === chatTabPath(supKey))).toHaveLength(1)
    expect(useChatLayout.getState().sides[supKey]).toBeUndefined()

    useStore.setState({ activePaneId: leaf2.id, selectedPath: 'inbox/note.md' })
    const api = makeExtensionAPI(pipeExt)
    api.workspace.openView({ viewId: 'workbench', query: { slug: 'pipe-b' } })
    expect(useStore.getState().activePaneId).toBe(leaf1.id)
    const wbTabs = allLeaves(useStore.getState().paneLayout).flatMap((l) => l.tabs).filter((t) => t.startsWith('ext:pipeline-admin/workbench'))
    expect(wbTabs).toEqual([wbB])

    useStore.setState({ activePaneId: leaf2.id, selectedPath: 'inbox/note.md' })
    await useStore.getState().openNoteInPane(leaf2.id, fileL25)
    expect(useStore.getState().activePaneId).toBe(leaf1.id)
    const fileTabs = allLeaves(useStore.getState().paneLayout).flatMap((l) => l.tabs).filter((t) => t.startsWith('zen://project-file/'))
    expect(fileTabs).toEqual([fileL25])
  })

  it('focuses an already-open note tab in another split pane instead of duplicating it via selectNote', async () => {
    const leaf1 = makeLeaf(['inbox/shared.md'], 'inbox/shared.md')
    const leaf2 = makeLeaf(['inbox/other.md'], 'inbox/other.md')
    const noteStub = (path: string, title: string, body: string) => ({
      path,
      title,
      body,
      folder: 'inbox' as const,
      siblingOrder: 0,
      createdAt: 0,
      updatedAt: 0,
      size: body.length,
      tags: [],
      wikilinks: [],
      hasAttachments: false,
      assetEmbeds: [],
      excerpt: body,
    })
    useStore.setState({
      paneLayout: { kind: 'split', id: 'sp-3', direction: 'row', children: [leaf1, leaf2], sizes: [0.5, 0.5] },
      activePaneId: leaf2.id,
      selectedPath: 'inbox/other.md',
      noteContents: {
        'inbox/shared.md': noteStub('inbox/shared.md', 'Shared', 'hi'),
        'inbox/other.md': noteStub('inbox/other.md', 'Other', 'yo'),
      },
      noteDirty: { 'inbox/shared.md': false, 'inbox/other.md': false },
    })

    await useStore.getState().selectNote('inbox/shared.md')
    expect(useStore.getState().activePaneId).toBe(leaf1.id)
    expect(allLeaves(useStore.getState().paneLayout).flatMap((l) => l.tabs).filter((t) => t === 'inbox/shared.md')).toHaveLength(1)
  })
})
