// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SupervisorOverview, SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import type { WebSession } from '@zennotes/bridge-contract/web-chat'
import { chatTabPath } from '@shared/web-chat'
import { makeLeaf } from '../../lib/pane-layout'
import { useStore } from '../../store'
import * as feed from '../supervisor/feed'
import { SessionChannel, canAnswerAsk, canSend } from './channel'
import { handleCrossCheckoutDerived, resetCrossCheckoutRedirects } from './cross-checkout'
import { useChatLayout } from './layout'
import { resetSummaries, summarize, useSummaries } from './summary'
import { tabMetadata } from './tab-titles'
import { ChatSide } from './ChatSide'
import { MeetingForm } from '../Meetings'
import { PlaneContext } from '../supervisor/controls'
import { notifyDesktop, useNotificationPrefs, getNotificationPrefs } from './desktop'
import { SessionsPanel } from './SessionsPanel'
import SessionTab from './SessionTab'
import { MaxaHomeDashboard } from '../home/MaxaHomeDashboard'
import { webWorkspace } from '../../lib/web-workspace'

vi.mock('../../lib/web-workspace', () => ({
  navigateWorkspace: vi.fn(async () => {}),
  webWorkspace: {
    mode: 'multi-project',
    scope: 'project',
    projectId: 'alpha' as string | null,
    deploymentBase: '/zen',
    workspaceBase: '/zen/p/alpha',
    apiBase: '/zen/p/alpha/api',
    hostApiBase: '/zen/api',
    globalURL: '/zen/',
  },
}))

const mainCheckout = {
  path: '/alpha',
  label: 'alpha',
  is_primary: true,
  available: true,
  error: null,
  branch: 'master',
  ahead: 0,
  behind: 0,
  dirty: false,
  responsibility: '',
  host_state: 'ready' as const,
  occupancy: null,
}

const subCheckout = {
  ...mainCheckout,
  path: '/alpha-wt',
  label: 'alpha-wt',
  is_primary: false,
  branch: 'feat/wt',
}

function makeProject(checkouts = [mainCheckout, subCheckout], unavailableCount = 0): SupervisorProject {
  return {
    project_id: 'alpha',
    name: 'Alpha',
    project_root: '/alpha',
    zennotes_slug: 'alpha',
    registry_revision: 1,
    automation_tier: 'supervised',
    enabled: true,
    available: true,
    availability_error: null,
    worktree_scope: 'repository',
    checkouts,
    approved_checkouts: checkouts.map((c) => ({ path: c.path, available: c.available, error: null })),
    open_mandates: 0,
    active_mandates: 0,
    unavailable_checkout_session_count: unavailableCount,
  }
}

