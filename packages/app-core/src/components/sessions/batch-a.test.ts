// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useStore } from 'zustand'
import type { WebSession } from '@zennotes/bridge-contract/web-chat'
import { SessionChannel } from './channel'
import { DEFAULT_CHAT_DISPLAY_PREFS, useChatDisplayPrefs } from './chat-display-prefs'
import { ChildPreview } from './ChildPreview'
import { useChatLayout } from './layout'
import { SessionRow } from './SessionsPanel'
import { RunningActivity } from './TurnActivity'

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  useChatLayout.setState({ sides: {}, visible: null, dockWidth: 420, rosterWidth: 220, sideFocused: false, roster: {} })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('ignores stale process replay frames <= hydratedSeq when session is idle (#10)', () => {
  const c = new SessionChannel('s1', '/api')
  c.receive({
    sessionKey: 's1',
    seq: 10,
    type: 'session.hydrated',
    executionState: 'idle',
    messages: [{ id: 'm1', cycle: 1, role: 'assistant', content: 'done' }],
  })
  c.receive({ sessionKey: 's1', seq: 8, type: 'stream.delta', kind: 'text', delta: 'stale' })
  c.receive({ sessionKey: 's1', seq: 10, type: 'activity.tool_upsert', tools: [{ callId: 't1', name: 'read', status: 'running' }] })
  c.receive({ sessionKey: 's1', seq: 9, type: 'subagent.activity', id: 'c1', role: 'explorer', status: 'running' })
  expect(c.state.getState().stream).toBe('')
  expect(c.state.getState().tools).toEqual([])
  expect(c.state.getState().children).toEqual([])
  expect(c.state.getState().running).toBe(false)

  // Newer frames past hydratedSeq proceed normally.
  c.receive({ sessionKey: 's1', seq: 11, type: 'stream.delta', kind: 'text', delta: 'live' })
  expect(c.state.getState().stream).toBe('live')
  expect(c.state.getState().running).toBe(true)
})

it('positions ChildPreview from rosterWidth and closes on outside pointerdown (#4, #11)', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    messages: [{ id: 'a1', cycle: 1, role: 'assistant', content: '预览内容\n\n```maxa-suggestions\n隐藏 | 不应显示\n```' }],
  })))
  useChatLayout.setState({ rosterWidth: 320 })
  const c = new SessionChannel('s1', '/api')
  const close = vi.fn()
  const host = document.createElement('div')
  const outsideBtn = document.createElement('button')
  const seat = document.createElement('div')
  seat.dataset.nodeId = 'seat:dev'
  document.body.append(host, outsideBtn, seat)
  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(
        createElement(ChildPreview, {
          node: { nodeId: 'seat:dev', kind: 'member', role: 'dev', childSaveId: 'save1', status: 'completed' },
          channel: c,
          drawer: false,
          close,
        }),
      )
    })
    const aside = host.querySelector('aside')!
    expect(aside.style.getPropertyValue('--roster-offset')).toBe('324px')
    expect(aside.textContent).toContain('预览内容')
    expect(aside.textContent).not.toContain('maxa-suggestions')
    expect(aside.textContent).not.toContain('不应显示')

    // Clicking inside preview or on a seat node keeps it open.
    act(() => {
      aside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      seat.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    })
    expect(close).not.toHaveBeenCalled()

    // Clicking outside closes it.
    act(() => {
      outsideBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    })
    expect(close).toHaveBeenCalledOnce()
  } finally {
    act(() => root.unmount())
    host.remove()
    outsideBtn.remove()
    seat.remove()
  }
})

it('renders failed_attempt badge on cron retry session rows (#13)', async () => {
  const session: WebSession = {
    session_key: 'cron:1:attempt-1',
    title: '晨报任务',
    project_id: '__global__',
    checkout: '/global',
    checkout_branch: null,
    is_primary_checkout: true,
    execution_state: 'idle',
    locked_by_local_nvim: false,
    action_permissions: {
      can_send: false,
      can_cancel: false,
      can_answer_ask: false,
      read_only_reason: null,
      external_reply_target: null,
    },
    archived: false,
    session_mode: 'chat',
    origin_kind: 'cron',
    channel: 'web',
    last_run_status: 'failed_attempt',
    last_error: 'timeout',
  }
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(createElement(SessionRow, { session, active: false, open: vi.fn(), menu: vi.fn() }))
    })
    const badge = host.querySelector('[data-failed-attempt-badge]')
    expect(badge).toBeTruthy()
    expect(badge?.textContent).toBe('失败尝试')
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

