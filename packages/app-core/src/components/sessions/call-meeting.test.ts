// @vitest-environment jsdom
import { act, createElement, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SupervisorOverview } from '@zennotes/bridge-contract/supervisor'
import type { ChildActivity, SessionTreeNode, WebSession } from '@zennotes/bridge-contract/web-chat'
import { chatTabPath } from '@shared/web-chat'
import { makeLeaf } from '../../lib/pane-layout'
import { useStore } from '../../store'
import * as feed from '../supervisor/feed'
import { CallerBanner, CONCLUDE_MEETING_PROMPT } from './CallerBanner'
import { Composer, StopControls, type ComposerHandle } from './Composer'
import { SessionChannel, canCancel, canSend, mergeTreeNode } from './channel'
import { useChatLayout } from './layout'
import * as navigation from './navigation'
import { SessionTree } from './SessionTree'
import SessionTab from './SessionTab'
import { resolveSourceMeta, SourceDetailsBody } from './SourceControls'
import { resetSummaries } from './summary'
import { ChildCards } from './TurnActivity'

vi.mock('../../lib/web-workspace', () => ({
  navigateWorkspace: vi.fn(async () => {}),
  webWorkspace: {
    mode: 'multi-project',
    scope: 'project',
    projectId: 'alpha',
    deploymentBase: '/zen',
    workspaceBase: '/zen/p/alpha',
    apiBase: '/zen/p/alpha/api',
    hostApiBase: '/zen/api',
    globalURL: '/zen/',
  },
}))

function makeSession(overrides: Partial<WebSession> = {}): WebSession {
  return {
    session_key: 'nvim:parent1',
    title: '主控单聊',
    project_id: 'alpha',
    checkout: '/alpha',
    checkout_branch: 'main',
    checkout_available: true,
    is_primary_checkout: true,
    execution_state: 'running',
    locked_by_local_nvim: false,
    action_permissions: {
      can_send: true,
      can_cancel: true,
      can_answer_ask: false,
      read_only_reason: null,
      external_reply_target: null,
    },
    archived: false,
    session_mode: 'chat',
    origin_kind: 'manual',
    channel: 'web',
    ...overrides,
  }
}

let host: HTMLElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  host = document.createElement('div')
  document.body.appendChild(host)
  resetSummaries()
  useChatLayout.setState({ sides: {}, visible: null, dockWidth: 420, rosterWidth: 260, sideFocused: false, roster: {} })
  useStore.setState({ vimMode: false, paneLayout: makeLeaf() })
})