function makeSession(overrides: Partial<WebSession> = {}): WebSession {
  return {
    session_key: 'web:chat:s1',
    title: '测试会话',
    project_id: 'alpha',
    checkout: '/alpha',
    checkout_branch: 'master',
    checkout_available: true,
    checkout_label: 'master',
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
  Object.assign(webWorkspace, {
    mode: 'multi-project',
    scope: 'project',
    projectId: 'alpha',
    workspaceBase: '/zen/p/alpha',
    apiBase: '/zen/p/alpha/api',
    hostApiBase: '/zen/api',
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  resetSummaries()
  resetCrossCheckoutRedirects()
  useChatLayout.setState({ sides: {}, visible: null, dockWidth: 420, rosterWidth: 220, sideFocused: false, roster: {} })
  useNotificationPrefs.setState({ ...getNotificationPrefs(), desktopEnabled: true, notifyDone: true })
})

afterEach(() => {
  host.remove()
  resetSummaries()
  resetCrossCheckoutRedirects()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('skips ticket and websocket when checkout_available is false or read_only_reason is checkout_unavailable', async () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({
      session: makeSession({
        checkout: '/alpha-removed',
        checkout_available: false,
        checkout_label: 'feat/old',
        action_permissions: {
          can_send: false,
          can_cancel: false,
          can_answer_ask: false,
          read_only_reason: 'checkout_unavailable',
          external_reply_target: null,
        },
      }),
      messages: [{ id: 'm1', cycle: 1, role: 'assistant', content: '历史内容' }],
    }),
  )
  const wsMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('WebSocket', wsMock)

  const ch = new SessionChannel('web:chat:removed', '/api')
  await ch.connect()

  expect(fetchMock).toHaveBeenCalledOnce()
  expect(String(fetchMock.mock.calls[0][0])).not.toContain('/ticket')
  expect(wsMock).not.toHaveBeenCalled()
  expect(ch.state.getState().network).toBe('disconnected')
  expect(ch.state.getState().messages).toHaveLength(1)
  expect(canSend(ch.state.getState())).toBe(false)
  expect(canAnswerAsk(ch.state.getState())).toBe(false)
  ch.dispose()
})

it('suppresses completed_unread and desktop notify when notify_user is false', () => {
  const ch = new SessionChannel('web:meeting:m1', '/api')
  ch.state.setState({ session: makeSession({ session_key: 'web:meeting:m1', session_mode: 'meeting' }) })
  summarize('web:meeting:m1', { execution_state: 'running' }, false)

  ch.receive({
    sessionKey: 'web:meeting:m1',
    seq: 2,
    type: 'activity.cleared',
    notify_user: false,
  })
  expect(useSummaries.getState()['web:meeting:m1']?.execution_state).toBe('idle')
  expect(useSummaries.getState()['web:meeting:m1']?.completed_unread).toBe(false)

  // Meeting completion without explicit notify_user=true stays fail-closed.
  summarize('web:meeting:m1', { execution_state: 'running' }, false)
  summarize('web:meeting:m1', { execution_state: 'idle' }, false)
  expect(useSummaries.getState()['web:meeting:m1']?.completed_unread).toBe(false)

  // Explicit notify_user=true (manager yield_to_user / conclude_meeting) marks unread.
  summarize('web:meeting:m1', { execution_state: 'running' }, false)
  summarize('web:meeting:m1', { execution_state: 'idle', notify_user: true }, false)
  expect(useSummaries.getState()['web:meeting:m1']?.completed_unread).toBe(true)

  // Non-meeting keyed group session also stays fail-closed.
  summarize('custom:group:1', { execution_state: 'running', is_group: true }, false)
  summarize('custom:group:1', { execution_state: 'idle' }, false)
  expect(useSummaries.getState()['custom:group:1']?.completed_unread).toBe(false)
  summarize('custom:group:1', { completed_unread: true }, false)
  expect(useSummaries.getState()['custom:group:1']?.completed_unread).toBe(false)

  // Single-role chat completion with notify_user omitted still marks unread.
  summarize('web:chat:c1', { execution_state: 'running', session_mode: 'chat' }, false)
  summarize('web:chat:c1', { execution_state: 'idle' }, false)
  expect(useSummaries.getState()['web:chat:c1']?.completed_unread).toBe(true)

  // Single-role chat with explicit notify_user=false (reconciliation / handoff) stays silent.
  summarize('web:chat:c2', { execution_state: 'running', session_mode: 'chat' }, false)
  summarize('web:chat:c2', { execution_state: 'idle', notify_user: false }, false)
  expect(useSummaries.getState()['web:chat:c2']?.completed_unread).toBe(false)

  const noticeSpy = vi.fn(() => ({ close: vi.fn() }))
  vi.stubGlobal('Notification', Object.assign(noticeSpy, { permission: 'granted' }))
  notifyDesktop({
    type: 'turn_done',
    request_id: 'td-muted',
    session_key: 'web:meeting:m1',
    notify_user: false,
  })
  expect(noticeSpy).not.toHaveBeenCalled()
  ch.dispose()
})

it('hides fork-to-primary button for removed-checkout meeting sessions in SessionTab', async () => {
  const project = makeProject([mainCheckout, subCheckout])
  vi.spyOn(feed, 'useSupervisor').mockReturnValue({
    global: false,
    base: '/zen/p/alpha/api/maxa/supervisor/v1',
    overview: { fleet: [project] } as SupervisorOverview,
  })
  const removedMeeting = makeSession({
    session_key: 'web:meeting:dead-m',
    session_mode: 'meeting',
    is_group: true,
    checkout: '/alpha-dead',
    checkout_branch: null,
    checkout_label: 'feat/pipeline',
    checkout_available: false,
    is_primary_checkout: false,
    action_permissions: {
      can_send: false,
      can_cancel: false,
      can_answer_ask: false,
      read_only_reason: 'checkout_unavailable',
      external_reply_target: null,
    },
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({ session: removedMeeting, messages: [] }),
    ),
  )
  useStore.setState({
    paneLayout: makeLeaf([chatTabPath(removedMeeting.session_key)], chatTabPath(removedMeeting.session_key)),
  })
  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(createElement(SessionTab, { sessionKey: removedMeeting.session_key, paneId: 'main' }))
    })
    expect(host.querySelector('.zn-composer')).toBeNull()
    expect(host.textContent).toContain('原工作树已移除或不可用，当前会议已转为只读历史')
    expect(host.textContent).not.toContain('分叉到主工作树继续')
  } finally {
    act(() => root.unmount())
    useStore.setState({ paneLayout: makeLeaf() })
  }
})

