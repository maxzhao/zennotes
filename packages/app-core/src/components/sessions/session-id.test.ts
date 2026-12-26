// @vitest-environment jsdom
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChildActivity, SessionTreeNode, WebSession } from '@zennotes/bridge-contract/web-chat'
import { useToastStore } from '../../lib/toast'
import { SessionChannel } from './channel'
import { ChildPreview } from './ChildPreview'
import { SessionTree, treeNodes } from './SessionTree'
import { ChildCards } from './TurnActivity'
import { SessionsPanel } from './SessionsPanel'
import { clearSessionLists } from './session-list'
import { resetSummaries, summarize, useSummaries } from './summary'
import { tabMetadata } from './tab-titles'
import * as feed from '../supervisor/feed'
import {
  copySessionIdText,
  formatSessionIdPayload,
  resolveChildCopyPayload,
  resolveSessionCopyPayload,
} from './session-id'

let host: HTMLElement
let root: Root
let writeText: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  })
  useToastStore.setState({ toasts: [] })
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true
    },
    close(this: HTMLDialogElement) {
      this.open = false
    },
  })
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  clearSessionLists()
  resetSummaries()
  useToastStore.setState({ toasts: [] })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const baseSession = (overrides: Partial<WebSession>): WebSession => ({
  session_key: 'web:chat:1',
  title: '测试会话',
  project_id: 'alpha',
  checkout: '/alpha',
  checkout_branch: 'main',
  is_primary_checkout: true,
  execution_state: 'idle',
  locked_by_local_nvim: false,
  action_permissions: {
    can_send: true,
    can_cancel: true,
    can_answer_ask: true,
    read_only_reason: null,
    external_reply_target: null,
  },
  archived: false,
  session_mode: 'chat',
  origin_kind: 'manual',
  channel: 'web',
  ...overrides,
})

it('formats save_id first and falls back to session_key when save_id is missing or pending', () => {
  expect(formatSessionIdPayload({ saveId: '20261225_001', sessionKey: 'web:chat:1' })).toBe(
    'save_id:20261225_001',
  )
  expect(formatSessionIdPayload({ saveId: 'pending:web:chat:1', sessionKey: 'web:chat:1' })).toBe(
    'session_key:web:chat:1',
  )
  expect(formatSessionIdPayload({ saveId: '..', sessionKey: 'web:meeting:9' })).toBe(
    'session_key:web:meeting:9',
  )
  expect(resolveChildCopyPayload({ childSaveId: 'child_1', leafChildSaveId: 'child_2' })).toBe(
    'save_id:child_2',
  )
  expect(resolveChildCopyPayload({ childSaveId: 'child_1', ephemeral: true })).toBeNull()
})

it('caches leaf_save_id in summaries and tab metadata while ignoring pending placeholders', () => {
  summarize('web:chat:1', { leaf_save_id: 'pending:web:chat:1' })
  expect(useSummaries.getState()['web:chat:1']?.leaf_save_id).toBeUndefined()
  expect(resolveSessionCopyPayload('web:chat:1')).toBe('session_key:web:chat:1')

  summarize('web:chat:1', { leaf_save_id: '20261225_leaf' })
  expect(useSummaries.getState()['web:chat:1']?.leaf_save_id).toBe('20261225_leaf')
  expect(resolveSessionCopyPayload('web:chat:1')).toBe('save_id:20261225_leaf')

  const parsed = tabMetadata({
    items: [
      { session_key: 'k1', title: 'A', leafSaveId: '20261225_a' },
      { session_key: 'k2', title: 'B', leafSaveId: 'pending:k2' },
    ],
  })
  expect(parsed.summaries.k1?.leaf_save_id).toBe('20261225_a')
  expect(parsed.summaries.k2?.leaf_save_id).toBeUndefined()
})

it('copies via clipboard and emits toast feedback', async () => {
  const ok = await copySessionIdText('save_id:20261225_xyz')
  expect(ok).toBe(true)
  expect(writeText).toHaveBeenCalledWith('save_id:20261225_xyz')
  expect(useToastStore.getState().toasts.at(-1)).toMatchObject({
    type: 'success',
    message: expect.stringContaining('save_id:20261225_xyz'),
  })
})

it('preserves childSaveId on sparse session.tree_delta updates and treeNodes merge', () => {
  const channel = new SessionChannel('web:meeting:1', '/v1')
  channel.receive({
    type: 'session.tree_delta',
    sessionKey: 'web:meeting:1',
    nodes: [
      {
        nodeId: 'seat:dev',
        kind: 'member',
        role: 'dev',
        childSaveId: '20261225_dev_1',
        status: 'running',
      },
    ],
  })
  channel.receive({
    type: 'session.tree_delta',
    sessionKey: 'web:meeting:1',
    nodes: [
      {
        nodeId: 'seat:dev',
        kind: 'member',
        role: 'dev',
        status: 'idle',
      },
    ],
  })
  expect(channel.state.getState().tree[0]?.childSaveId).toBe('20261225_dev_1')
  const merged = treeNodes(
    [{ nodeId: 'seat:dev', role: 'dev', seatKind: 'member', childSaveId: '20261225_dev_1' }],
    [{ nodeId: 'seat:dev', role: 'dev', kind: 'member', status: 'idle' }],
  )
  expect(merged[0]?.childSaveId).toBe('20261225_dev_1')
})

