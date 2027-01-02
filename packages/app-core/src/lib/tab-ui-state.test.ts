// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatTabPath } from '@shared/web-chat'
import { makeLeaf } from './pane-layout'
import {
  chatComposerPrefPrefix,
  clearAllTabUiState,
  clearNoteCodeBlockFoldsByPrefix,
  clearTabUiState,
  createScopedTabState,
  flushTabUiState,
  getTabUiStateSlice,
  moveNoteCodeBlockFolds,
  moveTabUiState,
  reconcileTabUiStates,
  resetTabUiStateForTest,
  setTabUiStateSlice,
  TabInstanceContext,
  tabInstanceIdForPaneTab,
  tabInstanceIdForSide,
  tabUiStorageKey,
  useTabUiState,
  type TabInstanceValue,
} from './tab-ui-state'
import { allLeaves } from './pane-layout'
import { useAutoCollapsedComposers } from '../components/sessions/ComposerDock'
import { useStore } from '../store'
import { releaseSide, toggleRoster, useChatLayout } from '../components/sessions/layout'
import { useActiveGeneration } from '../components/sessions/GenerationControls'
import { CHAT_DRAFTS_KEY, clearChatDrafts, loadChatDraft, seedChatDraft, flushChatDrafts } from '../components/sessions/channel'
import { useTreePanel } from '../components/sessions/SessionTree'
import { ExtensionTab, resetExtensionTabSearchCacheForTest, useExtensions, type Extension, type ExtensionViewProps } from '../components/ExtensionHost'

vi.mock('/ext/demo-persist/web/index.js?v=1', () => ({
  activate: () => ({
    board: ({ query, replaceSearch, tabState }: ExtensionViewProps) =>
      createElement(
        'div',
        null,
        createElement('output', { 'data-q': '' }, query.get('tab') ?? ''),
        createElement('output', { 'data-s': '' }, tabState?.get('step', 'init') ?? ''),
        createElement('button', {
          'data-go': '',
          onClick: () => {
            tabState?.set('step', 'saved')
            replaceSearch(new URLSearchParams({ tab: 'metrics' }))
          },
        }),
        createElement('button', {
          'data-clear': '',
          onClick: () => {
            replaceSearch('')
          },
        }),
      ),
  }),
}))

const originalStore = useStore.getState()

let host: HTMLDivElement
let root: Root

function paneContext(paneId: string, path: string): TabInstanceValue {
  return {
    instanceId: tabInstanceIdForPaneTab(paneId, path),
    paneId,
    path,
    canonicalPath: path,
    kind: 'pane',
  }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  sessionStorage.clear()
  localStorage.clear()
  resetTabUiStateForTest()
  resetExtensionTabSearchCacheForTest()
  clearChatDrafts()
  useChatLayout.setState({ sides: {}, visible: null, dockWidth: 420, rosterWidth: 220, sideFocused: false, roster: {} }, true)
  useActiveGeneration.setState({ bySession: {} })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  sessionStorage.clear()
  localStorage.clear()
  resetTabUiStateForTest()
  resetExtensionTabSearchCacheForTest()
  clearChatDrafts()
  useStore.setState(originalStore, true)
})