it('switches tab smoothly on session.cross_checkout_derived and deduplicates repeats', () => {
  const sourceKey = 'web:chat:src'
  const targetKey = 'web:chat:dst'
  const pane = makeLeaf([chatTabPath(sourceKey)], chatTabPath(sourceKey))
  useStore.setState({ paneLayout: pane, activePaneId: pane.id, projectDirectoryOpen: false })
  const openSpy = vi.spyOn(useStore.getState(), 'openNoteInPane').mockResolvedValue(undefined)
  const refreshSpy = vi.fn()
  const event = {
    type: 'session.cross_checkout_derived' as const,
    project_id: 'alpha',
    source_session_key: sourceKey,
    target_session_key: targetKey,
    source_checkout: '/alpha-wt',
    target_checkout: '/alpha',
    auto_started: true,
    worktree_busy: false,
    title: '主树续接',
  }
  expect(handleCrossCheckoutDerived(event, refreshSpy)).toBe(true)
  expect(openSpy).toHaveBeenCalledWith(pane.id, chatTabPath(targetKey))
  expect(refreshSpy).toHaveBeenCalledOnce()
  expect(handleCrossCheckoutDerived(event, refreshSpy)).toBe(false)
  expect(openSpy).toHaveBeenCalledOnce()
})

it('renders worktree badge in SessionTab and forks removed checkout session to primary worktree', async () => {
  const project = makeProject([mainCheckout, subCheckout])
  vi.spyOn(feed, 'useSupervisor').mockReturnValue({
    global: false,
    base: '/zen/p/alpha/api/maxa/supervisor/v1',
    overview: { fleet: [project] } as SupervisorOverview,
  })
  const removedSession = makeSession({
    session_key: 'web:chat:dead',
    checkout: '/alpha-dead',
    checkout_branch: null,
    checkout_label: 'feat/pipeline',
    checkout_available: false,
    is_primary_checkout: false,
    action_permissions: {
      can_send: false,
      can_cancel: false,
      can_answer_ask: false,
      read_only_reason: 'checkout_unavailable',
      external_reply_target: null,
    },
  })
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/fork') && init?.method === 'POST') {
      return Response.json(makeSession({ session_key: 'web:chat:forked', checkout: '/alpha' }))
    }
    return Response.json({ session: removedSession, messages: [] })
  })
  vi.stubGlobal('fetch', fetchMock)
  useStore.setState({
    paneLayout: makeLeaf([chatTabPath(removedSession.session_key)], chatTabPath(removedSession.session_key)),
  })
  const openSpy = vi.spyOn(useStore.getState(), 'openNoteInPane').mockResolvedValue(undefined)

  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(createElement(SessionTab, { sessionKey: removedSession.session_key, paneId: 'main' }))
    })
    const badge = host.querySelector('[data-worktree-badge]')
    expect(badge?.textContent).toContain('feat/pipeline · 已移除')
    expect(badge?.getAttribute('data-removed')).toBe('true')
    expect(host.querySelector('.zn-composer')).toBeNull()
    expect(host.textContent).toContain('原工作树已移除或不可用')
    const forkBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('分叉到主工作树继续'),
    )!
    expect(forkBtn).toBeTruthy()
    await act(async () => {
      forkBtn.click()
    })
    const forkCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/fork'))
    expect(forkCall).toBeTruthy()
    expect(JSON.parse(String(forkCall![1]?.body))).toEqual({ target_checkout: '/alpha' })
    expect(openSpy).toHaveBeenCalledWith(expect.any(String), chatTabPath('web:chat:forked'))
  } finally {
    act(() => root.unmount())
    useStore.setState({ paneLayout: makeLeaf() })
  }
})