it('copies save_id or falls back to session_key from SessionsPanel context menu for chats and meetings', async () => {
  const items: WebSession[] = [
    baseSession({
      session_key: 'web:chat:saved',
      leaf_save_id: '20261225_saved_chat',
      title: '已落盘会话',
      session_mode: 'chat',
    }),
    baseSession({
      session_key: 'web:meeting:pending',
      leaf_save_id: 'pending:web:meeting:pending',
      title: '未落盘会议',
      session_mode: 'meeting',
      meeting_type: 'review',
    }),
  ]
  vi.spyOn(feed, 'useSupervisor').mockReturnValue({
    global: true,
    base: '/v1',
    overview: { fleet: [] } as never,
    error: undefined,
  } as ReturnType<typeof feed.useSupervisor>)
  vi.spyOn(feed, 'request').mockResolvedValue({
    items,
    has_more: false,
    total_count: items.length,
  })

  await act(async () => {
    root.render(h(SessionsPanel))
  })
  await act(async () => {
    await Promise.resolve()
  })

  const rows = host.querySelectorAll('.zn-session-row')
  expect(rows).toHaveLength(2)

  // Right-click saved chat -> copies save_id:...
  await act(async () => {
    rows[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }))
  })
  const copyItem1 = Array.from(document.body.querySelectorAll('[data-ctx-menu] button')).find((b) =>
    b.textContent?.includes('复制会话 ID'),
  ) as HTMLButtonElement | undefined
  expect(copyItem1).toBeTruthy()
  await act(async () => {
    copyItem1!.click()
  })
  expect(writeText).toHaveBeenLastCalledWith('save_id:20261225_saved_chat')

  // Right-click pending meeting -> falls back to session_key:...
  await act(async () => {
    rows[1].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }))
  })
  const copyItem2 = Array.from(document.body.querySelectorAll('[data-ctx-menu] button')).find((b) =>
    b.textContent?.includes('复制会话 ID'),
  ) as HTMLButtonElement | undefined
  expect(copyItem2).toBeTruthy()
  await act(async () => {
    copyItem2!.click()
  })
  expect(writeText).toHaveBeenLastCalledWith('session_key:web:meeting:pending')
})

it('copies child save_id from SessionTree context menu and hover button across roles and subagents', async () => {
  const channel = new SessionChannel('web:meeting:1', '/v1')
  const nodes: SessionTreeNode[] = [
    { nodeId: 'seat:mgr', kind: 'manager', role: 'architect', displayName: '主持', childSaveId: '20261225_mgr' },
    { nodeId: 'seat:dev', kind: 'member', role: 'backend', displayName: '后端', childSaveId: '20261225_dev' },
    { nodeId: 'seat:qa', kind: 'departed', role: 'qa', displayName: '测试', childSaveId: null },
    {
      nodeId: 'sub:1',
      parentNodeId: 'seat:dev',
      kind: 'subagent',
      role: 'explorer',
      title: '代码排查',
      childSaveId: '20261225_sub',
    },
  ]
  channel.state.setState({
    session: baseSession({ session_key: 'web:meeting:1', session_mode: 'meeting' }),
    tree: nodes,
  })

  await act(async () => {
    root.render(
      h(SessionTree, {
        channel,
        seats: [],
        insert: vi.fn(),
        drawer: false,
        writable: true,
        meeting: true,
      }),
    )
  })

  // Context menu on subagent
  const subRow = host.querySelector('[data-node-id="sub:1"] .zn-meeting-seat')!
  await act(async () => {
    subRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 15, clientY: 15 }))
  })
  const menuBtn = Array.from(document.body.querySelectorAll('[data-ctx-menu] button')).find((b) =>
    b.textContent?.includes('复制会话 ID'),
  ) as HTMLButtonElement
  expect(menuBtn.disabled).toBe(false)
  await act(async () => {
    menuBtn.click()
  })
  expect(writeText).toHaveBeenLastCalledWith('save_id:20261225_sub')

  // Hover button on manager seat copies without opening ChildPreview
  const mgrCopyBtn = host.querySelector('[data-node-id="seat:mgr"] .zn-seat-hover-action') as HTMLButtonElement
  expect(mgrCopyBtn).toBeTruthy()
  await act(async () => {
    mgrCopyBtn.click()
  })
  expect(writeText).toHaveBeenLastCalledWith('save_id:20261225_mgr')
  expect(host.querySelector('[aria-label="上下文预览"]')).toBeNull()

  // Seat without childSaveId has no hover copy button and disabled context menu item
  expect(host.querySelector('[data-node-id="seat:qa"] .zn-seat-hover-action')).toBeNull()
  const qaRow = host.querySelector('[data-node-id="seat:qa"] .zn-meeting-seat')!
  await act(async () => {
    qaRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 15, clientY: 15 }))
  })
  const disabledBtn = Array.from(document.body.querySelectorAll('[data-ctx-menu] button')).find((b) =>
    b.textContent?.includes('复制会话 ID'),
  ) as HTMLButtonElement
  expect(disabledBtn.disabled).toBe(true)
})

