// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { getCM, vim } from '@replit/codemirror-vim'
import { chatTabPath } from '@shared/web-chat'
import { makeLeaf } from '../lib/pane-layout'
import { useStore } from '../store'
import { useChatLayout } from './sessions/layout'
import { VimNav } from './VimNav'

function press(target: HTMLElement, init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
const origAppInfo = window.zen

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  window.zen = {
    ...(origAppInfo ?? {}),
    getAppInfo: () => ({ runtime: 'web' }),
    getCapabilities: () => ({}),
  } as typeof window.zen
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const leaf = makeLeaf(['a.md', 'b.md'], 'a.md')
  useStore.setState({
    vimMode: true,
    sidebarOpen: true,
    noteListOpen: false,
    unifiedSidebar: true,
    focusedPanel: 'editor',
    paneLayout: leaf,
    activePaneId: leaf.id,
    keymapOverrides: {},
    searchOpen: false,
    vaultTextSearchOpen: false,
    settingsOpen: false,
    whatsNewOpen: false,
    commandPaletteOpen: false,
    bufferPaletteOpen: false,
    editorViewRef: null,
  })
  useChatLayout.setState({ sides: {}, visible: null, sideFocused: false, dockWidth: 420, roster: {} })
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  window.zen = origAppInfo
  vi.restoreAllMocks()
})

it('handles Normal-mode Ctrl+hjkl between editor, sidebar, chat, and ChatSide while preserving Insert/Visual, completion, and xterm', async () => {
  const leaf = makeLeaf(['a.md', 'b.md'], 'a.md')
  useStore.setState({ paneLayout: leaf, activePaneId: leaf.id })
  const pane = document.createElement('section')
  pane.dataset.paneId = leaf.id
  pane.getBoundingClientRect = () => new DOMRect(100, 0, 400, 500)
  const editorMount = document.createElement('div')
  pane.appendChild(editorMount)
  const side = document.createElement('aside')
  side.dataset.chatSide = 'dock'
  const sideChat = document.createElement('div')
  sideChat.className = 'zn-chat'
  const sideMessages = document.createElement('div')
  sideMessages.className = 'session-messages'
  sideMessages.tabIndex = 0
  const sideComposerWrap = document.createElement('div')
  sideComposerWrap.className = 'zn-composer'
  sideChat.append(sideMessages, sideComposerWrap)
  side.appendChild(sideChat)
  host.append(pane, side)

  const editorView = new EditorView({
    state: EditorState.create({ doc: 'hello', extensions: [vim({ status: false })] }),
    parent: editorMount,
  })
  const compView = new EditorView({
    state: EditorState.create({ doc: 'draft', extensions: [vim({ status: false })] }),
    parent: sideComposerWrap,
  })
  useStore.setState({ editorViewRef: editorView })
  useChatLayout.setState({ sides: { s1: 'dock', s2: 'dock' }, visible: 's1', sideFocused: false })

  const navHost = document.createElement('div')
  document.body.appendChild(navHost)
  const navRoot = createRoot(navHost)
  const focusTabSpy = vi.spyOn(useStore.getState(), 'focusTabInPane').mockResolvedValue(undefined)
  await act(async () => navRoot.render(createElement(VimNav)))

  try {
    // Note editor Normal mode: Ctrl+l moves right to chatside; Ctrl+h moves left to sidebar.
    act(() => editorView.focus())
    const eRight = press(editorView.contentDOM, { key: 'l', ctrlKey: true })
    expect(eRight.defaultPrevented).toBe(true)
    expect(useStore.getState().focusedPanel).toBe('chatside')

    // Shift+L in ChatSide cycles docked sessions s1 -> s2.
    const eSideTab = press(sideMessages, { key: 'L', shiftKey: true })
    expect(eSideTab.defaultPrevented).toBe(true)
    expect(useChatLayout.getState().visible).toBe('s2')

    // Ctrl+h from ChatSide returns to editor pane.
    const eBack = press(sideMessages, { key: 'h', ctrlKey: true })
    expect(eBack.defaultPrevented).toBe(true)
    expect(useStore.getState().focusedPanel).toBe('editor')

    // ChatSide composer Normal mode Ctrl+k dispatches chat-read; messages Ctrl+j dispatches Normal chat-compose.
    const readEvents: Event[] = []
    sideChat.addEventListener('chat-read', (ev) => {
      readEvents.push(ev)
      ev.preventDefault()
    })
    act(() => compView.focus())
    press(compView.contentDOM, { key: 'k', ctrlKey: true })
    expect(readEvents).toHaveLength(1)

    const composeEvents: CustomEvent[] = []
    sideChat.addEventListener('chat-compose', (ev) => {
      composeEvents.push(ev as CustomEvent)
      ev.preventDefault()
    })
    act(() => sideMessages.focus())
    press(sideMessages, { key: 'j', ctrlKey: true })
    expect(composeEvents).toHaveLength(1)
    expect(composeEvents[0].detail).toEqual({ insert: false })

    // Messages awaiting prefix or visual flag lets Shift+H pass through.
    sideMessages.dataset.awaiting = 'true'
    expect(press(sideMessages, { key: 'H', shiftKey: true }).defaultPrevented).toBe(false)
    delete sideMessages.dataset.awaiting

    // Note editor Normal mode Shift+L switches active pane's tab strictly within leaf.tabs.
    act(() => {
      useStore.setState({ focusedPanel: 'editor' })
      useChatLayout.setState({ sideFocused: false })
      editorView.focus()
    })
    expect(press(editorView.contentDOM, { key: 'L', shiftKey: true }).defaultPrevented).toBe(true)
    expect(focusTabSpy).toHaveBeenCalledWith(leaf.id, 'b.md')

    // Note editor Insert mode keeps Ctrl+L (toggleCheckbox) and Shift+H unintercepted.
    const cm = getCM(editorView)!
    cm.state.vim!.insertMode = true
    expect(press(editorView.contentDOM, { key: 'l', ctrlKey: true }).defaultPrevented).toBe(false)
    expect(press(editorView.contentDOM, { key: 'H', shiftKey: true }).defaultPrevented).toBe(false)
    cm.state.vim!.insertMode = false

    // Completion popup yields Ctrl+j/k.
    const popup = document.createElement('div')
    popup.className = 'cm-tooltip-autocomplete'
    document.body.appendChild(popup)
    expect(press(editorView.contentDOM, { key: 'k', ctrlKey: true }).defaultPrevented).toBe(false)
    popup.remove()

    // xterm terminal yields both Ctrl+hjkl and Shift+hl.
    const xterm = document.createElement('div')
    xterm.className = 'xterm'
    const termChild = document.createElement('textarea')
    xterm.appendChild(termChild)
    host.appendChild(xterm)
    expect(press(termChild, { key: 'h', ctrlKey: true }).defaultPrevented).toBe(false)
    expect(press(termChild, { key: 'L', shiftKey: true }).defaultPrevented).toBe(false)

    // Chat tab inside main pane still participates in Shift+H/L across sibling tabs.
    const chatLeaf = makeLeaf([chatTabPath('c1'), 'a.md'], chatTabPath('c1'))
    useStore.setState({ paneLayout: chatLeaf, activePaneId: chatLeaf.id, focusedPanel: 'editor' })
    const eChatTab = press(editorView.contentDOM, { key: 'L', shiftKey: true })
    expect(eChatTab.defaultPrevented).toBe(true)
    expect(focusTabSpy).toHaveBeenLastCalledWith(chatLeaf.id, 'a.md')
  } finally {
    act(() => navRoot.unmount())
    navHost.remove()
    editorView.destroy()
    compView.destroy()
  }
})

