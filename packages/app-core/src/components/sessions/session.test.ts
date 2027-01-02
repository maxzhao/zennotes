// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi, afterEach } from 'vitest'
import { chatTabPath, chatKey, readOnlyReason } from '@shared/web-chat'
import { makeLeaf } from '../../lib/pane-layout'
import { useStore } from '../../store'
import { acquire, CHAT_DRAFTS_KEY, clearChatDrafts, flushChatDrafts, SessionChannel, projectEvent } from './channel'
import { observeNotices, useSettled } from './summary'
import { utf16Offset } from './Composer'
import { trackChatScroll, type ChatScrollAnchor } from './chat-scroll'
import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { RichText, closeStream } from './RichContent'
import { sourceBadge } from './SessionsPanel'
import { togglePanel } from '../../lib/knowledge-panel'
import type { MeetingGroup, WebSession } from '@zennotes/bridge-contract/web-chat'
const session: WebSession = {
  title: '会话',
  session_key: 'a',
  channel: 'web',
  archived: false,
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
  session_mode: 'chat',
  project_id: 'alpha',
  origin_kind: 'manual',
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
it('roundtrips opaque keys and does not confuse notes with chat tabs', () => {
  for (const key of ['a:1', '中文 题目', 'a/b?x=2#1']) expect(chatKey(chatTabPath(key))).toBe(key)
  for (const path of ['a.md', 'zen://chat/', 'zen://chat/%xx', 'zen://chat/../a'])
    expect(chatKey(path)).toBeNull()
  useStore.setState({ sidebarPanel: 'knowledge', sidebarOpen: true })
  togglePanel('sessions')
  expect(useStore.getState()).toMatchObject({ sidebarPanel: 'sessions', sidebarOpen: true })
  togglePanel('sessions')
  expect(useStore.getState().sidebarOpen).toBe(false)
})
it('keeps exactly one session connection through selection and splits until the last tab closes', () => {
  const connect = vi.spyOn(SessionChannel.prototype, 'dispose')
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  )
  const path = chatTabPath('test')
  useStore.setState({ paneLayout: makeLeaf([path], path) })
  const first = acquire('test', '/api')
  first.draft = '保留草稿'
  useStore.setState({ paneLayout: makeLeaf([path, 'a.md'], 'a.md') })
  expect(acquire('test', '/api').draft).toBe('保留草稿')
  expect(fetch).toHaveBeenCalledOnce()
  expect(connect).not.toHaveBeenCalled()
  useStore.setState({ paneLayout: makeLeaf(['a.md'], 'a.md') })
  expect(connect).toHaveBeenCalledOnce()
})
it('renders transient tools only before settlement and never renders reasoning', () => {
  const c = new SessionChannel('a', '/api'),
    s = c.state
  const initial = s.getState()
  expect(
    projectEvent(initial, {
      sessionKey: 'a',
      seq: 0,
      type: 'stream.delta',
      kind: 'reasoning',
      delta: 'private',
    }),
  ).toEqual({ running: true })
  s.setState(
    projectEvent(initial, { sessionKey: 'a', seq: 1, type: 'stream.delta', kind: 'text', delta: 'working' }),
  )
  s.setState(
    projectEvent(s.getState(), {
      sessionKey: 'a',
      seq: 2,
      type: 'activity.tool_upsert',
      tools: [{ callId: 't', name: 'list', status: 'running' }],
    }),
  )
  expect(s.getState()).toMatchObject({ stream: '', running: true })
  const message = { cycle: 1, id: 'm', role: 'assistant' as const, content: '完成' }
  for (let i = 0; i < 2; i++)
    s.setState(projectEvent(s.getState(), { sessionKey: 'a', seq: 3, type: 'message.committed', message }))
  s.setState(projectEvent(s.getState(), { sessionKey: 'a', seq: 4, type: 'activity.cleared' }))
  expect(s.getState()).toMatchObject({ messages: [message], running: false, tools: [] })

  // Empty tool_upsert, stream reset, or a contradictory idle executionState must not resurrect running state.
  s.setState(projectEvent(s.getState(), { sessionKey: 'a', seq: 5, type: 'activity.tool_upsert', tools: [] }))
  expect(s.getState()).toMatchObject({ running: false, tools: [] })
  s.setState(projectEvent(s.getState(), { sessionKey: 'a', seq: 6, type: 'stream.delta', kind: 'reset', delta: '' }))
  expect(s.getState()).toMatchObject({ running: false, stream: '' })
  s.setState(
    projectEvent(s.getState(), {
      sessionKey: 'a',
      seq: 7,
      type: 'session.hydrated',
      messages: [message],
      executionState: 'idle',
      loopActive: true,
      liveTools: [],
    }),
  )
  expect(s.getState()).toMatchObject({ running: false, tools: [], stream: '' })
})
it('recognizes channel, cron and single-writer boundaries', () => {
  expect(readOnlyReason({ ...session, locked_by_local_nvim: true })).toContain('Neovim')
  expect(readOnlyReason({ ...session, channel: 'wecom' })).toBeUndefined()
  expect(
    readOnlyReason({
      ...session,
      action_permissions: { ...session.action_permissions, can_send: false, read_only_reason: '渠道只读' },
    }),
  ).toBe('渠道只读')
  expect(sourceBadge({ ...session, origin_kind: 'channel', channel: 'telegram' })).toBe('TG')
  expect(sourceBadge({ ...session, origin_kind: 'cron', cron_name: '检查' })).toBe('定时 · 检查')
})
it('translates a Lua byte column after a CJK + astral prefix to CM6 UTF-16', () => {
  expect(utf16Offset('文🌿 #a', 8)).toBe(4)
})
it('renders markdown and invokes decision selections without a synthetic network action', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div'),
    root = createRoot(host),
    click = vi.fn(),
    c = new SessionChannel('a', '/api')
  const text = closeStream('::decision{title="方案"}\n- 开始\n- 取消')
  await act(async () => root.render(createElement(RichText, { channel: c, text, onSelect: click })))
  const item = host.querySelector<HTMLElement>('.zen-mdxcn-item')
  expect(item, host.textContent || 'empty').toBeTruthy()
  item!.click()
  expect(click).toHaveBeenCalledWith('> [方案] 开始', true)
  act(() => root.unmount())
})
it('only renders zenbundle open buttons for directory-qualified existing manifests', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const prevAssets = useStore.getState().assetFiles
  const fetchMock = vi.fn(async (url: string) => {
    if (String(url).includes(encodeURIComponent('.maxa/drafts/live-app/zenbundle.json'))) {
      return new Response('{', { status: 206 })
    }
    return new Response('missing', { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  useStore.setState({
    assetFiles: [
      {
        path: 'specs/demo-app/zenbundle.json',
        name: 'zenbundle.json',
        kind: 'file',
        siblingOrder: 0,
        size: 10,
        updatedAt: 0,
      },
    ],
  })
  const host = document.createElement('div')
  const root = createRoot(host)
  const c = new SessionChannel('bundle-check', '/api')
  try {
    // (a) bare `zenbundle.json` never matches or probes
    await act(async () =>
      root.render(createElement(RichText, { channel: c, text: '参考 `zenbundle.json` 与 `<dir>/zenbundle.json`' })),
    )
    expect(host.querySelectorAll('button.zn-session-card')).toHaveLength(0)
    expect(fetchMock).not.toHaveBeenCalled()

    // (b) directory-qualified nonexistent paths render no buttons
    await act(async () =>
      root.render(
        createElement(RichText, {
          channel: c,
          text: '不存在 `specs/missing/zenbundle.json` 和 `.maxa/drafts/missing/zenbundle.json`',
        }),
      ),
    )
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(host.querySelectorAll('button.zn-session-card')).toHaveLength(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // (c) indexed vault path and existing excluded draft path render open buttons
    fetchMock.mockClear()
    await act(async () =>
      root.render(
        createElement(RichText, {
          channel: c,
          text: '打开 `specs/demo-app/zenbundle.json` 和 `.maxa/drafts/live-app/zenbundle.json`',
        }),
      ),
    )
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(host.querySelectorAll('button.zn-session-card')).toHaveLength(2)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  } finally {
    act(() => root.unmount())
    useStore.setState({ assetFiles: prevAssets })
    vi.unstubAllGlobals()
  }
})
it('mounts the external runtime for a locked history and never requests a writer ticket', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const path = chatTabPath('read-test')
  useStore.setState({ paneLayout: makeLeaf([path], path) })
  const { default: SessionTab } = await import('./SessionTab')
  const host = document.createElement('div'),
    root = createRoot(host)
  const request = vi.fn(async () =>
    Response.json({
      session: { ...session, session_key: 'read-test', locked_by_local_nvim: true },
      messages: [
        { role: 'user', id: '1', cycle: 1, content: '问题' },
        { role: 'assistant', id: '2', cycle: 1, content: '回复' },
      ],
    }),
  )
  vi.stubGlobal('fetch', request)
  await act(async () => root.render(createElement(SessionTab, { sessionKey: 'read-test', paneId: 'one' })))
  expect(host.textContent).toContain('问题')
  expect(host.textContent).toContain('回复')
  expect(host.querySelector('.cm-content')).toBeNull()
  expect(request.mock.calls.some((args) => String(args).includes('/ticket'))).toBe(false)
  act(() => root.unmount())
  useStore.setState({ paneLayout: makeLeaf() })
})

it('preserves paged handoffs and their oldest cursor through hydration, but removes rewound turns', () => {
  const c = new SessionChannel('handoff', '/api')
  const turn = (id: string, cycle: number) => ({ id, cycle, role: 'user' as const, content: id })
  const past = turn('first:5:0', 5)
  const boundary = {
    ...turn('handoff:first->next', 6),
    kind: 'handoff_boundary' as const,
    role: 'system' as const,
  }
  const last = turn('next:1:0', 7)
  c.state.setState({ messages: [past, boundary, last, turn('next:2:0', 8)], before: 5 })
  c.receive({
    type: 'session.hydrated',
    sessionKey: 'handoff',
    seq: 1,
    oldestCycle: 7,
    hasEarlier: true,
    messages: [last, last],
    meta: { role: 'manager', leaf_save_id: 'next', loop_active: true },
  })
  expect(c.state.getState()).toMatchObject({
    before: 5,
    info: { roleId: 'manager', saveId: 'next' },
    running: true,
  })
  c.receive({
    type: 'session.hydrated',
    sessionKey: 'handoff',
    seq: 2,
    hasEarlier: false,
    messages: [{ ...last, cycle: 1, content: '新版' }],
    meta: { context: { used: 100 } },
  })
  expect(c.state.getState().messages.map((m) => m.content)).toEqual([past.content, boundary.content, '新版'])
  expect(c.state.getState().before).toBe(5)
  expect(c.state.getState().info).toMatchObject({ roleId: 'manager', saveId: 'next', context: { used: 100 } })
})

class ChatSocket {
  static OPEN = 1
  readyState = 1
  frames: Array<{ op: string; sessionKey: string; clientId: string; reqId?: string; focused?: boolean }> = []
  send = (raw: string) => this.frames.push(JSON.parse(raw))
  close = vi.fn()
  onopen?: () => void
  onmessage?: (event: { data: string }) => void
  onclose?: (event: { wasClean: boolean; code?: number }) => void
  constructor() {
    sockets.push(this)
  }
}
const sockets: ChatSocket[] = []
function webSession(key: string, group?: MeetingGroup) {
  sockets.length = 0
  const path = chatTabPath(key)
  const pane = makeLeaf([path, 'other.md'], path)
  useStore.setState({ paneLayout: pane, activePaneId: pane.id, projectDirectoryOpen: false })
  vi.stubGlobal('WebSocket', ChatSocket)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/overview'))
        return Response.json({
          needs_you: [],
          triggers: [],
          active_mandates: [],
          roles_catalog: [
            { role_id: '@chair', tags: ['groupmanager'] },
            { role_id: 'other-chair', tags: ['groupmanager'] },
            { role_id: '@writer', display_name: '作者' },
            { role_id: 'reviewer', display_name: '审阅' },
            { role_id: '@designer', display_name: '设计' },
          ],
          fleet: [
            {
              project_id: 'alpha',
              checkouts: [
                { path: '/alpha', available: true, host_state: 'sleeping', occupancy: null },
                { path: '/dev', branch: 'dev', available: true, host_state: 'ready', occupancy: null },
              ],
            },
          ],
        })
      if (url.endsWith('/ticket')) return Response.json({ ticket: 'test' })
      return Response.json({
        session: { ...session, session_key: key },
        group,
        messages: [{ role: 'user', id: '1', cycle: 1, content: '历史问题' }],
      })
    }),
  )
  return pane
}

it('scopes subscribe, register, foreground changes and tool execution to this window and slot', async () => {
  const pane = webSession('focus')
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const c = acquire('focus', '/api')
  try {
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    const socket = sockets[0]
    socket.onopen!()
    const scope = { sessionKey: 'focus', clientId: socket.frames[0].clientId, focused: true }
    expect(scope.clientId).toBeTruthy()
    expect(socket.frames[0]).toEqual({ op: 'session.subscribe', ...scope })
    expect(socket.frames[1]).toMatchObject({
      op: 'client_tool.register',
      ...scope,
      tools: expect.arrayContaining(['media_viewer']),
    })
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    useStore.setState({ paneLayout: { ...pane, activeTab: 'other.md' } })
    useStore.setState({ paneLayout: pane })
    expect(socket.frames.slice(2)).toEqual(
      [false, true, false, true, false, true].map((focused) => ({ ...scope, op: 'session.focus', focused })),
    )
    const invoke = {
      type: 'client_tool.invoke' as const,
      seq: 1,
      sessionKey: 'focus',
      targetClientId: scope.clientId,
      call: { name: 'missing', args: {}, callId: 'tool-1' },
    }
    c.receive({ ...invoke, targetClientId: 'another-window' })
    c.receive({ ...invoke, sessionKey: 'another-session' })
    await Promise.resolve()
    expect(socket.frames).toHaveLength(8)
    c.receive(invoke)
    await vi.waitFor(() =>
      expect(socket.frames.at(-1)).toMatchObject({
        op: 'client_tool.result',
        sessionKey: 'focus',
        callId: 'tool-1',
        ok: false,
      }),
    )
    await c.connect()
    sockets[1].onopen!()
    expect(sockets[1].frames[0]).toMatchObject(scope)
  } finally {
    useStore.setState({ paneLayout: makeLeaf() })
  }
  expect(sockets[1].frames.at(-1)?.op).toBe('session.unsubscribe')
})

it('coalesces foreground events, skips short active switches, and recovers stale or dead sockets once', async () => {
  vi.useFakeTimers()
  const pane = webSession('resume')
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const channel = new SessionChannel('resume', '/api')
  const resume = async (sleep: number) => {
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(sleep)
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    for (const event of ['online', 'pageshow', 'focus']) window.dispatchEvent(new Event(event))
    await vi.advanceTimersByTimeAsync(100)
  }
  try {
    await channel.connect()
    sockets[0].onopen!()
    channel.draft = 'keep me'
    channel.scrollAnchor = { atBottom: false, messageId: '1', offsetRatio: 0.4, scrollRatio: 0.5 }
    await resume(2_000)
    expect(sockets).toHaveLength(1)
    await resume(15_000)
    expect(sockets).toHaveLength(2)
    expect(sockets[0].close).toHaveBeenCalledOnce()
    expect(channel.draft).toBe('keep me')
    expect(channel.scrollAnchor?.messageId).toBe('1')
    sockets[1].onopen!()
    channel.receive({ type: 'session.hydrated', sessionKey: 'resume', seq: 1, messages: [] })
    sockets[1].readyState = 3
    await resume(500)
    expect(sockets).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(12_000)
    await resume(100)
    expect(sockets).toHaveLength(3)
    sockets[2].onopen!()
    channel.receive({ type: 'session.hydrated', sessionKey: 'resume', seq: 2, messages: [] })
    await vi.advanceTimersByTimeAsync(61_000)
    sockets[2].onmessage!({ data: JSON.stringify({ type: 'pong' }) })
    await resume(100)
    expect(sockets).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(61_000)
    await resume(100)
    expect(sockets).toHaveLength(4)
    sockets[3].onopen!()
    channel.receive({ type: 'session.hydrated', sessionKey: 'resume', seq: 3, messages: [] })
    useStore.setState({ paneLayout: { ...pane, activeTab: 'other.md' } })
    await resume(20_000)
    expect(sockets).toHaveLength(4)
  } finally {
    channel.dispose()
    useStore.setState({ paneLayout: makeLeaf() })
    vi.useRealTimers()
  }
})

it('backs off on clean 1012 restarts and dirty closes, but never on clean idle or disposal', async () => {
  vi.useFakeTimers()
  webSession('restart')
  const channel = new SessionChannel('restart', '/api')
  try {
    await channel.connect()
    sockets[0].onopen!()
    sockets[0].onclose!({ wasClean: true, code: 1012 })
    await vi.advanceTimersByTimeAsync(999)
    expect(sockets).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(2)
    sockets[1].onclose!({ wasClean: false, code: 1006 })
    await vi.advanceTimersByTimeAsync(1999)
    expect(sockets).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(3)
    sockets[2].onclose!({ wasClean: true, code: 1000 })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sockets).toHaveLength(3)
    await channel.connect()
    sockets[3].onclose!({ wasClean: true, code: 1012 })
    channel.dispose()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sockets).toHaveLength(4)
  } finally {
    channel.dispose()
    useStore.setState({ paneLayout: makeLeaf() })
    vi.useRealTimers()
  }
})

it.each(['running', 'waiting_ask'])('reconnects once on matching %s SSE while disconnected', async (execution_state) => {
  stubSessionTab()
  vi.useFakeTimers()
  let emit!: (message: object) => void
  vi.stubGlobal('EventSource', class {
    onmessage?: (e: { data: string }) => void
    constructor() { emit = (message) => this.onmessage?.({ data: JSON.stringify(message) }) }
    close() {}
  })
  webSession('resumed')
  const channel = new SessionChannel('resumed', '/api')
  const { useSupervisor } = await import('../supervisor/feed')
  function Subscriber() { useSupervisor(); return null }
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => root.render(createElement(Subscriber)))
    await channel.connect()
    sockets[0].onopen!()
    sockets[0].onclose!({ wasClean: true, code: execution_state === 'running' ? 1012 : 1000 })
    const event = { type: 'session_runtime_changed', project_id: 'alpha', checkout: '/alpha', session_key: 'resumed', execution_state }
    emit({ ...event, session_key: 'other' })
    emit({ ...event, checkout: '/dev' })
    emit({ ...event, execution_state: 'idle' })
    expect(channel.state.getState().network).toBe('disconnected')
    emit(event)
    emit(event)
    expect(channel.state.getState().network).toBe('loading')
    await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
    expect(sockets).toHaveLength(2)
    sockets[1].onopen!()
    emit(event)
    expect(channel.state.getState().network).toBe('online')
    expect(sockets[1].frames.map((frame) => frame.op)).toEqual(['session.subscribe', 'client_tool.register'])
  } finally {
    channel.dispose()
    act(() => root.unmount())
    useStore.setState({ paneLayout: makeLeaf() })
    vi.useRealTimers()
  }
})

it('reconnects after clean idle reclamation only on send and enforces updated action permissions', async () => {
  webSession('cold')
  const c = new SessionChannel('cold', '/api')
  try {
    await c.connect()
    sockets[0].onopen!()
    const ticketFlags = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => String(url).endsWith('/ticket'))
        .map(([, init]) => JSON.parse(String(init?.body)).wake_if_needed)
    expect(ticketFlags()).toEqual([false])
    sockets[0].onclose!({ wasClean: true })
    expect(sockets).toHaveLength(1)
    const pending = c.submit('继续', [], 'send')
    expect(c.state.getState().preparing).toBe(true)
    await vi.waitFor(() => expect(sockets).toHaveLength(2))
    expect(ticketFlags()).toEqual([false, true])
    sockets[1].onopen!()
    await Promise.resolve()
    const sent = sockets[1].frames.at(-1)!
    expect(sent.op).toBe('chat.send')
    c.receive({ type: 'ack', sessionKey: 'cold', reqId: sent.reqId, ok: true })
    expect(await pending).toBe(true)
    c.receive({
      type: 'session.runtime_changed',
      sessionKey: 'cold',
      seq: 1,
      execution_state: 'running',
      action_permissions: {
        ...session.action_permissions,
        can_cancel: false,
        can_answer_ask: false,
        can_send: false,
      },
    })
    expect(await c.submit('只读', [], 'queue')).toBe(false)
    await expect(c.rpc({ op: 'chat.cancel', mode: 'hard' })).rejects.toThrow('权限')
    await expect(c.rpc({ op: 'interaction.ask_reply', requestId: '1', payload: 'x' })).rejects.toThrow('权限')
    expect(sockets[1].frames.at(-1)).toBe(sent)
  } finally {
    c.dispose()
    useStore.setState({ paneLayout: makeLeaf() })
  }
})

it('publishes a settlement only after a successful ask reply acknowledgement', async () => {
  webSession('answers')
  const channel = new SessionChannel('answers', '/api')
  const notice = vi.fn()
  const stop = observeNotices(notice)
  try {
    await channel.connect()
    const socket = sockets[0]
    socket.onopen!()
    const send = () => channel.rpc({ op: 'interaction.ask_reply', requestId: 'answer-id', payload: 'yes' })
    const failed = send()
    channel.receive({ type: 'error', reqId: socket.frames.at(-1)?.reqId, error: 'rejected' })
    await expect(failed).rejects.toThrow('rejected')
    const accepted = send()
    expect(notice).not.toHaveBeenCalled()
    channel.receive({ type: 'ack', reqId: socket.frames.at(-1)?.reqId, ok: true })
    expect(notice).toHaveBeenCalledWith({ type: 'approval_settled', request_id: 'answer-id', session_key: 'answers' })
    expect(useSettled.getState().has('answer-id')).toBe(true)
    await accepted
  } finally {
    stop()
    channel.dispose()
    useStore.setState({ paneLayout: makeLeaf() })
  }
})