it('shows worktree label in ChatSide switcher popover when project has multiple or removed checkouts', async () => {
  const project = makeProject([mainCheckout, subCheckout])
  vi.spyOn(feed, 'useSupervisor').mockReturnValue({
    global: false,
    base: '/zen/p/alpha/api/maxa/supervisor/v1',
    overview: { fleet: [project] } as SupervisorOverview,
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        session: makeSession({
          session_key: 'web:chat:side',
          title: '侧栏会话',
          checkout: '/alpha-wt',
          checkout_branch: 'feat/wt',
          is_primary_checkout: false,
        }),
        messages: [],
      }),
    ),
  )
  const parsed = tabMetadata({
    items: [
      {
        session_key: 'web:chat:side',
        title: '侧栏会话',
        project_id: 'alpha',
        checkout: '/alpha-wt',
        checkout_branch: 'feat/wt',
        checkout_available: true,
        is_primary_checkout: false,
      },
      {
        session_key: 'web:chat:other',
        title: '另一会话',
        project_id: 'alpha',
        checkout: '/alpha',
        checkout_branch: 'main',
        checkout_available: true,
        is_primary_checkout: true,
      },
    ],
  })
  useSummaries.setState(parsed.summaries)
  useChatLayout.setState({
    sides: { 'web:chat:side': 'dock', 'web:chat:other': 'dock' },
    visible: 'web:chat:side',
  })

  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(createElement(ChatSide))
    })
    expect(host.querySelector('select')).toBeNull()
    const switcher = host.querySelector<HTMLButtonElement>('[data-side-switcher]')
    expect(switcher).not.toBeNull()
    act(() => switcher!.click())
    const option = document.body.querySelector<HTMLElement>('[data-side-session-option="web:chat:side"]')
    expect(option).not.toBeNull()
    expect(option?.textContent).toContain('侧栏会话')
    expect(option?.querySelector('[data-worktree-badge]')?.textContent).toBe('feat/wt')
  } finally {
    act(() => root.unmount())
  }
})

it('shows unavailable worktree filter in SessionsPanel and does not filter out removed rows', async () => {
  const project = makeProject([mainCheckout, subCheckout], 1)
  vi.spyOn(feed, 'useSupervisor').mockReturnValue({
    global: false,
    base: '/zen/p/alpha/api/maxa/supervisor/v1',
    overview: { fleet: [project] } as SupervisorOverview,
  })
  const removed = makeSession({
    session_key: 'web:chat:old',
    title: '旧分支会话',
    checkout: '/alpha-old',
    checkout_branch: null,
    checkout_label: 'feat/removed',
    checkout_available: false,
    is_primary_checkout: false,
  })
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ items: [removed], has_more: false, total_count: 1 }),
  )
  vi.stubGlobal('fetch', fetchMock)

  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(createElement(SessionsPanel))
    })
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="会话工作树"]')!
    const unavailableOpt = Array.from(select.options).find((o) => o.value === '__unavailable__')
    expect(unavailableOpt?.textContent).toBe('其他（已移除工作树 · 1）')
    await act(async () => {
      select.value = '__unavailable__'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('checkout=__unavailable__'))).toBe(true)
    expect(host.textContent).toContain('旧分支会话')
    expect(host.querySelector('[data-worktree-badge][data-removed="true"]')?.textContent).toContain(
      'feat/removed · 已移除',
    )
  } finally {
    act(() => root.unmount())
  }
})