it('opens which-key on Space across Atlas, DB grid, Workflow canvas, chat read-only, and Canvas tap, with Backspace stepping back (#2)', async () => {
  const atlas = document.createElement('div')
  atlas.dataset.atlasView = ''
  atlas.tabIndex = 0
  const dbGrid = document.createElement('div')
  dbGrid.dataset.zenDbGrid = ''
  dbGrid.tabIndex = 0
  const workflow = document.createElement('div')
  workflow.dataset.workflowCanvas = ''
  workflow.tabIndex = 0
  const chatRead = document.createElement('div')
  chatRead.className = 'session-messages'
  chatRead.tabIndex = 0
  const canvas = document.createElement('div')
  canvas.dataset.spacePanSurface = ''
  canvas.tabIndex = 0
  host.append(atlas, dbGrid, workflow, chatRead, canvas)

  const navHost = document.createElement('div')
  document.body.appendChild(navHost)
  const navRoot = createRoot(navHost)
  await act(async () => navRoot.render(createElement(VimNav)))

  try {
    // Space opens which-key on each Layer-2 passthrough surface.
    for (const el of [atlas, dbGrid, workflow, chatRead]) {
      act(() => el.focus())
      const sp = press(el, { key: ' ', code: 'Space' })
      expect(sp.defaultPrevented).toBe(true)
      expect(document.querySelector('[data-which-key]')).toBeTruthy()
      press(el, { key: 'Escape', code: 'Escape' })
      expect(document.querySelector('[data-which-key]')).toBeNull()
    }

    // Space n enters the workbench group, Backspace steps back to root, second Backspace closes.
    act(() => atlas.focus())
    press(atlas, { key: ' ', code: 'Space' })
    const nKey = press(atlas, { key: 'n', code: 'KeyN' })
    expect(nKey.defaultPrevented).toBe(true)
    expect(document.querySelector('[data-which-key]')?.textContent).toContain('通知与工作台')
    expect(document.querySelector('[data-which-key]')?.textContent).toContain('审批与通知')
    press(atlas, { key: 'Backspace', code: 'Backspace' })
    expect(document.querySelector('[data-which-key]')?.textContent).toContain('Leader')
    press(atlas, { key: 'Backspace', code: 'Backspace' })
    expect(document.querySelector('[data-which-key]')).toBeNull()

    // Non-prefix key on Atlas is NOT stolen by VimNav.
    expect(press(atlas, { key: 'j', code: 'KeyJ' }).defaultPrevented).toBe(false)

    // Layer-3 Space quick tap (< 250ms) on Canvas opens which-key on keyup; keydown passes through.
    act(() => canvas.focus())
    const downEv = press(canvas, { key: ' ', code: 'Space' })
    expect(downEv.defaultPrevented).toBe(false)
    expect(document.querySelector('[data-which-key]')).toBeNull()
    act(() => {
      canvas.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('[data-which-key]')).toBeTruthy()
  } finally {
    act(() => navRoot.unmount())
    navHost.remove()
  }
})