describe('tab-ui-state core storage & lifecycle', () => {
  it('persists slices via debounce to sessionStorage and optional localStorage, and restores across remounts', () => {
    function Panel() {
      const [filter, setFilter, resetFilter] = useTabUiState('view.filter', '')
      const [pinned, setPinned] = useTabUiState('view.pinned', false, { storage: 'local' })
      return createElement(
        'div',
        null,
        createElement('span', { 'data-filter': '' }, filter),
        createElement('span', { 'data-pinned': '' }, String(pinned)),
        createElement('button', { 'data-set-filter': '', onClick: () => setFilter('alpha') }),
        createElement('button', { 'data-reset-filter': '', onClick: resetFilter }),
        createElement('button', { 'data-toggle-pinned': '', onClick: () => setPinned((p) => !p) }),
      )
    }

    const ctx = paneContext('pane-1', 'zen://tasks')
    act(() => {
      root.render(createElement(TabInstanceContext.Provider, { value: ctx }, createElement(Panel)))
    })
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-set-filter]')!.click()
      host.querySelector<HTMLButtonElement>('[data-toggle-pinned]')!.click()
    })
    expect(host.querySelector('[data-filter]')!.textContent).toBe('alpha')
    expect(host.querySelector('[data-pinned]')!.textContent).toBe('true')

    act(() => {
      vi.advanceTimersByTime(200)
    })
    const sessionRaw = JSON.parse(sessionStorage.getItem(tabUiStorageKey('session'))!)
    const localRaw = JSON.parse(localStorage.getItem(tabUiStorageKey('local'))!)
    expect(sessionRaw[ctx.instanceId].slices['view.filter']).toBe('alpha')
    expect(localRaw[ctx.instanceId].slices['view.pinned']).toBe(true)

    // Switch away (unmount) and come back (remount)
    act(() => root.render(createElement('div', null, 'other tab')))
    act(() => {
      root.render(createElement(TabInstanceContext.Provider, { value: ctx }, createElement(Panel)))
    })
    expect(host.querySelector('[data-filter]')!.textContent).toBe('alpha')
    expect(host.querySelector('[data-pinned]')!.textContent).toBe('true')

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-reset-filter]')!.click()
      flushTabUiState()
    })
    expect(host.querySelector('[data-filter]')!.textContent).toBe('')
    expect(sessionStorage.getItem(tabUiStorageKey('session'))).toBeNull()
  })

  it('guards against prototype pollution and corrupted storage payloads', () => {
    const key = tabUiStorageKey('session')
    sessionStorage.setItem(key, '{bad json')
    expect(getTabUiStateSlice('pane:p::a', 's', 'fallback')).toBe('fallback')

    setTabUiStateSlice('__proto__', 'x', 1)
    setTabUiStateSlice('pane:p::a', 'constructor', 1)
    expect(getTabUiStateSlice('__proto__', 'x', 'safe')).toBe('safe')
    expect(getTabUiStateSlice('pane:p::a', 'constructor', 'safe')).toBe('safe')
    expect(({} as Record<string, unknown>).x).toBeUndefined()
  })

  it('skips persisting oversized slices while keeping them readable in memory, and degrades on QuotaExceededError', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const big = 'x'.repeat(20 * 1024)
    setTabUiStateSlice('pane:p::big', 'payload', big)
    setTabUiStateSlice('pane:p::big', 'small', 'ok')
    flushTabUiState()
    expect(getTabUiStateSlice('pane:p::big', 'payload', '')).toBe(big)
    const persisted = JSON.parse(sessionStorage.getItem(tabUiStorageKey('session'))!)
    expect(persisted['pane:p::big'].slices.small).toBe('ok')
    expect(persisted['pane:p::big'].slices.payload).toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()

    const origSetItem = Storage.prototype.setItem
    let calls = 0
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      calls += 1
      if (this === sessionStorage && k === tabUiStorageKey('session')) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      }
      return origSetItem.call(this, k, v)
    })
    expect(() => {
      setTabUiStateSlice('pane:p::q', 'a', 1)
      flushTabUiState()
    }).not.toThrow()
    expect(calls).toBeGreaterThan(0)
    expect(getTabUiStateSlice('pane:p::q', 'a', 0)).toBe(1)
  })

  it('moves, reconciles orphan/expired entries, and clears everything on logout', () => {
    const fromId = tabInstanceIdForPaneTab('pane-a', 'zen://tasks')
    const toId = tabInstanceIdForPaneTab('pane-b', 'zen://tasks')
    const orphanId = tabInstanceIdForPaneTab('pane-dead', 'zen://trash')
    const sideId = tabInstanceIdForSide('sess-live')

    setTabUiStateSlice(fromId, 'filter', 'todo')
    setTabUiStateSlice(orphanId, 'filter', 'stale')
    setTabUiStateSlice(sideId, 'preview', 'node-1')
    flushTabUiState()

    moveTabUiState(fromId, toId)
    expect(getTabUiStateSlice(fromId, 'filter', '')).toBe('')
    expect(getTabUiStateSlice(toId, 'filter', '')).toBe('todo')

    // Inject an expired local entry directly into storage
    const expiredId = 'pane:old::note.md'
    localStorage.setItem(
      tabUiStorageKey('local'),
      JSON.stringify({
        [expiredId]: { slices: { folded: true }, updatedAt: Date.now() - 20 * 24 * 60 * 60 * 1000 },
        [toId]: { slices: { pinned: true }, updatedAt: Date.now() },
      }),
    )
    resetTabUiStateForTest()
    // Re-seed after reset to test reconcile in-memory + storage
    setTabUiStateSlice(toId, 'filter', 'todo')
    setTabUiStateSlice(orphanId, 'filter', 'stale')
    setTabUiStateSlice(sideId, 'preview', 'node-1')
    flushTabUiState()

    const removed = reconcileTabUiStates([toId, sideId])
    expect(removed).toBe(1)
    expect(getTabUiStateSlice(orphanId, 'filter', '')).toBe('')
    expect(getTabUiStateSlice(toId, 'filter', '')).toBe('todo')
    expect(getTabUiStateSlice(sideId, 'preview', '')).toBe('node-1')

    clearAllTabUiState()
    expect(getTabUiStateSlice(toId, 'filter', '')).toBe('')
  })

  it('closeTabInPane clears tab state on single close, keeps shared prefs until last split closes, and preserves chat drafts', async () => {
    const sessionKey = 'sess-split'
    const chatPath = chatTabPath(sessionKey)
    const notePath = 'inbox/Demo.md'
    const leaf1 = makeLeaf([chatPath, notePath], chatPath)
    const leaf2 = makeLeaf([chatPath, notePath], chatPath)
    useStore.setState({
      paneLayout: { kind: 'split', id: 'split-1', direction: 'row', children: [leaf1, leaf2], sizes: [0.5, 0.5] },
      activePaneId: leaf1.id,
      noteContents: {},
      noteDirty: {},
      pinnedRefPath: null,
    })

    const id1 = tabInstanceIdForPaneTab(leaf1.id, chatPath)
    const id2 = tabInstanceIdForPaneTab(leaf2.id, chatPath)
    setTabUiStateSlice(id1, 'session.previewNodeId', 'sub-1')
    setTabUiStateSlice(id2, 'session.previewNodeId', 'sub-2')
    flushTabUiState()

    const scopedPrefix = chatComposerPrefPrefix(sessionKey)
    localStorage.setItem(`${scopedPrefix}:collapsed`, '1')
    localStorage.setItem(`${scopedPrefix}:height`, '180')
    localStorage.setItem(`zen:code-block-folds:v1:${encodeURIComponent(notePath)}`, JSON.stringify({ 0: true }))
    useActiveGeneration.setState({ bySession: { [sessionKey]: 'gen-2' } })
    useChatLayout.setState({ roster: { [sessionKey]: true } })
    seedChatDraft(sessionKey, 'keep my unsent draft')
    flushChatDrafts()

    // Close first pane only: leaf1 state cleared, shared session/note state preserved
    await useStore.getState().closeTabInPane(leaf1.id, chatPath)
    expect(getTabUiStateSlice(id1, 'session.previewNodeId', null)).toBeNull()
    expect(getTabUiStateSlice(id2, 'session.previewNodeId', null)).toBe('sub-2')
    expect(localStorage.getItem(`${scopedPrefix}:collapsed`)).toBe('1')
    expect(useActiveGeneration.getState().bySession[sessionKey]).toBe('gen-2')
    expect(useChatLayout.getState().roster[sessionKey]).toBe(true)

    // Close last chat pane: composer prefs + active generation + roster cleared, draft preserved
    await useStore.getState().closeTabInPane(leaf2.id, chatPath)
    expect(getTabUiStateSlice(id2, 'session.previewNodeId', null)).toBeNull()
    expect(localStorage.getItem(`${scopedPrefix}:collapsed`)).toBeNull()
    expect(localStorage.getItem(`${scopedPrefix}:height`)).toBeNull()
    expect(useActiveGeneration.getState().bySession[sessionKey]).toBeUndefined()
    expect(useChatLayout.getState().roster[sessionKey]).toBeUndefined()
    expect(loadChatDraft(sessionKey)).toBe('keep my unsent draft')
    expect(localStorage.getItem(CHAT_DRAFTS_KEY)).toContain('keep my unsent draft')

    // Note code-block folds survive first split close, clear on last close
    await useStore.getState().closeTabInPane(leaf1.id, notePath)
    expect(localStorage.getItem(`zen:code-block-folds:v1:${encodeURIComponent(notePath)}`)).not.toBeNull()
    await useStore.getState().closeTabInPane(leaf2.id, notePath)
    expect(localStorage.getItem(`zen:code-block-folds:v1:${encodeURIComponent(notePath)}`)).toBeNull()
  })

  it('releaseSide clears side state and only clears shared session prefs when chatRefs reaches zero', () => {
    const sessionKey = 'sess-side'
    const sideId = tabInstanceIdForSide(sessionKey)
    useStore.setState({ paneLayout: makeLeaf([], null), activePaneId: 'pane-x' })
    useChatLayout.setState({ sides: { [sessionKey]: 'dock' }, visible: sessionKey, roster: { [sessionKey]: true } })
    setTabUiStateSlice(sideId, 'session.previewNodeId', 'n1')
    flushTabUiState()
    const scopedPrefix = chatComposerPrefPrefix(sessionKey)
    localStorage.setItem(`${scopedPrefix}:collapsed`, '1')
    useActiveGeneration.setState({ bySession: { [sessionKey]: 'gen-9' } })
    seedChatDraft(sessionKey, 'side draft')
    flushChatDrafts()

    releaseSide(sessionKey)
    expect(getTabUiStateSlice(sideId, 'session.previewNodeId', null)).toBeNull()
    expect(localStorage.getItem(`${scopedPrefix}:collapsed`)).toBeNull()
    expect(useActiveGeneration.getState().bySession[sessionKey]).toBeUndefined()
    expect(useChatLayout.getState().roster[sessionKey]).toBeUndefined()
    expect(loadChatDraft(sessionKey)).toBe('side draft')
  })

  it('clears tab-ui-state, composer prefs, and code-block folds on zn:workspace-logout', () => {
    setTabUiStateSlice('pane:p1::zen://tasks', 'exOpen', true)
    setTabUiStateSlice('pane:p1::zen://tasks', 'pinned', true, 'local')
    flushTabUiState()
    localStorage.setItem(`${chatComposerPrefPrefix('s1')}:collapsed`, '1')
    localStorage.setItem('zen:code-block-folds:v1:foo.md', '{"0":true}')
    useActiveGeneration.setState({ bySession: { s1: 'g1' } })

    window.dispatchEvent(new Event('zn:workspace-logout'))
    expect(sessionStorage.getItem(tabUiStorageKey('session'))).toBeNull()
    expect(localStorage.getItem(tabUiStorageKey('local'))).toBeNull()
    expect(localStorage.getItem(`${chatComposerPrefPrefix('s1')}:collapsed`)).toBeNull()
    expect(localStorage.getItem('zen:code-block-folds:v1:foo.md')).toBeNull()
    expect(useActiveGeneration.getState().bySession).toEqual({})
  })

  it('preserves manual roster toggle across remount and ResizeObserver updates', () => {
    const callbacks: ResizeObserverCallback[] = []
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb)
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)

    const sessionKey = 'sess-roster'
    const path = chatTabPath(sessionKey)
    const leaf = makeLeaf([path], path)
    useStore.setState({ paneLayout: leaf, activePaneId: leaf.id })
    const ctx = paneContext(leaf.id, path)

    let width = 900
    function RosterProbe() {
      const { header, open } = useTreePanel(sessionKey, true)
      return createElement(
        'div',
        null,
        createElement('header', {
          ref: (el: HTMLElement | null) => {
            if (el) Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => width })
            ;(header as { current: HTMLElement | null }).current = el
          },
        }),
        createElement('span', { 'data-open': '' }, String(open)),
      )
    }

    act(() => {
      root.render(createElement(TabInstanceContext.Provider, { value: ctx }, createElement(RosterProbe)))
    })
    expect(host.querySelector('[data-open]')!.textContent).toBe('true')

    // User manually closes roster on a wide screen
    act(() => toggleRoster(sessionKey))
    expect(host.querySelector('[data-open]')!.textContent).toBe('false')

    // Remount and resize — manual closed choice must stick
    act(() => root.render(createElement('div', null, 'other')))
    width = 1200
    act(() => {
      root.render(createElement(TabInstanceContext.Provider, { value: ctx }, createElement(RosterProbe)))
    })
    expect(host.querySelector('[data-open]')!.textContent).toBe('false')

    width = 500
    act(() => {
      for (const cb of callbacks) cb([], {} as ResizeObserver)
    })
    expect(host.querySelector('[data-open]')!.textContent).toBe('false')
  })

  it('scopes extension tabState cleanly and preserves ExtensionTab search across unmount/remount until closed', async () => {
    const extId = tabInstanceIdForPaneTab('pane-ext', 'ext:demo/board')
    const stateA = createScopedTabState(extId, 'demo/board')
    const stateB = createScopedTabState(extId, 'other/panel')
    stateA.set('filter', 'open')
    stateA.set('sort', 'desc')
    stateB.set('filter', 'closed')
    expect(stateA.get('filter', '')).toBe('open')
    expect(stateB.get('filter', '')).toBe('closed')
    stateA.clear()
    expect(stateA.get('filter', '')).toBe('')
    expect(stateA.get('sort', '')).toBe('')
    expect(stateB.get('filter', '')).toBe('closed')

    const ext: Extension = {
      name: 'demo-persist',
      source: 'project',
      error: null,
      version: '1',
      module: '/ext/demo-persist/web/index.js',
      views: [{ id: 'board', title: 'Board' }],
    }
    useExtensions.setState({ extensions: [ext], globalExtensions: [], loaded: true })

    const tabPath = 'ext:demo-persist/board'
    const ctx = paneContext('pane-ext', tabPath)
    await act(async () => {
      root.render(createElement(TabInstanceContext.Provider, { value: ctx }, createElement(ExtensionTab, { path: tabPath })))
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-go]')!.click()
    })
    expect(host.querySelector('[data-s]')!.textContent).toBe('saved')
    // Unmount (switch tab) without closing — search and tabState survive
    history.replaceState(null, '', '/')
    act(() => root.render(createElement('div', null, 'away')))
    await act(async () => {
      root.render(createElement(TabInstanceContext.Provider, { value: ctx }, createElement(ExtensionTab, { path: tabPath })))
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(host.querySelector('[data-q]')!.textContent).toBe('metrics')
    expect(host.querySelector('[data-s]')!.textContent).toBe('saved')

    // Real tab close clears both search and tabState
    clearTabUiState(ctx.instanceId)
    expect(getTabUiStateSlice(ctx.instanceId, 'ext:search', '')).toBe('')

    // replaceSearch('') overrides an initial query string and must not fall back to parsed.search on remount
    const queryPath = 'ext:demo-persist/board?tab=pipe-a'
    const queryCtx = paneContext('pane-ext-q', queryPath)
    history.replaceState(null, '', '/')
    act(() => root.render(createElement('div', null, 'reset')))
    await act(async () => {
      root.render(createElement(TabInstanceContext.Provider, { value: queryCtx }, createElement(ExtensionTab, { path: queryPath })))
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(host.querySelector('[data-q]')!.textContent).toBe('pipe-a')
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-clear]')!.click()
    })
    expect(getTabUiStateSlice<string | undefined>(queryCtx.instanceId, 'ext:search', undefined)).toBe('')
    history.replaceState(null, '', '/')
    act(() => root.render(createElement('div', null, 'away')))
    await act(async () => {
      root.render(createElement(TabInstanceContext.Provider, { value: queryCtx }, createElement(ExtensionTab, { path: queryPath })))
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(host.querySelector('[data-q]')!.textContent).toBe('')
  })

  it('migrates tab-ui-state on splitPaneWithTab when moving from sourcePaneId and keeps source untouched on duplicate split', async () => {
    const path = chatTabPath('sess-move')
    const other = 'zen://tasks'
    const sourceLeaf = makeLeaf([path, other], path)
    useStore.setState({ paneLayout: sourceLeaf, activePaneId: sourceLeaf.id, noteContents: {}, noteDirty: {} })

    const fromId = tabInstanceIdForPaneTab(sourceLeaf.id, path)
    setTabUiStateSlice(fromId, 'session.previewNodeId', 'node-42')
    flushTabUiState()

    // Move split with sourcePaneId
    await useStore.getState().splitPaneWithTab({
      targetPaneId: sourceLeaf.id,
      edge: 'right',
      path,
      sourcePaneId: sourceLeaf.id,
    })
    const movedLeaf = allLeaves(useStore.getState().paneLayout).find((l) => l.id !== sourceLeaf.id)!
    const toId = tabInstanceIdForPaneTab(movedLeaf.id, path)
    expect(getTabUiStateSlice(fromId, 'session.previewNodeId', null)).toBeNull()
    expect(getTabUiStateSlice(toId, 'session.previewNodeId', null)).toBe('node-42')

    // Duplicate split without sourcePaneId leaves existing pane state intact
    await useStore.getState().splitPaneWithTab({
      targetPaneId: movedLeaf.id,
      edge: 'bottom',
      path,
    })
    expect(getTabUiStateSlice(toId, 'session.previewNodeId', null)).toBe('node-42')
  })

  it('recomputes useTabUiState lazy initial value when instanceId or sliceKey changes', () => {
    function Probe({ sliceKey, label }: { sliceKey: string; label: string }) {
      const [val] = useTabUiState(sliceKey, () => `init:${label}`)
      return createElement('span', { 'data-val': '' }, val)
    }
    const ctx1 = paneContext('pane-1', 'zen://tasks')
    const ctx2 = paneContext('pane-2', 'zen://tasks')
    act(() => {
      root.render(createElement(TabInstanceContext.Provider, { value: ctx1 }, createElement(Probe, { sliceKey: 'a', label: 'one' })))
    })
    expect(host.querySelector('[data-val]')!.textContent).toBe('init:one')
    act(() => {
      root.render(createElement(TabInstanceContext.Provider, { value: ctx2 }, createElement(Probe, { sliceKey: 'a', label: 'two' })))
    })
    expect(host.querySelector('[data-val]')!.textContent).toBe('init:two')
    act(() => {
      root.render(createElement(TabInstanceContext.Provider, { value: ctx2 }, createElement(Probe, { sliceKey: 'b', label: 'three' })))
    })
    expect(host.querySelector('[data-val]')!.textContent).toBe('init:three')
  })

  it('clears useAutoCollapsedComposers on last close and migrates/clears code-block folds for rename/delete', () => {
    useAutoCollapsedComposers.setState({ 'sess-auto': 'msg-1', 'sess-keep': 'msg-2' })
    window.dispatchEvent(new CustomEvent('zn:chat-tab-last-close', { detail: { sessionKey: 'sess-auto' } }))
    expect(useAutoCollapsedComposers.getState()['sess-auto']).toBeUndefined()
    expect(useAutoCollapsedComposers.getState()['sess-keep']).toBe('msg-2')

    const oldKey = `zen:code-block-folds:v1:${encodeURIComponent('notes/old.md')}`
    const newKey = `zen:code-block-folds:v1:${encodeURIComponent('notes/new.md')}`
    const otherKey = `zen:code-block-folds:v1:${encodeURIComponent('keep/stay.md')}`
    localStorage.setItem(oldKey, '{"0":true}')
    localStorage.setItem(otherKey, '{"1":true}')

    moveNoteCodeBlockFolds('notes/old.md', 'notes/new.md')
    expect(localStorage.getItem(oldKey)).toBeNull()
    expect(localStorage.getItem(newKey)).toBe('{"0":true}')

    clearNoteCodeBlockFoldsByPrefix('notes/')
    expect(localStorage.getItem(newKey)).toBeNull()
    expect(localStorage.getItem(otherKey)).toBe('{"1":true}')
  })

})