function stubSessionTab() {
  // jsdom does not implement layout; CodeMirror schedules selection geometry reads.
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('zen', {
    getAppInfo: () => ({ runtime: 'web' }),
    getServerCapabilities: async () => ({ supportsSupervisor: true }),
  })
}

async function withChat(key: string, test: (host: HTMLElement, channel: SessionChannel) => Promise<void>) {
  stubSessionTab()
  const pane = webSession(key)
  const { default: SessionTab } = await import('./SessionTab')
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await act(async () => root.render(createElement(SessionTab, { sessionKey: key, paneId: pane.id })))
    await act(async () => sockets[0].onopen!())
    await test(host, acquire(key, '/api'))
  } finally {
    act(() => root.unmount())
    host.remove()
    useStore.setState({ paneLayout: makeLeaf() })
  }
}

it.each([false, true])('collapses on dispatch only when enabled (%s) and refocuses on expansion', (enabled) =>
  withChat(`collapse-${enabled}`, async (host, channel) => {
    const { useChatDisplayPrefs } = await import('./chat-display-prefs')
    const { EditorView } = await import('@codemirror/view')
    const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    const editor = EditorView.findFromDOM(content)!
    const toggle = host.querySelector<HTMLButtonElement>('button[aria-label="收起输入框"]')!
    const region = document.getElementById(toggle.getAttribute('aria-controls')!)!
    try {
      act(() => useChatDisplayPrefs.getState().setPref('autoCollapseComposer', enabled))
      act(() => editor.dispatch({ changes: { from: 0, insert: 'hello' } }))
      act(() => { content.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
      const sent = sockets[0].frames.at(-1)!
      expect(sent.op).toBe('chat.send')
      expect(channel.state.getState().sending).toBe(true)
      expect(region.hidden).toBe(enabled)
      expect(toggle.getAttribute('aria-expanded')).toBe(String(!enabled))
      await act(async () => channel.receive({ type: 'ack', reqId: sent.reqId, ok: true }))
      expect(channel.draft).toBe('')
      expect(region.hidden).toBe(enabled)
      if (enabled) {
        // Switching tabs (unmount + remount on a fresh tab host) must keep an auto-collapsed composer collapsed.
        const { default: SessionTab } = await import('./SessionTab')
        const tabHost = document.body.appendChild(document.createElement('div'))
        const switcher = createRoot(tabHost)
        try {
          await act(async () => switcher.render(createElement(SessionTab, { sessionKey: channel.key, paneId: 'one' })))
          const remountedToggle = tabHost.querySelector<HTMLButtonElement>('button[aria-label="展开输入框"]')!
          const remountedRegion = document.getElementById(remountedToggle.getAttribute('aria-controls')!)!
          expect(remountedRegion.hidden).toBe(true)
          expect(remountedToggle.getAttribute('aria-expanded')).toBe('false')
          // Manual expand must persist across tab switch as well.
          act(() => { remountedToggle.focus(); remountedToggle.click() })
          expect(remountedRegion.hidden).toBe(false)
          const remountedContent = tabHost.querySelector<HTMLElement>('.zn-composer .cm-content')!
          expect(document.activeElement).toBe(remountedContent)
          const remountedEditor = EditorView.findFromDOM(remountedContent)!
          act(() => remountedEditor.dispatch({ changes: { from: 0, insert: 'retry me' } }))
          act(() => Array.from(tabHost.querySelectorAll('button')).find((b) => b.textContent === '发送')!.click())
          expect(remountedRegion.hidden).toBe(true)
          // A send failure clearing sentMessageId while unmounted must auto-expand on return.
          act(() => switcher.render(createElement('div', null, 'other tab')))
          await act(async () => channel.receive({ type: 'error', reqId: sockets[0].frames.at(-1)!.reqId, error: 'offline' }))
          await act(async () => switcher.render(createElement(SessionTab, { sessionKey: channel.key, paneId: 'one' })))
          const failedToggle = tabHost.querySelector<HTMLButtonElement>('button[aria-label="收起输入框"]')!
          expect(document.getElementById(failedToggle.getAttribute('aria-controls')!)!.hidden).toBe(false)
          expect(channel.draft).toBe('retry me')
        } finally {
          act(() => switcher.unmount())
          tabHost.remove()
        }
      }
    } finally {
      act(() => useChatDisplayPrefs.getState().setPref('autoCollapseComposer', false))
    }
  }))

it('merges live backend and billing fields and retains the footer across collapse and read-only history', () =>
  withChat('footer-http', async (host, c) => {
    act(() => c.receive({ type: 'session.hydrated', sessionKey: c.key, seq: 1, messages: [], meta: {
      backend: { kind: 'http', service: 'Gateway', model: 'id', displayName: 'Atlas', modelLabel: 'Reasoner' },
      usage: { kind: 'http_billing', balanceText: '$4.90', balanceValue: 4.9 },
      context: { percent: 60 }, cacheTtl: 0, queue: { pending: 2 },
    } }))
    act(() => c.receive({ type: 'session.meta_updated', sessionKey: c.key, seq: 2, meta: {
      backend: { state: 'ready' }, usage: { kind: 'http_billing', subscriptionRatio: 0.09, subscriptionText: '9%' },
    } }))
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="收起输入框"]')!.click())
    const bar = host.querySelector<HTMLElement>('.zn-chat-status')!
    expect(bar.closest('.zn-composer-dock,[hidden]')).toBeNull()
    expect(bar.querySelector('[data-footer-backend]')?.textContent).toBe('Reasoner')
    expect(bar.querySelector('[data-footer-backend]')?.getAttribute('aria-label')).toBe('Atlas · Reasoner')
    expect(bar.textContent).not.toContain('0s')
    expect(bar.querySelector('[data-footer-queue]')?.textContent).toBe('2')
    const tones = (level: string) => Array.from(bar.querySelectorAll(`[data-tone=${level}]`), el => el.textContent)
    expect(tones('warn')).toEqual(['60%', '$4.90'])
    expect(tones('danger')).toEqual(['9%'])
    act(() => c.state.setState({ session: { ...session, archived: true, session_mode: 'meeting' } }))
    act(() => c.receive({ type: 'session.meta_updated', sessionKey: c.key, seq: 3, meta: {
      context: { used: 80, limit: 100 }, usage: { kind: 'http_billing', balanceValue: 0, balanceText: '$0',
        subscriptionRatio: 0.10, subscriptionText: '10%' },
    } }))
    expect(host.querySelector('.zn-composer')).toBeNull()
    expect(bar.isConnected).toBe(true)
    expect(bar.querySelector('[data-footer-backend] svg')).not.toBeNull()
    expect(bar.querySelector('[data-footer-backend]')?.textContent).toBe('Reasoner')
    expect(tones('danger')).toEqual(['80%', '$0'])
    expect(tones('warn')).toEqual(['10%'])
    act(() => c.receive({ type: 'session.meta_updated', sessionKey: c.key, seq: 4, meta: {
      queue: { pending: 0 }, cacheTtl: 0,
    } }))
    expect(bar.querySelector('[data-footer-queue]')).toBeNull()
    expect(bar.textContent).not.toContain('0s')
  }))

it('uses only the matched ACP pool and account and publishes a refresh through the shared supervisor feed', () =>
  withChat('footer-acp', async (host, c) => {
    const { currentOverview } = await import('../supervisor/feed')
    const { supervisorUsage } = await import('./SessionFooter')
    const quota = {
      status: 'complete' as const, default_account_id: 'main', accounts: [
        { account_id: 'main', status: 'complete' as const, is_default: true, stale: false, groups: [], pools: {
          gemini: { '5h': { id: 'gemini-5h', window: '5h' as const, remaining_fraction: 0.8 } },
        } },
        { account_id: 'other', status: 'complete' as const, is_default: false, stale: false, groups: [
          { name: '3p', buckets: [
            { id: '3p-5h', window: '5h' as const, remaining_fraction: 0.1 },
            { id: '3p-weekly', window: 'weekly' as const, remaining_fraction: 0.05 },
          ] },
        ] },
      ],
    }
    expect(supervisorUsage({ model: 'gemini-pro' }, quota)?.pool).toBe('gemini')
    expect(supervisorUsage({ model: 'gpt-5', account: 'other' }, quota)?.pool).toBe('3p')
    expect(supervisorUsage({ model: 'gemini-pro', account: 'unknown' }, quota)).toBeUndefined()
    expect(supervisorUsage({ model: 'unknown', account: 'other' }, quota)).toBeUndefined()
    act(() => c.receive({ type: 'session.hydrated', sessionKey: c.key, seq: 1, messages: [], meta: {
      backend: { kind: 'acp', service: 'Agy', model: 'claude-opus', account: 'other' },
      usage: { kind: 'acp_windows', windows: [{ window: '5h', remainingPercent: 25 }, { window: 'weekly', ratio: 0.24 }] },
    } }))
    const bar = host.querySelector('.zn-chat-status')!
    expect(bar.querySelector('[data-footer-backend]')?.getAttribute('aria-label')).toBe('Agy · claude-opus')
    expect(bar.textContent).toContain('5h 25%·weekly 24%')
    expect(bar.querySelector('[data-tone=warn]')?.textContent).toBe('weekly 24%')
    act(() => c.receive({ type: 'session.meta_updated', sessionKey: c.key, seq: 2, meta: {
      usage: { kind: 'acp_windows', stale: true },
    } }))
    expect(bar.querySelector('[data-stale-dot]')).not.toBeNull()
    const request = vi.mocked(fetch).mockClear().mockResolvedValueOnce(Response.json(quota))
    const sent = sockets[0].frames.length
    await act(async () => bar.querySelector<HTMLButtonElement>('[aria-label="刷新配额"]')!.click())
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(expect.stringMatching(/\/v1\/quota\/refresh$/), expect.objectContaining({ method: 'POST' }))
    expect(sockets[0].frames).toHaveLength(sent)
    expect(currentOverview()?.agy_quota.accounts).toEqual(quota.accounts)
    expect(bar.querySelector('[data-tone=warn]')?.textContent).toBe('5h 10%')
    expect(bar.querySelector('[data-tone=danger]')?.textContent).toBe('weekly 5%')
    act(() => c.state.setState({ info: { backend: { kind: 'acp', model: 'gemini-pro' } } }))
    expect(bar.textContent).toContain('5h 80%·weekly —')
  }))

it('isolates Codex quota from AGY 3p pool, supports ISO reset_at, and keeps SessionFooter free of credits', () =>
  withChat('footer-codex', async (host, c) => {
    const { currentOverview } = await import('../supervisor/feed')
    const { formatQuotaCountdown, resolveQuotaDriver, supervisorUsage } = await import('./SessionFooter')
    const agyQuota = {
      status: 'complete' as const,
      default_account_id: 'main',
      accounts: [
        {
          account_id: 'main',
          status: 'complete' as const,
          is_default: true,
          stale: false,
          groups: [],
          pools: {
            '3p': {
              '5h': { id: '3p-5h', pool: '3p' as const, window: '5h' as const, remaining_fraction: 0.1 },
              weekly: { id: '3p-weekly', pool: '3p' as const, window: 'weekly' as const, remaining_fraction: 0.05 },
            },
          },
        },
      ],
    }
    const nowSec = Math.floor(Date.now() / 1000)
    const fiveHourIso = new Date((nowSec + 3 * 3600 + 120) * 1000).toISOString()
    const weeklyIso = new Date((nowSec + 5 * 86400 + 120) * 1000).toISOString()
    const codexQuota = {
      status: 'ok' as const,
      stale: false,
      updated_at: Date.now(),
      default_account_id: 'default',
      pools: {
        codex: {
          '5h': { id: 'codex-5h', pool: 'codex' as const, window: '5h' as const, remaining_fraction: 0.88, remaining_percent: 88, reset_at: fiveHourIso },
          weekly: { id: 'codex-weekly', pool: 'codex' as const, window: 'weekly' as const, remaining_fraction: 0.95, remaining_percent: 95, reset_at: weeklyIso },
        },
      },
      accounts: [
        {
          account_id: 'default',
          is_default: true,
          status: 'ok' as const,
          stale: false,
          updated_at: Date.now(),
          plan_type: 'plus',
          credits: { has_credits: true, unlimited: false, balance: '30565.83' },
          pools: {
            codex: {
              '5h': { id: 'codex-5h', pool: 'codex' as const, window: '5h' as const, remaining_fraction: 0.88, remaining_percent: 88, reset_at: fiveHourIso },
              weekly: { id: 'codex-weekly', pool: 'codex' as const, window: 'weekly' as const, remaining_fraction: 0.95, remaining_percent: 95, reset_at: weeklyIso },
            },
          },
        },
      ],
    }

    expect(formatQuotaCountdown(fiveHourIso, nowSec)).toBe('3H')
    expect(resolveQuotaDriver({ provider: 'codex', model: 'gpt-6.3-astra' })).toBe('codex')
    expect(resolveQuotaDriver({ service: 'Codex', model: 'gpt-5.4' })).toBe('codex')
    expect(resolveQuotaDriver({ provider: 'openai', model: 'gpt-5.4' })).toBeUndefined()
    expect(resolveQuotaDriver({ model: 'gpt-5.4' }, 'codex')).toBe('codex')
    expect(resolveQuotaDriver({ provider: 'antigravity', model: 'gpt-oss-120b' })).toBe('antigravity')
    expect(resolveQuotaDriver({ provider: 'agy_max', service: 'agy_max/chat', model: 'claude-opus-4-6' })).toBe('antigravity')
    expect(resolveQuotaDriver({ provider: 'agy_max', service: 'agy_max/chat', model: 'gemini-3-pro' }, 'gemini')).toBe('antigravity')
    expect(resolveQuotaDriver({ provider: 'agy_kallenbachlabarge', service: 'agy_kallenbachlabarge/chat', model: 'gpt-oss-120b' }, '3p')).toBe('antigravity')
    expect(resolveQuotaDriver({ service: 'agy_max/chat', model: 'claude-opus-4-6' })).toBe('antigravity')
    expect(resolveQuotaDriver({ provider: 'legacy', model: 'gemini-3-pro' })).toBeUndefined()

    // Resolve multi-account agy_* providers from AGY quota.
    expect(
      supervisorUsage({ provider: 'agy_max', service: 'agy_max/chat', model: 'claude-opus-4-6', account: 'main' }, agyQuota),
    ).toMatchObject({
      kind: 'acp_windows',
      pool: '3p',
      windows: [
        { window: '5h', remainingFraction: 0.1 },
        { window: 'weekly', remainingFraction: 0.05 },
      ],
    })
    expect(
      supervisorUsage({ provider: 'agy_max', service: 'agy_max/chat', model: 'claude-opus-4-6', account: 'main' }, agyQuota, '3p'),
    ).toMatchObject({
      kind: 'acp_windows',
      pool: '3p',
    })

    // Never bleed Codex or non-AGY gpt-* sessions into AGY 3p pool.
    expect(supervisorUsage({ provider: 'codex', model: 'gpt-5.4', account: 'main' }, agyQuota)).toBeUndefined()
    expect(supervisorUsage({ service: 'Codex', model: 'gpt-5.4', account: 'main' }, agyQuota)).toBeUndefined()
    expect(supervisorUsage({ provider: 'openai', model: 'gpt-5.4', account: 'main' }, agyQuota)).toBeUndefined()
    expect(supervisorUsage({ model: 'gpt-5.4', account: 'main' }, agyQuota, 'codex')).toBeUndefined()

    // Resolve Codex quota by account, default account, and top-level pools.
    expect(supervisorUsage({ provider: 'codex', model: 'gpt-6.3-astra', account: 'default' }, codexQuota)).toMatchObject({
      kind: 'acp_windows',
      pool: 'codex',
      windows: [
        { window: '5h', remainingPercent: 88, resetAt: fiveHourIso },
        { window: 'weekly', remainingPercent: 95, resetAt: weeklyIso },
      ],
    })
    expect(supervisorUsage({ provider: 'codex', model: 'gpt-6.3-astra', account: 'other' }, codexQuota)).toBeUndefined()
    expect(
      supervisorUsage({ provider: 'codex', model: 'o3-mini' }, { ...codexQuota, accounts: undefined })?.pool,
    ).toBe('codex')

    // Hydrate Codex session with only AGY 3p in overview: must NOT show AGY 10%/5%.
    act(() => c.receive({
      type: 'session.hydrated',
      sessionKey: c.key,
      seq: 1,
      messages: [],
      meta: {
        backend: { kind: 'acp', provider: 'codex', service: 'Codex', model: 'gpt-6.3-astra', account: 'main' },
      },
    }))
    const bar = host.querySelector('.zn-chat-status')!
    const request = vi.mocked(fetch).mockClear().mockResolvedValueOnce(Response.json({ agy_quota: agyQuota }))
    await act(async () => bar.querySelector<HTMLButtonElement>('[aria-label="刷新配额"]')!.click())
    expect(request).toHaveBeenCalledTimes(1)
    expect(bar.textContent).not.toContain('10%')
    expect(bar.textContent).not.toContain('5%')

    // Refresh combined { agy_quota, codex_quota } and bind account 'default': shows Codex windows without credits balance.
    act(() => c.state.setState({
      info: {
        backend: { kind: 'acp', provider: 'codex', service: 'Codex', model: 'gpt-6.3-astra', account: 'default' },
        usage: { kind: 'acp_windows', pool: 'codex', stale: true, planType: 'plus', creditsBalance: '30565.83' },
      },
    }))
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ agy_quota: agyQuota, codex_quota: codexQuota }))
    await act(async () => bar.querySelector<HTMLButtonElement>('[aria-label="刷新配额"]')!.click())
    expect(currentOverview()?.codex_quota?.accounts?.[0].plan_type).toBe('plus')
    expect(bar.textContent).toContain('3H 88%·5D 95%')
    expect(bar.textContent).not.toContain('30565.83')
    expect(bar.textContent).not.toContain('plus')

    // Multi-account agy_* session consumes overview.agy_quota both without and with usage.pool.
    act(() => c.state.setState({
      info: {
        backend: { kind: 'acp', provider: 'agy_max', service: 'agy_max/chat', model: 'claude-opus-4-6', account: 'main' },
      },
    }))
    expect(bar.textContent).toContain('5h 10%·weekly 5%')
    act(() => c.state.setState({
      info: {
        backend: { kind: 'acp', provider: 'agy_max', service: 'agy_max/chat', model: 'claude-opus-4-6', account: 'main' },
        usage: { kind: 'acp_windows', pool: '3p', stale: true },
      },
    }))
    expect(bar.textContent).toContain('5h 10%·weekly 5%')
  }))

it('uses the document status frame without intrinsic height or a second set of dividers', () =>
  withChat('status-frame', async (host) => {
    const footer = host.querySelector<HTMLElement>('.zn-chat-status[role=status]')!
    expect(footer.classList.contains('zn-status-bar')).toBe(true)
    expect(footer.className).not.toMatch(/\b(py-|border-t|text-ink-)/)
    const css = readFileSync(new NodeURL('../../styles/index.css', import.meta.url), 'utf8')
    const frame = css.match(/\.zn-status-bar\s*\{([^}]+)\}/)?.[1]
    expect(frame).toContain('h-8 shrink-0 items-center gap-2 px-3 text-xs text-ink-500 sm:gap-5 sm:px-6')
    expect(frame).toContain('border-top: 1px solid var(--glass-stroke)')
    const status = readFileSync(new NodeURL('../StatusBar.tsx', import.meta.url), 'utf8')
    expect(status).toMatch(/data-editor-status\s+className="zn-status-bar /)
  }))

it('keeps the Vim transcript inset and wheel-scrollable without covering the opaque composer', () =>
  withChat('inset', async (host) => {
    const css = readFileSync(new NodeURL('./sessions.css', import.meta.url), 'utf8')
    const rule = css.match(/\.zn-chat-transcript\s*\{([^}]+)\}/)?.[1]
    expect(rule).toContain('position: absolute')
    expect(rule).toContain('inset: 0')
    expect(rule).toContain('overflow-y: auto')
    expect(css).toMatch(/\.zn-composer\s*\{[^}]*bg-paper-50\b/)
    const timeline = host.querySelector<HTMLElement>('.zn-chat-transcript')!
    expect(timeline.classList.contains('relative')).toBe(false)
    expect(timeline.parentElement?.classList.contains('relative')).toBe(true)
    expect(timeline.querySelector('.pointer-events-none.absolute')).not.toBeNull()
    const wheel = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
    act(() => { timeline.querySelector('[data-message]')!.dispatchEvent(wheel) })
    expect(wheel.defaultPrevented).toBe(false)
    const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    act(() => { timeline.focus(); content.click() })
    expect(document.activeElement).toBe(content)
    expect(host.querySelector('.zn-ft-mode')?.textContent).toBe('I·Q')
  }))

