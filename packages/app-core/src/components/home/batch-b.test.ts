// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ApprovalCard,
  EventFeedItem,
  HomeSummary,
  NotificationItem,
  SupervisorOverview,
} from '@zennotes/bridge-contract/supervisor'
import { layers, usePreferences } from '../../lib/server-preferences'
import { useStore } from '../../store'
import { indexBundles } from '../../bundles'
import { useGitSummaryStore } from '../../lib/project-git'
import * as ExtensionHost from '../ExtensionHost'
import { useExtensions, type Extension } from '../ExtensionHost'
import { resetSummaries, observeNotices } from '../sessions/summary'
import { navigateWorkspace, webWorkspace } from '../../lib/web-workspace'
import { captureNavigationContext } from '../../lib/navigation-context'
import { runWorkspaceTransition } from '../../lib/workspace-transition'
import {
  consumePendingWorkspaceJump,
  peekPendingWorkspaceJump,
  stashPendingWorkspaceJump,
  takePendingMaxaLinkJump,
} from '../sessions/navigation'
import { useWorkspaceNotices } from '../sessions/desktop'
import { openDailyReportNote, openNoticeTarget } from '../supervisor/notice-target'
import {
  applyHomeCardsPreference,
  createSemaphore,
  resolveRegisteredHomeCards,
  runWithTimeout,
} from './home-cards'
import { HomeCardErrorBoundary, MaxaHomeDashboard } from './MaxaHomeDashboard'
import QuickApprovals from '../supervisor/QuickApprovals'
import ApprovalsView from '../supervisor/ApprovalsView'
import { ApprovalNoticeCard, NotificationNoticeCard } from '../supervisor/NoticeCard'
import { ServiceScope } from '../supervisor/ServiceScope'
import { markDailyReportReadIfNeeded, resetReadReportPaths } from '../supervisor/feed'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../../lib/web-workspace', () => ({
  navigateWorkspace: vi.fn(async () => {}),
  webWorkspace: {
    mode: 'multi-project',
    scope: 'global',
    projectId: null as string | null,
    deploymentBase: '/zen',
    workspaceBase: '/zen',
    apiBase: '/zen/api',
    hostApiBase: '/zen/api',
    globalURL: '/zen/',
  },
}))

const focusEditorNormalMode = vi.hoisted(() => vi.fn())
vi.mock('../../lib/editor-focus', () => ({ focusEditorNormalMode }))

class MockEventSource extends EventTarget {
  static OPEN = 1
  static instances: MockEventSource[] = []
  readyState = MockEventSource.OPEN
  onopen?: () => void
  onmessage?: (event?: { data: string }) => void
  onerror?: () => void
  close = vi.fn()
  constructor(readonly url: string) {
    super()
    MockEventSource.instances.push(this)
  }
}

const baseUnreadNotif: NotificationItem = {
  notification_id: 'ntf_report_1',
  dedup_key: 'cron_report:global:daily-global-memory-and-brief:2026-12-27',
  kind: 'daily_report',
  project_id: '__global__',
  title: '2026-12-27 进展回顾与今日规划',
  summary: '昨日仅全局工作区有活跃会话，8 套 Lua 回归测试通过。',
  source_ref: {
    target_kind: 'report',
    vault_scope: 'global',
    note_path: 'reports/daily/2026-12-27.md',
  },
  action_spec: {},
  status: 'unread',
  content_sha256: 'abc',
  created_at: '2026-12-28T00:10:00Z',
  updated_at: '2026-12-28T00:10:00Z',
  read_at: null,
}

const failedNotif: NotificationItem = {
  notification_id: 'ntf_fail_1',
  dedup_key: 'run_failed:mnd_9',
  kind: 'run_failed',
  project_id: 'p1',
  title: '每日项目记忆汇总失败',
  summary: '连接服务超时，已用尽 2 次自动重试。',
  source_ref: { target_kind: 'cron_run', cron_job_id: 'job_1', run_id: 'run_1' },
  action_spec: { retry_mandate_id: 'mnd_9' },
  status: 'unread',
  content_sha256: 'def',
  created_at: '2026-12-27T12:00:00Z',
  updated_at: '2026-12-27T12:00:00Z',
  read_at: null,
}

const makeOverview = (overrides: Partial<SupervisorOverview> = {}): SupervisorOverview => ({
  registry_revision: 1,
  needs_you: [],
  needs_you_count: 0,
  global_needs_you_count: 0,
  other_pending_count: 0,
  unread_notifications: [baseUnreadNotif],
  unread_notifications_count: 1,
  other_unread_notifications_count: 0,
  active_mandates: [],
  global_paused: false,
  project_paused: {},
  agy_quota: { status: 'unavailable' },
  channel_health: { bridge_stale: false, received_at: null },
  fleet: [
    {
      project_id: 'p1',
      name: 'Alpha',
      project_root: '/alpha',
      zennotes_slug: 'alpha',
      registry_revision: 1,
      automation_tier: 'supervised',
      enabled: true,
      available: true,
      availability_error: null,
      worktree_scope: 'repository',
      checkouts: [
        {
          path: '/alpha',
          label: 'main',
          is_primary: true,
          available: true,
          error: null,
          branch: 'main',
          ahead: 1,
          behind: 0,
          dirty: false,
          responsibility: '',
          host_state: 'ready',
          occupancy: null,
        },
      ],
      approved_checkouts: [],
      open_mandates: 1,
      active_mandates: 1,
    },
  ],
  unmanaged_candidates: [],
  triggers: [],
  decision_audit: [],
  suite_thresholds: {},
  budget: {
    daily_spend_usd: 0,
    daily_soft_cap_usd: 1,
    monthly_spend_usd: 0,
    monthly_soft_cap_usd: 10,
    daily_tokens: 0,
    budget_exceeded: false,
  },
  store_quarantined: false,
  ...overrides,
})

