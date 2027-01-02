// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectFileTarget } from '@zennotes/bridge-contract/supervisor'
import type { UriBacklinksResult } from '@zennotes/bridge-contract/maxa'

vi.mock('./CodeEditorCore', () => ({
  CodeEditorCore: ({ path }: { path: string }) =>
    createElement('div', { 'data-mock-code-editor': path }),
}))

vi.mock('../lib/project-files', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/project-files')>()
  return {
    ...actual,
    loadProjectFile: vi.fn(async () => {}),
    saveProjectFile: vi.fn(async () => true),
    useProjectAdminServiceReady: () => true,
  }
})

import { useStore } from '../store'
import { projectFileKey, useProjectFileStore } from '../lib/project-files'
import { fetchBacklinksByUri } from '../lib/server-links'
import {
  getTabUiStateSlice,
  resetTabUiStateForTest,
  setTabUiStateSlice,
  TabInstanceContext,
  tabInstanceIdForPaneTab,
} from '../lib/tab-ui-state'
import { makeExtensionAPI } from './ExtensionHost'
import ProjectFileTab from './ProjectFileTab'

const target: ProjectFileTarget = {
  project_id: 'proj-alpha',
  checkout: '/alpha',
  path: 'lua/maxa/init.lua',
}

describe('P1 cross-plane backlinks (bridge helper, ExtensionHost API, ProjectFileTab)', () => {
  let host: HTMLDivElement
  let root: Root
  let originalState: ReturnType<typeof useStore.getState>
  const prevZen = window.zen

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    originalState = useStore.getState()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const key = projectFileKey(target.project_id, target.checkout, target.path)
    useProjectFileStore.setState({
      files: {
        [key]: {
          projectId: target.project_id,
          checkout: target.checkout,
          path: target.path,
          kind: 'text',
          language: 'lua',
          content: 'local M = {}\nreturn M\n',
          diskContent: 'local M = {}\nreturn M\n',
          version: 'v1',
          size: 22,
          dirty: false,
          saving: false,
          loading: false,
          readonly: false,
          readonlyReason: null,
          truncated: false,
          diskDeleted: false,
          conflict: false,
          externalChanged: false,
          error: null,
          errorCode: null,
        } as never,
      },
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalState, true)
    useProjectFileStore.setState({ files: {} })
    Object.defineProperty(window, 'zen', { configurable: true, value: prevZen })
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('returns an empty result on desktop when getBacklinksByUri is absent', async () => {
    Object.defineProperty(window, 'zen', { configurable: true, value: {} })
    expect(await fetchBacklinksByUri('maxa://file/lua/maxa/init.lua')).toEqual({
      uri: 'maxa://file/lua/maxa/init.lua',
      canonical: 'maxa://file/lua/maxa/init.lua',
      count: 0,
      references: [],
    })
  })

  it('exposes api.vault.getBacklinksByUri to both project and singleton extensions', async () => {
    const payload: UriBacklinksResult = {
      uri: 'maxa://task/38',
      canonical: 'maxa://task/38',
      count: 1,
      references: [
        {
          source: 'specs/tasks.md',
          title: 'Tasks Spec',
          line: 4,
          raw: 'maxa://task/38?view=board',
          context: 'See [task 38](maxa://task/38?view=board)',
        },
      ],
    }
    const getBacklinksByUri = vi.fn(async () => payload)
    Object.defineProperty(window, 'zen', { configurable: true, value: { getBacklinksByUri } })

    const projectApi = makeExtensionAPI({
      name: 'task-admin',
      source: 'global',
      scope: 'project',
      views: [{ id: 'board', title: 'Board', slot: 'tab' }],
      error: null,
    })
    const singletonApi = makeExtensionAPI({
      name: 'overview',
      source: 'global',
      scope: 'singleton',
      views: [{ id: 'home', title: 'Home', slot: 'tab' }],
      error: null,
    })

    expect(await projectApi.vault.getBacklinksByUri('maxa://task/38')).toEqual(payload)
    expect(await singletonApi.vault.getBacklinksByUri('maxa://task/38')).toEqual(payload)
    expect(await singletonApi.vault.getBacklinksByUri('   ')).toEqual({
      uri: '',
      canonical: '',
      count: 0,
      references: [],
    })
    expect(getBacklinksByUri).toHaveBeenCalledTimes(2)
  })

  it('hides the backlinks button when count is 0 or request fails', async () => {
    const getBacklinksByUri = vi.fn(async () => ({
      uri: 'maxa://file/lua/maxa/init.lua',
      canonical: 'maxa://file/lua/maxa/init.lua',
      count: 0,
      references: [],
    }))
    Object.defineProperty(window, 'zen', { configurable: true, value: { getBacklinksByUri } })

    await act(async () => {
      root.render(createElement(ProjectFileTab, { target }))
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(getBacklinksByUri).toHaveBeenCalledWith('maxa://file/lua/maxa/init.lua')
    expect(host.querySelector('[data-file-backlinks-trigger]')).toBeNull()

    getBacklinksByUri.mockRejectedValueOnce(new Error('HTTP 404'))
    act(() => root.unmount())
    root = createRoot(host)
    await act(async () => {
      root.render(createElement(ProjectFileTab, { target }))
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(host.querySelector('[data-file-backlinks-trigger]')).toBeNull()
  })

  it('renders 关联笔记 (N), opens dropdown, closes on Escape/outside, and jumps to note line offset', async () => {
    const openNoteAtOffset = vi.fn(async () => {})
    const selectNote = vi.fn(async () => {})
    useStore.setState({ openNoteAtOffset, selectNote })

    const getBacklinksByUri = vi.fn(async () => ({
      uri: 'maxa://file/lua/maxa/init.lua',
      canonical: 'maxa://file/lua/maxa/init.lua',
      count: 2,
      references: [
        {
          source: 'specs/runtime.md',
          title: 'Runtime Architecture',
          line: 3,
          raw: 'maxa://file/lua/maxa/init.lua#L10-L20',
          context: 'Entry module lives in init.lua',
        },
        {
          source: 'inbox/notes.md',
          line: 0,
          raw: 'maxa://file/lua/maxa/init.lua',
        },
      ],
    }))
    const readNote = vi.fn(async () => ({
      path: 'specs/runtime.md',
      title: 'Runtime Architecture',
      body: 'line 1\nline 2\nline 3 ref\n',
    }))
    Object.defineProperty(window, 'zen', {
      configurable: true,
      value: { getBacklinksByUri, readNote },
    })

    await act(async () => {
      root.render(createElement(ProjectFileTab, { target }))
    })
    await act(async () => {
      await vi.waitFor(() => {
        expect(host.querySelector('[data-file-backlinks-trigger]')?.textContent).toBe('关联笔记 (2)')
      })
    })

    const trigger = host.querySelector<HTMLButtonElement>('[data-file-backlinks-trigger]')!
    await act(async () => trigger.click())
    expect(host.querySelector('[data-file-backlinks-menu]')).not.toBeNull()

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(host.querySelector('[data-file-backlinks-menu]')).toBeNull()

    await act(async () => trigger.click())
    const firstItem = host.querySelector<HTMLButtonElement>('[data-file-backlink-item="specs/runtime.md"]')!
    expect(firstItem.textContent).toContain('Runtime Architecture')
    expect(firstItem.textContent).toContain(':3')
    expect(firstItem.textContent).toContain('Entry module lives in init.lua')
    await act(async () => firstItem.click())
    await act(async () => {
      await Promise.resolve()
    })
    expect(host.querySelector('[data-file-backlinks-menu]')).toBeNull()
    expect(readNote).toHaveBeenCalledWith('specs/runtime.md')
    expect(openNoteAtOffset).toHaveBeenCalledWith('specs/runtime.md', 14, {
      scrollMode: 'center',
      highlightLine: true,
    })

    await act(async () => trigger.click())
    const secondItem = host.querySelector<HTMLButtonElement>('[data-file-backlink-item="inbox/notes.md"]')!
    await act(async () => secondItem.click())
    expect(selectNote).toHaveBeenCalledWith('inbox/notes.md')
  })

  it('skips querying backlinks for sensitive protected files', async () => {
    const getBacklinksByUri = vi.fn(async () => ({
      uri: 'maxa://file/.env',
      canonical: 'maxa://file/.env',
      count: 1,
      references: [],
    }))
    Object.defineProperty(window, 'zen', { configurable: true, value: { getBacklinksByUri } })
    const secretTarget: ProjectFileTarget = { ...target, path: '.env' }
    const secretKey = projectFileKey(secretTarget.project_id, secretTarget.checkout, secretTarget.path)
    useProjectFileStore.setState({
      files: {
        [secretKey]: {
          projectId: secretTarget.project_id,
          checkout: secretTarget.checkout,
          path: secretTarget.path,
          kind: 'text',
          language: 'plaintext',
          content: '',
          diskContent: '',
          version: '',
          size: 0,
          dirty: false,
          saving: false,
          loading: false,
          readonly: true,
          readonlyReason: 'sensitive_file_protected',
          truncated: false,
          diskDeleted: false,
          conflict: false,
          externalChanged: false,
          error: 'protected',
          errorCode: 'sensitive_file_protected',
        } as never,
      },
    })

    await act(async () => {
      root.render(createElement(ProjectFileTab, { target: secretTarget }))
    })
    expect(getBacklinksByUri).not.toHaveBeenCalled()
  })

  it('preserves backlinksOpen across remount when backlinks exist and closes when empty', async () => {
    resetTabUiStateForTest()
    const getBacklinksByUri = vi.fn(async () => ({
      uri: 'maxa://file/lua/maxa/init.lua',
      canonical: 'maxa://file/lua/maxa/init.lua',
      count: 1,
      references: [{ source: 'specs/runtime.md', title: 'Runtime', line: 1, raw: 'maxa://file/lua/maxa/init.lua' }],
    }))
    Object.defineProperty(window, 'zen', { configurable: true, value: { getBacklinksByUri } })
    const tabPath = `zen://project-file/${target.path}`
    const ctx = {
      instanceId: tabInstanceIdForPaneTab('pane-file', tabPath),
      paneId: 'pane-file',
      path: tabPath,
      canonicalPath: tabPath,
      kind: 'pane' as const,
    }
    setTabUiStateSlice(ctx.instanceId, 'projectFile.backlinksOpen', true)

    await act(async () => {
      root.render(createElement(TabInstanceContext.Provider, { value: ctx }, createElement(ProjectFileTab, { target })))
    })
    await act(async () => {
      await vi.waitFor(() => {
        expect(host.querySelector('[data-file-backlinks-trigger]')?.textContent).toBe('关联笔记 (1)')
      })
    })
    expect(host.querySelector('[data-file-backlinks-menu]')).not.toBeNull()
    expect(getTabUiStateSlice(ctx.instanceId, 'projectFile.backlinksOpen', false)).toBe(true)

    getBacklinksByUri.mockResolvedValue({
      uri: 'maxa://file/lua/maxa/init.lua',
      canonical: 'maxa://file/lua/maxa/init.lua',
      count: 0,
      references: [],
    })
    act(() => root.render(createElement('div', null, 'away')))
    await act(async () => {
      root.render(createElement(TabInstanceContext.Provider, { value: ctx }, createElement(ProjectFileTab, { target })))
    })
    await act(async () => {
      await vi.waitFor(() => {
        expect(getTabUiStateSlice(ctx.instanceId, 'projectFile.backlinksOpen', true)).toBe(false)
      })
    })
    expect(host.querySelector('[data-file-backlinks-trigger]')).toBeNull()
    resetTabUiStateForTest()
  })
})