it('focuses the end of the draft from blank composer space but leaves text selection and controls alone', () =>
  withChat('composer-focus', async (host) => {
    const { EditorView } = await import('@codemirror/view')
    const box = host.querySelector<HTMLElement>('.zn-composer')!
    const content = box.querySelector<HTMLElement>('.cm-content')!
    const editor = EditorView.findFromDOM(content)!
    act(() => editor.dispatch({ changes: { from: 0, insert: 'first\nlast' } }))
    for (const space of [box, editor.dom, editor.scrollDOM, content]) {
      act(() => {
        content.blur()
        editor.dispatch({ selection: { anchor: 1 } })
        space.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      })
      expect(document.activeElement).toBe(content)
      expect(editor.state.selection.main.head).toBe(editor.state.doc.length)
    }
    act(() => {
      editor.dispatch({ selection: { anchor: 1, head: 4 } })
      content.querySelector<HTMLElement>('.cm-line')!.click()
      box.querySelector('button')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(editor.state.selection.main).toMatchObject({ anchor: 1, head: 4 })
    act(() => box.click())
    expect(editor.state.selection.main.head).toBe(editor.state.doc.length)
  }))

it('inserts a line on Shift+Enter, ignores IME and modified Enter, and sends only on plain Enter', () =>
  withChat('keyboard', async (host, channel) => {
    const before = useStore.getState().vimMode
    act(() => useStore.setState({vimMode:false}))
    try {
    const { EditorView } = await import('@codemirror/view')
    const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    const editor = EditorView.findFromDOM(content)!
    const submit = vi.spyOn(channel, 'submit').mockResolvedValue(false)
    const enter = (options: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true, ...options,
      })
      act(() => { content.dispatchEvent(event) })
      return event.defaultPrevented
    }
    act(() => editor.dispatch({ changes: { from: 0, insert: 'first' }, selection: { anchor: 5 } }))
    expect(enter({ shiftKey: true })).toBe(true)
    expect(channel.draft).toBe('first\n')
    expect(enter({ isComposing: true })).toBe(false)
    expect(enter({ keyCode: 229 })).toBe(false)
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) enter(modifier)
    expect(submit).not.toHaveBeenCalled()
    expect(enter({})).toBe(true)
    expect(submit).toHaveBeenCalledExactlyOnceWith('first\n', [], 'send')
    } finally { act(() => useStore.setState({vimMode:before})) }
  }))

it('refreshes history, ticket and subscription once and keeps the editor draft through hydration', () =>
  withChat('manual-refresh', async (host, channel) => {
    const { EditorView } = await import('@codemirror/view')
    const editor = EditorView.findFromDOM(host.querySelector<HTMLElement>('.cm-content')!)!
    act(() => editor.dispatch({ changes: { from: 0, insert: 'unsent draft' } }))
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="刷新会话状态"]')!
    const first = sockets[0]
    await act(async () => {
      button.click()
      await channel.refresh()
    })
    expect(button.disabled).toBe(true)
    expect(first.close).toHaveBeenCalledOnce()
    expect(sockets).toHaveLength(2)
    const paths = vi.mocked(fetch).mock.calls.map(([url]) => String(url))
    expect(paths.filter((url) => url.endsWith('/sessions/manual-refresh'))).toHaveLength(2)
    expect(paths.filter((url) => url.endsWith('/ticket'))).toHaveLength(2)
    const next = sockets[1]
    await act(async () => next.onopen!())
    expect(next.frames[0].op).toBe('session.subscribe')
    expect(button.getAttribute('aria-busy')).toBe('true')
    act(() => next.onmessage!({ data: JSON.stringify({
      type: 'session.hydrated', sessionKey: 'manual-refresh', seq: 1,
      messages: [{ id: '2', role: 'assistant', cycle: 2, content: 'fresh answer' }],
      meta: { execution_state: 'running' },
    }) }))
    expect(button.disabled).toBe(false)
    expect(host.textContent).toContain('fresh answer')
    expect(channel.state.getState().running).toBe(true)
    expect(editor.state.doc.toString()).toBe('unsent draft')
    expect(channel.draft).toBe('unsent draft')
    expect(next.frames.some((frame) => frame.op === 'chat.send')).toBe(false)
    act(() => next.onclose!({ wasClean: true }))
    await act(async () => button.click())
    expect(sockets).toHaveLength(3)
  }))

it('jumps from history to bottom on send without waiting for the server', () =>
  withChat('jump-on-send', async (host, channel) => {
    const timeline = host.querySelector<HTMLElement>('.zn-chat-transcript')!
    Object.defineProperties(timeline, { clientHeight: { value: 250 }, scrollHeight: { value: 1200 } })
    timeline.scrollTop = 100
    act(() => { timeline.dispatchEvent(new Event('scroll')) })
    expect(channel.scrollAnchor?.atBottom).toBe(false)
    let pending!: Promise<boolean>
    act(() => { pending = channel.submit('next', [], 'send') })
    expect(channel.scrollAnchor?.atBottom).toBe(true)
    expect(timeline.scrollTop).toBe(timeline.scrollHeight)
    expect(host.textContent).not.toContain('回到底部')
    const sent = sockets[0].frames.at(-1)!
    expect(sent.op).toBe('chat.send')
    await act(async () => {
      channel.receive({ type: 'ack', reqId: sent.reqId, ok: true })
      expect(await pending).toBe(true)
    })
  }))

it.each(['chat', 'meeting'] as const)('hard-stops a running %s via the composer and respects permissions', (mode) =>
  withChat(`stop-${mode}`, async (host, channel) => {
    const current = { ...channel.state.getState().session!, session_mode: mode }
    act(() => channel.state.setState({ session: current, running: true }))
    const stop = () => host.querySelector<HTMLButtonElement>('[aria-label="停止生成"]')
    expect(stop()?.title).toBe('打断当前执行 (Ctrl+C)')
    act(() => stop()!.click())
    const cancel = sockets[0].frames.at(-1)!
    expect(cancel).toMatchObject({ op: 'chat.cancel', reqId: expect.any(String), mode: 'hard' })
    channel.receive({ type: 'ack', reqId: cancel.reqId, ok: true })
    act(() => channel.state.setState({ session: {
      ...current, action_permissions: { ...current.action_permissions, can_send: false, can_cancel: false },
    } }))
    expect(stop()).toBeNull()
    await expect(channel.cancel()).rejects.toThrow('权限')
    expect(sockets[0].frames.at(-1)).toBe(cancel)
  }))

it('keeps the same visible message and relative offset across remounts and in-place width changes', () => {
  let resize!: () => void
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe() {}
    disconnect() {}
  })
  const owner: { scrollAnchor?: ChatScrollAnchor } = {}
  const viewport = document.createElement('div')
  const content = viewport.appendChild(document.createElement('div'))
  let width = 900
  let expanded = false
  const height = () => width === 900 ? 100 : width === 420 ? 240 : 180
  Object.defineProperties(viewport, {
    clientHeight: { get: () => expanded ? height() * 8 : 200 }, clientWidth: { get: () => width }, scrollHeight: { get: () => height() * 8 },
  })
  for (let i = 0; i < 8; i++) {
    const row = content.appendChild(document.createElement('div'))
    row.dataset.message = `turn-${i}`
    row.getBoundingClientRect = () => new DOMRect(0, i * height() - viewport.scrollTop, width, height())
  }
  const unmount = trackChatScroll(owner, viewport, content)
  expect(viewport.scrollTop).toBe(600)
  viewport.scrollTop = 225
  viewport.dispatchEvent(new Event('scroll'))
  expect(owner.scrollAnchor).toMatchObject({ messageId: 'turn-2', offsetRatio: 0.25 })
  // Sibling Preview reflow can briefly expand a viewport to its content height.
  expanded = true
  viewport.scrollTop = 0
  viewport.dispatchEvent(new Event('scroll'))
  resize()
  expanded = false
  resize()
  expect(viewport.scrollTop).toBe(225)
  viewport.scrollTop = 285
  resize()
  expect(viewport.scrollTop).toBe(285)
  viewport.scrollTop = 225
  unmount()
  width = 420
  viewport.scrollTop = 0
  const stop = trackChatScroll(owner, viewport, content)
  expect(viewport.scrollTop).toBe(540)
  width = 520
  resize()
  expect(viewport.scrollTop).toBe(405)
  viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight
  viewport.dispatchEvent(new Event('scroll'))
  width = 900
  resize()
  expect(viewport.scrollTop).toBe(600)
  // A layout switch can unmount before the last scroll event is delivered.
  viewport.scrollTop = 300
  stop()
  expect(owner.scrollAnchor?.messageId).toBe('turn-3')
  content.querySelector('[data-message="turn-3"]')!.remove()
  width = 420
  const detach = trackChatScroll(owner, viewport, content)
  expect(viewport.scrollTop).toBe((viewport.scrollHeight - viewport.clientHeight) / 2)
  detach()
})

it('allows desktop and touch selection on chat Markdown, raw text, and code', () =>
  withChat('selection', async (host, channel) => {
    act(() => channel.receive({
      type: 'session.hydrated', sessionKey: 'selection', seq: 1,
      messages: [{ id: '2', role: 'assistant', cycle: 2, content: 'copy this\n\n```js\nconst x = 1\n```' }],
    }))
    const chatCss = readFileSync(new NodeURL('./sessions.css', import.meta.url), 'utf8')
    const selectionRule = chatCss.match(/[^{}]+\{[^{}]*-webkit-touch-callout:\s*default;[^{}]*\}/)?.[0] ?? ''
    expect(selectionRule).toContain('-webkit-user-select: text')
    expect(selectionRule).toMatch(/\suser-select:\s*text/)
    const selectors = selectionRule.split('{')[0].replace(/\/\*[\s\S]*?\*\//g, '').trim()
    const message = host.querySelector<HTMLElement>('[data-message="2"]')!
    for (const selector of ['.zn-chat-body', '.zn-chat-markdown', 'pre', 'code']) {
      const node = message.querySelector<HTMLElement>(selector)!
      expect(node.matches(selectors)).toBe(true)
      for (const type of ['pointerdown', 'touchstart', 'mousedown']) {
        const event = new Event(type, { bubbles: true, cancelable: true })
        act(() => { node.dispatchEvent(event) })
        expect(event.defaultPrevented).toBe(false)
      }
    }
    act(() => Array.from(message.querySelectorAll('button')).find((b) => b.textContent === '显示原文')!.click())
    expect(message.querySelector('.zn-chat-raw-source')?.matches(selectors)).toBe(true)
  }))

it.each(['web:meeting:new', 'hydrated-mode', 'group-flag', 'offline-seats'])(
  'exposes a collapsible meeting roster for %s', async (key) => {
    stubSessionTab()
    const pane = webSession(key, key === 'offline-seats' ? {
      members: [],
      seats: [{ role_id: '@chair', display_name: '历史主持', seat_kind: 'manager', save_id: 'old' }],
    } : undefined)
    const { default: SessionTab } = await import('./SessionTab')
    const host = document.createElement('div')
    const root = createRoot(host)
    const toggle = () => host.querySelector<HTMLButtonElement>('button.zn-chat-header-btn[aria-expanded]')
    const roster = () => host.querySelector('aside[aria-label="会议成员"]')
    try {
      await act(async () => root.render(createElement(SessionTab, { sessionKey: key, paneId: pane.id })))
      const channel = acquire(key, '/api')
      if (key === 'hydrated-mode' || key === 'group-flag') {
        expect(toggle()).toBeNull()
        act(() => channel.receive({
          type: 'session.hydrated', seq: 1, sessionKey: key, messages: [],
          meta: key === 'hydrated-mode' ? { session_mode: 'meeting' } : { is_group: true },
        }))
      }
      expect(toggle()?.getAttribute('aria-label')).toBe('成员')
      expect(toggle()?.querySelector('svg')).not.toBeNull()
      act(() => toggle()!.click())
      expect(toggle()?.getAttribute('aria-expanded')).toBe('true')
      expect(roster()).not.toBeNull()
      if (key === 'offline-seats') {
        expect(roster()?.querySelector('[aria-label="主持"]')?.textContent).toContain('历史主持')
        expect(channel.state.getState().seats[0].childSaveId).toBe('old')
      }
      act(() => toggle()!.click())
      expect(roster()).toBeNull()
    } finally {
      act(() => root.unmount())
      useStore.setState({ paneLayout: makeLeaf() })
    }
  },
)

it('invites checked non-manager roles in a batch (including active roles with optional alias) and allows departed members to rejoin', () =>
  withChat('web:meeting:membership', async (host, channel) => {
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) { this.open = true },
      close(this: HTMLDialogElement) { this.open = false },
    })
    const slash = vi.spyOn(channel, 'slash').mockResolvedValue({ mode: 'executed' })
    const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
    const dialog = () => host.querySelector<HTMLDialogElement>('dialog[open]')!
    try {
      act(() => channel.state.setState({ seats: [
        { seatKind: 'manager', role: 'chair' },
        { seatKind: 'member', role: 'writer', displayName: '作者' },
        { seatKind: 'departed', role: 'designer' },
      ] }))
      act(() => host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
      expect(host.textContent).not.toContain('成员管理')
      act(() => button('添加成员').click())
      const checks = Array.from(dialog().querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      expect(checks.map((c) => c.value)).toEqual(['writer', 'reviewer', 'designer'])
      const confirm = dialog().querySelector<HTMLButtonElement>('footer button:last-child')!
      expect(confirm.disabled).toBe(true)
      for (const check of checks) act(() => check.click())
      const aliasInput = dialog().querySelector<HTMLInputElement>('input[aria-label^="writer "]')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(aliasInput, '审稿')
        aliasInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(slash).not.toHaveBeenCalled()
      await act(async () => confirm.click())
      expect(slash.mock.calls).toEqual([['/invite', 'writer:审稿'], ['/invite', 'reviewer'], ['/invite', 'designer']])
      expect(dialog()).toBeNull()
    } finally {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
    }
  }))

it('shows context or turn share only as a fill and accessible percentage, and highlights live meeting seats', () =>
  withChat('web:meeting:usage', async (host, channel) => {
    act(() => channel.state.setState({ seats: [
      { seatKind: 'manager', role: 'chair', status: 'thinking', contextPercent: 62.5, turnsTaken: 3 },
      { seatKind: 'member', role: 'writer', status: 'running_tool', contextPercent: null, turnsTaken: 1 },
      { seatKind: 'member', role: 'reviewer', status: 'speaking', contextPercent: 0 },
      { seatKind: 'member', role: 'editor', status: 'running', contextPercent: 105 },
      { seatKind: 'member', role: 'designer', status: 'idle' },
      { seatKind: 'departed', role: 'former', status: 'thinking' },
    ] }))
    act(() => host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
    const rows = Array.from(host.querySelectorAll<HTMLElement>('.zn-meeting-seat'))
    expect(rows.map((row) => row.dataset.running)).toEqual(['true', 'true', 'true', 'true', 'false', 'false'])
    expect(rows.map((row) => row.querySelector<HTMLElement>('.zn-seat-usage')!.style.width))
      .toEqual(['62.5%', '25%', '0%', '100%', '0%', '0%'])
    expect(rows[0].title).toContain('62.5%')
    expect(rows[1].querySelector('button')!.getAttribute('aria-label')).toContain('25%')
    expect(host.querySelector('aside[aria-label="会议成员"]')!.textContent).not.toContain('%')
    act(() => channel.state.setState({ network: 'disconnected' }))
    expect(host.querySelector('[aria-label="添加成员"], [aria-label="移出成员"]')).toBeNull()
  }))

it('keeps a passive history send preparing through a 45s host wake and accepts its single ack', async () => {
  stubSessionTab()
  const pane = webSession('passive')
  const { default: SessionTab } = await import('./SessionTab')
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    await act(async () => root.render(createElement(SessionTab, { sessionKey: 'passive', paneId: pane.id })))
    const channel = acquire('passive', '/api')
    const socket = sockets[0]
    await act(async () => socket.onopen!())
    expect(channel.state.getState()).toMatchObject({ network: 'online', hostState: 'sleeping' })
    const ticket = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/ticket'))
    expect(JSON.parse(String(ticket?.[1]?.body)).wake_if_needed).toBe(false)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let pending!: Promise<boolean>
    await act(async () => {
      pending = channel.submit('继续', [], 'send')
      await vi.advanceTimersByTimeAsync(45_000)
    })
    expect(host.textContent).toContain('正在准备运行环境')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(await channel.submit('重复', [], 'send')).toBe(false)
    const sends = socket.frames.filter((frame) => frame.op === 'chat.send')
    expect(sends).toHaveLength(1)
    await act(async () => {
      channel.receive({ type: 'ack', sessionKey: 'passive', reqId: sends[0].reqId, ok: true })
      expect(await pending).toBe(true)
    })
    expect(host.textContent).not.toContain('正在准备运行环境')
    expect(channel.state.getState()).toMatchObject({ sending: false, preparing: false, problem: undefined })
  } finally {
    vi.useRealTimers()
    act(() => root.unmount())
    useStore.setState({ paneLayout: makeLeaf() })
  }
})

it('allows drafts and history while occupied, routes both actions, and releases only on matching SSE', async () => {
  stubSessionTab()
  let emit!: (message: object) => void
  vi.stubGlobal(
    'EventSource',
    class {
      onmessage?: (e: { data: string }) => void
      constructor() {
        emit = (message) => this.onmessage?.({ data: JSON.stringify(message) })
      }
      close() {}
    },
  )
  const pane = webSession('bar')
  const { default: SessionTab } = await import('./SessionTab')
  const host = document.createElement('div'),
    root = createRoot(host)
  const button = (text: string) =>
    Array.from(host.querySelectorAll('button')).find((b) => b.textContent === text)!
  try {
    await act(async () => root.render(createElement(SessionTab, { sessionKey: 'bar', paneId: pane.id })))
    const c = acquire('bar', '/api')
    expect(host.textContent).toContain('历史问题')
    expect(host.textContent).not.toContain('激活会话')
    expect(host.querySelector('.cm-content')).not.toBeNull()
    expect(button('发送').disabled).toBe(false)
    const original = c.state.getState().session!
    for (const target of [{ channel: 'telegram', label: 'Telegram' }, 'Telegram']) {
      act(() =>
        c.state.setState({
          session: {
            ...original,
            origin_kind: 'channel',
            channel: 'telegram',
            action_permissions: { ...original.action_permissions, external_reply_target: target },
          },
        }),
      )
      expect(host.textContent).toContain('发送并同步至 Telegram')
    }
    act(() => c.state.setState({ session: original }))
    let pending!: Promise<boolean>
    act(() => {
      pending = c.submit('准备', [], 'send')
    })
    expect(button('正在准备运行环境').disabled).toBe(true)
    const socket = sockets[0]
    await act(async () => socket.onopen!())
    expect(socket.frames.filter((frame) => frame.op === 'chat.send')).toHaveLength(1)
    await act(async () => {
      c.receive({
        type: 'error',
        reqId: socket.frames.at(-1)?.reqId,
        sessionKey: 'bar',
        error: 'worktree_busy',
        occupying_session_key: 'a',
        occupying_title: '评审',
      })
      expect(await pending).toBe(false)
    })
    const update = {
      type: 'session_runtime_changed',
      project_id: 'alpha',
      checkout: '/alpha',
      session_key: 'a',
      execution_state: 'waiting_ask',
      title: '评审',
    }
    act(() => emit(update))
    expect(host.textContent).not.toContain('当前工作树正在执行')
    expect(c.state.getState().occupancy?.session_key).toBe('a')
    expect(button('发送').disabled).toBe(false)
    const editor = host.querySelector('.cm-content')!
    const { EditorView } = await import('@codemirror/view')
    const view = EditorView.findFromDOM(editor as HTMLElement)!
    act(() => view.dispatch({ changes: { from: 0, insert: '草稿' } }))
    expect(c.draft).toBe('草稿')
    act(() => emit({ ...update, execution_state: 'idle' }))
    expect(c.state.getState().occupancy).toBeNull()
    expect(host.textContent).not.toContain('当前工作树正在执行')
    expect(button('发送').disabled).toBe(false)
    expect(host.querySelector('.cm-content')).toBe(editor)
    expect(c.draft).toBe('草稿')
    expect(socket.frames.filter((frame) => frame.op === 'chat.send')).toHaveLength(1)
  } finally {
    act(() => root.unmount())
    useStore.setState({ paneLayout: makeLeaf() })
  }
})

it('confirms concurrency for one submit only and keeps a cancelled draft', () =>
  withChat('concurrency', async (host, c) => {
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) { this.open = true },
      close(this: HTMLDialogElement) { this.open = false },
    })
    try {
      const { EditorView } = await import('@codemirror/view')
      const view = EditorView.findFromDOM(host.querySelector<HTMLElement>('.zn-composer .cm-content')!)!
      const click = (text: string) => act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === text)!.click())
      const sends = () => sockets[0].frames.filter(f => f.op === 'chat.send')
      act(() => {
        c.state.setState({ occupancy: { session_key: 'other', execution_state: 'running', title: '评审', origin_kind: 'manual' } })
        view.dispatch({ changes: { from: 0, insert: '草稿' } })
      })
      await click('发送')
      expect(host.querySelector('dialog[open]')?.textContent).toMatch(/评审.*工作树文件冲突/)
      await click('取消')
      expect(sends()).toHaveLength(0)
      expect(c.draft).toBe('草稿')
      await click('发送')
      await click('忽略警告继续')
      expect(sends()).toHaveLength(1)
      expect(sends()[0]).toMatchObject({ text: '草稿', delivery: 'send', allowConcurrent: true })
      await act(async () => c.receive({ type: 'ack', reqId: sends()[0].reqId, ok: true }))
      expect(c.draft).toBe('')
      act(() => { c.state.setState({ occupancy: null }); void c.submit('normal', [], 'send') })
      expect(sends()[1]).not.toHaveProperty('allowConcurrent')
      await act(async () => c.receive({ type: 'ack', reqId: sends()[1].reqId, ok: true }))
    } finally {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
    }
  }))

