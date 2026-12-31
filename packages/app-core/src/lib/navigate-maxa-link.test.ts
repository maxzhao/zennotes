// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store'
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
import { useApprovalSelection, useScheduleJumpTarget } from '../components/sessions/navigation'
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

  it('preserves mounted ExtensionTab search when sidebar hash changes and clears cache on unmount', async () => {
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
    useExtensions.setState({ loaded: true, extensions: [appsExt], globalExtensions: [], notice: '' })
    history.replaceState(null, '', '/host/p/demo/#ext/zenbundle/apps?app=apps%2Fdemo')

    await act(async () => {
      root.render(createElement(ExtensionTab, { path: 'ext:zenbundle/apps' }))
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(host.querySelector('[data-apps-panel]')?.getAttribute('data-app')).toBe('apps/demo')

    await act(async () => {
      replaceExtensionHash('#ext/project-admin/git?commit=6a274390&plane=vault')
    })
    expect(host.querySelector('[data-apps-panel]')?.getAttribute('data-app')).toBe('apps/demo')

    act(() => root.unmount())
    root = createRoot(host)
    history.replaceState(null, '', '/host/p/demo/')
    await act(async () => {
      root.render(createElement(ExtensionTab, { path: 'ext:zenbundle/apps' }))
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