afterEach(() => {
  host.remove()
  resetSummaries()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('tracks waitingFor and callerState across snapshots, runtime_changed, and meta_updated and decouples canCancel from canSend', async () => {
  vi.stubGlobal('WebSocket', class {
    static OPEN = 1
    readyState = 1
    onopen: (() => void) | null = null
    onmessage: ((ev: MessageEvent) => void) | null = null
    onclose: (() => void) | null = null
    send() {}
    close() {}
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/ticket')) return Response.json({ ticket: 't1' })
      return Response.json({
        session: makeSession({
          waiting_for: 'child_meeting',
          action_permissions: {
            can_send: false,
            can_cancel: true,
            can_answer_ask: false,
            read_only_reason: null,
            external_reply_target: null,
          },
        }),
        messages: [],
      })
    }),
  )

  const ch = new SessionChannel('nvim:parent1', '/api')
  await ch.connect()
  ch.state.setState({ network: 'online' })

  expect(ch.state.getState().waitingFor).toBe('child_meeting')
  expect(canSend(ch.state.getState())).toBe(false)
  expect(canCancel(ch.state.getState())).toBe(true)

  // Block immediate send and running-state queueing.
  await expect(ch.submit('hello', [], 'send')).resolves.toBe(false)
  await expect(ch.submit('queued', [], 'queue')).resolves.toBe(false)
  await expect(ch.rpc({ op: 'chat.send', messageId: 'm1', text: 'x', delivery: 'queue' })).rejects.toThrow()

  // Clear waiting_for via session.runtime_changed and re-enable send.
  ch.receive({
    type: 'session.runtime_changed',
    sessionKey: ch.key,
    seq: 1,
    project_id: 'alpha',
    checkout: '/alpha',
    execution_state: 'running',
    waiting_for: null,
    action_permissions: {
      can_send: true,
      can_cancel: true,
      can_answer_ask: false,
      read_only_reason: null,
      external_reply_target: null,
    },
  })
  expect(ch.state.getState().waitingFor).toBeNull()
  expect(canSend(ch.state.getState())).toBe(true)

  // Re-enter child_meeting via runtime_changed, verify canSend false while canCancel true.
  ch.receive({
    type: 'session.runtime_changed',
    sessionKey: ch.key,
    seq: 2,
    project_id: 'alpha',
    checkout: '/alpha',
    execution_state: 'running',
    waiting_for: 'child_meeting',
    action_permissions: {
      can_send: false,
      can_cancel: true,
      can_answer_ask: false,
      read_only_reason: null,
      external_reply_target: null,
    },
  })
  expect(ch.state.getState().waitingFor).toBe('child_meeting')
  expect(canSend(ch.state.getState())).toBe(false)
  expect(canCancel(ch.state.getState())).toBe(true)

  // callerState updates via session.meta_updated in both camelCase and snake_case forms.
  ch.receive({
    type: 'session.meta_updated',
    sessionKey: ch.key,
    seq: 2,
    meta: { externalRef: { derived_from_session_key: 'nvim:p0', caller_state: 'waiting' } },
  })
  expect(ch.state.getState().callerState).toBe('waiting')
  expect(ch.state.getState().session?.external_ref?.caller_state).toBe('waiting')

  ch.receive({
    type: 'session.meta_updated',
    sessionKey: ch.key,
    seq: 3,
    meta: { callerState: 'delivered' },
  })
  expect(ch.state.getState().callerState).toBe('delivered')
  expect(ch.state.getState().session?.external_ref?.caller_state).toBe('delivered')

  ch.receive({
    type: 'session.meta_updated',
    sessionKey: ch.key,
    seq: 4,
    meta: {},
    caller_state: 'cancelled_by_caller',
  })
  expect(ch.state.getState().callerState).toBe('cancelled_by_caller')
  expect(ch.state.getState().session?.external_ref?.caller_state).toBe('cancelled_by_caller')

  // mergeTreeNode preserves meeting metadata across sparse updates.
  const merged = mergeTreeNode(
    {
      nodeId: 'mtg:1',
      kind: 'meeting',
      role: 'group-manager',
      childSaveId: 'm1',
      childSessionKey: 'nvim:m1',
      meetingType: 'solution-design',
      sharedContextPercent: 48,
      activeSeats: ['architect', 'qa'],
      userPresent: true,
      status: 'running',
    },
    { nodeId: 'mtg:1', kind: 'meeting', role: 'group-manager', status: 'idle' },
  )
  expect(merged).toMatchObject({
    childSessionKey: 'nvim:m1',
    meetingType: 'solution-design',
    sharedContextPercent: 48,
    activeSeats: ['architect', 'qa'],
    userPresent: true,
    status: 'idle',
  })
  ch.dispose()
})

it('disables Composer with waiting placeholder and hides soft stop in StopControls during child_meeting', async () => {
  const ch = new SessionChannel('nvim:parent-wait', '/api')
  const cancelSpy = vi.spyOn(ch, 'cancel').mockResolvedValue(undefined)
  ch.state.setState({
    network: 'online',
    running: true,
    waitingFor: 'child_meeting',
    session: makeSession({
      session_key: 'nvim:parent-wait',
      waiting_for: 'child_meeting',
      action_permissions: {
        can_send: false,
        can_cancel: true,
        can_answer_ask: false,
        read_only_reason: null,
        external_reply_target: null,
      },
    }),
  })

  function Harness() {
    const ref = useRef<ComposerHandle>()
    return createElement(Composer, { channel: ch, handle: ref })
  }

  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(createElement(Harness))
    })
    expect(host.querySelector('.zn-composer')?.getAttribute('data-waiting-child-meeting')).toBe('true')
    expect(host.textContent).toContain('正在等待子会议结论返回，可进入会议查看或点击停止取消调用')
    expect(host.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('false')
    expect(host.textContent).not.toContain('本步后停')
    expect(host.textContent).not.toContain('接着发')
    const stopBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === '停止')!
    expect(stopBtn).toBeTruthy()
    await act(async () => {
      stopBtn.click()
    })
    expect(cancelSpy).toHaveBeenCalledTimes(1)

    await act(async () => {
      root.render(createElement(StopControls, { channel: ch }))
    })
    expect(host.textContent).not.toContain('本步后停')
    expect(host.textContent).toContain('停止')
  } finally {
    act(() => root.unmount())
    ch.dispose()
  }
})