describe('Batch B (#7 notifications & #1 home dashboard)', () => {
  let host: HTMLDivElement
  let root: Root
  let originalStore: ReturnType<typeof useStore.getState>
  let originalPrefs: ReturnType<typeof usePreferences.getState>
  let originalExt: ReturnType<typeof useExtensions.getState>
  let mockOverview: SupervisorOverview
  let mockHomeSummary: HomeSummary
  let mockEvents: EventFeedItem[]
  let mockPipelines: unknown[]
  let writes: Array<{ url: string; body: unknown }>

  beforeEach(() => {
    originalStore = useStore.getState()
    originalPrefs = usePreferences.getState()
    originalExt = useExtensions.getState()
    MockEventSource.instances = []
    resetSummaries()
    resetReadReportPaths()
    writes = []
    mockOverview = makeOverview()
    mockHomeSummary = {
      scope: 'global',
      report: {
        date: '2026-12-27',
        is_today: false,
        note_path: 'reports/daily/2026-12-27.md',
        title: '2026-12-27 进展回顾与今日规划',
        tldr: '昨日仅全局工作区有活跃会话。',
        sections: ['回归测试通过', '测试与线上隔离', '核对未提交改动'],
        dedup_key: baseUnreadNotif.dedup_key,
        read: false,
      },
      pending_memory_proposals: 2,
      fleet_summary: { active_projects: 1, enabled_projects: 2 },
    }
    mockEvents = [
      {
        event_id: 'ev1',
        kind: 'pipeline',
        project_id: 'p1',
        project_label: 'Alpha',
        title: 'Alpha 正在等待渠道审核',
        summary: 'P5 waiting',
        occurred_at: '2026-12-28T01:10:00Z',
        target: { kind: 'pipeline', ref: 'p1' },
      },
      {
        event_id: 'ev2',
        kind: 'daily_report',
        project_id: '__global__',
        project_label: '全局',
        title: '全局汇报已生成',
        summary: 'daily brief',
        occurred_at: '2026-12-28T00:30:00Z',
        target: { kind: 'report', ref: 'reports/daily/2026-12-27.md' },
      },
      {
        event_id: 'ev3',
        kind: 'minutes',
        project_id: '__global__',
        project_label: '全局',
        title: '工作台方案讨论已归档',
        summary: 'minutes',
        occurred_at: '2026-12-27T12:00:00Z',
        target: { kind: 'minutes', ref: 'meetings/workbench.md' },
      },
    ]
    mockPipelines = []

    Object.assign(webWorkspace, {
      mode: 'multi-project',
      scope: 'global',
      projectId: null,
      deploymentBase: '/zen',
      workspaceBase: '/zen',
      apiBase: '/zen/api',
      hostApiBase: '/zen/api',
      globalURL: '/zen/',
    })

    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    vi.stubGlobal('EventSource', MockEventSource)
    vi.stubGlobal('zen', {
      getAppInfo: () => ({ runtime: 'web' }),
      getServerCapabilities: async () => ({ supportsSupervisor: true }),
      getSchedule: vi.fn(async () => ({
        tags: ['default'],
        current_tag: 'default',
        tag: 'default',
        tasks: [],
        meetings: [
          {
            meeting_id: 'm1',
            path: 'meetings/m1.md',
            version: 'v1',
            title: '发布复盘会',
            displayTitle: '发布复盘会',
            status: 'scheduled',
            start_at: new Date().toISOString(),
            end_at: new Date().toISOString(),
            meeting_type: 'default',
            manager_role: 'group-manager',
            participants: [],
            related_tasks: [],
          },
        ],
      })),
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const rawUrl = String(input)
        const parsed = new URL(rawUrl, location.origin)
        if (init?.method === 'POST') {
          const body = init.body ? JSON.parse(String(init.body)) : {}
          writes.push({ url: parsed.pathname, body })
          if (parsed.pathname.endsWith('/notifications/cleanup')) {
            return Response.json({
              dry_run: Boolean(body.dry_run),
              confirm: Boolean(body.confirm),
              matched: 3,
              deleted: body.dry_run ? 0 : 3,
            })
          }
          if (parsed.pathname.endsWith('/notifications/read')) {
            return Response.json({ updated_count: 1, notification_ids: [baseUnreadNotif.notification_id], unread_count: 0 })
          }
          if (parsed.pathname.endsWith('/read')) {
            return Response.json({ ...baseUnreadNotif, status: 'read' })
          }
          if (parsed.pathname.endsWith('/retry')) {
            return Response.json({ ok: true })
          }
          if (parsed.pathname.endsWith('/resolve')) {
            return Response.json({ settled: true, already_settled: false, card: {} })
          }
          return Response.json({ titles: {}, summaries: {} })
        }
        if (parsed.pathname.endsWith('/overview')) return Response.json(mockOverview)
        if (parsed.pathname.endsWith('/roles')) return Response.json({ items: [] })
        if (parsed.pathname.endsWith('/home/summary')) return Response.json(mockHomeSummary)
        if (parsed.pathname.endsWith('/events/feed')) return Response.json({ items: mockEvents })
        if (parsed.pathname.endsWith('/notifications')) {
          return Response.json({
            items: [baseUnreadNotif, failedNotif],
            next_cursor: null,
            unread_count: 2,
          })
        }
        if (parsed.pathname.endsWith('/ext/pipeline-admin/svc/pipelines')) {
          return Response.json({ active_tracks: mockPipelines })
        }
        if (parsed.pathname.endsWith('/approvals')) {
          return Response.json({ items: mockOverview.needs_you, next_cursor: null, has_more: false, total_count: mockOverview.needs_you.length })
        }
        return Response.json({ items: [] })
      }),
    )

    usePreferences.setState(layers({}))
    useExtensions.setState({ extensions: [], globalExtensions: [], loaded: true, notice: '' })
    useStore.setState({
      notes: [
        {
          path: 'notes/a.md',
          title: '发布流程',
          folder: 'inbox',
          siblingOrder: 0,
          createdAt: 0,
          updatedAt: Date.now(),
          size: 0,
          tags: [],
          wikilinks: [],
          hasAttachments: false,
          assetEmbeds: [],
          excerpt: '',
        },
      ],
      folders: [],
      vaultSettings: { ...originalStore.vaultSettings, favorites: [] },
      selectNote: vi.fn(async () => {}),
    })

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalStore, true)
    usePreferences.setState(originalPrefs, true)
    useExtensions.setState(originalExt, true)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('home-cards helpers: concurrency cap, timeout abort, scope filter & order/hidden prefs', async () => {
    const sem = createSemaphore(3)
    let current = 0
    let peak = 0
    await Promise.all(
      Array.from({ length: 7 }, (_, i) =>
        sem(async () => {
          current += 1
          peak = Math.max(peak, current)
          await new Promise((r) => setTimeout(r, 15))
          current -= 1
          return i
        }),
      ),
    )
    expect(peak).toBe(3)

    await expect(
      runWithTimeout(
        (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')))
          }),
        25,
      ),
    ).rejects.toThrow(/超时|aborted/)

    const extGlobal: Extension = {
      name: 'task-admin',
      source: 'global',
      scope: 'project',
      error: null,
      home_cards: [
        { id: 'tasks', title: '任务看板', workspaces: ['global', 'project'], order: 10, target_view: 'board' },
      ],
    }
    const extProjOnly: Extension = {
      name: 'project-admin',
      source: 'project',
      error: null,
      home_cards: [
        { id: 'git', title: 'Git 状态', workspaces: ['project'], order: 20, target_view: 'git' },
      ],
    }
    const extNoCards: Extension = { name: 'mdxcn', source: 'global', scope: 'singleton', error: null }

    const globalResolved = resolveRegisteredHomeCards([extGlobal, extProjOnly, extNoCards], [], 'global')
    expect(globalResolved.map((c) => c.key)).toEqual(['task-admin:tasks'])

    const projResolved = resolveRegisteredHomeCards([extGlobal, extProjOnly, extNoCards], [], 'project')
    expect(projResolved.map((c) => c.key)).toEqual(['task-admin:tasks', 'project-admin:git'])

    const applied = applyHomeCardsPreference(projResolved, {
      order: ['project-admin:git', 'task-admin:tasks'],
      hidden: ['task-admin:tasks'],
    })
    expect(applied.ordered.map((c) => c.key)).toEqual(['project-admin:git', 'task-admin:tasks'])
    expect(applied.visible.map((c) => c.key)).toEqual(['project-admin:git'])
  })

  it('HomeCardErrorBoundary isolates errors and recovers on retry', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let shouldThrow = true
    const onRetry = vi.fn(() => {
      shouldThrow = false
    })
    const Flaky = () => {
      if (shouldThrow) throw new Error('boom')
      return createElement('div', null, 'recovered')
    }
    await act(async () => {
      root.render(
        createElement(HomeCardErrorBoundary, {
          title: '测试卡',
          onRetry,
          children: createElement(Flaky),
        }),
      )
    })
    expect(host.textContent).toContain('测试卡加载失败：boom')
    const retryBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === '重试')!
    await act(async () => retryBtn.click())
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('recovered')
    spy.mockRestore()
  })

  it('QuickApprovals renders Plan A segmented tabs without .sv box, scopes global unread notifications, and passes project_id on markAllRead', async () => {
    const projectCard: ApprovalCard = {
      request_id: 'req_proj_1',
      mandate_id: null,
      project_id: 'p1',
      kind: 'risk_gate',
      status: 'pending',
      prompt: { title: '项目门禁', summary: 'x'.repeat(2000) },
      created_at: '2026-12-28T01:00:00Z',
    }
    const globalCard: ApprovalCard = {
      request_id: 'req_glob_1',
      mandate_id: null,
      project_id: '__global__',
      kind: 'memory_write',
      status: 'pending',
      prompt: { title: '保留隔离规则', summary: 'x'.repeat(2000) },
      created_at: '2026-12-28T01:05:00Z',
    }
    const globalFailedNotif: NotificationItem = {
      ...failedNotif,
      notification_id: 'ntf_fail_global',
      project_id: '__global__',
      title: '全局记忆汇总失败',
    }
    mockOverview = makeOverview({
      needs_you: [globalCard, projectCard],
      needs_you_count: 1,
      global_needs_you_count: 2,
      other_pending_count: 1,
      unread_notifications: [baseUnreadNotif, globalFailedNotif, failedNotif],
      unread_notifications_count: 2,
      other_unread_notifications_count: 1,
    })

    const fetchMock = vi.mocked(globalThis.fetch)
    const origImpl = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const parsed = new URL(String(input), location.origin)
      if (!init?.method && parsed.pathname.endsWith('/notifications')) {
        return Response.json({
          items: [baseUnreadNotif, globalFailedNotif, failedNotif],
          next_cursor: null,
          unread_count: 2,
        })
      }
      return origImpl(input, init)
    })

    const show = vi.fn()
    await act(async () => {
      root.render(createElement(QuickApprovals, { show }))
    })
    const section = host.querySelector('[data-component="QuickApprovals"]')!
    expect(section.className).not.toContain('sv')
    // otherPending (1) + otherUnread (1)
    expect(host.textContent).toContain('其他项目 2')
    expect(host.textContent).toContain('打开审批与通知')
    // Even with >1600 byte prompt, action buttons are always rendered!
    expect(host.textContent).toContain('保留隔离规则')
    expect(host.textContent).toContain('查看 Diff')
    expect(host.textContent).toContain('驳回')
    expect(host.textContent).toContain('批准')

    // Switch to unread notifications tab -> requests scope=global and filters out p1
    const unreadTab = [...host.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes('未读通知'),
    ) as HTMLButtonElement
    await act(async () => unreadTab.click())
    const notifFetch = fetchMock.mock.calls.find(([url]) => String(url).includes('/notifications?'))
    expect(String(notifFetch?.[0])).toContain('scope=global')
    expect(host.textContent).toContain('2026-12-27 进展回顾与今日规划')
    expect(host.textContent).toContain('全局记忆汇总失败')
    expect(host.textContent).not.toContain('每日项目记忆汇总失败')

    // Trigger retry action on failed global notification
    const retryBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === '重新执行')!
    await act(async () => retryBtn.click())
    expect(writes.some((w) => w.url.endsWith('/mandates/mnd_9/retry'))).toBe(true)

    // markAllRead in global scope explicitly sends project_id: '__global__'
    const markAllBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === '全部标为已读')!
    await act(async () => markAllBtn.click())
    expect(
      writes.some(
        (w) =>
          w.url.endsWith('/notifications/read') &&
          (w.body as { mark_all?: boolean; project_id?: string }).mark_all === true &&
          (w.body as { project_id?: string }).project_id === '__global__',
      ),
    ).toBe(true)

    // SSE notification_created emits human_notify (driving #6 notice sound)
    const seen: string[] = []
    const stop = observeNotices((ev) => seen.push(`${ev.type}:${ev.request_id}`))
    try {
      act(() => {
        MockEventSource.instances[0]?.onmessage?.({
          data: JSON.stringify({
            type: 'notification_created',
            notification_id: 'ntf_sse_1',
            project_id: '__global__',
            title: '晨报已生成',
            summary: '摘要',
          }),
        })
      })
      expect(seen).toContain('human_notify:ntf_sse_1')
    } finally {
      stop()
    }
  })

  it('QuickApprovals auto-selects unread tab when pending is empty and unread > 0, and respects manual tab click', async () => {
    const globalUnread: NotificationItem = {
      ...failedNotif,
      notification_id: 'ntf_auto_unread',
      project_id: '__global__',
      title: '自动切换未读通知',
    }
    mockOverview = makeOverview({
      needs_you: [],
      needs_you_count: 0,
      global_needs_you_count: 0,
      other_pending_count: 0,
      unread_notifications: [globalUnread],
      unread_notifications_count: 1,
      other_unread_notifications_count: 0,
    })
    const fetchMock = vi.mocked(globalThis.fetch)
    const origImpl = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const parsed = new URL(String(input), location.origin)
      if (!init?.method && parsed.pathname.endsWith('/notifications')) {
        return Response.json({
          items: [globalUnread],
          next_cursor: null,
          unread_count: 1,
        })
      }
      return origImpl(input, init)
    })
    const show = vi.fn()
    await act(async () => {
      root.render(createElement(QuickApprovals, { show }))
    })
    const section = host.querySelector('[data-component="QuickApprovals"]')!
    expect(section.getAttribute('data-tab')).toBe('unread')
    expect(host.textContent).toContain('自动切换未读通知')

    const pendingTab = [...host.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes('待处理'),
    ) as HTMLButtonElement
    await act(async () => pendingTab.click())
    expect(section.getAttribute('data-tab')).toBe('pending')
  })

  it('NoticeCard renders all 6 categories with always-visible source links and quick actions', async () => {
    const cards: ApprovalCard[] = [
      {
        request_id: 'c_ask',
        mandate_id: null,
        project_id: '__global__',
        kind: 'ask',
        status: 'pending',
        prompt: {
          title: '晨报发到哪里？',
          summary: '选择投递渠道后生效',
          session_key: 'web:global:1',
          choices: [
            { value: 'web', label: '仅网页' },
            { value: 'both', label: '两处都发' },
          ],
        },
        created_at: '2026-12-28T01:00:00Z',
      },
      {
        request_id: 'c_meet',
        mandate_id: null,
        project_id: '__global__',
        kind: 'meeting_verdict',
        status: 'pending',
        prompt: {
          title: '是否采用独立通知表？',
          minutes_path: 'meetings/demo.md',
          verdicts: ['GO_PROMOTE', 'FIX_BLOCKERS', 'NO_GO'],
        },
        created_at: '2026-12-28T01:00:00Z',
      },
      {
        request_id: 'c_pipe',
        mandate_id: null,
        project_id: 'p1',
        kind: 'pipeline_blocked',
        status: 'pending',
        prompt: { title: 'P5 渠道检查超时', summary: '接口超时', slug: 'demo-pipe' },
        created_at: '2026-12-28T01:00:00Z',
      },
      {
        request_id: 'c_radar',
        mandate_id: null,
        project_id: '__global__',
        kind: 'radar_upgrade',
        status: 'pending',
        prompt: {
          title: '采集器晋级审批',
          summary: '已完成 3 轮验证',
          choices: [
            { id: 'approve', label: '批准上线' },
            { id: 'rollback', label: '回滚上一稳定版本' },
          ],
        },
        created_at: '2026-12-28T01:00:00Z',
      },
      {
        request_id: 'c_takeover',
        mandate_id: null,
        project_id: '__global__',
        kind: 'takeover',
        status: 'pending',
        prompt: {
          title: '采集器已隔离',
          summary: '检测到验证页',
          choices: [{ id: 'acknowledge', label: '已知晓并人工处理' }],
        },
        created_at: '2026-12-28T01:00:00Z',
      },
    ]
    await act(async () => {
      root.render(
        createElement(ServiceScope, {
          host: true,
          children: [
            ...cards.map((c) => createElement(ApprovalNoticeCard, { key: c.request_id, card: c })),
            createElement(NotificationNoticeCard, { key: 'n1', item: baseUnreadNotif }),
            createElement(NotificationNoticeCard, { key: 'n2', item: failedNotif }),
          ],
        }),
      )
    })
    for (const expected of [
      '选择投递渠道后生效',
      '前往会话填写',
      '也可以在会话中输入其他回复。',
      '发送',
      '查看纪要',
      '准予发版',
      '修完阻塞项再审',
      '暂缓发版',
      '定位流水线',
      '暂不重试',
      '继续重试',
      '回滚上一稳定版本',
      '已知晓并人工处理',
      '查看汇报',
      '查看日志',
      '重新执行',
    ]) {
      expect(host.textContent).toContain(expected)
    }
    const takeoverEl = host.querySelector('[data-request-id="c_takeover"]')!
    expect(takeoverEl.textContent).not.toContain('驳回')
  })

  it('submits takeover cancel directly and prioritizes backend meeting verdict labels', async () => {
    const takeoverMandateCard: ApprovalCard = {
      request_id: 'c_takeover_mnd',
      mandate_id: 'mnd_42',
      project_id: 'p1',
      kind: 'takeover',
      status: 'pending',
      prompt: {
        title: '后台任务中断待处理',
        summary: '请选择重新排队或取消本次任务',
        choices: [
          { id: 'approve', label: '重新排队执行' },
          { id: 'cancel', label: '取消本次任务' },
        ],
      },
      created_at: '2026-12-28T01:00:00Z',
    }
    const verdictCard: ApprovalCard = {
      request_id: 'c_meet_labels',
      mandate_id: null,
      project_id: '__global__',
      kind: 'meeting_verdict',
      status: 'pending',
      prompt: {
        title: '发版与立项裁决',
        verdicts: ['PUSH_STAGING_ONLY', 'HOLD_FIX_BLOCKERS', 'GREENLIGHT', 'DROP_PROPOSAL'],
        choices: [
          { id: 'PUSH_STAGING_ONLY', label: '先推内测服' },
          { id: 'HOLD_FIX_BLOCKERS', label: 'HOLD_FIX_BLOCKERS' },
        ],
      },
      created_at: '2026-12-28T01:00:00Z',
    }
    await act(async () => {
      root.render(
        createElement(ServiceScope, {
          host: true,
          children: [
            createElement(ApprovalNoticeCard, { key: 't', card: takeoverMandateCard }),
            createElement(ApprovalNoticeCard, { key: 'm', card: verdictCard }),
          ],
        }),
      )
    })
    const verdictEl = host.querySelector('[data-request-id="c_meet_labels"]')!
    expect(verdictEl.textContent).toContain('先推内测服')
    expect(verdictEl.textContent).toContain('暂停修阻塞项')
    expect(verdictEl.textContent).toContain('立项放行')
    expect(verdictEl.textContent).toContain('放弃方案')
    const holdBtn = [...verdictEl.querySelectorAll('button')].find((b) => b.textContent === '暂停修阻塞项')!
    const dropBtn = [...verdictEl.querySelectorAll('button')].find((b) => b.textContent === '放弃方案')!
    expect(holdBtn.className).toContain('border-paper-400')
    expect(dropBtn.className).toContain('border-paper-400')

    const cancelBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === '取消本次任务')!
    await act(async () => cancelBtn.click())
    expect(host.querySelector('input[type="text"]')).toBeNull()
    expect(
      writes.some(
        (w) =>
          w.url.endsWith('/approvals/c_takeover_mnd/resolve') &&
          (w.body as { choice_id?: string }).choice_id === 'cancel',
      ),
    ).toBe(true)
    expect(host.textContent).toContain('已取消本次任务')
  })

  it('ApprovalsView mounts themed notifications panel and executes explicit preview + cleanup', async () => {
    await act(async () => {
      root.render(createElement(ApprovalsView))
    })
    expect(host.querySelector('section')?.className).toContain('sv-themed')
    const allTab = [...host.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes('全部通知'),
    ) as HTMLButtonElement
    await act(async () => allTab.click())
    const cleanupBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === '清理通知')!
    await act(async () => cleanupBtn.click())
    expect(host.textContent).toContain('精确命中 3 条通知')
    const confirmBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === '确认清理')!
    await act(async () => confirmBtn.click())
    expect(writes.some((w) => w.url.endsWith('/notifications/cleanup') && (w.body as { confirm?: boolean }).confirm === true)).toBe(true)
  })

  it('MaxaHomeDashboard renders global report, auto-read, recent events, status strip, prefs modal & project fallback', async () => {
    const openNoteSpy = vi.fn(async () => {})
    useStore.setState({ selectNote: openNoteSpy })
    const onShowSidebar = vi.fn()

    await act(async () => {
      root.render(createElement(MaxaHomeDashboard, { sidebarOpen: false, onShowSidebar }))
    })
    expect(host.textContent).toContain('工作台')
    expect(host.textContent).toContain('昨日汇报')
    expect(host.textContent).toContain('今日未生成 · 上期')
    expect(host.textContent).toContain('待批记忆提案')
    expect(host.textContent).toContain('活跃项目 1 / 共 2 个')
    expect(host.textContent).toContain('今日日程')
    expect(host.textContent).toContain('Alpha 正在等待渠道审核')
    expect(host.textContent).toContain('打开知识库')
    expect(host.textContent).toContain('快速搜索')
    expect(host.textContent).toContain('Ctrl+P')

    // Centered 916px container when sidebar collapsed
    expect(host.querySelector('.max-w-\\[916px\\]')).not.toBeNull()

    // Clicking 查看完整汇报 opens report and marks notification read by note_path
    const viewReport = [...host.querySelectorAll('button')].find((b) => b.textContent === '查看完整汇报')!
    await act(async () => viewReport.click())
    expect(
      writes.some(
        (w) =>
          w.url.endsWith('/notifications/read') &&
          (w.body as { note_path?: string }).note_path === 'reports/daily/2026-12-27.md',
      ),
    ).toBe(true)

    // Switch to project scope with no digest and no active pipeline
    Object.assign(webWorkspace, {
      scope: 'project',
      projectId: 'p1',
      workspaceBase: '/zen/p/alpha',
      apiBase: '/zen/p/alpha/api',
    })
    mockHomeSummary = {
      scope: 'project',
      project_id: 'p1',
      digest: null,
      fallback: {
        active_branch: 'feat/ux',
        latest_main_session: {
          session_key: 's1',
          title: '发布渠道核对',
          summary: '跟进审核',
          updated_at: '2026-12-27T10:00:00Z',
        },
        global_report_note_path: 'reports/daily/2026-12-27.md',
      },
    }
    useGitSummaryStore.setState({
      summary: { code: { branch: 'feat/ux', ahead: 2, behind: 0, head_sha: '7e273cf' } } as never,
    })
    useStore.setState({
      vault: { root: '/alpha', name: 'Alpha' },
      bundleVault: { root: '/alpha', name: 'Alpha' },
      bundleIndex: indexBundles({ status: 'ready', bundles: [] }),
    })
    await act(async () => {
      root.render(createElement(MaxaHomeDashboard, { sidebarOpen: true, onShowSidebar }))
    })
    expect(host.textContent).toContain('项目昨日动态')
    expect(host.textContent).toContain('最近会话回顾')
    expect(host.textContent).toContain('feat/ux')
    expect(host.textContent).toContain('发布渠道核对')
    // No active pipeline => activity strip hidden
    expect(host.querySelector('[data-home-zone="activity"]')).toBeNull()
  })

  it('activates only visible home_cards, auto-hides empty cards, and persists customize modal changes', async () => {
    const extTask: Extension = {
      name: 'task-admin',
      source: 'global',
      scope: 'project',
      error: null,
      views: [{ id: 'board', title: '任务' }],
      home_cards: [
        { id: 'tasks', title: '任务看板', workspaces: ['global'], order: 10, target_view: 'board' },
      ],
    }
    const extRadar: Extension = {
      name: 'signal-radar',
      source: 'global',
      scope: 'project',
      error: null,
      views: [{ id: 'radar', title: '雷达' }],
      home_cards: [
        { id: 'radar', title: '信号雷达', workspaces: ['global'], order: 20, target_view: 'radar' },
      ],
    }
    const extHidden: Extension = {
      name: 'session',
      source: 'global',
      scope: 'project',
      error: null,
      views: [{ id: 'dashboard', title: '仪表盘' }],
      home_cards: [
        { id: 'metrics', title: 'Maxa 仪表盘', workspaces: ['global'], order: 30, target_view: 'dashboard' },
      ],
    }
    const extUndeclared: Extension = {
      name: 'mdxcn',
      source: 'global',
      scope: 'singleton',
      error: null,
      views: [{ id: 'main', title: 'MDX' }],
    }
    const activateSpy = vi
      .spyOn(ExtensionHost, 'activateExtensionHomeCard')
      .mockImplementation(async (ext, cardId) => {
        if (ext.name === 'task-admin' && cardId === 'tasks') {
          return {
            mode: 'summary',
            load: async () => ({
              empty: false,
              hideWhenEmpty: true,
              badge: { label: 'Tag · default', tone: 'neutral' },
              metrics: [{ label: '进行中', value: 2 }],
              items: [{ id: 't1', title: '验证首页', meta: '进行中' }],
            }),
          }
        }
        if (ext.name === 'signal-radar' && cardId === 'radar') {
          return {
            mode: 'summary',
            load: async () => ({
              empty: true,
              hideWhenEmpty: true,
              metrics: [],
              items: [],
            }),
          }
        }
        return null
      })

    usePreferences.setState(
      layers({
        'zennotes.home_cards.global': {
          order: ['task-admin:tasks', 'signal-radar:radar', 'session:metrics'],
          hidden: ['session:metrics'],
        },
      }),
    )
    useExtensions.setState({
      extensions: [extTask, extRadar, extHidden, extUndeclared],
      globalExtensions: [],
      loaded: true,
      notice: '',
    })

    await act(async () => {
      root.render(createElement(MaxaHomeDashboard, { sidebarOpen: true, onShowSidebar: () => {} }))
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20))
    })

    // Only visible home_cards activated (session:metrics hidden, mdxcn undeclared => 0 activations)
    expect(activateSpy.mock.calls.map(([ext, id]) => `${ext.name}:${id}`).sort()).toEqual([
      'signal-radar:radar',
      'task-admin:tasks',
    ])
    // Empty hideWhenEmpty card is auto-hidden from grid
    expect(host.querySelector('[data-home-card="task-admin:tasks"]')).not.toBeNull()
    expect(host.querySelector('[data-home-card="signal-radar:radar"]')).toBeNull()
    expect(host.textContent).toContain('验证首页')

    // Open customize modal -> shows auto-hidden hint -> reorder & reset
    const prefsBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === '定制面板')!
    await act(async () => prefsBtn.click())
    expect(host.querySelector('[data-pref-card="signal-radar:radar"]')?.textContent).toContain(
      '暂无数据 · 自动隐藏',
    )
    const moveUp = host.querySelector<HTMLButtonElement>('button[aria-label="上移信号雷达"]')!
    await act(async () => moveUp.click())
    expect(
      (usePreferences.getState().effective['zennotes.home_cards.global'] as { order: string[] }).order,
    ).toEqual(['signal-radar:radar', 'task-admin:tasks', 'session:metrics'])

    const resetBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === '恢复默认')!
    await act(async () => resetBtn.click())
    expect(usePreferences.getState().effective['zennotes.home_cards.global']).toBeUndefined()
  })

  it('Major 1/3/4 & Minor 3: opens knowledge sidebar without toggling off, reconciles dismissedIds, and stashes cross-workspace jumps', async () => {
    // Major 1: clicking 打开知识库 sets sidebarOpen=true without invoking onShowSidebar toggle
    const onShowSidebar = vi.fn()
    useStore.setState({ sidebarOpen: false, sidebarPanel: 'sessions' })
    await act(async () => {
      root.render(createElement(MaxaHomeDashboard, { sidebarOpen: false, onShowSidebar }))
    })
    const openLib = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('打开知识库'))!
    await act(async () => openLib.click())
    expect(onShowSidebar).not.toHaveBeenCalled()
    expect(useStore.getState()).toMatchObject({
      sidebarPanel: 'knowledge',
      sidebarOpen: true,
      projectDirectoryOpen: false,
      focusedPanel: 'sidebar',
    })

    // Major 3: dismissedIds does not double-subtract after server count refreshes
    const secondUnread: NotificationItem = {
      ...baseUnreadNotif,
      notification_id: 'ntf_report_2',
      dedup_key: 'cron_report:2',
      title: '第二条未读',
    }
    const thirdUnread: NotificationItem = {
      ...baseUnreadNotif,
      notification_id: 'ntf_report_3',
      dedup_key: 'cron_report:3',
      title: '第三条未读',
    }
    mockOverview = makeOverview({
      unread_notifications: [baseUnreadNotif, secondUnread, thirdUnread],
      unread_notifications_count: 3,
    })
    const show = vi.fn()
    await act(async () => {
      root.render(createElement(QuickApprovals, { show }))
    })
    const unreadTab = [...host.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes('未读通知'),
    ) as HTMLButtonElement
    await act(async () => unreadTab.click())
    expect(unreadTab.textContent).toContain('未读通知 (3)')
    const firstMarkRead = host.querySelector('[data-notification-id="ntf_report_1"] button:not([data-notice-source])') as HTMLButtonElement
    await act(async () => firstMarkRead.click())
    // Server now reports count=2 without ntf_report_1; dismissedIds must prune it and NOT subtract twice.
    mockOverview = makeOverview({
      unread_notifications: [secondUnread, thirdUnread],
      unread_notifications_count: 2,
    })
    await act(async () => {
      MockEventSource.instances[0]?.onmessage?.({
        data: JSON.stringify({ type: 'notification_read', notification_id: 'ntf_report_1' }),
      })
      await new Promise((r) => setTimeout(r, 150))
    })
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('未读通知 (2)')

    // Major 4 & Minor 3: project scope daily report click stashes jump and skips /notifications/read
    vi.mocked(navigateWorkspace).mockClear()
    const writesBefore = writes.length
    Object.assign(webWorkspace, {
      scope: 'project',
      projectId: 'p1',
      workspaceBase: '/zen/p/alpha',
      apiBase: '/zen/p/alpha/api',
    })
    markDailyReportReadIfNeeded('reports/daily/2026-12-27.md', '/zen/api/maxa/supervisor/v1', 'dk')
    expect(writes.length).toBe(writesBefore)

    openDailyReportNote('reports/daily/2026-12-27.md', { dedupKey: 'dk' })
    expect(navigateWorkspace).toHaveBeenCalledWith('/zen/')
    history.replaceState(null, '', '/zen/')
    const jumpedReport = takePendingMaxaLinkJump()
    expect(jumpedReport).toMatchObject({
      dedupKey: 'dk',
      target: {
        workspace: { kind: 'current' },
        payload: { kind: 'note', path: 'reports/daily/2026-12-27.md' },
      },
    })

    // Major 4: global scope clicking project pipeline & .md minutes stashes jump to project workspace
    Object.assign(webWorkspace, {
      scope: 'global',
      projectId: null,
      workspaceBase: '/zen',
      apiBase: '/zen/api',
    })
    vi.mocked(navigateWorkspace).mockClear()
    openNoticeTarget(
      { kind: 'pipeline', ref: 'p1' },
      { projectId: 'p1', data: mockOverview },
    )
    expect(navigateWorkspace).toHaveBeenCalledWith('/zen/p/alpha/')
    history.replaceState(null, '', '/zen/p/alpha/')
    expect(takePendingMaxaLinkJump()?.target).toEqual({
      workspace: { kind: 'current' },
      payload: { kind: 'ext', global: false, name: 'pipeline-admin', view: 'workbench', search: '' },
    })

    vi.mocked(navigateWorkspace).mockClear()
    openNoticeTarget(
      { kind: 'minutes', ref: 'meetings/review.md' },
      { projectId: 'p1', data: mockOverview },
    )
    expect(navigateWorkspace).toHaveBeenCalledWith('/zen/p/alpha/')
    expect(takePendingMaxaLinkJump()?.target).toEqual({
      workspace: { kind: 'current' },
      payload: { kind: 'note', path: 'meetings/review.md' },
    })
    history.replaceState(null, '', '/')
  })

  it('Major 1 (#50): waits for runWorkspaceTransition and vault/login readiness before consuming PendingWorkspaceJump', async () => {
    const contextChecks: boolean[] = []
    const openSpy = vi.spyOn(useStore.getState(), 'openNoteInPane').mockImplementation(async () => {
      contextChecks.push(captureNavigationContext()())
    })
    vi.spyOn(useStore.getState(), 'flushDirtyNotes').mockResolvedValue(undefined)

    history.replaceState(null, '', '/zen/')
    useStore.setState({
      vault: null,
      workspaceRestored: false,
      workspaceTransitioning: false,
      workspaceLoginRequired: true,
      workspaceSetupError: null,
    })
    stashPendingWorkspaceJump('/zen/', {
      kind: 'note',
      path: 'reports/daily/2026-12-28.md',
      dedupKey: 'cron_report:2026-12-28',
    })

    const NoticesHost = () => {
      useWorkspaceNotices()
      return null
    }
    let finishInit!: () => void
    const initGate = new Promise<void>((resolve) => {
      finishInit = resolve
    })

    const transitionPromise = runWorkspaceTransition(async () => {
      useStore.setState({ workspaceRestored: true, vault: { root: '/global', name: 'Global' } })
      await initGate
    }, true)

    await act(async () => {
      root.render(createElement(NoticesHost))
    })

    // Mid-transition: workspaceRestored=true but workspaceTransitioning=true -> ticket MUST stay intact.
    expect(peekPendingWorkspaceJump()).toMatchObject({ kind: 'note', path: 'reports/daily/2026-12-28.md' })
    expect(openSpy).not.toHaveBeenCalled()

    // Transition finishes, but workspaceLoginRequired is still true -> note jump MUST keep waiting.
    await act(async () => {
      finishInit()
      await transitionPromise
    })
    expect(peekPendingWorkspaceJump()).toMatchObject({ kind: 'note', path: 'reports/daily/2026-12-28.md' })
    expect(openSpy).not.toHaveBeenCalled()

    // Login clears -> compound readiness flips true -> consumes ticket with valid navigation context!
    await act(async () => {
      useStore.setState({ workspaceLoginRequired: false })
    })
    expect(peekPendingWorkspaceJump()).toBeNull()
    expect(openSpy).toHaveBeenCalledWith(expect.any(String), 'reports/daily/2026-12-28.md')
    expect(contextChecks).toEqual([true])
    history.replaceState(null, '', '/')
  })
})