it('streams [data-stream-body] live with autoExpandTools=false while keeping tool activity collapsed', () => {
  expect(DEFAULT_CHAT_DISPLAY_PREFS.autoExpandTools).toBe(false)
  const prevAutoExpand = useChatDisplayPrefs.getState().autoExpandTools
  useChatDisplayPrefs.setState({ autoExpandTools: false })

  const frames = new Map<number, FrameRequestCallback>()
  let nextFrameId = 1
  const cancelRaf = vi.fn((id: number) => {
    frames.delete(id)
  })
  const requestRaf = vi.fn((cb: FrameRequestCallback) => {
    const id = nextFrameId++
    frames.set(id, cb)
    return id
  })
  vi.stubGlobal('requestAnimationFrame', requestRaf)
  vi.stubGlobal('cancelAnimationFrame', cancelRaf)

  const flushRaf = () => {
    const pending = [...frames.entries()]
    frames.clear()
    for (const [, cb] of pending) cb(16)
  }

  const c = new SessionChannel('s-stream', '/api')
  c.state.setState({ running: true, stream: '', tools: [] })
  function Harness() {
    const v = useStore(c.state)
    return v.running
      ? createElement(RunningActivity, {
          channel: c,
          tools: v.tools,
          children: v.children,
          stream: v.stream,
        })
      : null
  }

  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    act(() => {
      root.render(createElement(Harness))
    })
    // Before text starts streaming, the collapsed activity card is visible.
    expect(host.querySelector('section.zn-session-card button[aria-expanded="false"]')).toBeTruthy()
    expect(host.querySelector('[data-stream-body]')).toBeNull()

    // First stream delta mounts [data-stream-body] immediately and hides the empty activity card.
    act(() => {
      c.receive({ sessionKey: 's-stream', seq: 1, type: 'stream.delta', kind: 'text', delta: '你' })
    })
    expect(host.querySelector('section.zn-session-card')).toBeNull()
    const streamEl = host.querySelector<HTMLElement>('[data-stream-body]')
    expect(streamEl).toBeTruthy()
    expect(streamEl?.closest('.zn-session-card')).toBeNull()
    expect(streamEl?.textContent).toContain('你')
    expect(streamEl?.style.fontSize).toBe('var(--chat-font-size, 15px)')

    // Rapid deltas update the store synchronously and coalesce into a single pending rAF without starving.
    const rafCallsBeforeBurst = requestRaf.mock.calls.length
    act(() => {
      c.receive({ sessionKey: 's-stream', seq: 2, type: 'stream.delta', kind: 'text', delta: '好' })
      c.receive({ sessionKey: 's-stream', seq: 3, type: 'stream.delta', kind: 'text', delta: '，世界' })
    })
    expect(c.state.getState().stream).toBe('你好，世界')
    expect(frames.size).toBe(1)
    expect(requestRaf.mock.calls.length).toBe(rafCallsBeforeBurst)
    expect(host.querySelector('[data-stream-body]')?.textContent).toBe('你')

    act(() => {
      flushRaf()
    })
    expect(host.querySelector('[data-stream-body]')?.textContent).toContain('你好，世界')

    // Tool upsert renders the activity card collapsed by default and clears the transitional stream.
    act(() => {
      c.receive({
        sessionKey: 's-stream',
        seq: 4,
        type: 'activity.tool_upsert',
        tools: [{ callId: 't1', name: 'read', summary: '读取文件', status: 'running' }],
      })
    })
    expect(host.querySelector('section.zn-session-card button[aria-expanded="false"]')).toBeTruthy()
    expect(host.querySelector('[data-stream-body]')).toBeNull()

    // Streaming while a tool call exists renders [data-stream-body] outside the still-collapsed tool card.
    act(() => {
      c.receive({ sessionKey: 's-stream', seq: 5, type: 'stream.delta', kind: 'text', delta: '分析完成' })
    })
    expect(host.querySelector('section.zn-session-card button[aria-expanded="false"]')).toBeTruthy()
    const liveWithTool = host.querySelector('[data-stream-body]')
    expect(liveWithTool).toBeTruthy()
    expect(liveWithTool?.closest('.zn-session-card')).toBeNull()
    expect(liveWithTool?.textContent).toContain('分析完成')

    // Reset clears [data-stream-body] synchronously.
    act(() => {
      c.receive({ sessionKey: 's-stream', seq: 6, type: 'stream.delta', kind: 'reset', delta: '' })
    })
    expect(host.querySelector('[data-stream-body]')).toBeNull()
    expect(host.querySelector('section.zn-session-card button[aria-expanded="false"]')).toBeTruthy()
  } finally {
    act(() => root.unmount())
    host.remove()
    useChatDisplayPrefs.setState({ autoExpandTools: prevAutoExpand })
  }
})

it('updates [data-stream-body] synchronously when requestAnimationFrame is unavailable', () => {
  const prevAutoExpand = useChatDisplayPrefs.getState().autoExpandTools
  useChatDisplayPrefs.setState({ autoExpandTools: false })
  vi.stubGlobal('requestAnimationFrame', undefined)
  vi.stubGlobal('cancelAnimationFrame', undefined)

  const c = new SessionChannel('s-noraf', '/api')
  function Harness() {
    const v = useStore(c.state)
    return v.running
      ? createElement(RunningActivity, {
          channel: c,
          tools: v.tools,
          children: v.children,
          stream: v.stream,
        })
      : null
  }

  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    act(() => {
      root.render(createElement(Harness))
      c.receive({ sessionKey: 's-noraf', seq: 1, type: 'stream.delta', kind: 'text', delta: '第一段' })
    })
    expect(host.querySelector('[data-stream-body]')?.textContent).toContain('第一段')
    act(() => {
      c.receive({ sessionKey: 's-noraf', seq: 2, type: 'stream.delta', kind: 'text', delta: '第二段' })
    })
    expect(host.querySelector('[data-stream-body]')?.textContent).toContain('第一段第二段')
    expect(host.querySelector('section.zn-session-card')).toBeNull()
  } finally {
    act(() => root.unmount())
    host.remove()
    useChatDisplayPrefs.setState({ autoExpandTools: prevAutoExpand })
  }
})