it('renders CallerBanner states with zero cancel buttons, returns to parent, and focuses verdict or submits conclude prompt', async () => {
  const openChatAtSpy = vi.spyOn(navigation, 'openChatSessionAt').mockImplementation(() => {})
  const openApprovalsSpy = vi.spyOn(navigation, 'openApprovals').mockImplementation(() => {})
  const supSpy = vi.spyOn(feed, 'useSupervisor').mockReturnValue({
    global: false,
    base: '/zen/p/alpha/api/maxa/supervisor/v1',
    overview: { fleet: [], needs_you: [] } as unknown as SupervisorOverview,
  })

  const ch = new SessionChannel('nvim:child-m1', '/api')
  const submitSpy = vi.spyOn(ch, 'submit').mockResolvedValue(true)
  const focusVerdict = vi.fn(() => false)
  const baseMeeting = makeSession({
    session_key: 'nvim:child-m1',
    session_mode: 'meeting',
    is_group: true,
    execution_state: 'idle',
    origin_kind: 'derived',
    origin: {
      kind: 'derived',
      direction: 'call_meeting',
      source_save_id: 'parent1',
      source_title: '需求编排单聊',
    },
    external_ref: {
      derived_from_session_key: 'nvim:parent1',
      caller_state: 'waiting',
      user_present: true,
    },
  })
  ch.state.setState({ network: 'online', running: false, callerState: 'waiting', session: baseMeeting })

  const root = createRoot(host)
  try {
    // Waiting + userPresent + idle shows conclude action and return button, zero cancel controls.
    await act(async () => {
      root.render(createElement(CallerBanner, { channel: ch, onFocusVerdict: focusVerdict }))
    })
    expect(host.querySelector('[data-caller-state="waiting"]')).toBeTruthy()
    expect(host.textContent).toContain('需求编排单聊')
    expect(host.textContent).toContain('返回父单聊')
    expect(host.textContent).toContain('总结并结会交付')
    expect(host.textContent).not.toContain('取消调用')
    expect(host.textContent).not.toContain('放弃')

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-caller-return]')!.click()
    })
    expect(openChatAtSpy).toHaveBeenCalledWith('nvim:parent1', { title: '需求编排单聊' })

    // No pending verdict -> submits standardized conclusion prompt.
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-caller-conclude]')!.click()
    })
    expect(submitSpy).toHaveBeenCalledWith(CONCLUDE_MEETING_PROMPT, [], 'send')

    // Pending in-chat verdict -> focuses verdict instead of submitting.
    submitSpy.mockClear()
    focusVerdict.mockClear()
    focusVerdict.mockReturnValue(true)
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-caller-conclude]')!.click()
    })
    expect(focusVerdict).toHaveBeenCalledOnce()
    expect(submitSpy).not.toHaveBeenCalled()

    // Pending meeting_verdict approval card -> opens Approvals card directly.
    supSpy.mockReturnValue({
      global: false,
      base: '/zen/p/alpha/api/maxa/supervisor/v1',
      overview: {
        fleet: [],
        needs_you: [
          {
            request_id: 'mv-1',
            mandate_id: null,
            project_id: 'alpha',
            kind: 'meeting_verdict',
            status: 'pending',
            prompt: { session_key: 'nvim:child-m1' },
            created_at: '2026-12-31T00:00:00Z',
          },
        ],
      } as unknown as SupervisorOverview,
    })
    await act(async () => {
      root.render(createElement(CallerBanner, { channel: ch, onFocusVerdict: focusVerdict }))
    })
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-caller-conclude]')!.click()
    })
    expect(openApprovalsSpy).toHaveBeenCalledWith('mv-1', false)

    // userPresent === false hides conclude quick action.
    await act(async () => {
      root.render(createElement(CallerBanner, { channel: ch, userPresent: false }))
    })
    expect(host.querySelector('[data-caller-conclude]')).toBeNull()

    // delivered state highlights return button.
    act(() => {
      ch.receive({
        type: 'session.meta_updated',
        sessionKey: ch.key,
        seq: 5,
        meta: { callerState: 'delivered' },
      })
    })
    await act(async () => {
      root.render(createElement(CallerBanner, { channel: ch }))
    })
    expect(host.querySelector('[data-caller-state="delivered"]')).toBeTruthy()
    expect(host.textContent).toContain('返回父单聊查看')
    expect(host.querySelector('[data-caller-conclude]')).toBeNull()

    // cancelled_by_caller displays local-archival warning.
    act(() => {
      ch.receive({
        type: 'session.meta_updated',
        sessionKey: ch.key,
        seq: 6,
        meta: { caller_state: 'cancelled_by_caller' },
      })
    })
    await act(async () => {
      root.render(createElement(CallerBanner, { channel: ch }))
    })
    expect(host.querySelector('[data-caller-state="cancelled_by_caller"]')).toBeTruthy()
    expect(host.textContent).toContain('已取消等待')
    expect(host.textContent).toContain('仅在本地归档')
    expect(host.querySelector('[data-caller-conclude]')).toBeNull()
  } finally {
    act(() => root.unmount())
    ch.dispose()
  }
})