it('copies latest leaf_child_save_id from ChildPreview and preserves preview when closing context menu via Escape', async () => {
  const channel = new SessionChannel('web:chat:1', '/v1')
  const close = vi.fn()
  vi.spyOn(feed, 'request').mockResolvedValue({
    messages: [],
    leaf_child_save_id: '20261225_child_gen2',
    status: 'idle',
  })

  await act(async () => {
    root.render(
      h(ChildPreview, {
        node: {
          nodeId: 'sub:1',
          kind: 'subagent',
          role: 'explorer',
          childSaveId: '20261225_child_gen1',
          status: 'idle',
        },
        channel,
        drawer: false,
        close,
      }),
    )
  })
  await act(async () => {
    await Promise.resolve()
  })

  const copyBtn = host.querySelector('.zn-preview-copy-btn') as HTMLButtonElement
  expect(copyBtn).toBeTruthy()
  await act(async () => {
    copyBtn.click()
  })
  expect(writeText).toHaveBeenLastCalledWith('save_id:20261225_child_gen2')

  // Open context menu on preview header, press Escape -> menu closes, preview stays open
  const previewHeader = host.querySelector('.zn-preview-header')!
  await act(async () => {
    previewHeader.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 30, clientY: 30 }))
  })
  const menuEl = document.body.querySelector('[data-ctx-menu]') as HTMLElement
  expect(menuEl).toBeTruthy()
  await act(async () => {
    menuEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(document.body.querySelector('[data-ctx-menu]')).toBeNull()
  expect(close).not.toHaveBeenCalled()
})

it('copies child save_id from ChildCards (subsession & submeeting) and TraceDrawer while disabling ephemeral items', async () => {
  const channel = new SessionChannel('web:chat:1', '/v1')
  vi.spyOn(feed, 'request').mockResolvedValue({
    leaf_child_save_id: '20261225_sub_latest',
    messages: [],
    steps: [],
  })

  const items: ChildActivity[] = [
    {
      id: 'c1',
      kind: 'session',
      role: 'explorer',
      title: '探索子会话',
      status: 'completed',
      childSaveId: '20261225_sub_1',
    },
    {
      id: 'c2',
      kind: 'meeting',
      title: '评审子会议',
      status: 'completed',
      childSaveId: '20261225_sub_meeting',
    },
    {
      id: 'c3',
      kind: 'session',
      title: '临时子会话',
      status: 'completed',
      childSaveId: '20261225_temp',
      ephemeral: true,
    },
  ]

  await act(async () => {
    root.render(h(ChildCards, { channel, items }))
  })

  const cards = host.querySelectorAll('article.zn-session-card')
  expect(cards).toHaveLength(3)

  // Sub-meeting right-click menu copies save_id
  await act(async () => {
    cards[1].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 12, clientY: 12 }))
  })
  const menuBtn = Array.from(document.body.querySelectorAll('[data-ctx-menu] button')).find((b) =>
    b.textContent?.includes('复制会话 ID'),
  ) as HTMLButtonElement
  await act(async () => {
    menuBtn.click()
  })
  expect(writeText).toHaveBeenLastCalledWith('save_id:20261225_sub_meeting')

  // Ephemeral child card has no copy button
  expect(cards[2].querySelector('.zn-card-hover-action')).toBeNull()

  // Open TraceDrawer on sub-session and click its copy button -> prefers leaf_child_save_id
  const openSeparateBtn = Array.from(cards[0].querySelectorAll('button')).find((b) =>
    b.textContent?.includes('独立查看'),
  ) as HTMLButtonElement
  await act(async () => {
    openSeparateBtn.click()
  })
  await act(async () => {
    await Promise.resolve()
  })
  const dialogCopyBtn = Array.from(host.querySelectorAll('dialog button')).find((b) =>
    b.textContent?.includes('复制会话 ID'),
  ) as HTMLButtonElement
  expect(dialogCopyBtn).toBeTruthy()
  await act(async () => {
    dialogCopyBtn.click()
  })
  expect(writeText).toHaveBeenLastCalledWith('save_id:20261225_sub_latest')
})