it('keeps main and docked chat editors mounted when a document changes mode', async () => {
  stubSessionTab()
  const { ChatSide } = await import('./ChatSide')
  const { default: SessionTab } = await import('./SessionTab')
  const { clearChatLayout, useChatLayout } = await import('./layout')
  const { paneModeForPath, PREFERRED_PANE_MODE_KEY } = await import('../../lib/pane-mode')
  const previous = useStore.getState()
  const pane = webSession('main-chat')
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const oldPreference = localStorage.getItem(PREFERRED_PANE_MODE_KEY)
  try {
    useChatLayout.setState({ visible: 'dock-chat', sides: { 'dock-chat': 'dock' } })
    await act(async () => {
      root.render(createElement('div', null,
        createElement(SessionTab, { paneId: pane.id, sessionKey: 'main-chat' }), createElement(ChatSide)))
    })
    await act(async () => { await vi.dynamicImportSettled() })
    const editors = () => Array.from(host.querySelectorAll('.zn-chat .cm-content'))
    const original = editors()
    expect(original).toHaveLength(2)
    const dock = host.querySelector('[data-chat-side="dock"]')
    expect(dock).not.toBeNull()
    for (const mode of ['edit', 'split', 'preview'] as const) {
      act(() => useStore.getState().setPaneModeForPath('note-pane', 'article.md', mode))
      const state = useStore.getState()
      expect(state.preferredPaneMode).toBe(mode)
      expect(paneModeForPath({}, pane.activeTab, 'preview', mode)).toBe('edit')
      act(() => state.setPaneModeForPath(pane.id, pane.activeTab, 'split'))
      expect(useStore.getState()).toBe(state)
      expect(editors()[0]).toBe(original[0])
      expect(editors()[1]).toBe(original[1])
      expect(host.querySelector('[data-chat-side="dock"]')).toBe(dock)
    }
    expect(sockets).toHaveLength(2)
  } finally {
    act(() => root.unmount())
    host.remove()
    clearChatLayout()
    useStore.setState(previous, true)
    if (oldPreference == null) localStorage.removeItem(PREFERRED_PANE_MODE_KEY)
    else localStorage.setItem(PREFERRED_PANE_MODE_KEY, oldPreference)
  }
})

it('retains a single channel and its draft, file and reading anchor through all three owners', async () => {
  const { chatRefs, moveMain, moveSide, hideSide, showSide, clearChatLayout } = await import('./layout')
  const key = 'move',
    pane = webSession(key)
  const path = chatTabPath(key)
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(useStore.getState(), 'closeTabInPane').mockImplementation(async () => {
    expect(chatRefs(key)).toBe(2)
    useStore.setState({ paneLayout: { ...pane, tabs: ['other.md'], activeTab: 'other.md' } })
  })
  vi.spyOn(useStore.getState(), 'openNoteInPane').mockImplementation(async (_, tab) => {
    expect(tab).toBe(path)
    useStore.setState({ paneLayout: pane })
    expect(chatRefs(key)).toBe(2)
  })
  const c = acquire(key, '/api')
  try {
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    sockets[0].onopen!()
    c.draft = 'draft'
    const anchor = { atBottom: false, messageId: '1', offsetRatio: 0.25, scrollRatio: 0.1 }
    c.scrollAnchor = anchor
    const file = new File(['hello'], 'test.txt')
    c.state.setState({ files: [file], running: true })
    await moveSide(key, 'dock')
    expect(chatRefs(key)).toBe(1)
    expect(acquire(key, '/api')).toBe(c)
    await moveSide(key, 'overlay')
    hideSide()
    expect(sockets[0].frames.at(-1)).toMatchObject({ op: 'session.focus', focused: false })
    expect(chatRefs(key)).toBe(1)
    showSide(key)
    expect(sockets[0].frames.at(-1)).toMatchObject({ op: 'session.focus', focused: true })
    await moveMain(key)
    expect(chatRefs(key)).toBe(1)
    const current = acquire(key, '/api')
    expect(current).toBe(c)
    expect(current.draft).toBe('draft')
    expect(current.scrollAnchor).toEqual(anchor)
    expect(current.state.getState().files[0]).toBe(file)
    expect(sockets).toHaveLength(1)
    expect(sockets[0].close).not.toHaveBeenCalled()
  } finally {
    clearChatLayout()
    useStore.setState({ paneLayout: makeLeaf() })
  }
  expect(sockets[0].close).toHaveBeenCalledOnce()
})

function pressChatKey(key: string, ctrlKey = false) {
  const event = new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true })
  act(() => { document.activeElement!.dispatchEvent(event) })
  return event.defaultPrevented
}

it('places the Vim block on a clicked message glyph, preserves mouse selections and yanks back into Insert', () =>
  withChat('vim-click', async (host) => {
    const { EditorView } = await import('@codemirror/view')
    const { getCM, Vim } = await import('@replit/codemirror-vim')
    const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    const messages = host.querySelector<HTMLElement>('.session-messages')!
    const bubble = messages.querySelector<HTMLElement>('[data-message]')!
    const text = bubble.querySelector<HTMLElement>('.zn-chat-body p')!
    const node = text.firstChild!
    const cursor = messages.querySelector<HTMLElement>('.zn-chat-vim-cursor')!
    const range = document.createRange()
    range.setStart(node, 2)
    range.collapse(true)
    const caret = vi.fn(() => range)
    Object.defineProperty(document, 'caretRangeFromPoint', { value: caret, configurable: true })
    try {
      vi.spyOn(messages, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 200, 240))
      vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
        return new DOMRect(40 + this.startOffset * 10, 60, 10, 18)
      })
      messages.scrollLeft = 8
      messages.scrollTop = 90
      const click = () => text.dispatchEvent(new MouseEvent('click', { clientX: 61, clientY: 64, bubbles: true, detail: 1 }))
      act(() => { bubble.focus(); click() })
      expect(caret).toHaveBeenCalledWith(61, 64)
      expect(document.activeElement).toBe(messages)
      expect(content.closest('[hidden]')).not.toBeNull()
      expect(host.querySelector('.zn-chat-status')!.closest('[hidden]')).toBeNull()
      expect(cursor.hidden).toBe(false)
      expect([cursor.style.left, cursor.style.top, cursor.style.width, cursor.style.height]).toEqual(['58px', '130px', '10px', '18px'])
      pressChatKey('v'); pressChatKey('l'); pressChatKey('o')
      expect(window.getSelection()?.toString()).toBe('问题')
      pressChatKey('y')
      expect(Vim.getRegisterController().unnamedRegister.toString()).toBe('问题')
      pressChatKey('i')
      expect(document.activeElement).toBe(content)
      expect(getCM(EditorView.findFromDOM(content)!)?.state.vim?.insertMode).toBe(true)
      expect(cursor.hidden).toBe(true)
      act(() => {
        bubble.focus()
        window.getSelection()?.setBaseAndExtent(node, 0, node, 2)
        click()
      })
      expect(window.getSelection()?.toString()).toBe('历史')
      expect(caret).toHaveBeenCalledTimes(1)
    } finally {
      window.getSelection()?.removeAllRanges()
      Reflect.deleteProperty(document, 'caretRangeFromPoint')
    }
  }))

it('temporarily hides only the Vim input on reader focus and restores focus for keys and the expand control', () =>
  withChat('vim-dock', async (host, channel) => {
    const { EditorView } = await import('@codemirror/view')
    const { getCM } = await import('@replit/codemirror-vim')
    const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    const messages = host.querySelector<HTMLElement>('.session-messages')!
    const view = EditorView.findFromDOM(content)!
    const toggle = host.querySelector<HTMLButtonElement>('[aria-label="收起输入框"]')!
    act(() => view.focus())
    for (const [enter, leave] of [
      [[['k', true]], 'i'],
      [[['[', false], ['[', false]], 'a'],
      [[['[', false], ['u', false]], 'o'],
      [[['k', true]], 'gi'],
      [[['k', true]], 'ctrl-j'],
      [[['k', true]], 'button'],
    ] as const) {
      for (const [key, ctrl] of enter) pressChatKey(key, ctrl)
      expect(document.activeElement).toBe(messages)
      expect(content.closest('[hidden]')).not.toBeNull()
      expect(toggle.getAttribute('aria-label')).toBe('展开输入框')
      expect(host.querySelector('.zn-chat-status')!.closest('[hidden]')).toBeNull()
      expect(localStorage.getItem(`zen:chat:composer:${channel.key}:collapsed`)).toBeNull()
      if (leave === 'button') act(() => { toggle.focus(); toggle.click() })
      else if (leave === 'ctrl-j') pressChatKey('j', true)
      else for (const key of leave) pressChatKey(key)
      expect(document.activeElement).toBe(content)
      expect(content.closest('[hidden]')).toBeNull()
      expect(!!getCM(view)?.state.vim?.insertMode).toBe(leave !== 'button' && leave !== 'ctrl-j')
      pressChatKey('Escape')
    }
    act(() => messages.focus())
    try {
      act(() => useStore.setState({ vimMode: false }))
      expect(toggle.getAttribute('aria-expanded')).toBe('true')
      act(() => messages.dispatchEvent(new FocusEvent('focusin', { bubbles: true })))
      expect(toggle.getAttribute('aria-expanded')).toBe('true')
    } finally { act(() => useStore.setState({ vimMode: true })) }
  }))

it('uses Ctrl+k (not line-1 k) to enter messages, Ctrl+j to return in Normal mode, and navigates by message', () =>
  withChat('vim-entry', async (host, c) => {
    const { EditorView } = await import('@codemirror/view')
    const { getCM, Vim } = await import('@replit/codemirror-vim')
    act(() => c.receive({ type: 'message.committed', sessionKey: c.key, seq: 1,
      message: { id: '2', cycle: 2, role: 'assistant', content: 'alpha\n\nomega' } }))
    const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    const messages = host.querySelector<HTMLElement>('.session-messages')!
    const view = EditorView.findFromDOM(content)!
    act(() => {
      view.dispatch({ changes: { from: 0, insert: 'ab\ncd' }, selection: { anchor: 4 } })
      view.focus()
    })
    pressChatKey('k')
    expect(document.activeElement).toBe(content)
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(1)
    pressChatKey('k')
    expect(document.activeElement).toBe(content)
    expect(pressChatKey('k', true)).toBe(true)
    expect(document.activeElement).toBe(messages)
    pressChatKey('y'); pressChatKey('y')
    expect(Vim.getRegisterController().unnamedRegister.toString()).toBe('omega\n')
    pressChatKey('k'); pressChatKey('V')
    expect(window.getSelection()?.toString()).toBe('alpha')
    pressChatKey('Escape'); pressChatKey('['); pressChatKey('['); pressChatKey('V')
    expect(window.getSelection()?.toString()).toBe('历史问题')
    pressChatKey('Escape'); pressChatKey(']'); pressChatKey(']'); pressChatKey('v')
    expect(window.getSelection()?.toString()).toBe('a')
    pressChatKey('Escape'); pressChatKey('a')
    expect(document.activeElement).toBe(content)
    expect(getCM(view)?.state.vim?.insertMode).toBe(true)
    pressChatKey('Escape'); pressChatKey('ArrowUp')
    expect(document.activeElement).toBe(messages)
    pressChatKey('v')
    expect(window.getSelection()?.toString()).toBe('a')
    pressChatKey('Escape'); pressChatKey('o')
    expect(getCM(view)?.state.vim?.insertMode).toBe(true)
    expect(c.draft).toBe('ab\ncd')
  }))

it('moves the Visual endpoint and scrolls with half-page and first/last motions', () =>
  withChat('vim-page', async (host, c) => {
    act(() => c.receive({ type: 'session.hydrated', sessionKey: c.key, seq: 1, messages: [
      { id: '1', cycle: 1, role: 'assistant', content: 'a\n\nb\n\nc\n\nd\n\ne\n\nf' },
    ] }))
    const messages = host.querySelector<HTMLElement>('.session-messages')!
    const cursor = messages.querySelector<HTMLElement>('.zn-chat-vim-cursor')!
    const rows: Node[] = Array.from(messages.querySelectorAll('.zn-chat-body p'), p => p.firstChild!)
    Object.defineProperties(messages, { clientHeight: { value: 80 }, clientWidth: { value: 240 } })
    vi.spyOn(messages, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 240, 80))
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
      return new DOMRect(10, rows.indexOf(this.startContainer) * 20 - messages.scrollTop, 8, 16)
    })
    act(() => messages.focus())
    pressChatKey('v'); pressChatKey('d', true)
    expect(cursor.style.top).toBe('40px')
    expect(messages.scrollTop).toBe(40)
    expect(window.getSelection()?.focusNode).toBe(rows[2])
    pressChatKey('u', true)
    expect(messages.scrollTop).toBe(0)
    expect(window.getSelection()?.focusNode).toBe(rows[0])
    pressChatKey('Escape'); pressChatKey('G')
    expect(cursor.style.top).toBe('100px')
    expect(messages.scrollTop).toBeGreaterThan(20)
    pressChatKey('g'); pressChatKey('g')
    expect(cursor.style.top).toBe('0px')
    expect(messages.scrollTop).toBeLessThanOrEqual(0)
  }))

it('isolates chat Vim mode from document shortcuts and preserves insert newlines, delivery and read-only selection', () =>
  withChat('vim', async (host, c) => {
    const { EditorView } = await import('@codemirror/view')
    const { getCM, Vim } = await import('@replit/codemirror-vim')
    const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    const view = EditorView.findFromDOM(content)!
    const messages = host.querySelector<HTMLElement>('.session-messages')!
    const submit = vi.spyOn(c, 'submit').mockResolvedValue(false)
    const cancel = vi.spyOn(c,'cancel').mockResolvedValue({})
    const writeText=vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator',Object.assign(Object.create(navigator),{clipboard:{writeText}}))
    const key=(element:HTMLElement,key:string,ctrlKey=false)=>{
      const e=new KeyboardEvent('keydown',{key,ctrlKey,bubbles:true,cancelable:true})
      act(()=>{element.dispatchEvent(e)})
      return e.defaultPrevented
    }
    expect(getCM(view)?.state.vim?.insertMode).toBeFalsy()
    act(()=>{content.click()})
    expect(getCM(view)?.state.vim?.insertMode).toBe(true)
    key(content,'Enter')
    expect(c.draft).toBe('\n')
    expect(submit).not.toHaveBeenCalled()
    key(content,'Escape');key(content,'Enter')
    expect(submit).toHaveBeenCalledWith('\n',[],'send')
    expect(key(content,'r',true)).toBe(true)
    act(()=>c.state.setState({running:true}))
    key(content,'g');key(content,'I');expect(key(content,'s',true)).toBe(true)
    expect(submit).toHaveBeenLastCalledWith('\n',[],'interrupt')
    key(content,'c',true);expect(cancel).toHaveBeenCalledWith('hard')
    const body=document.createElement('div');body.className='zn-chat-body';body.innerHTML='<p>alpha beta</p><button>skip</button><pre><code>code</code></pre>';messages.append(body)
    act(()=>{messages.focus()})
    key(messages,'G');key(messages,'k');key(messages,'0')
    key(messages,'v');key(messages,'i');key(messages,'w')
    expect(window.getSelection()?.toString()).toBe('alpha')
    key(messages,'y');expect(writeText).toHaveBeenCalledWith('alpha')
    expect(Vim.getRegisterController().unnamedRegister.toString()).toBe('alpha')
    key(messages,'V');expect(window.getSelection()?.toString()).toBe('alpha beta')
    key(messages,'Escape');key(messages,'g');key(messages,'y')
    expect(writeText).toHaveBeenCalledWith('code')
    const before=body.innerHTML
    for(const k of ['d','c','x','s','r','p','P','u','.','Backspace','Delete','Enter']) expect(key(messages,k)).toBe(true)
    expect(body.innerHTML).toBe(before)
    expect(submit).toHaveBeenCalledTimes(2)
    key(messages,'g');key(messages,'y');key(messages,'i')
    expect(getCM(view)?.state.vim?.insertMode).toBe(true)
    key(content,'p');expect(c.draft).toContain('code')
    body.remove()
  }))

it('projects nested tree deltas, limits hard stop to one child and unsubscribes before switching preview', async()=>{
  await withChat('web:meeting:tree',async(host,c)=>{
    const member={nodeId:'seat:dev',role:'dev',kind:'member',canStop:true,status:'running'} as const
    const child={nodeId:'sub:a',parentNodeId:member.nodeId,role:'qa',kind:'subagent',childSaveId:'a',canStop:true,status:'tool',handoffGeneration:3} as const
    const key=c.key
    act(()=>c.receive({type:'session.hydrated',seq:1,sessionKey:key,loopActive:true,tree:[member],messages:[]}))
    act(()=>c.receive({type:'session.tree_delta',sessionKey:key,nodes:[child]}))
    act(()=>host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
    const row=host.querySelector<HTMLElement>('[data-node-id="seat:dev"] [data-node-id="sub:a"]')!
    expect(row.textContent).toContain('G3')
    expect(host.querySelector<HTMLButtonElement>('[aria-label="添加成员"]')?.disabled).toBe(true)
    expect(host.querySelector('[aria-label="移出成员"]')).toBeNull()
    const {frames}=sockets[0]
    const previews=()=>frames.filter(f=>f.op.startsWith('child.preview.'))
    expect(previews()).toEqual([])
    act(()=>row.querySelector<HTMLButtonElement>('[aria-label^="强制停止"]')!.click())
    expect(frames.at(-1)).toMatchObject({op:'chat.cancel',targetNodeId:'sub:a',targetSaveId:'a',mode:'hard'})
    expect(c.state.getState().running).toBe(true)
    act(()=>row.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click())
    expect(previews()[0]).toMatchObject({op:'child.preview.subscribe',targetNodeId:'sub:a',childSaveId:'a'})
    const frame={type:'child.preview.hydrated',sessionKey:key,clientId:frames[0].clientId,targetNodeId:'sub:a',messages:[{role:'assistant',content:'visible-tail'},{role:'assistant',kind:'reasoning',content:'private-tail'}]} as const
    act(()=>c.receive({...frame,messages:[...frame.messages]}))
    expect(host.textContent).toContain('visible-tail');expect(host.textContent).not.toContain('private-tail')
    act(()=>host.querySelector<HTMLButtonElement>('[data-node-id="seat:dev"] button[aria-label^="dev"]')!.click())
    expect(previews().map(f=>f.op)).toEqual(['child.preview.subscribe','child.preview.unsubscribe','child.preview.subscribe'])
    act(()=>c.receive({...frame,messages:[...frame.messages]}))
    expect(host.textContent).not.toContain('visible-tail')
    act(()=>host.querySelector<HTMLButtonElement>('[aria-label="上下文预览"] button')!.click())
    expect(previews().at(-1)?.op).toBe('child.preview.unsubscribe')
    act(()=>c.receive({type:'session.tree_delta',sessionKey:key,nodes:[],removedNodeIds:['sub:a']}))
    expect(host.contains(row)).toBe(false)
  })
})

it('opens a child at the latest Markdown and respects manual scroll during streaming', () =>
  withChat('child-markdown', async (host, c) => {
    const nodeId = 'sub:md'
    act(() => c.receive({ type: 'session.tree_delta', sessionKey: c.key, nodes: [
      { nodeId, role: 'qa', kind: 'subagent', childSaveId: 'md', status: 'running' },
    ] }))
    act(() => host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
    act(() => host.querySelector<HTMLButtonElement>('[data-node-id="sub:md"] button[aria-expanded]')!.click())
    const list = host.querySelector<HTMLElement>('[aria-label="上下文预览"] > div')!
    Object.defineProperties(list, { scrollHeight: { value: 900 }, clientHeight: { value: 250 } })
    const frame = { sessionKey: c.key, targetNodeId: nodeId, clientId: sockets[0].frames[0].clientId }
    act(() => c.receive({ ...frame, type: 'child.preview.hydrated', messages: [
      { role: 'assistant', content: '# Title\n\n- first\n\n```js\nlet x\n```\n\n|A|B|\n|---|---|\n|1|2|' },
    ] }))
    expect(list.scrollTop).toBe(900)
    for (const selector of ['h1', 'li', 'pre code', 'table'])
      expect(list.querySelector('.zn-chat-markdown ' + selector), selector).not.toBeNull()
    list.scrollTop = 27
    list.dispatchEvent(new Event('scroll'))
    act(() => c.receive({ ...frame, type: 'child.preview.delta', deltaKind: 'stream', delta: '**new**' }))
    expect(list.querySelector('.zn-chat-markdown strong')?.textContent).toBe('new')
    expect(list.scrollTop).toBe(27)
  }))

it('loads completed children only on demand via /preview?limit=8 and displays only public text',()=>withChat('child-history',async(host,c)=>{
  const fetch=vi.fn(async()=>Response.json({messages:[{id:'m1',cycle:1,role:'assistant',content:'public trace'},{id:'m2',cycle:1,role:'thinking',content:'hidden trace'}]}))
  vi.stubGlobal('fetch',fetch)
  expect(host.querySelector('.zn-chat-header-btn[aria-expanded]')).toBeNull()
  act(()=>c.receive({type:'session.tree_delta',sessionKey:c.key,nodes:[{nodeId:'sub:one',role:'dev',kind:'subagent',childSaveId:'a:b',status:'completed'}]}))
  act(()=>host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
  expect(fetch).not.toHaveBeenCalled()
  await act(async()=>host.querySelector<HTMLButtonElement>('[data-node-id="sub:one"] button[aria-expanded]')!.click())
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/children\/a%3Ab\/preview\?limit=8$/),expect.anything())
  expect(host.textContent).toContain('public trace');expect(host.textContent).not.toContain('hidden trace')
}))

it('falls back to /preview?limit=8 when a preview subscription reports a sleeping host',()=>withChat('sleep',async(host,c)=>{
  const fetch=vi.fn(async()=>Response.json({messages:[{id:'m1',cycle:1,role:'assistant',content:'offline tail'}]}))
  vi.stubGlobal('fetch',fetch)
  act(()=>c.receive({type:'session.tree_delta',sessionKey:c.key,nodes:[{nodeId:'sub:a',role:'qa',kind:'subagent',childSaveId:'a',status:'running'}]}))
  act(()=>host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
  act(()=>host.querySelector<HTMLButtonElement>('[data-node-id="sub:a"] button[aria-expanded]')!.click())
  const request=sockets[0].frames.at(-1)!
  expect(request.op).toBe('child.preview.subscribe')
  await act(async()=>c.receive({type:'ack',reqId:request.reqId,ok:false,error:'host_sleeping_use_http_trace'}))
  expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/children\/a\/preview\?limit=8$/),expect.anything())
  expect(host.textContent).toContain('offline tail')
  expect(sockets[0].frames.at(-1)?.op).toBe('child.preview.unsubscribe')
}))