it('opens live interactive meeting tab from ChildCard and SessionTree while keeping subagent preview read-only', async () => {
  const openTabSpy = vi.spyOn(navigation, 'openChatTab').mockImplementation(() => {})
  const ch = new SessionChannel('nvim:parent1', '/api')
  ch.state.setState({
    network: 'online',
    session: makeSession(),
    tree: [
      {
        nodeId: 'mtg:design',
        kind: 'meeting',
        role: 'group-manager',
        title: '方案设计会议',
        meetingType: 'solution-design',
        childSaveId: 'design-1',
        childSessionKey: 'nvim:design-1',
        sharedContextPercent: 64,
        activeSeats: ['architect', 'qa'],
        userPresent: true,
        status: 'running',
      },
      {
        nodeId: 'sub:exp',
        kind: 'subagent',
        role: 'explorer',
        title: '代码侦察',
        childSaveId: 'exp-1',
        status: 'completed',
      },
    ],
  })

  const items: ChildActivity[] = [
    {
      id: 'design-1',
      kind: 'meeting',
      title: '方案设计会议',
      childSaveId: 'design-1',
      childSessionKey: 'nvim:design-1',
      sharedContextPercent: 64,
      activeSeats: ['architect', 'qa'],
      status: 'running',
    },
    {
      id: 'design-2',
      kind: 'meeting',
      title: '回退键会议',
      childSaveId: 'design-2',
      status: 'running',
    },
  ]

  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(createElement(ChildCards, { channel: ch, items }))
    })
    expect(host.textContent).toContain('共享上下文: 64%')
    expect(host.textContent).toContain('@architect、@qa')
    expect(host.textContent).toContain('进入会议')
    expect(host.querySelector('[aria-haspopup="dialog"]')).toBeNull()

    const enterButtons = host.querySelectorAll<HTMLButtonElement>('[data-enter-meeting]')
    expect(enterButtons).toHaveLength(2)
    await act(async () => {
      enterButtons[0].click()
      enterButtons[1].click()
    })
    expect(openTabSpy).toHaveBeenNthCalledWith(1, 'nvim:design-1', '方案设计会议')
    expect(openTabSpy).toHaveBeenNthCalledWith(2, 'nvim:design-2', '回退键会议')

    openTabSpy.mockClear()
    await act(async () => {
      root.render(
        createElement(SessionTree, {
          channel: ch,
          seats: [],
          meeting: false,
          drawer: false,
          writable: false,
          insert: () => {},
        }),
      )
    })
    const meetingNodeBtn = host.querySelector<HTMLButtonElement>('[data-tree-node-kind="meeting"]')!
    expect(meetingNodeBtn).toBeTruthy()
    expect(meetingNodeBtn.querySelector('[data-meeting-badge]')).toBeTruthy()
    expect(meetingNodeBtn.querySelector('[data-shared-context]')?.textContent).toBe('64%')
    await act(async () => {
      meetingNodeBtn.click()
    })
    expect(openTabSpy).toHaveBeenCalledWith('nvim:design-1', '方案设计会议')
    expect(document.body.querySelector('.zn-child-preview')).toBeNull()

    // Clicking subagent keeps read-only ChildPreview behavior instead of opening a tab.
    openTabSpy.mockClear()
    vi.spyOn(feed, 'request').mockResolvedValue({ messages: [] })
    const subNodeBtn = host.querySelector<HTMLButtonElement>('[data-tree-node-kind="subagent"]')!
    await act(async () => {
      subNodeBtn.click()
    })
    expect(openTabSpy).not.toHaveBeenCalled()
    expect(subNodeBtn.getAttribute('aria-expanded')).toBe('true')
  } finally {
    act(() => root.unmount())
    ch.dispose()
  }
})