it('keeps MeetingForm initial checkout when initial is a shallow copy with matching project_id', async () => {
  const project = makeProject([mainCheckout, subCheckout])
  const shallowCopy = { ...project }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        items: [
          {
            type: 'default',
            display_name: '默认协作会话',
            description: '',
            manager_role: 'group-manager',
            require_human_verdict: false,
            verdicts: [],
            seats: [],
          },
        ],
      }),
    ),
  )
  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(
        createElement(
          PlaneContext.Provider,
          {
            value: {
              base: '/zen/p/alpha/api/maxa/supervisor/v1',
              project,
              data: { fleet: [project], needs_you: [], active_mandates: [], triggers: [], decision_audit: [] } as unknown as SupervisorOverview,
              id: '',
              filter: '',
              revision: 1,
              busy: false,
              error: '',
              run: vi.fn(),
              go: vi.fn(),
              switchTo: vi.fn(),
            },
          },
          createElement(MeetingForm, { initial: shallowCopy, checkout: '/alpha-wt', close: vi.fn() }),
        ),
      )
    })
    const treeSelect = host.querySelector<HTMLSelectElement>('select[aria-label="目标 Worktree"]')
    expect(treeSelect?.value).toBe('/alpha-wt')
  } finally {
    act(() => root.unmount())
  }
})

it('keeps daily report marked read in MaxaHomeDashboard even if a stale summary GET finishes later', async () => {
  Object.assign(webWorkspace, {
    mode: 'multi-project',
    scope: 'global',
    projectId: null,
    workspaceBase: '/zen',
    apiBase: '/zen/api',
    hostApiBase: '/zen/api',
  })
  const makeSummaryBody = (read: boolean) => ({
    scope: 'global',
    report: {
      date: '2026-12-27',
      is_today: false,
      note_path: 'reports/daily/2026-12-27.md',
      title: '昨日汇报',
      tldr: '摘要',
      sections: ['进展'],
      dedup_key: 'cron_report:global:daily:2026-12-27',
      read,
    },
    pending_memory_proposals: 0,
    fleet_summary: { active_projects: 0, enabled_projects: 0 },
  })
  const baseOverview = {
    registry_revision: 1,
    needs_you: [],
    needs_you_count: 0,
    global_needs_you_count: 0,
    other_pending_count: 0,
    unread_notifications: [],
    unread_notifications_count: 0,
    active_mandates: [],
    fleet: [],
    triggers: [],
    decision_audit: [],
  } as unknown as SupervisorOverview
  let summaryCalls = 0
  let resolveStale!: (res: Response) => void
  const posted: Array<{ url: string; body: unknown }> = []
  const supSpy = vi.spyOn(feed, 'useSupervisor').mockReturnValue({
    global: true,
    base: '/zen/api/maxa/supervisor/v1',
    overview: baseOverview,
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url.endsWith('/notifications/read')) {
        posted.push({ url, body: JSON.parse(String(init.body)) })
        return Response.json({ updated_count: 1, notification_ids: ['n1'], unread_count: 0 })
      }
      if (url.includes('/home/summary')) {
        summaryCalls += 1
        if (summaryCalls === 2) {
          return new Promise<Response>((r) => {
            resolveStale = r
          })
        }
        return Response.json(makeSummaryBody(false))
      }
      return Response.json({ items: [] })
    }),
  )
  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(createElement(MaxaHomeDashboard, { sidebarOpen: true, onShowSidebar: vi.fn() }))
    })
    const markBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '标为已读')!
    expect(markBtn).toBeTruthy()
    expect(host.querySelector('[aria-label="未读汇报"]')).toBeTruthy()
    // Kick off a second summary GET that stays in flight while the user marks read.
    supSpy.mockReturnValue({
      global: true,
      base: '/zen/api/maxa/supervisor/v1',
      overview: { ...baseOverview, registry_revision: 2 },
    })
    await act(async () => {
      root.render(createElement(MaxaHomeDashboard, { sidebarOpen: true, onShowSidebar: vi.fn() }))
    })
    await act(async () => {
      markBtn.click()
    })
    expect(posted).toHaveLength(1)
    expect(posted[0].body).toMatchObject({
      note_path: 'reports/daily/2026-12-27.md',
      dedup_key: 'cron_report:global:daily:2026-12-27',
      project_id: '__global__',
    })
    expect(host.querySelector('[aria-label="未读汇报"]')).toBeNull()
    // Stale in-flight summary resolves with read:false after mark-read -> must stay read.
    await act(async () => {
      resolveStale(Response.json(makeSummaryBody(false)))
    })
    expect(host.querySelector('[aria-label="未读汇报"]')).toBeNull()
  } finally {
    act(() => root.unmount())
  }
})