it('renders source in a transaction-filtered read-only Vim view',()=>withChat('raw',async(host)=>{
  const { EditorView }=await import('@codemirror/view')
  const button=[...host.querySelectorAll('button')].find(b=>b.textContent?.includes('显示原文'))!
  act(()=>button.click())
  const source=host.querySelector<HTMLElement>('.zn-chat-raw-source .cm-content')!
  const view=EditorView.findFromDOM(source)!
  expect(view.state.readOnly).toBe(true)
  expect(view.state.facet(EditorView.editable)).toBe(false)
  const doc=view.state.doc
  act(()=>view.dispatch({changes:{from:0,insert:'must not appear'}}))
  expect(view.state.doc).toBe(doc)
}))

it('derives live stop, interrupt and ask from writable idle history, and revokes them on read-only runtime updates', () =>
  withChat('live-permissions', async (host, c) => {
    const sessionKey = c.key
    const permissions = { ...session.action_permissions, can_cancel: false, can_answer_ask: false }
    act(() => c.receive({type:'session.runtime_changed', sessionKey, seq:1, execution_state:'idle', action_permissions:permissions}))
    expect(host.querySelector('[aria-label="停止生成"]')).toBeNull()
    act(() => c.receive({type:'session.runtime_changed', sessionKey, seq:2, execution_state:'running'}))
    act(() => c.receive({type:'session.tree_delta', sessionKey, nodes:[{
      nodeId:'sub:test', childSaveId:'test', role:'dev', kind:'subagent', canStop:true, status:'running',
    }]}))
    const frames = sockets[0].frames
    const acknowledge = () => c.receive({type:'ack', reqId:frames.at(-1)?.reqId, ok:true})
    act(() => host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
    act(() => host.querySelector<HTMLButtonElement>('[aria-label^="强制停止"]')!.click())
    expect(frames.at(-1)).toMatchObject({op:'chat.cancel', mode:'hard', targetNodeId:'sub:test', targetSaveId:'test'})
    acknowledge()
    expect(host.querySelector('[aria-label="停止生成"]')).toBeTruthy()
    const input = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    const before = frames.length
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', {key:'c', ctrlKey:true, bubbles:true, cancelable:true})) })
    expect(frames).toHaveLength(before+1)
    expect(frames.at(-1)).toMatchObject({op:'chat.cancel',mode:'hard'})
    expect(frames.at(-1)).not.toHaveProperty('targetNodeId')
    acknowledge()
    await act(async () => {
      const submitted = c.submit('interrupt', [], 'interrupt')
      expect(frames.at(-1)).toMatchObject({ op:'chat.send', delivery:'interrupt' })
      acknowledge()
      expect(await submitted).toBe(true)
    })
    act(() => c.receive({type:'interaction.ask_opened',sessionKey,seq:3,ask:{requestId:'live-question',id:'question',mode:'input',message:'answer now'}}))
    expect(host.textContent).toContain('answer now')
    const reply = c.rpc({op:'interaction.ask_reply', requestId:'live-question', payload:'ok'})
    expect(frames.at(-1)?.op).toBe('interaction.ask_reply')
    await act(async () => { acknowledge(); await reply })
    act(() => c.receive({type:'session.runtime_changed', sessionKey, seq:4, execution_state:'running', action_permissions:{...permissions,can_send:false}}))
    expect(host.querySelector('[aria-label="停止生成"]')).toBeNull()
    await expect(c.cancel()).rejects.toThrow('权限')
  }))

it('shows a tab dot for running only, without changing sidebar statuses', async () => {
  const { SessionIndicator } = await import('./SessionIndicator')
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    for (const fallback of [{}, { completed_unread: true }, { execution_state: 'idle' }, { execution_state: 'failed' },
      { execution_state: 'queued' }, { execution_state: 'waiting_ask' }, { execution_state: 'running' }] as const) {
      act(() => root.render(createElement(SessionIndicator, { sessionKey: 'tab-dot', fallback, runningOnly: true })))
      expect(!!host.querySelector('.zn-session-dot')).toBe('execution_state' in fallback && fallback.execution_state === 'running')
    }
    act(() => root.render(createElement(SessionIndicator, { sessionKey: 'tab-dot', fallback: { completed_unread: true } })))
    expect(host.querySelector('[data-state=completed_unread]')).not.toBeNull()
  } finally { act(() => root.unmount()) }
})

it('tracks and reopens the actual collapsed chat even with multiple retained sessions', async () => {
  stubSessionTab()
  const { WorktreeSwitcher } = await import('../WorktreeSwitcher')
  const { hideSide, clearChatLayout, useChatLayout } = await import('./layout')
  const { summarize } = await import('./summary')
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    useChatLayout.setState({ sides: { older: 'dock', floating: 'overlay' }, visible: 'floating' })
    hideSide()
    await act(async () => root.render(createElement(WorktreeSwitcher)))
    const expand = Array.from(host.querySelectorAll('button')).find(b => b.textContent === '展开聊天')!
    expect(expand.querySelector('.zn-session-dot')).toBeNull()
    act(() => summarize('floating', { execution_state: 'running' }))
    expect(expand.firstElementChild?.matches('.zn-session-dot[data-state=running]')).toBe(true)
    act(() => summarize('floating', { execution_state: 'idle', completed_unread: true }))
    expect(expand.querySelector('.zn-session-dot')).toBeNull()
    act(() => expand.click())
    expect(useChatLayout.getState().visible).toBe('floating')
  } finally {
    act(() => root.unmount())
    clearChatLayout()
  }
})

it.each(['dock', 'overlay'] as const)('closes only the active %s chat side session and switches to the remaining one before closing the panel', async (mode) => {
  stubSessionTab()
  const { ChatSide } = await import('./ChatSide')
  const { clearChatLayout, useChatLayout } = await import('./layout')
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    useChatLayout.setState({ sides: { sideA: mode, sideB: 'dock' }, visible: 'sideA' })
    await act(async () => root.render(createElement(ChatSide)))
    await act(async () => { await vi.dynamicImportSettled() })
    const aside = host.querySelector(`[data-chat-side="${mode}"]`)
    expect(aside).not.toBeNull()
    const closeBtn = aside!.querySelector<HTMLButtonElement>('[data-chat-side-close]')
    expect(closeBtn).not.toBeNull()
    expect(closeBtn!.getAttribute('aria-label')).toBe('关闭当前会话')

    // First close removes sideA and switches visible session to remaining sideB.
    act(() => closeBtn!.click())
    const afterFirst = useChatLayout.getState()
    expect(afterFirst.visible).toBe('sideB')
    expect(afterFirst.collapsed).toBeUndefined()
    expect(Object.hasOwn(afterFirst.sides, 'sideA')).toBe(false)
    expect(afterFirst.sides.sideB).toBe('dock')

    await act(async () => { await vi.dynamicImportSettled() })
    const nextAside = host.querySelector('[data-chat-side="dock"]')
    expect(nextAside).not.toBeNull()
    const nextCloseBtn = nextAside!.querySelector<HTMLButtonElement>('[data-chat-side-close]')!

    // Second close removes the last remaining session and closes the side panel.
    act(() => nextCloseBtn.click())
    const afterSecond = useChatLayout.getState()
    expect(afterSecond.visible).toBeNull()
    expect(afterSecond.collapsed).toBeUndefined()
    expect(afterSecond.sides).toEqual({})
    expect(host.querySelector('[data-chat-side]')).toBeNull()
  } finally {
    act(() => root.unmount())
    host.remove()
    clearChatLayout()
  }
})

it('keeps the copy session ID button always visible in both main SessionTab and merged ChatSide headers', async () => {
  stubSessionTab()
  const { readFileSync } = await import('node:fs')
  const { resolve } = await import('node:path')
  const css = readFileSync(resolve(process.cwd(), 'src/components/sessions/sessions.css'), 'utf8')
  expect(css).not.toContain('.zn-chat-header-main:not(:hover):not(:focus-within) .zn-hover-copy-btn')

  const writeText = vi.fn(async () => {})
  const prevClipboard = navigator.clipboard
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })

  const { ChatSide } = await import('./ChatSide')
  const { clearChatLayout, useChatLayout } = await import('./layout')
  const { default: SessionTab } = await import('./SessionTab')
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    useChatLayout.setState({ sides: { sideCopy: 'dock' }, visible: 'sideCopy' })
    await act(async () => {
      root.render(
        createElement('div', null,
          createElement(SessionTab, { paneId: 'main', sessionKey: 'mainCopy' }),
          createElement(ChatSide),
        ),
      )
    })
    await act(async () => { await vi.dynamicImportSettled() })
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('[data-copy-session-id]')]
    expect(buttons).toHaveLength(2)
    for (const btn of buttons) {
      expect(btn.classList.contains('zn-hover-copy-btn')).toBe(false)
      expect(btn.classList.contains('zn-merged-wide')).toBe(false)
    }
    await act(async () => {
      buttons[0].click()
      await Promise.resolve()
    })
    expect(writeText).toHaveBeenCalledTimes(1)
  } finally {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: prevClipboard })
    act(() => root.unmount())
    host.remove()
    clearChatLayout()
  }
})

it('applies live camelCase metadata to the summary, tab badge and header', () =>
  withChat('generation', async (host, c) => {
    const { useSummaries } = await import('./summary')
    const { Generation } = await import('./SessionIndicator')
    const badge = document.createElement('div')
    const root = createRoot(badge)
    try {
      act(() => root.render(createElement(Generation, {sessionKey:c.key})))
      expect(badge.textContent).toBe('')
      act(() => c.receive({type:'session.meta_updated',sessionKey:c.key,seq:1,meta:{
        handoffGeneration:2, meetingIcon:'clipboard-check', meetingType:'review', handoff_generation:1,
      }}))
      expect(useSummaries.getState()[c.key]).toMatchObject({handoff_generation:2,meeting_icon:'clipboard-check',meeting_type:'review'})
      expect(host.querySelector('.zn-chat-header')?.textContent).toContain('第 2 代')
      expect(badge.textContent).toBe('G2')
    } finally { act(()=>root.unmount()) }
  }))

it('discards preview text on reset, null streams and plural committed messages', () =>
  withChat('stream-reset', async (host, c) => {
    const targetNodeId = 'sub:reset'
    act(()=>c.receive({type:'session.tree_delta',sessionKey:c.key,nodes:[{nodeId:targetNodeId,role:'dev',kind:'subagent',status:'running'}]}))
    act(()=>host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
    act(()=>host.querySelector<HTMLButtonElement>('[data-node-id] button[aria-expanded]')!.click())
    const frame = {type:'child.preview.delta',sessionKey:c.key,targetNodeId,clientId:sockets[0].frames[0].clientId,deltaKind:'stream'} as const
    const text = () => host.querySelector('[aria-label="上下文预览"]')!.textContent!
    for (const reset of [{reset:true, activeStream:null},{reset:true},{activeStream:null}]) {
      act(()=>c.receive({...frame,streamTail:'old tail'}))
      expect(text()).toContain('old tail')
      act(()=>c.receive({...frame,...reset}))
      expect(text()).not.toContain('old tail')
    }
    act(()=>c.receive({...frame,delta:'one copy'}))
    act(()=>c.receive({...frame,deltaKind:'message',messages:[{role:'assistant',content:'one copy'}]}))
    expect(text().match(/one copy/g)).toHaveLength(1)
  }))

it('preserves both Composer cursor offset and ReadonlyVimSurface position across Ctrl+k/ArrowUp/[[/[u and Ctrl+j/i/a/o/gi', () =>
  withChat('vim-roundtrip', async (host, c) => {
    const { EditorView } = await import('@codemirror/view')
    const { getCM } = await import('@replit/codemirror-vim')
    act(() => c.receive({
      type: 'message.committed',
      sessionKey: c.key,
      seq: 1,
      message: { id: '2', cycle: 2, role: 'assistant', content: 'first line\n\nlast line' },
    }))
    const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    const messages = host.querySelector<HTMLElement>('.session-messages')!
    const view = EditorView.findFromDOM(content)!
    // Place composer cursor in the middle of line 1 (offset 3 of 'abcdef').
    act(() => {
      view.dispatch({ changes: { from: 0, insert: 'abcdef' }, selection: { anchor: 3, head: 3 } })
      view.focus()
    })
    // First visit via Ctrl+k lands on last line ('l' of 'last line').
    pressChatKey('k', true)
    expect(document.activeElement).toBe(messages)
    // Move up to 'first line' and right to 'i' (index 1).
    pressChatKey('k'); pressChatKey('l'); pressChatKey('v')
    expect(window.getSelection()?.toString()).toBe('i')
    pressChatKey('Escape')
    // Jump back to Composer with i -> restores offset 3 (not 0 or end!).
    pressChatKey('i')
    expect(document.activeElement).toBe(content)
    expect(getCM(view)?.state.vim?.insertMode).toBe(true)
    expect(view.state.selection.main.head).toBe(3)
    // Exit insert mode (vim moves left 1 to offset 2), jump via [[ -> restores 'i' in reader!
    pressChatKey('Escape')
    expect(view.state.selection.main.head).toBe(2)
    pressChatKey('['); pressChatKey('[')
    expect(document.activeElement).toBe(messages)
    pressChatKey('v')
    expect(window.getSelection()?.toString()).toBe('i')
    // Jump back with gi -> restores Composer offset 2 in insert mode!
    pressChatKey('Escape'); pressChatKey('g'); pressChatKey('i')
    expect(document.activeElement).toBe(content)
    expect(getCM(view)?.state.vim?.insertMode).toBe(true)
    expect(view.state.selection.main.head).toBe(2)
  }))

it('shows subagent title (truncated with hover title) when idle while meeting seats keep status labels', () =>
  withChat('web:meeting:subagent-title', async (host, c) => {
    const longTitle = 'Investigate authentication refresh token timeout on mobile Safari'
    act(() => c.receive({
      type: 'session.hydrated',
      seq: 1,
      sessionKey: c.key,
      messages: [],
      tree: [
        { nodeId: 'seat:mgr', role: 'chair', kind: 'manager', status: 'idle', displayName: '主持' },
        { nodeId: 'seat:dev', role: 'dev', kind: 'member', status: 'done', displayName: '开发' },
        { nodeId: 'sub:idle', parentNodeId: 'seat:dev', role: 'explorer', kind: 'subagent', status: 'completed', childSaveId: 'save:idle', title: longTitle },
        { nodeId: 'sub:ephemeral-done', parentNodeId: 'seat:dev', role: 'explorer', kind: 'subagent', status: 'completed', ephemeral: true, title: '临时结束' },
        { nodeId: 'sub:run', parentNodeId: 'seat:dev', role: 'qa', kind: 'subagent', status: 'running', title: '运行测试' },
      ],
    }))
    act(() => host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
    expect(host.querySelector('[data-node-id="seat:mgr"] [data-status="idle"]')?.textContent).toBe('待命')
    expect(host.querySelector('[data-node-id="seat:dev"] [data-status="done"]')?.textContent).toBe('完成')
    const idleSub = host.querySelector<HTMLElement>('[data-node-id="sub:idle"] [data-status="completed"]')!
    expect(idleSub.textContent).toBe(longTitle)
    expect(idleSub.className).toContain('truncate')
    expect(idleSub.getAttribute('title')).toBe(longTitle)
    expect(host.querySelector('[data-node-id="sub:ephemeral-done"]')).toBeNull()
    expect(host.querySelector('[data-node-id="sub:run"] [data-status="running"]')?.textContent).toBe('思考中')
  }))

it('formats ACP quota remaining-time units like Neovim (D/H/M) from reset_at and keeps period fallback', async () => {
  const { formatQuotaCountdown, supervisorUsage } = await import('./SessionFooter')
  const now = 1_800_000_000
  expect(formatQuotaCountdown(now + 5 * 86400 + 30, now)).toBe('5D')
  expect(formatQuotaCountdown(now + 3 * 3600 + 120, now)).toBe('3H')
  expect(formatQuotaCountdown(now + 45 * 60 + 5, now)).toBe('45M')
  expect(formatQuotaCountdown(now - 10, now)).toBe('0M')
  expect(formatQuotaCountdown(null, now)).toBe('')
  const quota = {
    status: 'complete' as const,
    default_account_id: 'main',
    accounts: [{
      account_id: 'main',
      status: 'complete' as const,
      is_default: true,
      stale: false,
      groups: [],
      pools: {
        gemini: {
          '5h': { id: 'gemini-5h', window: '5h' as const, remaining_fraction: 0.82, reset_at: now + 3 * 3600 + 60 },
          weekly: { id: 'gemini-weekly', window: 'weekly' as const, remaining_fraction: 0.91, reset_at: now + 5 * 86400 + 60 },
        },
      },
    }],
  }
  const usage = supervisorUsage({ model: 'gemini-pro' }, quota)
  expect(usage?.windows).toEqual([
    { window: '5h', remainingPercent: undefined, remainingFraction: 0.82, resetAt: now + 3 * 3600 + 60 },
    { window: 'weekly', remainingPercent: undefined, remainingFraction: 0.91, resetAt: now + 5 * 86400 + 60 },
  ])
  await withChat('footer-countdown', async (host, c) => {
    const liveNow = Math.floor(Date.now() / 1000)
    act(() => c.receive({
      type: 'session.hydrated',
      sessionKey: c.key,
      seq: 1,
      messages: [],
      meta: {
        backend: { kind: 'acp', service: 'Agy', model: 'gemini-pro' },
        usage: {
          kind: 'acp_windows',
          windows: [
            { window: '5h', remainingPercent: 82, resetAt: liveNow + 3 * 3600 + 60 },
            { window: 'weekly', remainingPercent: 91, resetAt: liveNow + 5 * 86400 + 60 },
          ],
        },
      },
    }))
    expect(host.querySelector('.zn-chat-status')?.textContent).toContain('3H 82%·5D 91%')
    act(() => c.receive({
      type: 'session.meta_updated',
      sessionKey: c.key,
      seq: 2,
      meta: {
        usage: {
          kind: 'acp_windows',
          windows: [
            { window: '5h', remainingPercent: 82, resetAt: liveNow + 45 * 60 + 10 },
            { window: 'weekly', remainingPercent: 91 },
          ],
        },
      },
    }))
    expect(host.querySelector('.zn-chat-status')?.textContent).toContain('45M 82%·weekly 91%')
  })
})

it('renders ChildPreview header with full title, backend/model, immediate Markdown, and leaves dialog Escape alone', () =>
  withChat('child-header-md', async (host, c) => {
    const nodeId = 'sub:meta'
    const fullTitle = 'Audit full session tree rendering and Markdown pipeline latency'
    act(() => c.receive({
      type: 'session.tree_delta',
      sessionKey: c.key,
      nodes: [{ nodeId, role: 'explorer', kind: 'subagent', childSaveId: 'meta', status: 'running', handoffGeneration: 2 }],
    }))
    act(() => host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
    act(() => host.querySelector<HTMLButtonElement>('[data-node-id="sub:meta"] button[aria-expanded]')!.click())
    const preview = host.querySelector<HTMLElement>('[aria-label="上下文预览"]')!
    const frame = { sessionKey: c.key, targetNodeId: nodeId, clientId: sockets[0].frames[0].clientId }
    act(() => c.receive({
      ...frame,
      type: 'child.preview.hydrated',
      title: fullTitle,
      backend: { displayName: 'Antigravity', service: 'acp', model: 'gemini-3-pro' },
      messages: [{ role: 'assistant', content: '### Summary\n\n> Quoted\n\nInline `code` and **bold**' }],
    }))
    const header = preview.querySelector('header')!
    expect(header.textContent).toContain(fullTitle)
    expect(header.textContent).toContain('G2')
    expect(header.querySelector('[data-child-backend]')?.textContent).toBe('Antigravity · gemini-3-pro')
    expect(preview.querySelector('.zn-chat-markdown h3')?.textContent).toBe('Summary')
    expect(preview.querySelector('.zn-chat-markdown blockquote')?.textContent).toContain('Quoted')
    expect(preview.querySelector('.zn-chat-markdown code')?.textContent).toBe('code')
    // Escape originating inside a modal dialog (e.g. ProjectTerminal) must not close ChildPreview.
    const modal = document.body.appendChild(document.createElement('dialog'))
    modal.open = true
    const inner = modal.appendChild(document.createElement('div'))
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => { inner.dispatchEvent(esc) })
    expect(host.querySelector('[aria-label="上下文预览"]')).not.toBeNull()
    modal.remove()
  }))

it('hydrates ChildPreview title and backend/model from completed HTTP ChildTrace', () =>
  withChat('child-trace-backend', async (host, c) => {
    const fetch = vi.fn(async () => Response.json({
      title: 'Trace Title Full',
      backend: { service: 'Gateway', model: 'claude-sonnet' },
      handoff_generation: 3,
      messages: [{ role: 'assistant', content: '# Done\n\n- item' }],
    }))
    vi.stubGlobal('fetch', fetch)
    act(() => c.receive({
      type: 'session.tree_delta',
      sessionKey: c.key,
      nodes: [{ nodeId: 'sub:done', role: 'qa', kind: 'subagent', childSaveId: 'done:1', status: 'completed' }],
    }))
    act(() => host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('[data-node-id="sub:done"] button[aria-expanded]')!.click())
    const preview = host.querySelector<HTMLElement>('[aria-label="上下文预览"]')!
    expect(preview.querySelector('header')?.textContent).toContain('Trace Title Full')
    expect(preview.querySelector('header')?.textContent).toContain('G3')
    expect(preview.querySelector('[data-child-backend]')?.textContent).toBe('Gateway · claude-sonnet')
    expect(preview.querySelector('.zn-chat-markdown h1')?.textContent).toBe('Done')
  }))

it('renders ChildPreview role name from alias/displayName/catalog plus distinct full title and immediate streaming Markdown without tools', () =>
  withChat('child-role-and-stream', async (host, c) => {
    const { applyRoleIcons, resetSummaries } = await import('./summary')
    try {
      act(() => applyRoleIcons([{ role_id: 'frontend', display_name: '前端工程师' }]))
      act(() => c.receive({
        type: 'session.tree_delta',
        sessionKey: c.key,
        nodes: [
          { nodeId: 'sub:cat', role: 'frontend', kind: 'subagent', childSaveId: 'cat', status: 'running' },
          { nodeId: 'sub:alias', role: 'frontend', alias: '主程', displayName: '前端工程师', title: '主程', kind: 'subagent', childSaveId: 'alias', status: 'completed' },
        ],
      }))
      act(() => host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
      act(() => host.querySelector<HTMLButtonElement>('[data-node-id="sub:cat"] button[aria-expanded]')!.click())
      const preview = host.querySelector<HTMLElement>('[aria-label="上下文预览"]')!
      const frame = { sessionKey: c.key, targetNodeId: 'sub:cat', clientId: sockets[0].frames[0].clientId }
      act(() => c.receive({
        ...frame,
        type: 'child.preview.hydrated',
        title: '重构预览组件样式与标题栏',
        backend: { service: 'Antigravity', model: 'Gemini Pro' },
        messages: [],
        liveTools: [],
        activeStream: { text: '### 实时计划\n\n- 第一步 **核查**\n- 第二步 `修复`' },
      }))
      expect(preview.querySelector('[data-child-role]')?.textContent).toBe('前端工程师')
      expect(preview.querySelector('[data-child-title]')?.textContent).toBe('重构预览组件样式与标题栏')
      expect(preview.querySelector('[data-child-backend]')?.textContent).toBe('Antigravity · Gemini Pro')
      expect(preview.querySelector('.zn-chat-markdown h3')?.textContent).toBe('实时计划')
      expect(preview.querySelector('.zn-chat-markdown strong')?.textContent).toBe('核查')
      expect(preview.querySelector('.zn-chat-markdown code')?.textContent).toBe('修复')
      const fetch = vi.fn(async () => Response.json({
        title: '主程',
        messages: [{ role: 'assistant', content: '## 完成总结\n\n1. 已验证' }],
      }))
      vi.stubGlobal('fetch', fetch)
      await act(async () => host.querySelector<HTMLButtonElement>('[data-node-id="sub:alias"] button[aria-expanded]')!.click())
      const aliasPreview = host.querySelector<HTMLElement>('[aria-label="上下文预览"]')!
      expect(aliasPreview.querySelector('[data-child-role]')?.textContent).toBe('主程')
      expect(aliasPreview.querySelector('[data-child-title]')).toBeNull()
      expect(aliasPreview.querySelector('.zn-chat-markdown h2')?.textContent).toBe('完成总结')
    } finally {
      resetSummaries()
    }
  }))

it('preserves persisted contextPercent across channel tree_delta, session.hydrated, and SessionTree treeNodes', async () => {
  const { treeNodes } = await import('./SessionTree')
  const c = new SessionChannel('ctx-keep', '/api')
  c.receive({
    type: 'session.hydrated',
    sessionKey: 'ctx-keep',
    seq: 1,
    messages: [],
    group: { members: [{ nodeId: 'seat:mgr', role: 'group_manager', seatKind: 'manager', contextPercent: 55 }] },
    tree: [{ nodeId: 'sub:1', role: 'dev', kind: 'subagent', status: 'completed', contextPercent: 37 }],
  })
  c.receive({
    type: 'session.tree_delta',
    sessionKey: 'ctx-keep',
    nodes: [{ nodeId: 'sub:1', role: 'dev', kind: 'subagent', status: 'idle', contextPercent: null }],
  })
  expect(c.state.getState().tree[0].contextPercent).toBe(37)
  c.receive({
    type: 'session.hydrated',
    sessionKey: 'ctx-keep',
    seq: 2,
    messages: [],
    group: { members: [{ nodeId: 'seat:mgr', role: 'group_manager', seatKind: 'manager', contextPercent: null }] },
    tree: [{ nodeId: 'sub:1', role: 'dev', kind: 'subagent', status: 'completed' }],
  })
  expect(c.state.getState().seats[0].contextPercent).toBe(55)
  expect(c.state.getState().tree[0].contextPercent).toBe(37)
  const merged = treeNodes(
    [{ nodeId: 'seat:mgr', role: 'group_manager', seatKind: 'manager', contextPercent: 55 }],
    [{ nodeId: 'seat:mgr', role: 'group_manager', kind: 'manager', contextPercent: null }],
  )
  expect(merged[0].contextPercent).toBe(55)
})

it('renders Markdown in TraceDrawer, PublicSteps, and ChildCard stageTail immediately', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.open = true },
    close(this: HTMLDialogElement) { this.open = false },
  })
  const { ChildCards, TraceAction } = await import('./TurnActivity')
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const c = new SessionChannel('trace-md', '/api')
  const fetch = vi.fn(async () => Response.json({
    messages: [{ role: 'assistant', content: '### 结论\n\n- **要点**\n\n`done`' }],
    traces: [{ cycle: 1, save_id: 'sub:1', steps: [{ kind: 'assistant_intermediate', content: '> 阶段说明' }] }],
  }))
  vi.stubGlobal('fetch', fetch)
  try {
    act(() => root.render(createElement('div', null,
      createElement(TraceAction, { channel: c, message: { id: 'm1', cycle: 1, role: 'assistant', content: 'ok', hasTrace: true } }),
      createElement(ChildCards, {
        channel: c,
        items: [{
          id: 'child-1',
          role: 'qa',
          title: '核查',
          status: 'completed',
          childSaveId: 'sub:1',
          steps: [{ kind: 'assistant_intermediate', content: '**步骤摘要**' }],
          stageTail: '#### 尾部\n\n`tail`',
        }],
      }),
    )))
    const expandBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '展开过程')!
    act(() => expandBtn.click())
    expect(host.querySelector('.zn-chat-markdown strong')?.textContent).toBe('步骤摘要')
    expect(host.querySelector('.zn-chat-markdown h4')?.textContent).toBe('尾部')
    expect(host.querySelector('.zn-chat-markdown code')?.textContent).toBe('tail')
    const viewBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '查看过程')!
    await act(async () => viewBtn.click())
    const dialog = host.querySelector<HTMLDialogElement>('dialog.zn-trace-dialog')!
    expect(dialog.querySelector('.zn-chat-markdown h3')?.textContent).toBe('结论')
    expect(dialog.querySelector('.zn-chat-markdown strong')?.textContent).toBe('要点')
    expect(dialog.querySelector('.zn-chat-markdown code')?.textContent).toBe('done')
    expect(dialog.querySelector('.zn-chat-markdown blockquote')?.textContent).toContain('阶段说明')
  } finally {
    act(() => root.unmount())
    host.remove()
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  }
})