it('recognizes call_meeting origin in SourceControls and jumps back via openChatSessionAt', async () => {
  const openChatAtSpy = vi.spyOn(navigation, 'openChatSessionAt').mockImplementation(() => {})
  vi.spyOn(feed, 'useSupervisor').mockReturnValue({
    global: false,
    base: '/zen/p/alpha/api/maxa/supervisor/v1',
    overview: { fleet: [] } as unknown as SupervisorOverview,
  })
  const meetingSession = makeSession({
    session_key: 'nvim:design-1',
    session_mode: 'meeting',
    is_group: true,
    origin_kind: 'derived',
    origin: {
      kind: 'derived',
      direction: 'call_meeting',
      source_save_id: 'parent1',
      source_title: '主控单聊',
    },
    external_ref: {
      derived_from_session_key: 'nvim:parent1',
      caller_state: 'waiting',
    },
  })
  const meta = resolveSourceMeta(meetingSession)
  expect(meta.label).toBe('由单聊调用')
  expect(meta.sourceSessionKey).toBe('nvim:parent1')

  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(createElement(SourceDetailsBody, { session: meetingSession }))
    })
    const backBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('返回父单聊'),
    )!
    expect(backBtn).toBeTruthy()
    await act(async () => {
      backBtn.click()
    })
    expect(openChatAtSpy).toHaveBeenCalledWith('nvim:parent1', { title: '主控单聊' })
  } finally {
    act(() => root.unmount())
  }
})

it('renders CallerBanner above ComposerDock inside SessionTab for a called meeting', async () => {
  vi.spyOn(feed, 'useSupervisor').mockReturnValue({
    global: false,
    base: '/zen/p/alpha/api/maxa/supervisor/v1',
    overview: { fleet: [], needs_you: [] } as unknown as SupervisorOverview,
  })
  const childMeeting = makeSession({
    session_key: 'nvim:child-tab',
    session_mode: 'meeting',
    is_group: true,
    execution_state: 'idle',
    origin_kind: 'derived',
    origin: {
      kind: 'derived',
      direction: 'call_meeting',
      source_save_id: 'parent1',
      source_title: '主控单聊',
    },
    external_ref: {
      derived_from_session_key: 'nvim:parent1',
      caller_state: 'waiting',
      user_present: true,
    },
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ session: childMeeting, messages: [] })),
  )
  useStore.setState({
    paneLayout: makeLeaf([chatTabPath(childMeeting.session_key)], chatTabPath(childMeeting.session_key)),
  })
  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(createElement(SessionTab, { sessionKey: childMeeting.session_key, paneId: 'main' }))
    })
    const banner = host.querySelector('[data-caller-banner]')
    const dock = host.querySelector('.zn-composer-dock')
    expect(banner).toBeTruthy()
    expect(dock).toBeTruthy()
    expect(banner!.compareDocumentPosition(dock!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  } finally {
    act(() => root.unmount())
  }
})