it('shows display names (never raw @group_manager/@group-manager) before execution status in SessionTab header', () =>
  withChat('header-role-labels', async (host, c) => {
    const { applyRoleIcons, resetSummaries } = await import('./summary')
    try {
      const chip = () => host.querySelector('[data-header-role]')?.textContent
      const statusPill = () => host.querySelector('.zn-chat-status-pill')
      const roleEl = host.querySelector('[data-header-role]')
      const worktreeEl = host.querySelector('[data-worktree-badge]')
      expect(roleEl?.nextElementSibling).toBe(worktreeEl)
      expect(worktreeEl?.nextElementSibling).toBe(statusPill())
      expect(chip()).toBe('默认角色')
      act(() => applyRoleIcons([
        { role_id: 'frontend', display_name: '前端工程师' },
        { role_id: 'group_manager', display_name: '群聊主持' },
      ]))
      act(() => c.state.setState({ info: { ...c.state.getState().info, roleId: 'frontend' } }))
      expect(chip()).toBe('前端工程师')
      act(() => c.state.setState({
        session: { ...c.state.getState().session!, session_mode: 'meeting', is_group: true, role: 'group-manager' },
        info: { ...c.state.getState().info, roleId: '@group_manager' },
        seats: [],
        tree: [],
      }))
      expect(chip()).toBe('群聊主持')
      act(() => c.state.setState({
        seats: [{ role: 'group_manager', seatKind: 'manager', alias: '评审主控', displayName: '群聊主持' }],
      }))
      expect(chip()).toBe('评审主控')
    } finally {
      resetSummaries()
    }
  }))

it('renders settled ChildPreview messages and inline tools from /preview?limit=8 with zero details dumps or trace button', () =>
  withChat('child-preview-settled', async (host, c) => {
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/preview?limit=8')) {
        return Response.json({
          title: 'Fix ChildPreview trace cards and compact header layout across viewports',
          backend: { displayName: 'Antigravity', model: 'gemini-3-pro' },
          context_percent: 42.6,
          status: 'completed',
          handoff_generation: 2,
          leaf_child_save_id: 'leaf:cards',
          messages: [
            { id: 'u1', role: 'user', cycle: 1, content: 'Inspect `ChildPreview.tsx`' },
            {
              id: 'a1',
              role: 'assistant',
              cycle: 1,
              content: '### Round 1\n\nFound **root cause**.',
              hasTrace: true,
              traceToolCount: 2,
              tools: [
                { callId: 'c1', name: 'read_file', summary: '读取 ChildPreview.tsx', status: 'done' },
                { callId: 'c2', name: 'run', summary: 'build failed', status: 'failed' },
              ],
            },
            { id: 'u2', role: 'user', cycle: 2, content: 'Apply fix' },
            { id: 'a2', role: 'assistant', cycle: 2, content: '### Round 2\n\nDeployed cleanly.' },
            { id: 'r1', role: 'assistant', cycle: 3, kind: 'reasoning', content: 'hidden reasoning msg' },
          ],
          tools: [{ callId: 'c3', name: 'run', summary: 'cancelled check', status: 'cancelled' }],
        })
      }
      return Response.json({ messages: [], steps: [] })
    })
    vi.stubGlobal('fetch', fetch)
    act(() => c.receive({
      type: 'session.tree_delta',
      sessionKey: c.key,
      nodes: [{ nodeId: 'sub:cards', role: 'frontend', displayName: '前端工程师', kind: 'subagent', childSaveId: 'done:cards', status: 'completed' }],
    }))
    act(() => host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('[data-node-id="sub:cards"] button[aria-expanded]')!.click())
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/children\/done%3Acards\/preview\?limit=8$/), expect.anything())
    expect(fetch.mock.calls.some(([u]) => String(u).includes('tail_turns'))).toBe(false)
    const preview = host.querySelector<HTMLElement>('[aria-label="上下文预览"]')!
    const header = preview.querySelector('header')!
    expect(header.children).toHaveLength(2)
    expect(header.querySelector('[data-child-role]')?.textContent).toBe('前端工程师')
    const titleEl = header.querySelector('[data-child-title]')!
    expect(titleEl.className).toContain('truncate')
    expect(titleEl.getAttribute('title')).toBe('Fix ChildPreview trace cards and compact header layout across viewports')
    expect(header.querySelector('[data-child-status]')?.textContent).toBe('完成')
    expect(header.querySelector('[data-child-backend]')?.textContent).toBe('Antigravity · gemini-3-pro')
    expect(header.querySelector('[data-child-context]')?.textContent).toBe('43%')
    expect(header.querySelector('[data-child-context] svg')).not.toBeNull()
    expect(header.textContent).toContain('G2')
    expect(preview.querySelectorAll('details')).toHaveLength(0)
    expect(preview.querySelector('[data-child-trace-btn]')).toBeNull()
    expect(preview.textContent).not.toContain('查看过程')
    expect(preview.querySelector('.zn-chat-markdown h3')?.textContent).toBe('Round 1')
    expect(preview.querySelector('.zn-chat-markdown strong')?.textContent).toBe('root cause')
    expect(preview.textContent).toContain('用户')
    expect(preview.textContent).toContain('助手')
    expect(preview.textContent).not.toContain('hidden reasoning')
    const toolItems = Array.from(preview.querySelectorAll<HTMLElement>('[data-preview-tool]'))
    expect(toolItems.map((el) => el.textContent)).toEqual([
      '⚡ 读取 ChildPreview.tsx',
      '❌ build failed',
      '⊘ cancelled check',
    ])
    const assistantSection = preview.querySelectorAll('section')[1]
    const reply = assistantSection.querySelector('.zn-chat-markdown')!
    expect(toolItems[0].compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(host.querySelector('dialog.zn-trace-dialog')).toBeNull()
  }))

it('renders all live ChildPreview tools flattened in order without icon duplication or raw details and omits empty header row 2', () =>
  withChat('child-live-strip', async (host, c) => {
    const nodeId = 'sub:live-tools'
    act(() => c.receive({
      type: 'session.tree_delta',
      sessionKey: c.key,
      nodes: [{ nodeId, role: 'explorer', kind: 'subagent', childSaveId: 'live-tools', status: 'running' }],
    }))
    act(() => host.querySelector<HTMLButtonElement>('.zn-chat-header-btn[aria-expanded]')!.click())
    act(() => host.querySelector<HTMLButtonElement>('[data-node-id="sub:live-tools"] button[aria-expanded]')!.click())
    const preview = host.querySelector<HTMLElement>('[aria-label="上下文预览"]')!
    expect(preview.querySelector('header')!.children).toHaveLength(1)
    const frame = { sessionKey: c.key, targetNodeId: nodeId, clientId: sockets[0].frames[0].clientId }
    act(() => c.receive({
      ...frame,
      type: 'child.preview.hydrated',
      contextPercent: 18,
      liveTools: [
        { callId: 't1', name: 'search', summary: '搜索文件', view: { summary: 'view fallback' }, status: 'running' },
        {
          callId: 'batch',
          name: 'multicall',
          summary: '⚡ batch',
          status: 'running',
          members: [
            { callId: 'm1', name: 'read', summary: '⚡ read ChildPreview.tsx L1-80', status: 'done' },
            { callId: 'm2', name: 'thinking', summary: 'hidden member', status: 'done' },
            { callId: 'm3', name: 'run', summary: '🔗 @ability:check', status: 'done' },
          ],
        },
        { callId: 't-async', name: 'run', summary: '📨 bg job', status: 'running' },
        { callId: 't-wait', name: 'wait', summary: '✅ wait done', status: 'done' },
      ],
      messages: [],
    }))
    expect(preview.querySelector('header')!.children).toHaveLength(2)
    expect(preview.querySelector('[data-child-context]')?.textContent).toBe('18%')
    expect(preview.querySelector('[data-child-context] svg')).not.toBeNull()
    act(() => c.receive({
      ...frame,
      type: 'child.preview.delta',
      deltaKind: 'tool',
      tool: { callId: 't1', name: 'search', summary: '搜索完成', status: 'done', detail: '3 matches' },
    }))
    act(() => c.receive({
      ...frame,
      type: 'child.preview.delta',
      deltaKind: 'tool',
      tool: { callId: 't2', name: 'reasoning', summary: 'hide me', status: 'done' },
    }))
    act(() => c.receive({
      ...frame,
      type: 'child.preview.delta',
      deltaKind: 'tool',
      tool: { callId: 't-err', name: 'run', summary: 'command failed', status: 'error' },
    }))
    expect(preview.querySelectorAll('details')).toHaveLength(0)
    expect(preview.querySelector('[data-child-trace-btn]')).toBeNull()
    const liveRows = Array.from(preview.querySelectorAll<HTMLElement>('[data-live-tool]'))
    expect(liveRows.map((el) => el.textContent)).toEqual([
      '⚡ 搜索完成',
      '⚡ read ChildPreview.tsx L1-80',
      '🔗 @ability:check',
      '📨 bg job',
      '✅ wait done',
      '❌ command failed',
    ])
    expect(preview.textContent).not.toContain('⚡ ⚡')
    expect(preview.textContent).not.toContain('view fallback')
    expect(preview.textContent).not.toContain('3 matches')
    expect(preview.textContent).not.toContain('hide me')
    expect(preview.textContent).not.toContain('hidden member')
  }))

it('portals chat composer @/#/ completion tooltips to document.body with fixed positioning so the dock never clips them', () =>
  withChat('completion-portal', async (host, channel) => {
    const css = readFileSync(new NodeURL('./sessions.css', import.meta.url), 'utf8')
    expect(css).toContain('.cm-tooltip.cm-tooltip-autocomplete.zn-chat-completions')
    expect(css).not.toContain('.zn-composer .cm-tooltip')
    const { EditorView } = await import('@codemirror/view')
    const { startCompletion } = await import('@codemirror/autocomplete')
    const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    const editor = EditorView.findFromDOM(content)!
    channel.state.setState({ network: 'online' })
    const rpc = vi.spyOn(channel, 'rpc').mockResolvedValue({
      trigger: '@',
      replaceFrom: 0,
      replaceTo: 1,
      items: [{ label: '@frontend-engineer', insertText: '@frontend-engineer ', detail: '前端工程师' }],
    })
    try {
      act(() => {
        editor.focus()
        editor.dispatch({ changes: { from: 0, insert: '@' }, selection: { anchor: 1 }, userEvent: 'input.type' })
        startCompletion(editor)
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 160))
      })
      expect(rpc).toHaveBeenCalled()
      const tooltip = document.body.querySelector<HTMLElement>('.cm-tooltip.cm-tooltip-autocomplete.zn-chat-completions')
      expect(tooltip).not.toBeNull()
      expect(tooltip!.closest('.zn-composer-dock')).toBeNull()
      expect(document.body.contains(tooltip!)).toBe(true)
    } finally {
      rpc.mockRestore()
      tooltipCleanup()
    }
    function tooltipCleanup() {
      document.querySelectorAll('.zn-chat-completions').forEach((el) => el.remove())
    }
  }))

it('persists per-session composer drafts across refresh, clears on empty/send and logout, and caps storage', () => {
  clearChatDrafts()
  try {
    const first = new SessionChannel('draft-refresh-a', '/api')
    const second = new SessionChannel('draft-refresh-b', '/api')
    first.draft = '未发送草稿 A'
    second.draft = '草稿 B'
    // Flushing (e.g. on pagehide/beforeunload or after debounce) writes to localStorage.
    flushChatDrafts()
    const raw = JSON.parse(localStorage.getItem(CHAT_DRAFTS_KEY)!) as Record<string, { text: string }>
    expect(Object.values(raw).map((entry) => entry.text).sort()).toEqual(['未发送草稿 A', '草稿 B'])

    // Recreating the channel simulates a full browser refresh.
    const reloadedA = new SessionChannel('draft-refresh-a', '/api')
    const reloadedB = new SessionChannel('draft-refresh-b', '/api')
    expect(reloadedA.draft).toBe('未发送草稿 A')
    expect(reloadedB.draft).toBe('草稿 B')

    // Clearing draft (e.g. after successful send) removes only that session's entry immediately.
    reloadedA.draft = ''
    expect(new SessionChannel('draft-refresh-a', '/api').draft).toBe('')
    expect(new SessionChannel('draft-refresh-b', '/api').draft).toBe('草稿 B')

    // Workspace logout clears all persisted drafts.
    window.dispatchEvent(new Event('zn:workspace-logout'))
    expect(localStorage.getItem(CHAT_DRAFTS_KEY)).toBeNull()
    expect(new SessionChannel('draft-refresh-b', '/api').draft).toBe('')

    // Capacity cap keeps only the most recent 100 entries.
    for (let i = 0; i < 120; i++) {
      const ch = new SessionChannel(`cap-${i}`, '/api')
      ch.draft = `msg-${i}`
    }
    flushChatDrafts()
    const capped = JSON.parse(localStorage.getItem(CHAT_DRAFTS_KEY)!) as Record<string, unknown>
    expect(Object.keys(capped).length).toBeLessThanOrEqual(100)
  } finally {
    clearChatDrafts()
  }
})

it('optimistically clears composer and renders user bubble immediately, deduplicates on commit, and rolls back on failure', () =>
  withChat('optimistic-send', async (host, channel) => {
    const { EditorView } = await import('@codemirror/view')
    const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    const editor = EditorView.findFromDOM(content)!

    // 1. Submit clears editor & draft immediately and shows optimistic user bubble before ACK/commit.
    act(() => editor.dispatch({ changes: { from: 0, insert: '乐观消息一' } }))
    act(() => { content.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    expect(editor.state.doc.toString()).toBe('')
    expect(channel.draft).toBe('')
    const optBubble = host.querySelector<HTMLElement>('.zn-chat-message[data-optimistic="sending"]')
    expect(optBubble).not.toBeNull()
    expect(optBubble!.textContent).toContain('乐观消息一')
    expect(optBubble!.querySelector('.zn-chat-actions')).toBeNull()

    // 2. A hydration frame with prior history while in flight must preserve the optimistic bubble.
    act(() => channel.receive({
      type: 'session.hydrated',
      sessionKey: channel.key,
      seq: 2,
      messages: [{ id: 'h1', cycle: 1, role: 'user', content: '旧消息' }],
      oldestCycle: 1,
    }))
    expect(channel.state.getState().messages.map((m) => m.content)).toEqual(['旧消息', '乐观消息一'])

    // 3. ACK + message.committed replaces optimistic placeholder without duplication.
    const firstReq = sockets[0].frames.at(-1)!
    await act(async () => channel.receive({ type: 'ack', reqId: firstReq.reqId, ok: true }))
    act(() => channel.receive({
      type: 'message.committed',
      sessionKey: channel.key,
      seq: 3,
      message: { id: 'u2', cycle: 2, role: 'user', content: '乐观消息一' },
    }))
    expect(channel.state.getState().messages.filter((m) => m.content === '乐观消息一')).toHaveLength(1)
    expect(host.querySelector('.zn-chat-message[data-optimistic]')).toBeNull()

    // Return to idle before testing a failed direct send.
    act(() => channel.receive({ type: 'activity.cleared', sessionKey: channel.key, seq: 4 }))

    // 4. Failure removes optimistic bubble and restores draft back into the mounted editor.
    act(() => editor.dispatch({ changes: { from: 0, insert: '会失败的消息' } }))
    act(() => { content.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    expect(editor.state.doc.toString()).toBe('')
    expect(host.querySelector('.zn-chat-message[data-optimistic="sending"]')?.textContent).toContain('会失败的消息')
    const failReq = sockets[0].frames.at(-1)!
    await act(async () => channel.receive({ type: 'error', reqId: failReq.reqId, error: 'send_failed' }))
    expect(host.querySelector('.zn-chat-message[data-optimistic]')).toBeNull()
    expect(channel.state.getState().messages.some((m) => m.content === '会失败的消息')).toBe(false)
    expect(channel.draft).toBe('会失败的消息')
    expect(editor.state.doc.toString()).toBe('会失败的消息')
  }))

it('routes queued sends to QueuedMessagesBar without polluting messages, aligns count/pending, collapses >3, and removes via chat.queue_remove', () =>
  withChat('queued-bar', async (host, channel) => {
    const scrollSpy = vi.spyOn(channel, 'scrollToBottom')
    act(() => channel.receive({
      type: 'session.hydrated',
      sessionKey: channel.key,
      seq: 1,
      executionState: 'running',
      messages: [{ id: 'u1', cycle: 1, role: 'user', content: '执行中' }],
      meta: { queue: { count: 1, items: [{ id: 'q1', text: '排队项一', created_at: 100 }] } },
    }))
    expect(host.querySelector('[data-footer-queue]')?.textContent).toBe('1')
    expect(host.querySelector('[data-queued-bar]')?.textContent).toContain('排队项一')
    expect(host.querySelectorAll('.zn-chat-message')).toHaveLength(1)

    // Queued submit must NOT insert into view.messages or scroll to bottom.
    let submitPromise!: Promise<boolean>
    act(() => { submitPromise = channel.submit('排队项二', [], 'queue') })
    expect(channel.state.getState().messages).toHaveLength(1)
    expect(scrollSpy).not.toHaveBeenCalled()
    expect(host.querySelector('[data-queued-bar]')?.textContent).toContain('排队项二')
    const sendFrame = sockets[0].frames.at(-1)! as { op: string; reqId?: string; messageId?: string; delivery?: string; text?: string }
    expect(sendFrame).toMatchObject({ op: 'chat.send', delivery: 'queue', text: '排队项二' })
    await act(async () => {
      channel.receive({
        type: 'ack',
        reqId: sendFrame.reqId,
        ok: true,
        result: {
          ok: true,
          queue: {
            count: 2,
            pending: 2,
            items: [
              { id: 'q1', text: '排队项一' },
              { id: String(sendFrame.messageId), text: '排队项二' },
            ],
          },
        },
      })
      await submitPromise
    })
    expect(channel.state.getState().info.queue).toMatchObject({ count: 2, pending: 2 })
    expect(host.querySelector('[data-footer-queue]')?.textContent).toBe('2')

    // Remove q1 sends chat.queue_remove and rolls back on failure.
    const removeBtn = host.querySelector<HTMLButtonElement>('[data-queued-item="q1"] .zn-queued-remove')!
    act(() => removeBtn.click())
    const failRemove = sockets[0].frames.at(-1)!
    expect(failRemove).toMatchObject({ op: 'chat.queue_remove', id: 'q1' })
    expect(host.querySelector('[data-queued-item="q1"]')).toBeNull()
    await act(async () => channel.receive({ type: 'error', reqId: failRemove.reqId, error: 'remove_failed' }))
    expect(host.querySelector('[data-queued-item="q1"]')).not.toBeNull()

    // >3 queued items default to collapsed summary bar and toggle open.
    act(() => channel.receive({
      type: 'session.meta_updated',
      sessionKey: channel.key,
      seq: 2,
      meta: {
        queue: {
          count: 4,
          items: [
            { id: 'q1', text: '排队 1' },
            { id: 'q2', text: '排队 2' },
            { id: 'q3', text: '排队 3' },
            { id: 'q4', text: '排队 4' },
          ],
        },
      },
    }))
    const summary = host.querySelector<HTMLButtonElement>('.zn-queued-summary')!
    expect(summary.getAttribute('aria-expanded')).toBe('false')
    expect(summary.textContent).toContain('4 条消息排队中')
    expect(host.querySelectorAll('.zn-queued-row')).toHaveLength(0)
    act(() => summary.click())
    expect(host.querySelectorAll('.zn-queued-row')).toHaveLength(4)
  }))

it('extracts active @/#/ completion tokens, fuzzy-matches/highlights results, triggers on rapid @arc, and discards out-of-order replies', async () => {
  const { extractCompletionToken, fuzzyMatchIndices, filterCompletionItems } = await import('./Composer')
  expect(extractCompletionToken('@arc', 4)).toEqual({ trigger: '@', start: 0, text: '@arc', query: 'arc' })
  expect(extractCompletionToken('请让@arc 审查', 6)).toEqual({ trigger: '@', start: 2, text: '@arc', query: 'arc' })
  expect(extractCompletionToken('#pip', 4)).toEqual({ trigger: '#', start: 0, text: '#pip', query: 'pip' })
  expect(extractCompletionToken('#ability[web-fetch', 18)).toEqual({
    trigger: '#',
    start: 0,
    text: '#ability[web-fetch',
    query: 'ability[web-fetch',
  })
  expect(extractCompletionToken('user@example.com', 16)).toBeNull()
  expect(extractCompletionToken('https://example.com/a#sec', 25)).toBeNull()
  expect(extractCompletionToken('foo/bar', 7)).toBeNull()

  expect(fuzzyMatchIndices('arc', 'architect')).toEqual([0, 1, 2])
  expect(fuzzyMatchIndices('eng', 'frontend-engineer')).toEqual([9, 10, 11])
  const filtered = filterCompletionItems(
    [
      { label: '@backend-engineer', insertText: '@backend-engineer ', detail: '后端工程师', executionMode: 'insert' },
      { label: '@architect', insertText: '@architect ', detail: '架构师', executionMode: 'insert' },
    ],
    { trigger: '@', query: 'arc' },
    true,
  )
  expect(filtered.map((f) => f.item.label)).toEqual(['@architect'])
  expect(filtered[0].matched).toEqual([1, 4])
  expect(filtered[0].matched.length % 2).toBe(0)

  const subseq = filterCompletionItems(
    [{ label: '@frontend-engineer', insertText: '@frontend-engineer ', detail: '前端工程师', executionMode: 'insert' }],
    { trigger: '@', query: 'fe' },
    true,
  )
  expect(subseq[0].matched).toEqual([1, 2, 6, 7])
  expect(subseq[0].matched.length % 2).toBe(0)
  const { indicesToRanges } = await import('./Composer')
  expect(indicesToRanges([0, 8], 1)).toEqual([1, 2, 9, 10])
  expect(indicesToRanges([])).toEqual([])

  await withChat('completion-rapid', async (host, channel) => {
    const { EditorView } = await import('@codemirror/view')
    const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    const editor = EditorView.findFromDOM(content)!
    let resolveSlow!: (v: unknown) => void
    let call = 0
    const rpc = vi.spyOn(channel, 'rpc').mockImplementation((cmd) => {
      call++
      if (cmd.op === 'completion.query' && call === 1) {
        return new Promise((resolve) => { resolveSlow = resolve })
      }
      return Promise.resolve({
        trigger: '@',
        replaceFrom: 0,
        replaceTo: 4,
        truncated: false,
        items: [{ label: '@architect', insertText: '@architect ', detail: '架构师', executionMode: 'insert' }],
      })
    })
    try {
      act(() => {
        editor.focus()
        // First dispatch '@' (no userEvent input.type, simulating IME/rapid input); RPC #1 stays pending.
        editor.dispatch({ changes: { from: 0, insert: '@' }, selection: { anchor: 1 } })
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 220))
      })
      expect(rpc).toHaveBeenCalledTimes(1)
      // Now continue typing 'arc' before RPC #1 settles; RPC #2 resolves immediately.
      act(() => {
        editor.dispatch({ changes: { from: 1, insert: 'arc' }, selection: { anchor: 4 } })
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 220))
      })
      expect(rpc).toHaveBeenCalledTimes(2)
      // Resolving stale RPC #1 later must not overwrite the '@architect' result from RPC #2.
      act(() => {
        resolveSlow?.({
          trigger: '@',
          replaceFrom: 0,
          replaceTo: 1,
          items: [{ label: '@stale-role', insertText: '@stale-role ', detail: '旧结果', executionMode: 'insert' }],
        })
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60))
      })
      const tooltip = document.body.querySelector<HTMLElement>('.cm-tooltip.cm-tooltip-autocomplete.zn-chat-completions')
      expect(tooltip?.textContent).toContain('@architect')
      expect(tooltip?.textContent).not.toContain('@stale-role')
      const highlighted = Array.from(
        tooltip!.querySelectorAll('.cm-completionMatchedText'),
        (el) => el.textContent,
      )
      expect(highlighted).toEqual(['arc'])
    } finally {
      rpc.mockRestore()
      document.querySelectorAll('.zn-chat-completions').forEach((el) => el.remove())
    }
  })
})

it('re-queries backend when # completion crosses role:/meeting:/pipeline: lazy expansion boundaries', async () => {
  const { crossesHashExpansionBoundary } = await import('./Composer')
  expect(crossesHashExpansionBoundary('', 'meeting:')).toBe(true)
  expect(crossesHashExpansionBoundary('meeting', 'meeting:')).toBe(true)
  expect(crossesHashExpansionBoundary('', 'role:')).toBe(true)
  expect(crossesHashExpansionBoundary('role', 'role:')).toBe(true)
  expect(crossesHashExpansionBoundary('', 'pipeline:')).toBe(true)
  expect(crossesHashExpansionBoundary('pipeline', 'pipeline:')).toBe(true)
  expect(crossesHashExpansionBoundary('Meeting', 'Meeting:')).toBe(true)
  expect(crossesHashExpansionBoundary('ability', 'ability[')).toBe(true)
  expect(crossesHashExpansionBoundary('meeting:default', 'meeting:default[')).toBe(true)
  expect(crossesHashExpansionBoundary('', 'mee')).toBe(false)
  expect(crossesHashExpansionBoundary('meeting:', 'meeting:default')).toBe(false)
  expect(crossesHashExpansionBoundary('ability[foo', 'ability[foo:bar')).toBe(false)

  const summaryItems = [
    { label: '#meeting:<type>[/meeting.yaml]', insertText: '#meeting:', detail: '会议摘要', executionMode: 'insert' },
    { label: '#role:<id>[/role.yaml]', insertText: '#role:', detail: '角色摘要', executionMode: 'insert' },
    { label: '#pipeline:<blueprint>', insertText: '#pipeline:', detail: '流水线摘要', executionMode: 'insert' },
  ]
  const expandedByPrefix: Record<string, { label: string; insertText: string; detail: string; executionMode: 'insert' }[]> = {
    '#meeting:': [
      { label: '#meeting:default[/references/guide.md]', insertText: '#meeting:default[/references/guide.md]', detail: '默认会议参考', executionMode: 'insert' },
    ],
    '#role:': [
      { label: '#role:explorer[/role.yaml]', insertText: '#role:explorer[/role.yaml]', detail: '探索者', executionMode: 'insert' },
    ],
    '#pipeline:': [
      { label: '#pipeline:active-demo', insertText: '#pipeline:active-demo', detail: '活跃流水线', executionMode: 'insert' },
    ],
  }

  for (const ns of ['meeting:', 'role:', 'pipeline:']) {
    await withChat(`completion-lazy-${ns.slice(0, -1)}`, async (host, channel) => {
      const { EditorView } = await import('@codemirror/view')
      const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
      const editor = EditorView.findFromDOM(content)!
      const queries: string[] = []
      const rpc = vi.spyOn(channel, 'rpc').mockImplementation((cmd) => {
        if (cmd.op !== 'completion.query') return Promise.resolve({})
        const prefix = cmd.line.slice(0, cmd.col)
        queries.push(prefix)
        const key = Object.keys(expandedByPrefix).find((k) => prefix.startsWith(k))
        return Promise.resolve({
          trigger: '#',
          replaceFrom: 0,
          replaceTo: cmd.col,
          truncated: false,
          items: key ? expandedByPrefix[key] : summaryItems,
        })
      })
      try {
        act(() => {
          editor.focus()
          editor.dispatch({ changes: { from: 0, insert: '#' }, selection: { anchor: 1 }, userEvent: 'input.type' })
        })
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 180))
        })
        expect(queries).toEqual(['#'])

        // Typing "<ns>" (crossing the ':' boundary) must re-query backend even though '#' returned truncated: false.
        act(() => {
          editor.dispatch({ changes: { from: 1, insert: ns }, selection: { anchor: 1 + ns.length }, userEvent: 'input.type' })
        })
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 180))
        })
        expect(queries).toEqual(['#', `#${ns}`])
        const tooltip = document.body.querySelector<HTMLElement>('.cm-tooltip.cm-tooltip-autocomplete.zn-chat-completions')
        expect(tooltip?.textContent).toContain(expandedByPrefix[`#${ns}`][0].label)

        // Further narrowing inside the same namespace stays local without issuing another RPC.
        act(() => {
          editor.dispatch({
            changes: { from: 1 + ns.length, insert: 'e' },
            selection: { anchor: 2 + ns.length },
            userEvent: 'input.type',
          })
        })
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 180))
        })
        expect(queries).toEqual(['#', `#${ns}`])
      } finally {
        rpc.mockRestore()
        document.querySelectorAll('.zn-chat-completions').forEach((el) => el.remove())
      }
    })
  }
})

it('enhances chat tables with wrapper, colgroup heuristics, copy, and wide modal wrap toggle', () =>
  withChat('chat-table-c', async (host, channel) => {
    const md = [
      '| 状态 | 说明 |',
      '| --- | --- |',
      '| 通过 | 这是一段非常长的说明文字用来验证长列会自动分配宽列并在单元格内部自然换行而不会把短列挤压成竖排 |',
    ].join('\n')
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const root = document.createElement('div')
    document.body.appendChild(root)
    const r = createRoot(root)
    try {
      act(() => r.render(createElement(RichText, { text: md, channel })))
      const wrap = root.querySelector<HTMLElement>('.zn-chat-table-wrap')
      const scroll = root.querySelector<HTMLElement>('.zn-chat-table-wrap > .zn-chat-table-scroll')
      const table = scroll?.querySelector('table')
      expect(wrap).not.toBeNull()
      expect(table?.querySelectorAll(':scope > colgroup > col')).toHaveLength(2)
      expect(table?.querySelector('th:first-child')?.getAttribute('data-col')).toBe('short')
      expect(table?.querySelector('th:last-child')?.getAttribute('data-col')).toBe('long')

      const copyBtn = wrap!.querySelector<HTMLButtonElement>('[data-chat-table-action="copy"]')!
      act(() => copyBtn.click())
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('| 状态 | 说明 |'))
      expect(copyBtn.textContent).toBe('已复制')

      const expandBtn = wrap!.querySelector<HTMLButtonElement>('[data-chat-table-action="expand"]')!
      act(() => expandBtn.click())
      const modalScroll = document.body.querySelector<HTMLElement>('.zn-chat-table-modal-scroll')
      expect(modalScroll?.getAttribute('data-wrap')).toBe('true')
      const wrapToggle = document.body.querySelector<HTMLButtonElement>('[aria-pressed="true"]')!
      act(() => wrapToggle.click())
      expect(modalScroll?.getAttribute('data-wrap')).toBe('false')
    } finally {
      act(() => r.unmount())
      root.remove()
    }
  }))

it('enhances chat code blocks with header, language label, copy feedback, diagram pending support, and CodeViewerModal', () =>
  withChat('chat-code-blocks', async (_host, channel) => {
    const { useChatDisplayPrefs } = await import('./chat-display-prefs')
    const { setLocale } = await import('@shared/i18n')
    const prevWrap = useChatDisplayPrefs.getState().codeWrap
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const win = window as unknown as { zen?: Window['zen'] }
    const prevZen = win.zen
    const root = document.createElement('div')
    document.body.appendChild(root)
    const r = createRoot(root)
    try {
      setLocale('zh-CN')
      useChatDisplayPrefs.setState({ codeWrap: true })
      const md = [
        '```typescript',
        '/* line 1',
        'line 2 */',
        'const greet = "hi"',
        '```',
        '',
        '```',
        '```',
        '',
        '```mermaid',
        'graph LR',
        '  A --> B',
        '```',
      ].join('\n')

      act(() => r.render(createElement(RichText, { text: md, channel, streaming: true })))
      const wraps = root.querySelectorAll<HTMLElement>('.zn-chat-code-wrap')
      expect(wraps).toHaveLength(3)

      // First block: language header + copy + expand
      const firstHeader = wraps[0]!.querySelector<HTMLElement>(':scope > .zn-chat-code-header')
      expect(firstHeader?.querySelector('.zn-chat-code-lang')?.textContent).toBe('typescript')
      const copyBtn = wraps[0]!.querySelector<HTMLButtonElement>('[data-chat-code-action="copy"]')!
      const expandBtn = wraps[0]!.querySelector<HTMLButtonElement>('[data-chat-code-action="expand"]')!
      expect(copyBtn.disabled).toBe(false)
      expect(expandBtn.disabled).toBe(false)

      // Copy succeeds with feedback and restores after 1500ms
      vi.useFakeTimers()
      act(() => copyBtn.click())
      expect(writeText).toHaveBeenCalledWith('/* line 1\nline 2 */\nconst greet = "hi"\n')
      expect(copyBtn.textContent).toBe('已复制')
      expect(copyBtn.dataset.copyState).toBe('copied')
      act(() => vi.advanceTimersByTime(1500))
      expect(copyBtn.textContent).toBe('复制代码')
      expect(copyBtn.dataset.copyState).toBeUndefined()

      // Empty code block disables copy & expand
      const emptyCopy = wraps[1]!.querySelector<HTMLButtonElement>('[data-chat-code-action="copy"]')!
      const emptyExpand = wraps[1]!.querySelector<HTMLButtonElement>('[data-chat-code-action="expand"]')!
      expect(emptyCopy.disabled).toBe(true)
      expect(emptyExpand.disabled).toBe(true)

      // Streaming deferred diagram retains language label and copy action
      expect(wraps[2]!.querySelector('.zn-chat-code-lang')?.textContent).toBe('mermaid')
      expect(wraps[2]!.querySelector('pre.zn-chat-diagram-pending')).not.toBeNull()

      // Expand opens CodeViewerModal inheriting codeWrap=true
      act(() => expandBtn.click())
      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!
      expect(dialog.textContent).toContain('代码宽窗预览')
      expect(dialog.textContent).toContain('typescript · 3 行')
      const viewer = dialog.querySelector<HTMLElement>('.zn-code-viewer')!
      expect(viewer.getAttribute('data-wrap')).toBe('true')
      expect(viewer.getAttribute('data-line-numbers')).toBe('false')

      // Toggle wrap off
      const wrapBtn = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent === '不折行',
      )!
      act(() => wrapBtn.click())
      expect(viewer.getAttribute('data-wrap')).toBe('false')

      // Toggle line numbers on: multiline comment stays balanced & textContent omits line numbers
      const lnBtn = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent === '行号',
      )!
      act(() => lnBtn.click())
      expect(viewer.getAttribute('data-line-numbers')).toBe('true')
      const lines = viewer.querySelectorAll<HTMLElement>('.zn-code-viewer-line')
      expect(lines).toHaveLength(3)
      expect(lines[0]?.getAttribute('data-line')).toBe('1')
      expect(lines[1]?.getAttribute('data-line')).toBe('2')
      expect(lines[2]?.getAttribute('data-line')).toBe('3')
      expect(lines[0]?.textContent).toBe('/* line 1')
      expect(lines[1]?.textContent).toBe('line 2 */')
      expect(lines[0]?.querySelector('span.hljs-comment')?.textContent).toBe('/* line 1')
      expect(lines[1]?.querySelector('span.hljs-comment')?.textContent).toBe('line 2 */')
      expect(viewer.querySelector('code')?.textContent).toBe('/* line 1line 2 */const greet = "hi"')

      // Copy inside modal reports failure cleanly when clipboard bridge is unavailable
      delete win.zen
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
      const modalCopy = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent === '复制代码',
      )!
      act(() => modalCopy.click())
      expect(modalCopy.textContent).toBe('复制失败')
      expect(modalCopy.dataset.copyState).toBe('failed')

      // Inline copy failure feedback also displays properly
      act(() => copyBtn.click())
      expect(copyBtn.textContent).toBe('复制失败')
      expect(copyBtn.dataset.copyState).toBe('failed')
    } finally {
      vi.useRealTimers()
      useChatDisplayPrefs.setState({ codeWrap: prevWrap })
      win.zen = prevZen
      act(() => r.unmount())
      root.remove()
    }
  }))

it('fills and expands composer on Ctrl/Meta+click and mobile long-press without direct sending', () =>
  withChat('suggestion-fill', async (host, channel) => {
    const { EditorView } = await import('@codemirror/view')
    const content = host.querySelector<HTMLElement>('.zn-composer .cm-content')!
    const editor = EditorView.findFromDOM(content)!
    const submitSpy = vi.spyOn(channel, 'submit')

    act(() => channel.receive({
      type: 'session.hydrated',
      sessionKey: channel.key,
      seq: 1,
      executionState: 'idle',
      messages: [
        {
          id: 'a1',
          cycle: 1,
          role: 'assistant',
          content: '请选择：\n\n```maxa-suggestions\n继续修复 | 继续处理下一项任务\n```',
        },
      ],
    }))
    const btn = host.querySelector<HTMLButtonElement>('.zn-suggestion-btn')!
    expect(host.querySelector('[role="tooltip"]')?.textContent).toContain('Ctrl/⌘+点击或长按填入输入框')

    // Collapse composer first to verify auto-expand on fill.
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="收起输入框"]')!.click())
    const dockContainer = host.querySelector<HTMLElement>('.zn-composer-dock [id]')!
    expect(dockContainer.hidden).toBe(true)

    // Ctrl+click fills empty draft and expands composer without sending.
    act(() => {
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }))
    })
    expect(submitSpy).not.toHaveBeenCalled()
    expect(dockContainer.hidden).toBe(false)
    expect(editor.state.doc.toString()).toBe('继续处理下一项任务')

    // Meta+click appends on a new line when draft is non-empty.
    act(() => {
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }))
    })
    expect(submitSpy).not.toHaveBeenCalled()
    expect(editor.state.doc.toString()).toBe('继续处理下一项任务\n继续处理下一项任务')

    // Moving finger >10px cancels long-press.
    act(() => {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: '' } })
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, isPrimary: true, clientX: 10, clientY: 10 }))
      btn.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, isPrimary: true, clientX: 30, clientY: 10 }))
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 480))
    })
    expect(editor.state.doc.toString()).toBe('')

    // Long-press (~450ms) fills composer and suppresses trailing click direct-send.
    act(() => {
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 2, isPrimary: true, clientX: 10, clientY: 10 }))
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 480))
    })
    expect(editor.state.doc.toString()).toBe('继续处理下一项任务')
    act(() => {
      btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2, isPrimary: true, clientX: 10, clientY: 10 }))
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    expect(submitSpy).not.toHaveBeenCalled()
  }))

it('shows taskTitle temporarily for running meeting members and restores role name when idle', async () => {
  const { SessionTree } = await import('./SessionTree')
  const channel = new SessionChannel('meeting-task-title', '/api')
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const render = async (seat: { status: string; taskTitle?: string | null; title?: string }) => {
    act(() => {
      channel.state.setState({
        network: 'online',
        tree: [
          {
            nodeId: 'seat:frontend',
            memberId: 'frontend-1',
            kind: 'member',
            role: 'frontend-engineer',
            displayName: '前端工程师',
            status: seat.status,
            ...(seat.taskTitle !== undefined ? { taskTitle: seat.taskTitle } : {}),
            ...(seat.title !== undefined ? { title: seat.title } : {}),
          },
        ],
      })
    })
    await act(async () => {
      root.render(
        createElement(SessionTree, {
          channel,
          seats: [],
          insert: () => {},
          drawer: false,
          writable: true,
          meeting: true,
        }),
      )
    })
  }
  try {
    // Running with taskTitle: primary label swaps to task, subtitle shows role + status, tooltip shows both.
    await render({ status: 'running_tool', taskTitle: '修复 Hunk 按钮右对齐' })
    const row1 = host.querySelector<HTMLElement>('[data-node-id="seat:frontend"]')!
    expect(row1.textContent).toContain('修复 Hunk 按钮右对齐')
    expect(row1.textContent).toContain('前端工程师 · 调用工具')
    expect(row1.querySelector('span[title="前端工程师：修复 Hunk 按钮右对齐"]')).not.toBeNull()

    // Running without taskTitle: keeps role name and status.
    await render({ status: 'thinking', taskTitle: null })
    const row2 = host.querySelector<HTMLElement>('[data-node-id="seat:frontend"]')!
    expect(row2.textContent).toContain('前端工程师')
    expect(row2.textContent).toContain('思考中')
    expect(row2.textContent).not.toContain('修复 Hunk 按钮右对齐')

    // Idle (even if taskTitle lingers): restores role name and idle status.
    await render({ status: 'idle', taskTitle: '修复 Hunk 按钮右对齐' })
    const row3 = host.querySelector<HTMLElement>('[data-node-id="seat:frontend"]')!
    expect(row3.textContent).toContain('前端工程师')
    expect(row3.textContent).toContain('待命')
    expect(row3.textContent).not.toContain('修复 Hunk 按钮右对齐')
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

it('opens portal HoverCard on footer focus, opens meeting roster on meetingContext click, and expands queued bar on queue click', () =>
  withChat('web:meeting:footer-clicks', async (host, c) => {
    act(() => c.receive({
      type: 'session.hydrated',
      sessionKey: c.key,
      seq: 1,
      messages: [],
      meta: {
        session_mode: 'meeting',
        is_group: true,
        backend: { kind: 'acp', service: 'Antigravity', model: 'gemini-3-pro' },
        context: { used: 84000, limit: 200000, percent: 42 },
        meetingContext: { usedBytes: 85000, limitBytes: 120000, percent: 71, source: 'manager_context_window', thresholdPercent: 80 },
        queue: {
          count: 4,
          pending: 4,
          items: [
            { id: 'q1', text: 'item 1' },
            { id: 'q2', text: 'item 2' },
            { id: 'q3', text: 'item 3' },
            { id: 'q4', text: 'item 4' },
          ],
        },
      },
    }))
    const mtgBtn = host.querySelector<HTMLButtonElement>('button[data-meeting-context]')!
    expect(mtgBtn).not.toBeNull()
    expect(mtgBtn.querySelector('[data-tone="warn"]')?.textContent).toBe('71%')

    // Hover opens HoverCard in document.body with explicit zIndex=200 & opaque background.
    await act(async () => {
      mtgBtn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      await new Promise((r) => setTimeout(r, 220))
    })
    const card = document.body.querySelector<HTMLElement>('[data-hover-card]')
    expect(card).not.toBeNull()
    expect(card!.parentElement).toBe(document.body)
    expect(card!.style.zIndex).toBe('200')
    expect(card!.style.backgroundColor).toBe('rgb(var(--z-bg))')
    expect(card!.textContent).toContain('点击展开会议成员')

    // Click opens the meeting roster sidebar.
    expect(host.querySelector('aside[aria-label="会议成员"]')).toBeNull()
    act(() => mtgBtn.click())
    expect(host.querySelector('aside[aria-label="会议成员"]')).not.toBeNull()

    // Clicking queue count expands collapsed >3-item QueuedMessagesBar.
    const queueBtn = host.querySelector<HTMLButtonElement>('button[data-footer-queue]')!
    expect(queueBtn.textContent).toBe('4')
    const bar = host.querySelector<HTMLElement>('[data-queued-bar]')!
    expect(bar.querySelectorAll('[data-queued-item]')).toHaveLength(0)
    await act(async () => {
      queueBtn.click()
      await new Promise((r) => setTimeout(r, 20))
    })
    expect(bar.querySelectorAll('[data-queued-item]')).toHaveLength(4)
  }))

it('merges ChatSide and SessionTab into one header with switcher, more menu, floating grip, mode toggle, collapse, moveMain and close', async () => {
  stubSessionTab()
  const { ChatSide } = await import('./ChatSide')
  const { clearChatLayout, useChatLayout } = await import('./layout')
  const { useSessionTitles, useSummaries } = await import('./summary')
  const prevPane = useStore.getState()
  const prevInnerW = window.innerWidth
  const openNoteSpy = vi.spyOn(useStore.getState(), 'openNoteInPane').mockImplementation(async (paneId, tab) => {
    useStore.setState({ paneLayout: { ...makeLeaf(), id: paneId, tabs: [tab], activeTab: tab } })
  })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
    useSessionTitles.setState({ sideA: '合并单栏会话', sideB: '备选会话' })
    useSummaries.setState({
      sideA: { execution_state: 'idle', checkout_branch: 'master' },
      sideB: { execution_state: 'running', checkout_branch: 'feat/x' },
    })
    // Docked mode with 2 sessions
    useChatLayout.setState({ sides: { sideA: 'dock', sideB: 'dock' }, visible: 'sideA' })
    await act(async () => {
      root.render(createElement(ChatSide))
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    const aside = host.querySelector<HTMLElement>('[data-chat-side="dock"]')!
    expect(aside).not.toBeNull()
    expect(aside.querySelectorAll('header')).toHaveLength(1)
    expect(aside.querySelector('header[data-merged="true"]')).not.toBeNull()
    expect(aside.querySelector('select')).toBeNull()
    expect(aside.querySelector('[data-side-grip]')).toBeNull()

    // Switcher popover lists both sessions and switches active session
    const switcher = aside.querySelector<HTMLButtonElement>('[data-side-switcher]')!
    expect(switcher).not.toBeNull()
    act(() => switcher.click())
    const optionB = document.body.querySelector<HTMLButtonElement>('[data-side-session-option="sideB"]')!
    expect(optionB).not.toBeNull()
    act(() => optionB.click())
    expect(useChatLayout.getState().visible).toBe('sideB')

    await act(async () => {
      await vi.dynamicImportSettled()
    })
    const activeAside = host.querySelector<HTMLElement>('[data-chat-side="dock"]')!
    // More menu opens with width/appearance controls and metadata rows; HoverCard closes on pointerdown and stays suppressed while open
    const moreBtn = activeAside.querySelector<HTMLButtonElement>('[data-side-more]')!
    expect(moreBtn).not.toBeNull()
    await act(async () => {
      moreBtn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      await new Promise((r) => setTimeout(r, 220))
    })
    expect(document.body.querySelector('[data-hover-card]')).not.toBeNull()
    act(() => {
      moreBtn.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(document.body.querySelector('[data-hover-card]')).toBeNull()
    act(() => moreBtn.click())
    expect(document.body.querySelector('[data-hover-card]')).toBeNull()
    const moreMenu = document.body.querySelector<HTMLElement>('[data-anchored-popover]')!
    expect(moreMenu).not.toBeNull()
    expect(moreMenu.textContent).toContain('宽度档位')
    expect(moreMenu.textContent).toContain('状态')
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })

    // Toggle dock -> floating overlay (shows grip-vertical drag handle)
    const modeToggle = activeAside.querySelector<HTMLButtonElement>('[data-side-mode-toggle]')!
    await act(async () => {
      modeToggle.click()
    })
    expect(useChatLayout.getState().sides.sideB).toBe('overlay')
    const floatAside = host.querySelector<HTMLElement>('[data-chat-side="overlay"][data-chat-floating="true"]')!
    expect(floatAside).not.toBeNull()
    expect(floatAside.querySelectorAll('header')).toHaveLength(1)
    expect(floatAside.querySelector('[data-side-grip]')).not.toBeNull()
    expect(floatAside.querySelector('[data-side-grip] svg')?.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(floatAside.querySelector('[data-side-grip] svg')?.getAttribute('stroke-width')).toBe('1.75')

    // Default/reset right offset accounts for pinned right ActivityBar, and resets to 16px when hidden, left, or zenMode.
    const { useActivityBarPrefs } = await import('../../lib/activity-bar-prefs')
    expect(floatAside.style.right).toBe('16px')
    act(() => {
      useActivityBarPrefs.setState({ position: 'right', hidden: false, size: 'medium', style: 'icon-text' })
      useChatLayout.setState({ overlayPos: { x: 100, y: 40 } })
    })
    expect(floatAside.style.left).toBe('100px')
    act(() => {
      floatAside.querySelector<HTMLButtonElement>('[data-side-grip]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(floatAside.style.right).toBe('88px')
    act(() => useActivityBarPrefs.setState({ hidden: true }))
    expect(floatAside.style.right).toBe('16px')
    act(() => {
      useActivityBarPrefs.setState({ hidden: false })
      useStore.setState({ zenMode: true })
    })
    expect(floatAside.style.right).toBe('16px')
    act(() => {
      useStore.setState({ zenMode: false })
      useActivityBarPrefs.setState({ position: 'left', hidden: false, size: 'medium', style: 'icon-text' })
    })
    expect(floatAside.style.right).toBe('16px')

    // Collapse preserves collapsed state
    const collapseBtn = floatAside.querySelector<HTMLButtonElement>('[data-side-collapse]')!
    act(() => collapseBtn.click())
    expect(useChatLayout.getState()).toMatchObject({ visible: null, collapsed: 'sideB' })

    // Reopen and move back to main editor
    act(() => useChatLayout.setState({ visible: 'sideB', collapsed: undefined }))
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    const reopened = host.querySelector<HTMLElement>('[data-chat-side="overlay"]')!
    await act(async () => {
      reopened.querySelector<HTMLButtonElement>('[data-side-move-main]')!.click()
    })
    expect(openNoteSpy).toHaveBeenCalledOnce()
    expect(Object.hasOwn(useChatLayout.getState().sides, 'sideB')).toBe(false)

    // Single remaining session hides switcher chevron; close removes it
    act(() => useChatLayout.setState({ visible: 'sideA' }))
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    const singleAside = host.querySelector<HTMLElement>('[data-chat-side="dock"]')!
    expect(singleAside.querySelector('[data-side-switcher]')).toBeNull()
    act(() => singleAside.querySelector<HTMLButtonElement>('[data-chat-side-close]')!.click())
    expect(useChatLayout.getState().visible).toBeNull()
    expect(useChatLayout.getState().sides).toEqual({})
  } finally {
    openNoteSpy.mockRestore()
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevInnerW })
    act(() => root.unmount())
    host.remove()
    clearChatLayout()
    useStore.setState(prevPane, true)
  }
})

it('renders WorktreeBadge with unified 24x24 stroke-width=1.75 Glyph git-branch', async () => {
  const { WorktreeBadge } = await import('./SessionIndicator')
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    act(() => {
      root.render(
        createElement(WorktreeBadge, {
          badge: {
            label: 'master',
            title: 'master',
            path: '/repo',
            isPrimary: true,
            isDifferentFromActive: false,
            removed: false,
          },
        }),
      )
    })
    const svg = host.querySelector('svg')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg.getAttribute('stroke-width')).toBe('1.75')
  } finally {
    act(() => root.unmount())
  }
})

it('renders SessionsPanel rows in en-US using locale-neutral sessionGroup keys and localized origin filter', async () => {
  stubSessionTab()
  const { setLocale } = await import('@shared/i18n')
  const { SessionsPanel } = await import('./SessionsPanel')
  const feed = await import('../supervisor/feed')
  const prevSpy = vi.spyOn(feed, 'useSupervisor').mockReturnValue({
    global: false,
    base: '/api/maxa/supervisor/v1',
    overview: { fleet: [] } as unknown as ReturnType<typeof feed.useSupervisor>['overview'],
  })
  const prevFetch = globalThis.fetch
  vi.stubGlobal('fetch', vi.fn(async () =>
    Response.json({
      items: [
        { session_key: 'web:chat:en1', title: 'Alpha Running', execution_state: 'running', archived: false },
        { session_key: 'web:chat:en2', title: 'Beta Idle', execution_state: 'idle', archived: false },
      ],
      has_more: false,
      total_count: 2,
    }),
  ))
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    setLocale('en-US')
    await act(async () => {
      root.render(createElement(SessionsPanel))
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20))
    })
    expect(host.textContent).toContain('Alpha Running')
    expect(host.textContent).toContain('Beta Idle')
    const originSel = host.querySelector<HTMLSelectElement>('select[aria-label="Origin filter"]')
    expect(originSel).not.toBeNull()
    expect(originSel?.textContent).toContain('Pipeline')
    expect(originSel?.textContent).toContain('Derived')
  } finally {
    setLocale('zh-CN')
    prevSpy.mockRestore()
    globalThis.fetch = prevFetch
    act(() => root.unmount())
    host.remove()
  }
})

it('updates SessionFooter backend, manager, and shared meeting icons dynamically from role and meeting metadata', async () => {
  const { SessionFooter } = await import('./SessionFooter')
  const { applyRoleIcons, useMeetingIcons, useRoleCatalog, useRoleIcons, useManagerRoles, useSummaries } = await import('./summary')
  const prevCatalog = useRoleCatalog.getState()
  const prevRoleIcons = useRoleIcons.getState()
  const prevManagerRoles = useManagerRoles.getState()
  const prevMeetingIcons = useMeetingIcons.getState()
  const prevSummaries = useSummaries.getState()

  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const baseInfo = {
    backend: { kind: 'acp' as const, service: 'Agy', model: 'Gemini Neon' },
    context: { used: 20, limit: 100, percent: 20 },
  }
  try {
    act(() => {
      applyRoleIcons([
        { role_id: 'architect', icon: 'shield-check' },
        { role_id: 'frontend-engineer', icon: 'palette' },
        { role_id: 'group-manager', icon: 'gavel' },
      ])
      useMeetingIcons.setState(
        new Map([
          ['default', 'globe'],
          ['review', 'calendar-clock'],
        ]),
        true,
      )
    })

    // Single chat: architect -> frontend-engineer -> unknown role fallback
    await act(async () => {
      root.render(createElement(SessionFooter, { info: baseInfo, meeting: false, role: 'architect', report: () => {} }))
    })
    expect(host.querySelector('[data-footer-backend] [data-role-icon]')?.getAttribute('data-role-icon')).toBe('shield-check')

    await act(async () => {
      root.render(createElement(SessionFooter, { info: baseInfo, meeting: false, role: 'frontend-engineer', report: () => {} }))
    })
    expect(host.querySelector('[data-footer-backend] [data-role-icon]')?.getAttribute('data-role-icon')).toBe('palette')

    await act(async () => {
      root.render(createElement(SessionFooter, { info: baseInfo, meeting: false, role: 'unknown-role', report: () => {} }))
    })
    expect(host.querySelector('[data-footer-backend] [data-role-icon]')?.getAttribute('data-role-icon')).toBe('bot')

    // Meeting: manager icon matches backend icon and updates with manager role; shared context icon tracks meeting_type
    const meetingInfo = {
      ...baseInfo,
      meetingContext: { usedBytes: 25, limitBytes: 100, percent: 25 },
    }
    await act(async () => {
      root.render(
        createElement(SessionFooter, {
          info: meetingInfo,
          meeting: true,
          role: 'group-manager',
          meetingType: 'default',
          report: () => {},
        }),
      )
    })
    expect(host.querySelector('[data-footer-backend] [data-role-icon]')?.getAttribute('data-role-icon')).toBe('gavel')
    expect(host.querySelector('[data-footer-manager-ctx] [data-role-icon]')?.getAttribute('data-role-icon')).toBe('gavel')
    expect(host.querySelector('[data-footer-meeting-ctx] [data-meeting-icon]')?.getAttribute('data-meeting-icon')).toBe('globe')

    // Switching meeting type and manager role updates all three icons immediately
    await act(async () => {
      root.render(
        createElement(SessionFooter, {
          info: meetingInfo,
          meeting: true,
          role: 'architect',
          meetingType: 'review',
          report: () => {},
        }),
      )
    })
    expect(host.querySelector('[data-footer-backend] [data-role-icon]')?.getAttribute('data-role-icon')).toBe('shield-check')
    expect(host.querySelector('[data-footer-manager-ctx] [data-role-icon]')?.getAttribute('data-role-icon')).toBe('shield-check')
    expect(host.querySelector('[data-footer-meeting-ctx] [data-meeting-icon]')?.getAttribute('data-meeting-icon')).toBe('calendar-clock')

    // Unmapped manager role falls back to gavel in meeting mode
    await act(async () => {
      root.render(
        createElement(SessionFooter, {
          info: meetingInfo,
          meeting: true,
          role: 'custom-unmapped-host',
          meetingType: 'unknown-type',
          report: () => {},
        }),
      )
    })
    expect(host.querySelector('[data-footer-backend] [data-role-icon]')?.getAttribute('data-role-icon')).toBe('gavel')
    expect(host.querySelector('[data-footer-meeting-ctx] [data-meeting-icon]')?.getAttribute('data-meeting-icon')).toBe('users')
  } finally {
    act(() => {
      useRoleCatalog.setState(prevCatalog, true)
      useRoleIcons.setState(prevRoleIcons, true)
      useManagerRoles.setState(prevManagerRoles, true)
      useMeetingIcons.setState(prevMeetingIcons, true)
      useSummaries.setState(prevSummaries, true)
      root.unmount()
    })
    host.remove()
  }
})
