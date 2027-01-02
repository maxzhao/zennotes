// @vitest-environment jsdom
import { act, createElement, StrictMode } from 'react'
import { resetSummaries, settleAsk, useSessionTitles, useSummaries, useSettled } from '../sessions/summary'
import { readTabMetadata } from '../sessions/tab-titles'
import { useChatLayout } from '../sessions/layout'
import { chatTabPath } from '@shared/web-chat'
import { SessionChannel } from '../sessions/channel'
import { currentOverview } from './feed'
import {SessionsPanel, lockedSession} from '../sessions/SessionsPanel'
import {GenerationHeaderMenu} from '../sessions/GenerationControls'
import {SourceBadge} from '../sessions/SourceControls'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ApprovalCard, SupervisorOverview } from '@zennotes/bridge-contract/supervisor'
import { useProjectTerminal } from '../../lib/project-terminal-state'
import { disposeAllTerminalSessions } from '../../lib/terminal-session-pool'
import { confirmApp } from '../../lib/confirm-requests'
import { Notifications } from '../ActivityBar'
import { useActivityController } from '../useActivityController'
function TestBell() { return createElement(Notifications, { controller: useActivityController([]) }) }
import { useStore } from '../../store'
import { findLeaf, makeLeaf } from '../../lib/pane-layout'
import {APPROVALS_TAB_PATH, isWorkspaceTool} from '@shared/workspace-tools'
import {
  getSavedTree,
  openApprovals,
  setTreeSelection,
  useApprovalSelection,
  useTreeSelection,
} from '../sessions/navigation'
import {ServiceScope} from './ServiceScope'
import {Approvals} from './Approvals'
import {Channels,DecisionModelPanel,Storage,DecisionAudit,Access,ProjectRouting} from './Settings'
import {MemoryPanel,MemoryStatus} from './MemoryPanel'
import {RadarPanel} from './RadarPanel'
import {Sources} from './Sources'
import {Fleet,Runs} from './Runs'
import {usePlane} from './controls'
import {Fragment} from 'react'
import ApprovalsView from './ApprovalsView'
type Surface='approvals'|'memory'|'radar'|'sources'|'runs'|'channels'
import { webWorkspace, navigateWorkspace } from '../../lib/web-workspace'
import { projectApiBase } from './feed'

vi.mock('../../lib/web-workspace', () => ({
  navigateWorkspace: vi.fn(async () => {}),
  webWorkspace: {
    mode: 'multi-project',
    scope: 'project',
    projectId: 'a',
    deploymentBase: '/zen',
    workspaceBase: '/zen/p/alpha',
    apiBase: '/zen/p/alpha/api',
    hostApiBase: '/zen/api',
    globalURL: '/zen/',
  },
}))
vi.mock('../../lib/confirm-requests', () => ({ confirmApp: vi.fn() }))

const card: ApprovalCard = {
  request_id: 'req 1',
  kind: 'risk_gate',
  status: 'pending',
  project_id: 'a',
  mandate_id: 'mnd_1',
  created_at: '2026-12-19T00:00:00Z',
  prompt: { title: '授权确认', choices: [{ id: 'reject', label: '拒绝' }] },
}
const overview: SupervisorOverview = {
  global_needs_you_count: 5,
  other_pending_count: 5,
  project_paused: {},
  global_paused: false,
  active_mandates: [],
  agy_quota: { status: 'unavailable' },
  channel_health: { bridge_stale: false, received_at: null },
  registry_revision: 15,
  store_quarantined: false,
  needs_you: [],
  needs_you_count: 0,
  unmanaged_candidates: [],
  suite_thresholds: { memory_filter: 0.8, radar_score: 0.9 },
  fleet: [
    {
      project_id: 'a',
      project_root: '/alpha',
      zennotes_slug: 'alpha',
      name: 'Alpha',
      enabled: true,
      available: true,
      availability_error: null,
      approved_checkouts: [],
      worktree_scope: 'repository',
      checkouts: ['main', 'dev'].map((label, i) => ({
        path: i ? '/dev' : '/alpha',
        label,
        is_primary: !i,
        available: true,
        error: null,
        branch: label,
        ahead: 0,
        behind: 0,
        dirty: false,
        responsibility: '',
        host_state: i ? 'ready' : 'sleeping',
        occupancy: null,
      })),
      registry_revision: 15,
      automation_tier: 'observe',
      open_mandates: 0,
      active_mandates: 0,
    },
  ],
  triggers: [],
  decision_audit: [],
  budget: {
    daily_spend_usd: 0.2,
    daily_soft_cap_usd: 1,
    monthly_spend_usd: 5,
    monthly_soft_cap_usd: 35,
    daily_tokens: 42,
    budget_exceeded: false,
  },
}
const streams: Stream[] = []
class Stream extends EventTarget {
  static OPEN = 1
  readyState = Stream.OPEN
  onopen?: () => void
  close = vi.fn()
  onmessage?: (event?: { data: string }) => void
  onerror?: () => void
  constructor(readonly url: string) {
    super()
    streams.push(this)
  }
}
const sockets: Socket[] = []
class Socket {
  static OPEN = 1
  readyState = 1
  send = vi.fn()
  close = vi.fn()
  binaryType = 'blob'
  onopen?: () => void
  onmessage?: (event: { data: ArrayBuffer }) => void
  onclose?: (event: { code: number }) => void
  constructor(readonly url: string) {
    sockets.push(this)
  }
}
let root: Root
let host: HTMLElement
let data: SupervisorOverview
const writes: { url: string; body: unknown }[] = []
const agentsDocument = {exists:true, chars:2345,limit:3600,ratio:0.6514,read_only:false,updated_at:card.created_at,rel_path:'AGENTS.md'}
let failure: { status: number; error: string } | undefined
let chatRun: { status: string; blocked_reason?: string } | undefined
let meetingThread = false
let meetingRuns = false
let settledMeeting: ApprovalCard | undefined
const pack = {
  type: 'spec-review',
  display_name: '规格评审',
  description: '核对需求与架构',
  manager_role: 'review-chair',
  require_human_verdict: true,
  seats: [
    { role: 'architect', optional: false },
    { role: 'reviewer', optional: true, mandate: '审查变更' },
  ],
  verdicts: ['APPROVE_SPEC', 'REVISE_SPEC', 'REJECT_SPEC'],
}
const minutesPath = '.maxa/meetings/spec/notes.md'
const thread = {
  thread_key: 'meeting:1',
  scope: 'project',
  channel: 'web',
  checkout: '/alpha',
  project_id: 'a',
  title: '审阅方案',
  default_role: '@review-chair',
  external_ref: { session_kind: 'meeting', meeting_type: pack.type, display_name: pack.display_name },
}
let preview: Record<string, unknown> | undefined
let matchesCount = 3
let fixture: ((url: URL) => object | undefined) | undefined
const http = vi.fn(async (url: string, init: RequestInit = {}) => {
  if (!init.method) {
    const hit = fixture?.(new URL(url, location.origin))
    if (hit) return Response.json(await hit)
    if (url.endsWith('/storage/stats'))
      return Response.json({
        db_bytes: 100,
        wal_bytes: 3,
        log_bytes: 5,
        orphan_worker_count: 6,
        tables: { decision_audit: { total: 23, older_than_30d: 3 } },
      })
    if (url.split('?')[0].endsWith('/decisions'))
      return Response.json({
        items: data.decision_audit,
        has_more: false,
        next_cursor: null,
        total_count: data.decision_audit.length,
      })
  }
  if (!init.method && url.split('?')[0].endsWith('/memory/overview'))
    return Response.json({global:agentsDocument,project:url.includes('project_id=a')?{...agentsDocument,chars:600,project_id:'a'}:null,pending_proposals_count:2})
  if (!init.method && url.split('?')[0].endsWith('/overview')) return Response.json(data)
  if (!init.method && url.endsWith('/memory/proposals?status=all'))
    return Response.json({
      items: [
        { id: 'mpr_1', target: 'global_agents', action: 'patch', status: 'pending', created_at: card.created_at },
      ],
    })
  if (!init.method && url.split('?')[0].endsWith('/radar/collectors'))
    return Response.json({
      items: [
        {
          source_id: 'repo',
          category: 'github',
          status: 'observe',
          observe_passes: 2,
          interval_minutes: 60,
          precision_14d: 0.7,
          has_backup: true,
        },
      ],
    })
  if (!init.method && url.includes('/radar/leads?'))
    return Response.json({
      items: [
        {
          id: 'lead',
          source_id: 'repo',
          status: 'scored',
          payload: { title: url.includes('shadow=1') ? '影子样本 A' : '新版本' },
          score: { impact_score: 'high', target_project: 'alpha', is_relevant_prob: 0.94, is_relevant: true },
        },
      ],
    })
  if (!init.method) {
    if (url.endsWith('/fleet')) return Response.json({ projects: data.fleet })
    if (url.includes('/meetings/catalog?')) return Response.json({ items: [pack] })
    if (meetingThread && url.includes('/chat/threads?')) return Response.json({ items: [thread] })
    if (meetingThread && url.includes('/messages?'))
      return Response.json({
        items: [
          {
            id: 'spk',
            sender: 'review-chair',
            body_md: '会议已归档',
            direction: 'outbound',
            created_at: card.created_at,
            meta: { speaker_label: '主持', speaker_role: 'review-chair', minutes_path: minutesPath },
          },
        ],
      })
    if (meetingRuns && url.includes('/runs')) {
      const items = ['meeting', 'meeting_schedule', 'chat'].map((source_kind, i) => ({
        project_id: 'a',
        run_id: `r${i}`,
        source_kind,
        started_at: card.created_at,
        status: 'completed',
        summary: `${source_kind} 记录`,
        receipt: { meeting_type: 'spec-review', verdict: 'APPROVE_SPEC', minutes_path: minutesPath },
      }))
      const source = new URL(url, location.origin).searchParams.get('source_kind')
      return Response.json(
        url.includes('/runs/')
          ? items.find((r) => url.endsWith('/' + r.run_id))
          : { items: items.filter((r) => !source || source === r.source_kind) },
      )
    }
    if (url.includes('/runs?') && chatRun)
      return Response.json({
        items: [
          {
            run_id: 'r1',
            mandate_id: 'm 1',
            project_id: 'a',
            thread_key: 'a',
            ...chatRun,
          },
        ],
      })
    if (url.includes('/approvals?'))
      return Response.json({
        items: url.includes('status=settled')
          ? [{ ...(settledMeeting ?? card), status: 'settled' }]
          : data.needs_you,
      })
    if (url.includes('/chat/threads?'))
      return Response.json({
        items: [
          {
            thread_key: 'a',
            scope: 'project',
            channel: 'web',
            checkout: '/alpha',
            project_id: 'a',
            title: '当前会话',
            default_role: '@explorer',
          },
        ],
      })
    if (url.endsWith('/channels/status')) return Response.json(data.channel_health)
    return Response.json({ items: [], inherited_global: [] })
  }
  // The title lookup is a read-only batch POST, not a workspace mutation.
  if (url.endsWith('/sessions/titles')) return Response.json({ items: [
    { session_key: 'background', title: '后台会话', role: '@reviewer', execution_state: 'running' },
    { session_key: 'docked', display_title: '停靠会话' },
  ] })
  const body = JSON.parse(String(init.body ?? '{}'))
  writes.push({ url, body })
  if (body.dry_run)
    return Response.json({ matched_count: matchesCount, deleted_count: 0, warning: '预检风险提示' })
  if (failure) return Response.json({ error: failure.error }, { status: failure.status })
  if (url.endsWith('/deep-research'))
    return Response.json({ lead_id: 'lead', deep_research_id: 'dr_1', status: 'queued' })
  if (url.endsWith('/resolve')) {
    if (data.needs_you[0]?.kind === 'meeting_verdict')
      settledMeeting = { ...data.needs_you[0], resolution: body }
    data.needs_you = []
    data.needs_you_count = 0
    return Response.json({ settled: true, already_settled: false, settled_by_channel: 'web' })
  }
  if (url.endsWith('/project-terminal/ticket')) return Response.json({ ticket: 't+1', expires_in: 60 })
  if (url.endsWith('/tier')) return new Response('{}', { status: 409 })
  if (url.endsWith('/quota/refresh')) return Response.json(data.agy_quota)
  if (url.endsWith('/storage/vacuum'))
    return Response.json({
      before_db_bytes: 100,
      after_db_bytes: 73,
      reclaimed_bytes: 27,
      freelist_bytes: 0,
      auto_vacuum_mode: 'incremental',
    })
  if (url.endsWith('/storage/cleanup'))
    return Response.json({
      deleted_count: 3,
      archive_path: body.export_archive ? '/archives/log.jsonl.gz' : undefined,
    })
  if (url.endsWith('/sessions')) return Response.json({ session_key: 'a' })
  if (url.endsWith('/messages')) {
    data.active_mandates = [
      {
        id: 'm 1',
        status: 'queued',
        checkout: '/alpha',
        updated_at: card.created_at,
        project_id: 'a',
        value: { thread_key: 'a', message_id: 'msg1', summary: body.text },
      },
    ]
    return Response.json({ message: { id: 'msg1' }, mandate_id: 'm 1', status: 'queued' })
  }
  if (url.endsWith('/cancel')) {
    data.active_mandates = []
    chatRun = { status: 'cancelled' }
    return Response.json({ status: 'cancelled' })
  }
  if (url.endsWith('/radar/collectors/preview')) return Response.json(preview)
  if (url.endsWith('/access')) {
    data.fleet[0].worktree_scope = body.worktree_scope
    data.fleet[0].registry_revision++
    data.fleet[0].approved_checkouts = (body.approved_checkouts ?? []).map((path: string) => ({
      path,
      available: true,
      error: null,
    }))
    return Response.json(data.fleet[0])
  }
  return Response.json({})
})
const initialWorkspace = { ...webWorkspace }
let base = initialWorkspace.apiBase + '/maxa/supervisor/v1'
function Domain({surface}:{surface:Surface}) {
 const {project}=usePlane()
 if(surface==='runs')return project?createElement(Runs,{project}):createElement(Fleet)
 if(surface==='memory')return project?createElement(Fragment,null,createElement(Access,{key:project.registry_revision,p:project}),createElement(ProjectRouting,{p:project}),createElement(MemoryStatus),createElement(DecisionAudit)):createElement(MemoryPanel)
 if(surface==='radar')return createElement(RadarPanel)
 if(surface==='sources')return createElement(Sources)
 if(surface==='channels')return createElement(Fragment,null,createElement(Channels),createElement(Storage),createElement(DecisionAudit))
 return createElement(Approvals)
}
const show = async (route: Surface, global = false) => {
  if (global)
    Object.assign(webWorkspace, {
      scope: 'global',
      workspaceBase: '/zen',
      projectId: null,
      apiBase: '/zen/api',
    })
  base = webWorkspace.apiBase + '/maxa/supervisor/v1'
  await render(route)
}
const render = (surface: Surface='approvals') =>act(async()=>root.render(createElement(StrictMode,null,
    createElement(TestBell),
    surface==='approvals'?createElement(ApprovalsView):createElement(ServiceScope,{children:createElement(Domain,{surface})})
)))
const button = (label: string) =>
  Array.from(host.querySelectorAll('button')).find((el) => el.textContent?.includes(label))!
const click = (label: string) => act(async () => button(label).click())
const session={session_key:'a',title:'测试',archived:false,checkout: '/alpha', checkout_branch: 'main', is_primary_checkout: true,
  execution_state: 'idle', locked_by_local_nvim: false,
  action_permissions: { can_send: true, can_cancel: true, can_answer_ask: true, read_only_reason: null, external_reply_target: null },origin_kind:'manual',session_mode:'chat',project_id:'a',channel:'web'} as const
async function showPanel(global=false){
  Object.assign(webWorkspace,{scope:global?'global':'project'})
  base=(global?webWorkspace.hostApiBase:webWorkspace.apiBase)+'/maxa/supervisor/v1'
  await act(async()=>root.render(createElement(SessionsPanel)))
}
const newChat=()=>click('新建')

async function openProjectTerminal() {
  const { ProjectTerminalTab } = await import('../ProjectTerminal')
  await act(async () => {
    // A successful recipe on an older supervisor selected the legacy ticket.
    useProjectTerminal.getState().connect(null, 'just build')
    root.render(
      createElement(ProjectTerminalTab, {
        target: { key: 'project', id: null },
        isActive: true,
      }),
    )
  })
}
beforeEach(() => {
  resetSummaries()
  useProjectTerminal.setState(useProjectTerminal.getInitialState(), true)
  localStorage.removeItem('zen:worktree-selection:v1')
  useTreeSelection.setState({projectId:undefined,checkout:undefined})
  useApprovalSelection.setState({id:'',all:false})
  Object.assign(webWorkspace, initialWorkspace)
  history.replaceState(null, '', '/')
  base = webWorkspace.apiBase + '/maxa/supervisor/v1'
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true
    },
    close(this: HTMLDialogElement) {
      this.open = false
    },
  })
  streams.length = sockets.length = writes.length = 0
  data = structuredClone(overview)
  failure = undefined
  fixture = undefined
  matchesCount = 3
  preview = chatRun = undefined
  meetingThread = meetingRuns = false
  settledMeeting = undefined
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){}}))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('zen', {
    getAppInfo: () => ({ runtime: 'web' }),
    getServerCapabilities: async () => ({ supportsSupervisor: true }),
  })
  vi.stubGlobal('fetch', http)
  vi.stubGlobal('EventSource', Stream)
  vi.stubGlobal('WebSocket', Socket)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  disposeAllTerminalSessions()
  host.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('coalesces resume events, repairs broken SSE promptly and limits healthy overview reads', async () => {
  vi.useFakeTimers()
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const reads = () => http.mock.calls.filter(([url]) => url.includes('/overview?')).length
  const resume = (sleep: number) => act(async () => {
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(sleep)
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    for (const event of ['focus', 'pageshow', 'online']) window.dispatchEvent(new Event(event))
    await vi.advanceTimersByTimeAsync(100)
  })
  await render()
  streams[0].onopen!()
  await resume(1_000)
  expect(reads()).toBe(1)
  streams[0].readyState = 2
  await resume(100)
  expect(streams[0].close).toHaveBeenCalledOnce()
  expect(streams).toHaveLength(2)
  expect(reads()).toBe(2)
  streams[1].onopen!()
  await resume(100)
  expect(reads()).toBe(2)
  await resume(16_000)
  expect(reads()).toBe(3)
  expect(streams).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(61_000)
  streams[1].onmessage!({ data: JSON.stringify({ type: 'heartbeat' }) })
  await resume(500)
  expect(reads()).toBe(3)
})

it('shares one read-only stream, links to the global inbox and reconnects without side effects', async () => {
  vi.useFakeTimers()
  await render()
  expect(host.textContent).toContain('本项目待拍板')
  expect(streams.map((stream) => stream.url)).toEqual([`${base}/events/stream`])
  await click('刷新')
  data.needs_you = [card]
  data.other_pending_count = 4
  await act(async () => {
    streams[0].onmessage!()
    await vi.advanceTimersByTimeAsync(180)
  })
  expect(button('通知').textContent).toContain('1')
  await click('通知');await act(async()=>{await vi.dynamicImportSettled()})
  expect(document.body.textContent).toContain('其他项目 4')
  await act(async () => {
    streams[0].onerror!()
    await vi.advanceTimersByTimeAsync(3100)
  })
  expect(streams[0].close).toHaveBeenCalled()
  expect(streams[1].url).toBe(`${base}/events/stream`)
  await act(async()=>[...document.querySelectorAll('button')].find(b=>b.textContent?.includes('其他项目'))!.click())
  expect(useApprovalSelection.getState().all).toBe(true)
  expect(navigateWorkspace).not.toHaveBeenCalled()
  expect(http.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true)
  expect(sockets).toHaveLength(0)
})

function editProfile(value: string, index = 0) {
  const field = host.querySelectorAll('textarea')[index]
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('presents the global AGENTS.md budget and opens a vault-relative note without a parallel editor', async () => {
  const open = vi.spyOn(useStore.getState(),'openNoteInPane').mockResolvedValue(undefined)
  await show('memory',true)
  expect(host.querySelector('h1')?.textContent).toBe('长期记忆')
  expect(host.textContent).toContain('mpr_1')
  expect(host.textContent).toContain('~/.maxa/AGENTS.md')
  expect(host.textContent).toContain('2,345 / 3,600 字符')
  expect(host.querySelector('progress')?.value).toBe(2345)
  expect(host.querySelector('textarea')).toBeNull()
  await click('在知识库中打开 AGENTS.md')
  expect(open).toHaveBeenCalledWith(useStore.getState().activePaneId,'AGENTS.md')
  expect(writes).toHaveLength(0)
})

it('routes pending memory proposals to filtered approvals',async()=>{
  await show('memory',true)
  await click('待决修订提案 · 2')
  await render('approvals')
  expect(http.mock.calls.some(([url])=>url.includes('/approvals?')&&url.includes('kind=memory_write'))).toBe(true)
})

it('shows the pinned document and revision diff, then announces a drifted memory approval', async () => {
  data.needs_you = [
    {
      ...card,
      kind: 'memory_write',
      prompt: {
        target: 'global_agents',
        pinned_sha256:'41235fbd278a',
        source_mandate_id: 'mnd_test',
        operations: [{ op: 'patch', old_text: 'old', new_text: '新内容𠮷' }],
        matched_entries: [{ op_index: 0, matched_entry: 'old', entry_sha256: 'hash' }],
      },
    },
  ]
  await show('approvals')
  const inbox = host
  for (const value of ['~/.maxa/AGENTS.md', '− old', '+ 新内容𠮷', '41235fbd278a', 'mnd_test'])
    expect(inbox.textContent).toContain(value)
  failure = { status: 409, error: 'memory_entry_drifted' }
  await click('批准并立即续跑')
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('原条目已被更新，请刷新核对')
  expect(writes).toHaveLength(1)
})

it.each(['rollback', 'reject'])(
  'shows collector diffs and samples, and rolls back via advertised %s',
  async (id) => {
    data.needs_you = [
      {
        ...card,
        kind: 'radar_upgrade',
        prompt: {
          source_id: 'repo',
          risk_tier: 'high',
          choices: [{ id: 'approve' }, { id }],
          diff: { collector_yaml_diff: '+ interval: 10', parser_py_diff: '- old parser' },
          shadow_samples: [1, 2, 3].map((n) => ({
            lead_id: String(n),
            title: `样本 ${n}`,
            url: 'https://example.org',
          })),
        },
      },
    ]
    await show('approvals')
    for (const value of ['high', '+ interval: 10', '- old parser', '样本 3', '批准并立即续跑'])
      expect(host.textContent).toContain(value)
    await click('拒绝并填理由')
    editProfile('撤销', 1)
    await click('确认拒绝')
    expect(writes[0].body).toMatchObject({ choice_id: id })
  },
)

it('shows scores, scoped shadow leads, receipts and collector health', async () => {
  await show('radar')
  expect(host.textContent).toContain('94%')
  await click('影子样本')
  expect(host.textContent).toContain('影子样本 A')
  expect(writes).toHaveLength(0)
  await click('有用')
  await act(async () =>
    Array.from(host.querySelectorAll<HTMLButtonElement>('li button'))
      .find((b) => b.textContent === '噪音')!
      .click(),
  )
  await click('收入 alpha')
  await show('sources')
  expect(host.textContent).toContain('observe (2/3)')
  expect(host.textContent).toContain('70.0%')
  await click('立即抓取')
  await click('暂停')
  await click('回滚')
  expect(writes.map((w) => w.body)).toEqual([
    { verdict: 'useful' },
    { verdict: 'noise' },
    { project_id: 'a' },
    {},
    { status: 'paused' },
    { status: 'observe', rollback: true },
  ])
})

it('announces the research cap and shows the launch ID after an explicit retry', async () => {
  await show('radar')
  failure = { status: 429, error: 'deep_research_monthly_cap_exceeded' }
  await click('Deep Research')
  expect(host.textContent).toContain('本月预算已达上限')
  failure = undefined
  await click('Deep Research')
  expect(host.textContent).toContain('queued · dr_1')
})

it('settles with guidance, removes badge and shows read-only history', async () => {
  data.needs_you = [{ ...card, prompt: { title: '外部操作' } }]
  await show('approvals')
  expect(button('通知').textContent).toContain('1')
  expect(host.textContent).toContain('不可逆')
  editProfile('先核对范围')
  expect(writes).toHaveLength(0)
  await click('批准并立即续跑')
  expect(writes[0]).toEqual({
    url: base + '/approvals/req%201/resolve',
    body: {
      actor_id: 'zennotes-web',
      channel: 'web',
      choice_id: 'approve',
      values: null,
      text: '先核对范围',
    },
  })
  expect(button('通知').textContent).not.toMatch(/\d/)
  await click('已处理')
  expect(host.textContent).toContain('授权确认')
  expect(host.querySelector('textarea')).toBeNull()
  expect(button('批准')).toBeUndefined()
  expect(button('拒绝')).toBeUndefined()
})
it('requires reason and honors advertised reject id', async () => {
  data.needs_you = [card]
  await show('approvals')
  await click('拒绝并填理由')
  expect(button('确认拒绝').disabled).toBe(true)
  editProfile('取消本次', 1)
  await click('确认拒绝')
  expect(writes[0].body).toMatchObject({ choice_id: 'reject', text: '取消本次' })
})
it('submits takeover cancel directly without opening reject modal', async () => {
  data.needs_you = [
    {
      ...card,
      kind: 'takeover',
      prompt: {
        title: '后台任务中断待确认',
        choices: [
          { id: 'approve', label: '重新排队执行' },
          { id: 'cancel', label: '取消本次任务' },
        ],
      },
    },
  ]
  await show('approvals')
  await click('取消本次任务')
  expect(host.querySelector('[role="dialog"]')).toBeNull()
  expect(writes[0].body).toMatchObject({ choice_id: 'cancel' })
})
it('requires confirmation before registering observe candidates', async () => {
  data.unmanaged_candidates = [{ name: 'Beta', path: '/beta', exists: true }]
  await show('runs', true)
  expect(writes).toHaveLength(0)
  vi.mocked(confirmApp).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await click('纳管 · observe')
  expect(writes).toHaveLength(0)
  await click('纳管 · observe')
  expect(writes[0].body).toMatchObject({ confirm: true, project_root: '/beta' })
})
it('uses the deployment API in single-project mode without needing a slug', async () => {
  const original = { ...webWorkspace }
  try {
    Object.assign(webWorkspace, { mode: 'legacy', apiBase: '/single/api', projectId: null })
    data.fleet[0].zennotes_slug = null
    expect(projectApiBase(data.fleet[0])).toBe('/single/api')
    await show('runs')
    expect(http.mock.calls.map(([url]) => url)).not.toContain('/single/api/maxa/pipelines')
  } finally {
    Object.assign(webWorkspace, original)
  }
})

it('sends a text reply only for an explicit ask submission', async () => {
  data.needs_you = [{ ...card, kind: 'ask', prompt: { title: '如何处理？' } }]
  await show('approvals')
  editProfile('  明天继续  ')
  expect(writes).toHaveLength(0)
  await click('提交回复')
  expect(writes[0].body).toMatchObject({ text: '明天继续', choice_id: null, channel: 'web' })
})

it('does not probe the supervisor when capabilities report it unavailable', async () => {
  Object.assign(window.zen, { getServerCapabilities: async () => ({ supportsSupervisor: false }) })
  await render()
  expect(button('通知')).toBeDefined()
  expect(host.textContent).toContain('未配置或离线')
  expect(http).not.toHaveBeenCalled()
  expect(streams).toHaveLength(0)
})

it('shows 503 offline without starting a stream or writing', async () => {
  http.mockResolvedValueOnce(new Response('{}', { status: 503 }))
  await render()
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('监督服务离线')
  expect(streams).toHaveLength(0)
  expect(writes).toHaveLength(0)
})

it('confirms the displayed registry revision, never retries a conflict, and exposes explicit overrule', async () => {
  data.decision_audit = [
    {
      id: 'log',
      target_ref: 'mnd_1',
      suite_id: 'triage',
      backend: 'decision',
      created_at: card.created_at,
      overruled_at: null,
      verdict: { action: 'closed_triage' },
    },
  ]
  await show('runs', true)
  const tier = host.querySelector('select')!
  const change = () =>
    act(async () => {
      tier.value = 'supervised'
      tier.dispatchEvent(new Event('change', { bubbles: true }))
    })
  vi.mocked(confirmApp).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await change()
  expect(writes).toHaveLength(0)
  await change()
  expect(host.textContent).toContain('版本已变化')
  failure = undefined
  expect(button('交还控制权')).toBeUndefined()
  await show('channels',true)
  expect(host.textContent).toContain('0.90 · 已收紧')
  await click('Overrule')
  expect(host.querySelector('dialog[open]')).not.toBeNull()
  expect(writes).toHaveLength(1)
  expect(button('确认纠正').disabled).toBe(true)
  await click('取消')
  expect(host.querySelector('dialog')).toBeNull()
  expect(writes).toHaveLength(1)
  await click('Overrule')
  editProfile('  需要重审  ')
  await act(async () => host.querySelector<HTMLInputElement>('dialog input[type=checkbox]')!.click())
  await click('确认纠正')
  expect(host.querySelector('dialog')).toBeNull()
  expect(writes).toEqual([
    { url: `${base}/projects/a/tier`, body: { automation_tier: 'supervised', revision: 15, confirm: true } },
    { url: `${base}/decisions/log/overrule`, body: { reason: '需要重审', wake_mandate: true } },
  ])
})

it('retains terminal focus, loads icons before fitting and forwards Esc, backtab and unselected copy', async () => {
  terminalEnvironment()
  const { Terminal } = await import('@xterm/xterm')
  const { FitAddon } = await import('@xterm/addon-fit')
  const open = vi.spyOn(Terminal.prototype, 'open')
  const fit = vi.spyOn(FitAddon.prototype, 'fit').mockImplementation(() => {})
  const copy = vi.fn()
  Object.assign(window.zen, { clipboardWriteText: copy })
  let loaded!: () => void
  const load = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        loaded = resolve
      }),
  )
  const old = Object.getOwnPropertyDescriptor(document, 'fonts')
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load } })
  try {
    await show('runs')
    await openProjectTerminal()
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(load).toHaveBeenCalledWith('14px "Symbols Nerd Font Mono"')
    expect(fit).not.toHaveBeenCalled()
    const viewport = host.querySelector<HTMLElement>('[aria-label="Neovim 终端画布"]')!
    Object.defineProperties(viewport, { clientWidth: { value: 800 }, clientHeight: { value: 500 } })
    await act(async () => loaded())
    await act(async () => sockets[0].onopen!())
    const term = open.mock.contexts[0]
    if (!(term instanceof Terminal)) throw Error('terminal not mounted')
    expect(term.options.fontFamily).toContain('Symbols Nerd Font Mono')
    const panel = host.querySelector<HTMLElement>('[data-terminal-tab="project"]')!
    expect(panel).toBeTruthy()
    expect(host.querySelector('dialog')).toBeNull()
    fit.mockClear()
    await click('全屏')
    expect(panel.className).toContain('w-screen')
    expect(panel.querySelector('header')?.textContent).not.toContain('隐藏（保活）')
    expect(document.activeElement).toBe(term.textarea)
    await click('退出全屏')
    expect(fit.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(sockets).toHaveLength(1)
    sockets[0].send.mockClear()
    const leaked = vi.fn()
    const events = ['keydown', 'keyup', 'keypress']
    const key = (key: string, keyCode: number, extra: KeyboardEventInit = {}) =>
      act(() => {
        term.textarea!.dispatchEvent(
          new KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true, ...extra }),
        )
      })
    for (const name of events) window.addEventListener(name, leaked)
    try {
      key('Escape', 27)
      key('Tab', 9, { shiftKey: true })
      const chord = { ctrlKey: true, shiftKey: true, code: 'KeyC' }
      key('C', 67, chord)
      expect(sockets[0].send.mock.calls.map(([s]) => JSON.parse(s).data)).toEqual(['\x1b', '\x1b[Z', '\x03'])
      vi.spyOn(term, 'hasSelection').mockReturnValue(true)
      vi.spyOn(term, 'getSelection').mockReturnValue('selected')
      key('C', 67, chord)
      expect(copy).toHaveBeenCalledWith('selected')
      expect(sockets[0].send).toHaveBeenCalledTimes(3)
      for (const name of events)
        act(() => {
          term.textarea!.dispatchEvent(
            new KeyboardEvent(name, { key: '/', charCode: 47, bubbles: true, cancelable: true }),
          )
        })
      expect(leaked).not.toHaveBeenCalled()
      expect(panel.isConnected).toBe(true)
    } finally {
      for (const name of events) window.removeEventListener(name, leaked)
    }
    await click('断开')
    expect(sockets[0].close).toHaveBeenCalledOnce()
  } finally {
    if (old) Object.defineProperty(document, 'fonts', old)
    else Reflect.deleteProperty(document, 'fonts')
  }
})

it('consumes DEC and ANSI DECRQM without uncaught errors or synthetic terminal input', async () => {
  terminalEnvironment()
  const { Terminal } = await import('@xterm/xterm')
  const open = vi.spyOn(Terminal.prototype, 'open')
  await show('runs')
  await openProjectTerminal()
  await act(async () => {
    await vi.dynamicImportSettled()
  })
  const term = open.mock.contexts[0]
  if (!(term instanceof Terminal)) throw new Error('Expected the live xterm instance')
  await act(async () => sockets[0].onopen!())
  sockets[0].send.mockClear()
  const uncaught = vi.fn()
  window.addEventListener('error', uncaught)
  try {
    // xterm parses writes asynchronously. Verify the parser reaches the trailing text.
    await new Promise<void>((resolve) => term.write('\x1b[?2026$p\x1b[4$pOK', resolve))
    expect(uncaught).not.toHaveBeenCalled()
    expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe('OK')
    expect(sockets[0].send).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener('error', uncaught)
  }
})

it.each([4001, 4002])(
  'only tickets on explicit click, reports %i and detaches without a kill',
  async (code) => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const visual = Object.assign(new EventTarget(), {
      height: window.innerHeight - 240,
      scale: 1,
      offsetTop: 0,
    })
    vi.stubGlobal('visualViewport', visual)
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(pointer: coarse)',
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
    }))
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    )
    const { Terminal } = await import('@xterm/xterm')
    const open = vi.spyOn(Terminal.prototype, 'open')
    const prototype = HTMLDialogElement.prototype
    Object.assign(prototype, {
      showModal(this: HTMLDialogElement) {
        this.open = true
      },
      close(this: HTMLDialogElement) {
        this.open = false
      },
    })
    await show('runs')
    expect(host.querySelector('dialog')).toBeNull()
    expect(writes).toHaveLength(0)
    await openProjectTerminal()
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(writes).toEqual([
      {
        url: `${base}/project-terminal/ticket`,
        body: { origin: location.origin },
      },
    ])
    expect(host.querySelector('[data-terminal-tab="project"]')).not.toBeNull()
    expect(host.querySelector('dialog')).toBeNull()
    expect(sockets).toHaveLength(1)
    expect(sockets[0].url).toBe(`ws://${location.host}${base}/terminal?ticket=t%2B1`)
    expect(sockets[0].binaryType).toBe('arraybuffer')
    expect(open).toHaveBeenCalledTimes(1)
    const term = open.mock.contexts[0]
    if (!(term instanceof Terminal)) throw new Error('Expected the live xterm instance')
    expect(term.unicode.activeVersion).toBe('11')
    expect(host.querySelector('[data-terminal-tab="project"] .xterm')).not.toBeNull()
    await act(async () => sockets[0].onopen!())
    expect(sockets[0].send).toHaveBeenCalledWith(
      JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }),
    )
    term.resize(1001, 2)
    expect(sockets[0].send).toHaveBeenCalledWith(JSON.stringify({ type: 'resize', cols: 1000, rows: 2 }))
    const clip = vi.fn()
    Object.assign(window.zen, { clipboardWriteText: clip })
    for (const byte of new TextEncoder().encode('ab\x1b[2;1H中\x1b]52;c;dGVzdA==\x07\x1b[1;2HZ')) {
      sockets[0].onmessage!({ data: Uint8Array.of(byte).buffer })
    }
    await new Promise<void>((resolve) => term.write('', resolve))
    expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe('aZ')
    expect(term.buffer.active.getLine(1)?.translateToString(true)).toBe('中')
    expect(clip).not.toHaveBeenCalled()
    await click('Esc')
    expect(sockets[0].send).toHaveBeenCalledWith(JSON.stringify({ type: 'input', data: '\x1b' }))
    const keys = host.querySelectorAll<HTMLButtonElement>('[aria-label="终端辅助按键"] button')
    await act(async () => Array.from(keys).find((b) => b.textContent === 'Ctrl')!.click())
    await click('↑')
    expect(sockets[0].send).toHaveBeenCalledWith(JSON.stringify({ type: 'input', data: '\x1b[1;5A' }))
    term.input('中')
    expect(sockets[0].send).toHaveBeenCalledWith(JSON.stringify({ type: 'input', data: '中' }))
    visual.height = window.innerHeight
    act(() => {
      visual.dispatchEvent(new Event('resize'))
    })
    expect(host.querySelector('[aria-label="终端辅助按键"]')).toBeNull()
    act(() => sockets[0].onclose!({ code }))
    expect(button('重新连接')).toBeTruthy()
    expect(host.querySelector('[data-terminal-tab="project"]')?.textContent).toContain(
      code === 4001 ? '其他窗口' : '实例已退出',
    )
    await click('断开')
    expect(sockets[0].close).toHaveBeenCalled()
    expect(writes).toHaveLength(1)
  },
)

it.each([true,false])('mounts independent tools read-only (global %s)', async global=>{
  for (const surface of ['approvals','channels','memory','runs','sources'] as const) {
    await show(surface,global)
    expect(host.querySelector('h1,h2,section,article')).not.toBeNull()
    expect(host.querySelector('dialog[open]')).toBeNull()
  }
  expect(writes).toHaveLength(0);expect(sockets).toHaveLength(0)
  expect(button('通知').getAttribute('aria-label')).toBe(global?'通知':'通知 · 其他项目有待拍板')
  if(!global)expect(http.mock.calls.some(([url])=>url.includes('/approvals?project_id=a'))).toBe(true)
})
it('keeps the conversation tied to the primary checkout even when another host is ready', async () => {
  await showPanel()
  expect(writes).toHaveLength(0)
  await newChat()
  expect(host.querySelector('dialog [aria-label="目标 Worktree"]')).toBeTruthy()
  expect(host.querySelector('dialog [aria-label="执行角色"]')).toBeTruthy()
})
it('excludes checkboxes for repository, locks main for listed and saves exact access CAS', async () => {
  await show('memory')
  const form = () => host.querySelector('form[aria-label="项目授权"]')!
  const checkboxes = () => form().querySelectorAll<HTMLInputElement>('input[type=checkbox]')
  expect(button('保存授权').disabled).toBe(true)
  expect(button('保存授权').textContent).toBe('保存授权')
  expect(checkboxes()).toHaveLength(0)
  await act(async () => form().querySelector<HTMLInputElement>('[value=listed]')!.click())
  expect(checkboxes()).toHaveLength(1)
  expect(form().textContent).toContain('主根锁定')
  await act(async () => checkboxes()[0].click())
  vi.mocked(confirmApp).mockResolvedValueOnce(true)
  await click('保存授权')
  expect(writes[0]).toEqual({
    url: base + '/projects/a/access',
    body: {
      revision: 15,
      confirm: true,
      automation_tier: 'observe',
      worktree_scope: 'listed',
      approved_checkouts: ['/alpha', '/dev'],
    },
  })
  expect(button('保存授权').disabled).toBe(true)
  await act(async () => form().querySelector<HTMLInputElement>('[value=repository]')!.click())
  expect(checkboxes()).toHaveLength(0)
  vi.mocked(confirmApp).mockResolvedValueOnce(true)
  await click('保存授权')
  expect(writes[1].body).not.toHaveProperty('approved_checkouts')
})
it('keeps project memory scoped to the current Vault, not global preferences',async()=>{
  const open=vi.spyOn(useStore.getState(),'openNoteInPane').mockResolvedValue(undefined)
  await show('memory')
  expect(host.querySelector('progress')?.value).toBe(600)
  expect(host.textContent).not.toContain('2,345 / 3,600')
  await click('在知识库中打开 AGENTS.md')
  expect(open).toHaveBeenCalledWith(useStore.getState().activePaneId,'AGENTS.md')
  expect(writes).toHaveLength(0)
})
it('does not swallow host shortcuts or steal focus while writing guidance',async()=>{
 data.needs_you=[card];await show('approvals')
 const editor=host.querySelector('textarea')!;editor.focus()
 for(const key of ['/','k']){const e=new KeyboardEvent('keydown',{key,metaKey:key==='k',bubbles:true,cancelable:true});editor.dispatchEvent(e);expect(e.defaultPrevented).toBe(false);expect(document.activeElement).toBe(editor)}
})
it('dispatches with the selected authorized checkout and role only on submit', async () => {
  await showPanel();await newChat()
  const tree = host.querySelector<HTMLSelectElement>('select[aria-label="目标 Worktree"]')!
  act(() => {
    tree.value = '/dev'
    tree.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(host.querySelector('dialog textarea,dialog [aria-label="会话标题"]')).toBeNull()
  expect(writes).toHaveLength(0)
  await click('创建会话')
  expect(writes).toEqual([{url:base+'/sessions',body:{scope:'project',project_id:'a',checkout:'/dev',default_role:'@default',session_kind:'single_role'}}])
})
function input(selector: string, value: string) {
  const el = host.querySelector<HTMLInputElement>(selector)!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('ignores obsolete fragments and reuses a single approvals tab across navigation', async()=>{
  const original=useStore.getState(),leaf=makeLeaf()
  try {
   useStore.setState({workspaceRestored:true,workspaceTransitioning:false,paneLayout:leaf,activePaneId:leaf.id})
   history.replaceState(null,'','/zen/p/alpha/#supervisor')
   await act(async()=>root.render(createElement(TestBell)))
   const pane=()=>findLeaf(useStore.getState().paneLayout,leaf.id)!
   expect(pane().tabs).toEqual([])
   await act(async()=>openApprovals())
   expect(pane().activeTab).toBe(APPROVALS_TAB_PATH)
   await act(async()=>useStore.getState().openNoteInPane(leaf.id, 'notes/demo.md'))
   await act(async()=>openApprovals())
   expect(pane().tabs.filter(t=>t===APPROVALS_TAB_PATH)).toHaveLength(1)
  }finally{act(()=>useStore.setState(original,true))}
})
it('limits notification previews to five and dismisses them with Escape without navigation',async()=>{
 data.needs_you=Array.from({length:8},(_,i)=>({...card,project_id:'__global__',request_id:String(i)}))
 await show('approvals',true);await click('通知');await act(async()=>{await vi.dynamicImportSettled()})
 const popover=document.querySelector('[aria-label="快速拍板"]')!
 expect(popover.querySelectorAll('article')).toHaveLength(5)
 await act(async()=>{document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))})
 expect(popover.querySelectorAll('article')).toHaveLength(0)
 expect(navigateWorkspace).not.toHaveBeenCalled();expect(writes).toHaveLength(0)
})
it.each(['running', 'queued', 'waiting_ask', 'failed', 'idle'] as const)(
  'guards session mutations independently from host state: %s', (execution_state) => {
    const item = { ...session, execution_state }
    expect(lockedSession(item)).toBe(['queued', 'running', 'waiting_ask'].includes(execution_state))
    expect(lockedSession({ ...item, locked_by_local_nvim: true })).toBe(true)
  },
)

it.each(['reassign', 'dismiss'])(
  'shows structured inbox metadata and sends %s explicitly',
  async (action) => {
    data.needs_you = [
      {
        ...card,
        kind: 'ask',
        mandate_id: null,
        project_id: '__global__',
        prompt: { title: '分拣', context: { confidence: 0.7275 } },
      },
    ]
    await show('approvals', true)
    expect(host.querySelector('article')!.textContent).toContain('全局总控')
    expect(host.querySelector('dd')!.textContent).toContain('73%')
    expect(host.textContent).not.toContain('__global__')
    expect(host.querySelector('article pre')).toBeNull()
    expect(button('确认分拣').disabled).toBe(true)
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="分拣至项目"]')!
    act(() => {
      select.value = 'a'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(writes).toHaveLength(0)
    await click(action === 'dismiss' ? '忽略/关闭' : '确认分拣')
    expect(writes[0].body).toMatchObject({
      choice_id: action,
      values: action === 'dismiss' ? null : ['a'],
      text: null,
    })
  },
)

it('validates preview inputs and invalidates an earlier success after either failure shape', async () => {
  await show('sources')
  expect(button('试抓预览').disabled).toBe(true)
  input('form input[pattern]', 'source')
  expect(button('试抓预览').disabled).toBe(true)
  input('form input:not([type]):not([pattern])', 'owner/repo')
  preview = {
    sanitized: true,
    http_status: 200,
    item_count: 1,
    dedup_count: 1,
    sample_items: [{ dedup_key: 'x', title: 'ok' }],
  }
  await click('试抓预览')
  expect(host.textContent).toContain('试抓完成')
  for (const result of [
    { ok: false, error: '上游拒绝' },
    { http_status: 502, error: '网关错误' },
  ]) {
    preview = { ...preview, ...result, ok: 'ok' in result ? false : true }
    await click('试抓预览')
    expect(host.querySelector('[role=alert]')!.textContent).toContain(result.error)
    expect(host.textContent).not.toContain('试抓完成')
    expect(button('创建采集源').disabled).toBe(true)
  }
})

it('inspects the first visible project and expands quiet observe projects on filter', async () => {
  const quiet = data.fleet[0]
  quiet.checkouts.forEach((c) => {
    c.host_state = 'sleeping'
  })
  data.fleet.push({
    ...quiet,
    project_id: 'b',
    name: 'Beta',
    zennotes_slug: 'beta',
    automation_tier: 'supervised',
  })
  await show('runs', true)
  expect(host.querySelector('.sv-inspect h2')?.textContent).toContain('Beta')
  expect(Array.from(host.querySelectorAll('button')).some((b) => b.textContent === 'autonomous')).toBe(false)
  await click('observe')
  expect(host.querySelector('.sv-fleet details[open]')).toBeTruthy()
  expect(host.querySelector('.sv-inspect h2')?.textContent).toContain('Alpha')
  data.fleet.pop()
  await act(async () => root.render(null))
  await show('runs', true)
  await click('supervised')
  expect(host.querySelector('.sv-inspect')).toBeNull()
  expect(host.textContent).toContain('暂无匹配记录')
})

it('filters home counts before slicing and uses decision summaries and quota hints', async () => {
  data.needs_you = Array.from({ length: 4 }, (_, i) => ({ ...card, request_id: String(i) }))
  data.decision_audit = [
    {
      id: 'dec_secret',
      suite_id: 'suite',
      backend: 'test',
      target_ref: '__global__',
      verdict: {},
      verdict_summary: '已核实',
      created_at: card.created_at,
      overruled_at: null,
    },
  ]
  data.agy_quota.message = 'quota_node_missing'
  await show('approvals',true)
  input('input[aria-label="筛选待拍板"]','授权确认')
  expect(host.querySelectorAll('.sv-list')).toHaveLength(4)
  input('input[aria-label="筛选待拍板"]','已核实')
  expect(host.querySelectorAll('.sv-list')).toHaveLength(0)
  await show('channels',true)
  expect(host.textContent).toContain('已核实')
  expect(host.textContent).not.toMatch(/dec_secret|quota_node_missing|__global__/)
})

function terminalEnvironment() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  )
}

it.each([
  ['ready', '就绪'], ['sleeping', '休眠'], ['starting', '启动中'], ['degraded', '异常'],
] as const)('shows %s host and occupancy without attaching a terminal', async (state, label) => {
  const tree = data.fleet[0].checkouts[0]
  tree.host_state = state
  tree.occupancy = { session_key: 'a', title: '评审', origin_kind: 'manual', execution_state: 'waiting_ask' }
  await show('runs')
  expect(host.textContent).toContain('宿主' + label)
  expect(host.textContent).toContain('等待拍板 · 评审')
  expect(button('接管')).toBeUndefined()
  expect(writes).toHaveLength(0)
  expect(sockets).toHaveLength(0)
})

it('opens a meeting in a chat tab without a terminal ticket',
  async () => {
    data.fleet[0].automation_tier = 'supervised'
    const open=vi.spyOn(useStore.getState(),'openNoteInPane').mockResolvedValue(undefined)
    await showPanel()
    await newChat()
    expect(host.querySelector('dialog [aria-label="执行角色"]')).toBeTruthy()
    expect(http.mock.calls.some(([url]) => url.includes('/meetings/'))).toBe(false)
    await click('多角色会议')
    expect(
      http.mock.calls.filter(([url]) => url === base + '/meetings/catalog?project_id=alpha'),
    ).toHaveLength(1)
    const modal = host.querySelector('dialog')!
    for (const text of ['规格评审', '核对需求与架构', '需人工最终裁决', '@architect', '@reviewer'])
      expect(modal.textContent).toContain(text)
    expect(modal.querySelector('[value=terminal]')).toBeNull()
    expect(button('创建会议').disabled).toBe(false)
    expect(modal.querySelector('textarea')).toBeNull()
    await act(async () => modal.querySelector<HTMLInputElement>('input[type=checkbox]')!.click())
    await click('创建会议')
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(writes).toEqual([
      {
        url: base + '/sessions',
        body: {
          project_id: 'a',
          checkout: '/alpha',
          meeting_type: pack.type,
          scope: 'project',
          session_kind: 'meeting',
          members: ['architect', 'reviewer'],
        },
      },
    ])
    expect(sockets).toHaveLength(0)
    expect(open).toHaveBeenCalledWith(expect.any(String),expect.stringMatching(/^zen:\/\/chat\//))
  },
)

it.each([true, false])(
  'only submits statutory meeting verdicts with optional guidance (global=%s)',
  async (global) => {
    data.needs_you = [
      {
        ...card,
        kind: 'meeting_verdict',
        prompt: {
          meeting_type: pack.type,
          summary: '主持意见',
          pipeline_ref: 'pipeline-a',
          schedule: 'booking',
          artifact_preview: '白板内容',
          verdicts: pack.verdicts,
          choices: [{ id: 'approve' }],
        },
      },
    ]
    await show('approvals', global)
    await click('会议裁决')
    const article = host.querySelector('article')!
    for (const label of ['主持意见', 'pipeline-a', 'booking', '白板内容', pack.type, ...pack.verdicts])
      expect(article.textContent).toContain(label)
    expect(button('批准并立即续跑')).toBeUndefined()
    editProfile('请核对范围')
    await click('REVISE_SPEC')
    expect(writes).toHaveLength(1)
    expect(writes[0].body).toMatchObject({ choice_id: 'REVISE_SPEC', text: '请核对范围' })
    await click('已处理')
    expect(host.querySelector('article textarea,article button:not([data-copy-btn])')).toBeNull()
    expect(host.querySelector('article')?.textContent).toContain('REVISE_SPEC')
  },
)

it('filters scheduled and direct meetings as one source and displays the meeting receipt', async () => {
  meetingRuns = true
  await show('runs')
  const src = host.querySelector<HTMLSelectElement>('select[aria-label="来源"]')!
  expect(src.textContent).toContain('多角色会议')
  await act(async () => {
    src.value = 'meeting'
    src.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const table = host.querySelector('tbody')!
  expect(table.textContent).toContain('meeting 记录')
  expect(table.textContent).toContain('meeting_schedule 记录')
  expect(table.textContent).not.toContain('chat 记录')
  for (const label of [pack.type, 'APPROVE_SPEC', minutesPath])
    expect(host.querySelector('.sv-inspect')?.textContent).toContain(label)
  expect(writes).toHaveLength(0)
})

it('sends WeCom tests through the bridge even when ice_broken is false and renders last_error prominently', async () => {
  data.channel_health.wecom = {
    configured: true,
    ws_connected: true,
    ice_broken: false,
    notify_enabled: true,
    ask_enabled: false,
    owner_count: 1,
    last_ping_at: null,
    last_error: 'wecom errcode=40001 invalid credential',
  }
  await show('channels', true)
  expect(writes).toHaveLength(0)
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('wecom errcode=40001 invalid credential')
  const testBtn = button('发送测试回执')
  expect(testBtn.disabled).toBe(false)
  await click('发送测试回执')
  expect(writes).toEqual([{ url: base + '/channels/test-receipt', body: { channel: 'wecom' } }])
  expect(sockets).toHaveLength(0)
})

it('saves and clears Telegram and WeCom display names through PUT /channels/settings', async () => {
  data.channel_health = {
    bridge_stale: false,
    received_at: card.created_at,
    telegram: {
      configured: true,
      polling_healthy: true,
      bot_username: 'maxa_bot',
      display_name: '原 TG',
      private_topics_enabled: true,
      bound_topics_count: 1,
      last_poll_ok_at: card.created_at,
      last_error: null,
    },
    wecom: {
      configured: true,
      ws_connected: true,
      ice_broken: true,
      display_name: null,
      owner_count: 1,
      last_ping_at: card.created_at,
      last_error: null,
    },
  }
  await show('channels', true)
  input('[aria-label="Telegram 显示名称"]', 'Maxa 助手')
  const tgForm = host.querySelector('[aria-label="Telegram 显示名称"]')!.closest('form')!
  await act(async () => tgForm.querySelector<HTMLButtonElement>('button[type="submit"]')!.click())
  expect(writes[0]).toEqual({
    url: base + '/channels/settings',
    body: { channel: 'telegram', display_name: 'Maxa 助手' },
  })
  input('[aria-label="Telegram 显示名称"]', '   ')
  await act(async () => tgForm.querySelector<HTMLButtonElement>('button[type="submit"]')!.click())
  expect(writes[1]).toEqual({
    url: base + '/channels/settings',
    body: { channel: 'telegram', display_name: null },
  })
  input('[aria-label="企业微信显示名称"]', '企微助理')
  const wecomForm = host.querySelector('[aria-label="企业微信显示名称"]')!.closest('form')!
  await act(async () => wecomForm.querySelector<HTMLButtonElement>('button[type="submit"]')!.click())
  expect(writes[2]).toEqual({
    url: base + '/channels/settings',
    body: { channel: 'wecom', display_name: '企微助理' },
  })
  expect(host.textContent).toContain('项目主题由后端按项目别名自动创建与同步')
  expect(host.querySelector('input[aria-label="话题名称"]')).toBeNull()
  expect(button('解除绑定')).toBeUndefined()
  expect(button('关联新话题')).toBeUndefined()
  expect(button('创建并关联专属话题')).toBeUndefined()
  const tgNotify = host.querySelector<HTMLInputElement>('input[aria-label="Telegram 接收通知"]')!
  const tgAsk = host.querySelector<HTMLInputElement>('input[aria-label="Telegram 接收提问/拍板"]')!
  const wcNotify = host.querySelector<HTMLInputElement>('input[aria-label="企业微信 接收通知"]')!
  const wcAsk = host.querySelector<HTMLInputElement>('input[aria-label="企业微信 接收提问/拍板"]')!
  expect(tgNotify.checked).toBe(true)
  expect(tgAsk.checked).toBe(true)
  expect(wcNotify.checked).toBe(true)
  expect(wcAsk.checked).toBe(true)
  await act(async () => tgNotify.click())
  expect(writes[3]).toEqual({
    url: base + '/channels/settings',
    body: { channel: 'telegram', notify_enabled: false },
  })
  await act(async () => wcAsk.click())
  expect(writes[4]).toEqual({
    url: base + '/channels/settings',
    body: { channel: 'wecom', ask_enabled: false },
  })
})

const page = (items: object[], next_cursor: string | null = null, total_count = items.length) => ({
  items,
  next_cursor,
  total_count,
  has_more: !!next_cursor,
})
const selectValue = async (label: string, value: string) =>
  act(async () => {
    const el = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!
    el.value = value
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
const pickIconOption = async (label: string, value: string) => {
  await act(async () => {
    host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click()
  })
  await act(async () => {
    host.querySelector<HTMLButtonElement>(`[role="listbox"] [role="option"][data-value="${value}"]`)!.click()
  })
}
it('refreshes all restored tab titles once without sockets and clears only display metadata on logout', async () => {
  const previous = useStore.getState()
  const layout = useChatLayout.getState()
  const leaf = makeLeaf(['note.md', chatTabPath('background')], 'note.md')
  try {
    useStore.setState({ paneLayout: leaf, activePaneId: leaf.id, workspaceRestored: true })
    useChatLayout.setState({ sides: { background: 'overlay', docked: 'dock' } })
    await render()
    await click('刷新')
    const lookups = http.mock.calls.filter(([url]) => url === base + '/sessions/titles')
    expect(lookups).toHaveLength(1)
    expect(lookups[0][1]?.method).toBe('POST')
    expect(JSON.parse(String(lookups[0][1]?.body))).toEqual({ session_keys: ['background', 'docked'] })
    expect(sockets).toHaveLength(0)
    expect(useSessionTitles.getState()).toMatchObject({ background: '后台会话', docked: '停靠会话' })
    expect(readTabMetadata()).toEqual({
      titles: { background: '后台会话', docked: '停靠会话' },
      summaries: { background: { role: '@reviewer' } },
    })
    act(() => { window.dispatchEvent(new Event('zn:workspace-logout')) })
    expect(readTabMetadata()).toEqual({ titles: {}, summaries: {} })
  } finally {
    act(() => {
      useChatLayout.setState(layout, true)
      useStore.setState(previous, true)
    })
  }
})

it.each([['清理待处理', 'pending'], ['清理全部审批', 'all']])('previews and confirms %s explicitly', async (label, scope) => {
  await show('approvals')
  await click(label)
  const url = base + '/approvals/cleanup'
  const body = { project_id: 'a', status_scope: scope }
  expect(writes).toEqual([{ url, body: { ...body, dry_run: true } }])
  await click('确认清理')
  expect(writes[1]).toEqual({ url, body: { ...body, dry_run: false, confirm: true, export_archive: true } })
})

it('clears settlement tracking and refreshes badge and pending rows immediately on approvals_cleaned', async () => {
  vi.useFakeTimers()
  data.needs_you = [card]
  await show('approvals')
  act(() => settleAsk('old-ask'))
  expect(button('通知').textContent).toContain('1')
  data.needs_you = []
  data.other_pending_count = data.global_needs_you_count = 0
  await act(async () => streams[0].onmessage!({ data: JSON.stringify({ type: 'approvals_cleaned' }) }))
  expect(useSettled.getState().size).toBe(0)
  expect(button('通知').getAttribute('aria-label')).toBe('通知')
  expect(button('通知').getAttribute('aria-expanded')).toBe('false')
  expect(host.querySelector('.sv-approvals')?.textContent).not.toContain('授权确认')
})

it('previews settled approvals with a pinned scope, refuses empty cleanup, and confirms explicitly', async () => {
  data.needs_you = [card]
  await show('approvals')
  expect(button('删除记录')).toBeUndefined()
  await click('已处理')
  await click('7天')
  await act(async () => input('[aria-label="搜索已处理审批"]', 'x+y'))
  expect(http.mock.calls.at(-1)?.[0]).toContain('q=x%2By&days=7')
  matchesCount = 0
  await click('清理已处理记录')
  expect(host.querySelector('dialog[open]')?.textContent).toContain('无需清理')
  expect(button('确认清理').disabled).toBe(true)
  await click('取消')
  matchesCount = 5
  await click('清理已处理记录')
  expect(host.querySelector('dialog[open]')?.textContent).toContain('精确命中 5 条')
  expect(host.textContent).toContain('预检风险提示')
  expect(writes.map((w) => w.body)).toEqual(
    Array(2).fill({ status_scope: 'settled', project_id: 'a', older_than_days: 7, dry_run: true }),
  )
  await click('确认清理')
  expect(writes.at(-1)).toEqual({
    url: base + '/approvals/cleanup',
    body: { status_scope: 'settled', project_id: 'a', older_than_days: 7, dry_run: false, confirm: true, export_archive: true },
  })
  await click('删除记录')
  expect(writes).toHaveLength(3)
  await click('确认删除')
  expect(writes.at(-1)?.url).toBe(base + '/approvals/req%201?confirm=true')
})

it('opens a cross-worktree session through a virtual tab, not a supervisor fragment',async()=>{
  const open = vi.spyOn(useStore.getState(),'openNoteInPane').mockResolvedValue(undefined)
  await showPanel();await newChat()
  await click('创建会话')
  expect(open).toHaveBeenCalledWith(expect.any(String),'zen://chat/a')
})
it('loads only selected run detail, pages by cursor and offers deletion only for terminal runs', async () => {
  const run = (run_id: string, status: string) => ({
    project_id: 'a',
    run_id,
    status,
    summary: run_id,
    has_log: true,
    log_bytes: 400,
    started_at: card.created_at,
  })
  fixture = ({ pathname, searchParams }) => {
    if (pathname.endsWith('/runs'))
      return searchParams.get('cursor')
        ? page([run('Second', 'running')], null, 2)
        : page([run('First', 'completed')], 'b', 2)
    if (pathname.includes('/runs/'))
      return { ...run(pathname.split('/').at(-1)!, 'completed'), log_redacted: '单行日志' + pathname }
  }
  await show('runs')
  await click('加载更多')
  expect(host.textContent).toContain('单行日志')
  expect(http.mock.calls.filter(([url]) => url.includes('/runs/')).map(([url]) => url)).toEqual([
    base + '/runs/First',
  ])
  await click('Second')
  expect(host.textContent).toContain('/runs/Second')
  expect([...host.querySelectorAll('td button')].filter((b) => b.textContent === '删除')).toHaveLength(1)
  await selectValue('运行清理范围', 'older_than_days')
  await click('批量清理')
  expect(writes[0]).toEqual({
    url: base + '/runs/cleanup',
    body: { project_id: 'a', scope: 'older_than_days', older_than_days: 7, dry_run: true },
  })
})
it.each([
  ['runs', false, 'single'],
  ['runs', false, 'batch'],
  ['runs', true, 'single'],
  ['runs', true, 'batch'],
] as const)('never requests removed run details on %s (global=%s, %s)', async (route, global, mode) => {
  const removed = {
    project_id: 'a',
    run_id: 'gone',
    status: 'cancelled',
    summary: '待清理',
    started_at: card.created_at,
  }
  const survivor = { ...removed, run_id: 'kept', status: 'running', summary: '保留记录' }
  const after = () =>
    writes.some(
      (w) =>
        w.url.endsWith('/runs/gone?confirm=true') ||
        (w.url.endsWith('/runs/cleanup') && (w.body as { confirm?: boolean }).confirm),
    )
  const staleReads: string[] = []
  fixture = ({ pathname }) => {
    if (pathname.endsWith('/runs')) return page(after() ? [survivor] : [removed, survivor])
    if (pathname.endsWith('/runs/gone')) {
      if (after()) staleReads.push(pathname)
      return { ...removed, log_redacted: '原始日志' }
    }
    if (pathname.endsWith('/runs/kept')) return { ...survivor, log_redacted: '保留日志' }
  }
  await show(route, global)
  expect(host.textContent).toContain('原始日志')
  if (mode === 'single') {
    const runDelete = [...host.querySelectorAll<HTMLButtonElement>('button')].findLast(
      (b) => b.textContent === '删除',
    )!
    await act(async () => runDelete.click())
    expect(host.querySelector('dialog')?.textContent).toContain('删除运行记录')
    await click('确认删除')
  } else {
    await click('批量清理')
    await click('确认清理')
  }
  expect(after()).toBe(true)
  expect(staleReads).toEqual([])
  expect(host.textContent).toContain('保留日志')
})

it('defaults to hidden noise, preserves archival feedback, and makes collector purging opt-in', async () => {
  await show('radar')
  expect(http.mock.calls.some(([url]) => url.includes('hide_noise=1'))).toBe(true)
  await click('归档隐藏')
  expect(writes[0].body).toEqual({ archived: true })
  await click('一键归档')
  expect(writes[1].body).toEqual({ project_id: 'a', scope: 'noise_and_inbox', dry_run: true })
  await click('取消')
  await show('sources')
  await click('删除采集源')
  const check = host.querySelector<HTMLInputElement>('dialog input[type=checkbox]')!
  expect(check.checked).toBe(false)
  expect(check.closest('label')?.textContent).toContain('同步清理该源未入箱历史线索')
  expect(host.querySelector('dialog')?.textContent).toContain('.maxa/inbox/')
  act(() => check.click())
  expect(writes).toHaveLength(2)
  await click('确认删除')
  expect(writes[2].url).toBe(base + '/radar/collectors/repo?confirm=true&purge_leads=true')
})
it('shows a missing document without navigating to a nonexistent file',async()=>{
  fixture=({pathname})=>pathname.endsWith('/memory/overview')?{global:{...agentsDocument,exists:false},project:null,pending_proposals_count:0}:undefined
  await show('memory',true)
  expect(button('在知识库中打开 AGENTS.md').disabled).toBe(true)
  expect(host.textContent).toContain('尚未创建 AGENTS.md')
  expect(writes).toHaveLength(0)
})
it('reads paged decisions, previews 30 days by default and warns before full audit cleanup', async () => {
  await show('channels', true)
  await selectValue('裁决题组', 'radar_score')
  expect(http.mock.calls.some(([url]) => url.includes('/decisions?suite_id=radar_score'))).toBe(true)
  await click('预览并清理')
  expect(writes[0]).toEqual({
    url: base + '/storage/cleanup',
    body: { target: 'decision_audit', older_than_days: 30, dry_run: true },
  })
  await click('取消')
  await selectValue('裁决清理范围', '')
  await click('预览并清理')
  expect(host.querySelector('dialog')?.textContent).toContain('月度费用统计')
  await click('确认清理')
  expect(writes[2].body).toEqual({
    target: 'decision_audit',
    dry_run: false,
    confirm: true,
    export_archive: true,
  })
  expect(host.textContent).toContain('/archives/log.jsonl.gz')
})

function textarea(selector: string, value: string) {
  const el = host.querySelector<HTMLTextAreaElement>(selector)!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('submits an untitled auto conversation once without a separate message or confirmation', async () => {
  await showPanel(true)
  await newChat()
  expect(host.querySelector('dialog [aria-label="会话标题"]')).toBeNull()
  await click('自动判断')
  expect(button('创建并发送').disabled).toBe(true)
  textarea('dialog textarea', '请组织需求评审')
  await click('创建并发送')
  expect(writes).toEqual([
    {
      url: base + '/sessions',
      body: {
        scope: 'global',
        session_kind: 'auto',
        initial_message: '请组织需求评审',
      },
    },
  ])
  expect(confirmApp).not.toHaveBeenCalled()
  expect(host.querySelector('dialog')).toBeNull()
})

it('does not expose the retired Chat subview or route', async()=>{
  await show('approvals')
  expect(host.querySelector('.sv-chat')).toBeNull()
  expect(host.textContent).not.toContain('项目对话')
  expect(isWorkspaceTool('zen://chat/a')).toBe(false)
  expect(isWorkspaceTool('zen://supervisor')).toBe(false)
})
it('discloses config facts first and resolves directly before the collapsed raw payload', async () => {
  data.needs_you = [
    {
      ...card,
      kind: 'config_change',
      prompt: {
        title: '新建规则',
        summary: '每周巡检',
        action: 'cron.create',
        target_kind: 'cron',
        target_id: 'report',
        rationale: '复盘',
        capsules: [1, 2, 3, 4].map((i) => ({ label: '参数', value: String(i) })),
        raw_excerpt: '{"plain":"text"}',
        payload: { prompt: '不可丢失' },
      },
    },
  ]
  await show('approvals')
  const article = host.querySelector('article')!
  const details = article.querySelector('details')!
  expect(article.querySelectorAll('.sv-pill')).toHaveLength(4)
  expect(article.textContent).toContain('动作：新建')
  expect(article.querySelector('ol')).toBeNull()
  expect(details.open).toBe(false)
  expect(details.textContent).toContain('不可丢失')
  expect(details.querySelector('dl')?.textContent).toContain('{"plain":"text"}')
  expect(
    button('批准并应用').compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  await click('批准并应用')
  expect(writes[0].body).toMatchObject({ choice_id: 'approve' })
})

it('renders per-account quota with reset instants, fractional pools, stale errors and explicit refresh', async () => {
  data.agy_quota = {
    status: 'complete',
    cached_at_ms: Date.now(),
    stale: true,
    accounts: [
      {
        account_id: 'primary',
        is_default: true,
        groups: [],
        status: 'complete',
        stale: true,
        last_error_message: '连接超时',
        pools: {
          gemini: {
            '5h': { id: 'gemini-5h', window: '5h', remaining_fraction: 0.842, reset_at: 1797865000 },
          },
          '3p': { weekly: { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.006 } },
        },
      },
      { account_id: 'second', is_default: false, groups: [], stale: false, status: 'unavailable' },
    ],
  }
  await show('channels', true)
  for (const phrase of [
    'primary',
    'second',
    'Gemini 池',
    'Claude · GPT 三方池',
    '0.6%',
    '缓存于',
    '展示上次缓存快照',
    '连接超时',
    new Date(1797865000000).toLocaleString('zh-CN'),
  ])
    expect(host.textContent).toContain(phrase)
  await click('立即刷新')
  expect(writes).toEqual([{ url: base + '/quota/refresh', body: {} }])
})

it('shows the quota POST immediately, ignores older overviews, and reloads on named quota_updated', async () => {
  const at = Date.now()
  const sample = (offset: number, remaining: number) => ({
    status: 'complete' as const,
    cached_at_ms: at + offset,
    groups: [{ name: 'test', buckets: [{ id: 'gemini-5h', window: '5h' as const, remaining_fraction: remaining / 100 }] }],
  })
  data.agy_quota = sample(0, 20)
  await show('channels', true)
  const reads = () => http.mock.calls.filter(([url]) => url.endsWith('/overview')).length
  const before = reads()
  const response = Promise.withResolvers<Response>()
  http.mockImplementationOnce(async (url, init) => {
    expect(url).toBe(base + '/quota/refresh')
    expect(init?.method).toBe('POST')
    return response.promise
  })
  await click('立即刷新')
  expect(button('刷新中…').disabled).toBe(true)
  await act(async () => response.resolve(Response.json(sample(10000, 52))))
  expect(reads()).toBeGreaterThan(before)
  expect(host.textContent).toContain('已刷新配额')
  expect(host.textContent).toContain('52%')
  expect(host.textContent).toContain(new Date(at + 10000).toLocaleString('zh-CN'))
  data.agy_quota = sample(20000, 81)
  await act(async () => {
    streams[0].dispatchEvent(new MessageEvent('quota_updated', { data: '{}' }))
  })
  expect(host.textContent).toContain('81%')
  expect(host.textContent).toContain(new Date(at + 20000).toLocaleString('zh-CN'))
  http.mockResolvedValueOnce(new Response('{}', { status: 500 }))
  await click('立即刷新')
  expect(host.querySelector('.sv-notice[role=alert]')?.textContent).toContain('500')
  expect(button('立即刷新').disabled).toBe(false)
})

it('renders Antigravity and Codex quota cards side-by-side, merges dual quota_updated SSE, and folds unconfigured providers', async () => {
  const nowMs = Date.now()
  const resetIso = '2026-12-30T19:00:00Z'
  data.agy_quota = {
    status: 'complete',
    cached_at_ms: nowMs,
    accounts: [
      {
        account_id: 'agy-main',
        is_default: true,
        status: 'complete',
        stale: false,
        groups: [],
        pools: {
          gemini: { '5h': { id: 'gemini-5h', pool: 'gemini', window: '5h', remaining_fraction: 0.72 } },
        },
      },
    ],
  }
  data.codex_quota = {
    status: 'ok',
    stale: false,
    updated_at: nowMs,
    default_account_id: 'default',
    pools: {
      codex: {
        '5h': { id: 'codex-5h', pool: 'codex', window: '5h', remaining_fraction: 0.88, remaining_percent: 88, reset_at: resetIso },
        weekly: { id: 'codex-weekly', pool: 'codex', window: 'weekly', remaining_fraction: 0.95, remaining_percent: 95 },
      },
    },
    accounts: [
      {
        account_id: 'default',
        is_default: true,
        status: 'ok',
        stale: false,
        updated_at: nowMs,
        plan_type: 'plus',
        credits: { has_credits: true, unlimited: false, balance: '30565.83' },
        pools: {
          codex: {
            '5h': { id: 'codex-5h', pool: 'codex', window: '5h', remaining_fraction: 0.88, remaining_percent: 88, reset_at: resetIso },
            weekly: { id: 'codex-weekly', pool: 'codex', window: 'weekly', remaining_fraction: 0.95, remaining_percent: 95 },
          },
        },
      },
    ],
  }
  await show('channels', true)
  const agySection = host.querySelector('[data-quota-provider="antigravity"]')!
  const codexSection = host.querySelector('[data-quota-provider="codex"]')!
  expect(agySection.getAttribute('data-quota-configured')).toBe('true')
  expect(codexSection.getAttribute('data-quota-configured')).toBe('true')
  expect(agySection.textContent).toContain('Antigravity / agy')
  expect(agySection.textContent).toContain('72%')
  expect(codexSection.textContent).toContain('OpenAI / codex')
  expect(codexSection.textContent).toContain('Codex 池')
  expect(codexSection.textContent).toContain('88%')
  expect(codexSection.textContent).toContain('95%')
  expect(codexSection.querySelector('[data-quota-plan]')?.textContent).toBe('plus')
  expect(codexSection.querySelector('[data-quota-credits]')?.textContent).toContain('30565.83')
  expect(codexSection.textContent).toContain(new Date(resetIso).toLocaleString('zh-CN'))
  expect(codexSection.textContent).toContain(new Date(nowMs).toLocaleString('zh-CN'))

  // Dual SSE payload updates both providers independently.
  const nextAgy = { ...data.agy_quota, cached_at_ms: nowMs + 5000, accounts: [{ ...data.agy_quota.accounts![0], pools: { gemini: { '5h': { id: 'gemini-5h', pool: 'gemini' as const, window: '5h' as const, remaining_fraction: 0.64 } } } }] }
  const nextCodex = { ...data.codex_quota, updated_at: nowMs + 5000, accounts: [{ ...data.codex_quota.accounts![0], credits: { has_credits: true, unlimited: false, balance: '30100.00' }, pools: { codex: { '5h': { id: 'codex-5h', pool: 'codex' as const, window: '5h' as const, remaining_fraction: 0.51, remaining_percent: 51 } } } }] }
  data.agy_quota = nextAgy
  data.codex_quota = nextCodex
  await act(async () => {
    streams[0].dispatchEvent(
      new MessageEvent('quota_updated', { data: JSON.stringify({ agy_quota: nextAgy, codex_quota: nextCodex }) }),
    )
  })
  expect(host.querySelector('[data-quota-provider="antigravity"]')?.textContent).toContain('64%')
  expect(host.querySelector('[data-quota-provider="codex"]')?.textContent).toContain('51%')
  expect(host.querySelector('[data-quota-provider="codex"] [data-quota-credits]')?.textContent).toContain('30100.00')

  // Single-provider SSE merges codex_quota without dropping agy_quota.
  const newerCodex = { ...nextCodex, updated_at: nowMs + 10000, accounts: [{ ...nextCodex.accounts[0], pools: { codex: { '5h': { id: 'codex-5h', pool: 'codex' as const, window: '5h' as const, remaining_fraction: 0.42, remaining_percent: 42 } } } }] }
  data.codex_quota = newerCodex
  await act(async () => {
    streams[0].dispatchEvent(
      new MessageEvent('quota_updated', { data: JSON.stringify({ codex_quota: newerCodex }) }),
    )
  })
  expect(host.querySelector('[data-quota-provider="antigravity"]')?.textContent).toContain('64%')
  expect(host.querySelector('[data-quota-provider="codex"]')?.textContent).toContain('42%')

  // Combined refresh succeeds gracefully when Codex is unconfigured and folds/dims it.
  const unconfiguredCodex = { status: 'unavailable' as const, reason: 'quota_not_configured' }
  data.codex_quota = unconfiguredCodex
  http.mockImplementationOnce(async (url, init) => {
    expect(url).toBe(base + '/quota/refresh')
    expect(init?.method).toBe('POST')
    return Response.json({ agy_quota: nextAgy, codex_quota: unconfiguredCodex })
  })
  await click('立即刷新')
  expect(host.textContent).toContain('已刷新配额')
  const foldedCodex = host.querySelector('details[data-quota-provider="codex"]') as HTMLDetailsElement
  expect(foldedCodex).not.toBeNull()
  expect(foldedCodex.open).toBe(false)
  expect(foldedCodex.getAttribute('data-quota-configured')).toBe('false')
  expect(foldedCodex.style.opacity).toBe('0.6')
  expect(foldedCodex.textContent).toContain('未配置')
  expect(foldedCodex.textContent).not.toContain('quota_not_configured')
})

it('guards trigger retention, exports only on request and confirms a full database upgrade', async () => {
  fixture = ({ pathname }) =>
    pathname.endsWith('/storage/stats')
      ? {
          db_bytes: 100,
          tables: {},
          auto_vacuum_mode: 'none',
          vacuum_recommended: true,
          freelist_bytes: 40,
          reclaimable_ratio: 0.4,
        }
      : undefined
  await show('channels', true)
  expect(host.textContent).toContain('40.0%')
  const age = '[aria-label="历史触发去重日志保留天数"]'
  const trigger = host.querySelector<HTMLButtonElement>('[aria-label^="历史触发去重日志 ·"]')!
  input(age, '6')
  expect(trigger.disabled).toBe(true)
  input(age, '7')
  await act(async () => trigger.click())
  await act(async () => host.querySelector<HTMLInputElement>('dialog input[type=checkbox]')!.click())
  await click('确认清理')
  expect(writes[1].body).toEqual({
    target: 'trigger_log',
    older_than_days: 7,
    confirm: true,
    dry_run: false,
    export_archive: false,
  })
  vi.mocked(confirmApp).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await click('压缩回收磁盘空间')
  expect(writes).toHaveLength(2)
  await click('压缩回收磁盘空间')
  expect(writes[2]).toEqual({ url: base + '/storage/vacuum', body: { mode: 'full', confirm: true } })
  expect(host.textContent).toContain('回收 27 B')
})

it('pins tag and project metadata revisions, without changing permissions', async () => {
  fixture = ({ pathname }) =>
    pathname.endsWith('/tags')
      ? { items: [{ tag_id: 'repo', name: '代码', project_id: 'a', revision: 3, enabled: true }] }
      : undefined
  await show('memory')
  await click('编辑标签')
  input('dialog input[name=name]', '项目代码')
  await click('保存标签')
  expect(writes[0]).toMatchObject({ url: base + '/tags/repo', body: { name: '项目代码', base_revision: 3 } })
  textarea('[name=responsibility]', '项目职责')
  textarea('[name=keywords]', 'foo\nbar')
  await click('保存路由依据')
  expect(writes[1]).toEqual({
    url: base + '/projects/a/meta',
    body: {
      responsibility: '项目职责',
      routing_rules: { keywords: ['foo', 'bar'], scope_notes: '', exclusions: [] },
      base_revision: 15,
    },
  })
})

// In the workbench the badge keeps the shared supervisor feed mounted when the sidebar closes.
const renderSessions = (visible: boolean) => act(async () => {
  root.render(createElement(StrictMode, null,
    createElement(TestBell), visible && createElement(SessionsPanel)))
})
const sessionReads = () => http.mock.calls.filter(([url, init]) => !init?.method && url.includes('/sessions?'))
function delayedPage() {
  let resolve!: (result: object) => void
  const result = new Promise<object>((done) => { resolve = done })
  return { result, resolve }
}

it('reads immediately in StrictMode, publishes a page in one summary update and only debounces typing', async () => {
  vi.useFakeTimers()
  fixture = ({ pathname }) => pathname.endsWith('/sessions')
    ? page([session, { ...session, session_key: 'b', title: '另一个会话' }]) : undefined
  await renderSessions(false)
  const updates = vi.fn()
  const unsubscribe = useSummaries.subscribe(updates)
  try {
    await renderSessions(true)
    expect(sessionReads()).toHaveLength(1)
    expect(host.querySelectorAll('.zn-session-row')).toHaveLength(2)
    expect(updates).toHaveBeenCalledTimes(1)
    expect(Object.keys(updates.mock.calls[0][0])).toEqual(['a', 'b'])
    await selectValue('来源筛选', 'manual')
    expect(sessionReads()).toHaveLength(2)
    input('[aria-label="搜索会话"]', 'a')
    input('[aria-label="搜索会话"]', 'ab')
    await act(async () => { await vi.advanceTimersByTimeAsync(159) })
    expect(sessionReads()).toHaveLength(2)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(sessionReads()).toHaveLength(3)
    expect(sessionReads()[2][0]).toContain('q=ab')
  } finally {
    unsubscribe()
  }
})

it('renders cached rows while revalidating on remount and discards late results on logout', async () => {
  const pending = delayedPage()
  let response: object = page([session])
  fixture = ({ pathname }) => pathname.endsWith('/sessions') ? response : undefined
  await renderSessions(false)
  await renderSessions(true)
  await renderSessions(false)
  response = pending.result
  await renderSessions(true)
  expect(sessionReads()).toHaveLength(2)
  expect(host.textContent).toContain(session.title)
  expect(host.textContent).not.toContain('正在读取…')
  await act(async () => { window.dispatchEvent(new Event('zn:workspace-logout')) })
  expect(sessionReads()[1][1]?.signal?.aborted).toBe(true)
  await act(async () => pending.resolve(page([session])))
  expect(host.querySelector('.zn-session-row')).toBeNull()
  expect(useSummaries.getState()).toEqual({})
})

it('clears cached results and pending reads when the workspace identity changes', async () => {
  const pending = delayedPage()
  let response: object = page([session])
  fixture = ({ pathname }) => pathname.endsWith('/sessions') ? response : undefined
  await renderSessions(false)
  await renderSessions(true)
  await renderSessions(false)
  response = pending.result
  Object.assign(webWorkspace, { workspaceBase: '/zen/p/other' })
  await renderSessions(true)
  expect(host.querySelector('.zn-session-row')).toBeNull()
  await renderSessions(false)
  Object.assign(webWorkspace, initialWorkspace)
  await renderSessions(true)
  expect(sessionReads()[1][1]?.signal?.aborted).toBe(true)
  expect(host.querySelector('.zn-session-row')).toBeNull()
  await act(async () => pending.resolve(page([])))
})

it('shares a pending GET through remount and overview churn without overwriting live title or ask state', async () => {
  vi.useFakeTimers()
  const pending = delayedPage()
  fixture = ({ pathname }) => pathname.endsWith('/sessions') ? pending.result : undefined
  await renderSessions(false)
  await renderSessions(true)
  await renderSessions(false)
  await renderSessions(true)
  await act(async () => {
    streams[0].onmessage!({ data: JSON.stringify({type: 'session_meta_updated', session_key: 'a', title: '新标题'}) })
    streams[0].onmessage!({ data: JSON.stringify({type: 'session_runtime_changed', session_key: 'a',
      project_id: 'a', checkout: '/alpha', execution_state: 'waiting_ask', waiting_for: 'input'}) })
    await vi.advanceTimersByTimeAsync(6500)
  })
  expect(http.mock.calls.filter(([url]) => url.includes('/overview?'))).toHaveLength(2)
  expect(sessionReads()).toHaveLength(1)
  expect(sessionReads()[0][1]?.signal?.aborted).toBe(false)
  await act(async () => pending.resolve(page([session])))
  expect(host.querySelector('[aria-label="等待拍板"]')?.textContent).toContain('新标题')
  expect(useSummaries.getState().a.waiting_for).toBe('input')
  await act(async () => { await vi.advanceTimersByTimeAsync(6500) })
  expect(sessionReads()).toHaveLength(1)
})

it('requests just the next cursor, deduplicates, and preserves the tail cursor on a 30s head refresh', async () => {
  vi.useFakeTimers()
  const row = (key: string) => ({ ...session, session_key: key, title: key })
  let head = page([row('A'), row('B')], 'p2+/=', 5)
  fixture = ({ pathname, searchParams }) => {
    if (!pathname.endsWith('/sessions')) return
    switch (searchParams.get('cursor')) {
      case 'p2+/=': return page([row('B'), row('C'), row('D')], 'p3', 5)
      case 'p3': return page([row('E')], null, 6)
      default: return head
    }
  }
  const cursors = () => sessionReads().map(([url]) => new URL(url, location.origin).searchParams.get('cursor'))
  const rows = () => Array.from(host.querySelectorAll('.zn-session-row .font-medium[title]'), (s) => s.textContent)
  await renderSessions(false)
  await renderSessions(true)
  await click('加载更多')
  expect(cursors()).toEqual([null, 'p2+/='])
  expect(rows()).toEqual(['A', 'B', 'C', 'D'])
  head = page([row('New'), row('A')], 'new-head', 6)
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
  expect(cursors()).toEqual([null, 'p2+/=', null])
  expect(rows()).toEqual(['New', 'A', 'B', 'C', 'D'])
  await click('加载更多')
  expect(cursors()).toEqual([null, 'p2+/=', null, 'p3'])
  expect(rows()).toEqual(['New', 'A', 'B', 'C', 'D', 'E'])
  expect(button('加载更多')).toBeUndefined()
})

it('removes archived and deleted tail rows and refreshes only the head on membership changes', async () => {
  const tail = ['b', 'c', 'd'].map((key) => ({ ...session, session_key: key, title: key }))
  fixture = ({ pathname, searchParams }) => pathname.endsWith('/sessions')
    ? searchParams.has('cursor') ? page(tail, null, 4) : page([session], 'next', 4) : undefined
  await renderSessions(false)
  await renderSessions(true)
  await click('加载更多')
  const send = (event: object) => act(async () => { streams[0].onmessage!({ data: JSON.stringify(event) }) })
  await send({ type: 'session_meta_updated', session_key: 'b', meta: { archived: false, title: 'B' } })
  expect(sessionReads()).toHaveLength(2)
  await send({ type: 'session_meta_updated', session_key: 'b', meta: { archived: true } })
  expect(button('B')).toBeUndefined()
  await send({ type: 'session_deleted', session_key: 'c' })
  expect(button('c')).toBeUndefined()
  await send({ type: 'session_created', session_key: 'e' })
  expect(sessionReads()).toHaveLength(5)
  expect(sessionReads().filter(([url]) => url.includes('&cursor='))).toHaveLength(1)
  expect(button('d')).toBeTruthy()
})

it('opens the same seeded global assistant from session history without creating a thread', async()=>{
  const open=vi.spyOn(useStore.getState(),'openNoteInPane').mockResolvedValue(undefined)
  fixture=({pathname})=>pathname.endsWith('/sessions')?page([{...session,title:'OPC 总控助手',project_id:'__global__',session_key:'web:global:assistant',protected:false}]):undefined
  vi.useFakeTimers()
  await showPanel(true)
  await click('OPC 总控助手');await click('OPC 总控助手')
  expect(http.mock.calls.some(([url])=>url.includes('/sessions?scope=global'))).toBe(true)
  expect(open).toHaveBeenCalledWith(expect.any(String),'zen://chat/web%3Aglobal%3Aassistant')
  expect(writes).toHaveLength(0)
})

it('shows delete actions for OPC assistant and unbound channels, and disabled hint for bound project topics', async () => {
  const openMenu = async (title: string) => {
    const row = Array.from(host.querySelectorAll('.zn-session-row')).find((el) => el.textContent?.includes(title))
    expect(row).toBeTruthy()
    await act(async () => {
      row!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }))
    })
  }
  const menuButtons = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-ctx-menu] button'))

  fixture = ({ pathname }) =>
    pathname.endsWith('/sessions')
      ? page([
          { ...session, session_key: 'web:global:assistant', project_id: '__global__', title: 'OPC 总控助手', origin_kind: 'manual', channel: 'web', protected: false },
          { ...session, session_key: 'tg:private:inbox', project_id: '__global__', title: 'TG 收件箱', origin_kind: 'channel', channel: 'telegram', protected: false },
          { ...session, session_key: 'tg:private:topic:9', project_id: 'a', title: 'Alpha 话题', origin_kind: 'channel', channel: 'telegram', protected: true, protection_reason: 'active_project_topic_binding' },
        ])
      : undefined
  await showPanel(true)

  // 1. OPC assistant exposes rename, fork, and clickable delete.
  await openMenu('OPC 总控助手')
  const opcLabels = menuButtons().map((b) => b.textContent)
  expect(opcLabels.some((t) => t?.includes('重命名'))).toBe(true)
  expect(opcLabels.some((t) => t?.includes('分叉新会话'))).toBe(true)
  const opcDel = menuButtons().find((b) => b.textContent?.includes('删除会话'))
  expect(opcDel && !opcDel.disabled).toBe(true)

  // 2. Unbound/global channel session exposes reset + clickable delete with channel-specific confirmation.
  await openMenu('TG 收件箱')
  expect(menuButtons().some((b) => b.textContent?.includes('重置会话上下文'))).toBe(true)
  const chDel = menuButtons().find((b) => b.textContent?.includes('删除会话'))!
  expect(chDel.disabled).toBe(false)
  vi.mocked(confirmApp).mockResolvedValueOnce(true)
  await act(async () => {
    chDel.click()
  })
  expect(confirmApp).toHaveBeenLastCalledWith(
    expect.objectContaining({
      description: expect.stringContaining('若对应外部渠道后续收到新消息，将自动创建全新会话'),
    }),
  )
  expect(writes.some((w) => w.url.includes('/sessions/tg%3Aprivate%3Ainbox?confirm=true'))).toBe(true)

  // 3. Active bound project topic shows disabled delete with explicit hint.
  await openMenu('Alpha 话题')
  const boundDel = menuButtons().find((b) => b.textContent?.includes('删除会话'))!
  expect(boundDel.disabled).toBe(true)
  expect(boundDel.textContent).toContain('已绑定项目话题')
})

it('requests only global sessions initially and identifies the owning project in all-projects mode',async()=>{
  vi.useFakeTimers()
  fixture=({pathname})=>pathname.endsWith('/sessions')?page([session]):undefined
  await showPanel(true)
  const scope=host.querySelector<HTMLSelectElement>('select[aria-label="会话范围"]')!
  expect(scope.value).toBe('global')
  expect(Array.from(scope.options).map((o) => [o.value, o.textContent])).toEqual([
    ['global', '仅全局'],
    ['projects', '仅项目'],
    ['all', '所有'],
  ])
  expect(http.mock.calls.some(([url])=>url.includes('/sessions?scope=global'))).toBe(true)
  await selectValue('会话范围', 'projects')
  expect(http.mock.calls.some(([url])=>url.includes('/sessions?scope=projects'))).toBe(true)
  expect(host.querySelector('.zn-session-row')?.textContent).toContain('Alpha')
  await selectValue('会话范围', 'all')
  expect(http.mock.calls.some(([url])=>url.includes('/sessions?scope=all'))).toBe(true)
})

it('groups all origins, keeps cron sessions visible without cron rule management, and opens live channel sessions', async () => {
  const open = vi.spyOn(useStore.getState(), 'openNoteInPane').mockResolvedValue(undefined)
  fixture = ({pathname}) => pathname.endsWith('/sessions') ? page([
    { ...session, session_key: 'r', title: '定时检查', origin_kind: 'cron', execution_state: 'running' },
    { ...session, session_key: 'q', title: '渠道提问', origin_kind: 'channel', channel: 'wecom', execution_state: 'waiting_ask' },
    { ...session, session_key: 'm', title: '手动对话' },
    { ...session, session_key: 'd', title: '开发对话', checkout: '/dev' },
  ]) : undefined
  await showPanel()
  expect(host.querySelector('[aria-label="运行中"]')?.textContent).toContain('定时检查')
  expect(host.querySelector('[aria-label="等待拍板"]')?.textContent).toContain('渠道提问')
  expect(host.querySelector('[aria-label="最近会话"]')?.textContent).toContain('手动对话')
  expect(button('开发对话')).toBeUndefined()
  await click('渠道提问')
  expect(open).toHaveBeenCalledWith(expect.any(String), 'zen://chat/q')
  const originSelect = host.querySelector<HTMLSelectElement>('select[aria-label="来源筛选"]')!
  expect(originSelect).toBeTruthy()
  expect(Array.from(originSelect.options).map((o) => o.value)).toEqual([
    'all', 'manual', 'cron', 'channel', 'pipeline', 'derived',
  ])
  await click('全部工作树')
  expect(button('开发对话')).toBeTruthy()
  await selectValue('来源筛选', 'channel')
  expect(button('手动对话')).toBeUndefined()
  expect(button('渠道提问')).toBeTruthy()
  expect(button('定时规则')).toBeUndefined()
  await selectValue('来源筛选', 'cron')
  expect(button('定时检查')).toBeTruthy()
  expect(button('手动对话')).toBeUndefined()
  act(() => {
    streams[0].onmessage!({data:JSON.stringify({type:'session_meta_updated', session_key:'q',title:'自动标题'})})
    streams[0].onmessage!({data:JSON.stringify({type:'session_runtime_changed', session_key:'q',project_id:'a',checkout:'/alpha',execution_state:'failed'})})
  })
  expect(useSessionTitles.getState().q).toBe('自动标题')
  expect(useSummaries.getState().q.execution_state).toBe('failed')
})

it('shows the channel origin filter in both project and global scopes', async () => {
  fixture = ({pathname}) => pathname.endsWith('/sessions') ? page([
    { ...session, session_key: 'q', title: 'TG 消息', origin_kind: 'channel', channel: 'telegram', execution_state: 'idle' },
    { ...session, session_key: 'm', title: '手动对话' },
  ]) : undefined
  for (const global of [false, true]) {
    act(() => root.unmount())
    root = createRoot(host)
    await showPanel(global)
    expect(host.querySelector<HTMLSelectElement>('select[aria-label="来源筛选"]')).toBeTruthy()
    await selectValue('来源筛选', 'channel')
    expect(button('手动对话')).toBeUndefined()
    expect(button('TG 消息')).toBeTruthy()
  }
})

it('shows generation badge by default even with stale summary=1, expands without opening, survives downgrade, and collapses cleanly', async () => {
  const open = vi.spyOn(useStore.getState(), 'openNoteInPane').mockResolvedValue(undefined)
  useSummaries.setState({
    mg: { handoff_generation: 1 },
  })
  fixture = ({ pathname }) => {
    if (pathname.endsWith('/sessions')) {
      return page([
        {
          ...session,
          session_key: 'mg',
          leaf_save_id: 'save-g2',
          title: '6 项新需求方案对齐与分期实施',
          session_mode: 'meeting',
          is_group: true,
          meeting_type: 'default',
          group_member_count: 5,
          handoff_generation: 2,
        },
      ])
    }
    if (pathname.endsWith('/sessions/mg/generations')) {
      return {
        session_key: 'mg',
        total: 2,
        generations: [
          {
            save_id: 'save-g2',
            generation: 2,
            title: '6 项新需求方案对齐与分期实施',
            turn_count: 6,
            is_latest: true,
            read_only: false,
          },
          {
            save_id: 'save-g1',
            generation: 1,
            title: 'maxa 功能修复验证、实测与规格提升',
            turn_count: 4,
            is_latest: false,
            read_only: true,
          },
        ],
      }
    }
    return undefined
  }
  await showPanel()

  const toggle = () => host.querySelector<HTMLButtonElement>('button[data-generation-toggle]')
  expect(toggle()).not.toBeNull()
  expect(toggle()!.querySelector('svg')).not.toBeNull()
  expect(toggle()!.textContent).toContain('G2')
  expect(toggle()!.getAttribute('aria-expanded')).toBe('false')
  expect(host.querySelector('[data-generation-children="mg"]')).toBeNull()

  // Expand without opening the session tab.
  await act(async () => toggle()!.click())
  expect(open).not.toHaveBeenCalled()
  expect(toggle()!.getAttribute('aria-expanded')).toBe('true')
  expect(toggle()!.querySelector('svg')).not.toBeNull()
  expect(toggle()!.textContent).toContain('G2')
  const children = host.querySelector('[data-generation-children="mg"]')
  expect(children).not.toBeNull()
  expect(children!.textContent).toContain('G1')
  expect(children!.textContent).toContain('只读')

  // A stale downgrade (handoff_generation: 1) must not drop the toggle or trap the list open.
  act(() => {
    streams[0].onmessage!({
      data: JSON.stringify({
        type: 'session_meta_updated',
        session_key: 'mg',
        handoff_generation: 1,
      }),
    })
  })
  expect(useSummaries.getState().mg.handoff_generation).toBe(2)
  expect(toggle()).not.toBeNull()
  expect(toggle()!.getAttribute('aria-expanded')).toBe('true')
  expect(toggle()!.querySelector('svg')).not.toBeNull()
  expect(toggle()!.textContent).toContain('G2')

  // Collapse back cleanly without opening the session tab.
  await act(async () => toggle()!.click())
  expect(open).not.toHaveBeenCalled()
  expect(toggle()!.getAttribute('aria-expanded')).toBe('false')
  expect(toggle()!.querySelector('svg')).not.toBeNull()
  expect(host.querySelector('[data-generation-children="mg"]')).toBeNull()
})

it('renders GenerationHeaderMenu and SourceBadge popovers in document.body portal with explicit zIndex/bg, syncs gen label, and switches historical generation', async () => {
  const onSelect = vi.fn()
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  const endpoint = `${base}/maxa/supervisor/v1/sessions/mg-portal`
  fixture = ({ pathname }) => {
    if (pathname.endsWith('/sessions/mg-portal/generations')) {
      return {
        session_key: 'mg-portal',
        total: 2,
        generations: [
          {
            save_id: 'save-p2',
            generation: 2,
            title: '6 项新需求方案对齐与分期实施',
            turn_count: 20,
            is_latest: true,
            read_only: false,
          },
          {
            save_id: 'save-p1',
            generation: 1,
            title: 'maxa 功能修复验证、实测与规格提升',
            turn_count: 4,
            is_latest: false,
            read_only: true,
          },
        ],
      }
    }
    return undefined
  }
  const sourceSession = {
    ...session,
    session_key: 'mg-portal',
    origin_kind: 'pipeline' as const,
    origin: {
      kind: 'pipeline' as const,
      pipeline_slug: 'skybreak-zero-product-launch',
      pipeline_ref: 'skybreak-zero-product-launch#P1',
    },
  }
  const scrollAncestor = document.createElement('div')
  const unrelatedScroll = document.createElement('div')
  const mount = document.createElement('div')
  scrollAncestor.appendChild(mount)
  host.append(scrollAncestor, unrelatedScroll)
  const localRoot = createRoot(mount)
  try {
    await act(async () => {
      localRoot.render(
        createElement(
          Fragment,
          null,
          createElement(GenerationHeaderMenu, {
            endpoint,
            leafSaveId: 'save-p2',
            currentGeneration: 1,
            totalGenerations: 2,
            onSelect,
          }),
          createElement(SourceBadge, { session: sourceSession, header: true }),
        ),
      )
    })

    const trigger = mount.querySelector<HTMLButtonElement>('[data-generation-trigger]')!
    expect(trigger.textContent).toContain('第 1 代')

    await act(async () => {
      trigger.click()
      await Promise.resolve()
    })

    const popover = document.body.querySelector<HTMLElement>('[data-anchored-popover]')
    expect(popover).not.toBeNull()
    expect(popover!.parentElement).toBe(document.body)
    expect(mount.querySelector('[data-anchored-popover]')).toBeNull()
    expect(popover!.style.zIndex).toBe('200')
    expect(popover!.style.backgroundColor).toBe('rgb(var(--z-bg))')
    expect(trigger.textContent).toContain('第 2 代')
    expect(popover!.textContent).toContain('会话代级 · 共 2 代')

    // Scrolling an unrelated container must not close the popover before click.
    act(() => {
      unrelatedScroll.dispatchEvent(new Event('scroll', { bubbles: false }))
    })
    expect(document.body.querySelector('[data-anchored-popover]')).not.toBeNull()

    // Clicking the historical G1 entry switches to G1 and closes the popover.
    const g1Btn = popover!.querySelector<HTMLButtonElement>('[data-gen-option="save-p1"]')!
    await act(async () => {
      g1Btn.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      g1Btn.click()
    })
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect.mock.calls[0][0]).toBe('save-p1')
    expect(onSelect.mock.calls[0][1]).toMatchObject({ save_id: 'save-p1', generation: 1, is_latest: false })
    expect(document.body.querySelector('[data-anchored-popover]')).toBeNull()

    // Scrolling the trigger's own ancestor closes an open popover.
    await act(async () => {
      trigger.click()
      await Promise.resolve()
    })
    expect(document.body.querySelector('[data-anchored-popover]')).not.toBeNull()
    act(() => {
      scrollAncestor.dispatchEvent(new Event('scroll', { bubbles: false }))
    })
    expect(document.body.querySelector('[data-anchored-popover]')).toBeNull()

    // SourceBadge popover also portals to body with zIndex=200 and opaque bg, and its button click fires.
    const sourceTrigger = mount.querySelector<HTMLButtonElement>('[data-source-badge="pipeline"]')!
    await act(async () => {
      sourceTrigger.click()
    })
    const sourcePopover = document.body.querySelector<HTMLElement>('[data-anchored-popover]')
    expect(sourcePopover).not.toBeNull()
    expect(sourcePopover!.parentElement).toBe(document.body)
    expect(sourcePopover!.style.zIndex).toBe('200')
    expect(sourcePopover!.style.backgroundColor).toBe('rgb(var(--z-bg))')
    const copyBtn = Array.from(sourcePopover!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('复制 ID'),
    )!
    expect(copyBtn).toBeTruthy()
    await act(async () => {
      copyBtn.click()
    })
    expect(writeText).toHaveBeenCalledWith('skybreak-zero-product-launch#P1')
  } finally {
    await act(async () => localRoot.unmount())
  }
})

it('submits one ordered batch and hides an externally settled ask without waiting for refresh', async () => {
  data.needs_you = [{ ...card, request_id:'worker_ask:b', kind:'ask', prompt:{title:'批量提问',mode:'batch',questions:[
    { id:'one', mode:'input', message:'目标' },
    { id:'two', mode:'choice', message:'颜色',choices:[[{label:'蓝',value:'blue'}]] },
  ]}}]
  await show('approvals')
  await click('提交回复')
  expect(writes).toHaveLength(0)
  textarea('[aria-label="目标"]','  项目  ')
  act(() => host.querySelector<HTMLInputElement>('input[value=blue]')!.click())
  await click('提交回复')
  expect(writes).toHaveLength(1)
  expect(writes[0].body).toMatchObject({text: JSON.stringify({answers:[{id:'one',text:'项目'},{id:'two',selected:'blue'}]})})
})

it.each(['SSE', 'WS', 'local'])('immediately clears both pending lists and the badge on %s settlement', async (source) => {
  vi.useFakeTimers()
  data.needs_you = [{ ...card, request_id: 'local_ask:7', kind: 'ask', prompt: { title: '本地问题', mode: 'input' } }]
  data.other_pending_count = 4
  await show('approvals')
  await click('通知')
  await act(async () => { await vi.dynamicImportSettled() })
  const quick = document.querySelector('[aria-label="快速拍板"]')!
  const pending = host.querySelector('.sv-approvals')!
  expect(quick.textContent).toContain('本地问题')
  expect(pending.textContent).toContain('本地问题')
  expect(button('通知').getAttribute('aria-label')).toBe('通知 · 1 项待拍板')
  const reads = () => http.mock.calls.filter(([url]) => url.includes('/overview?')).length
  const before = reads()
  const sse = () => streams[0].onmessage!({ data: JSON.stringify({ type: 'approval_settled', request_id: 'worker_ask:7' }) })
  act(() => {
    if (source === 'SSE') sse()
    else if (source === 'local') settleAsk('7')
    else new SessionChannel('chat', base).receive({ type: 'interaction.ask_closed', requestId: '7', sessionKey: 'chat', seq: 1 })
  })
  expect(reads()).toBe(before)
  expect(button('通知').getAttribute('aria-expanded')).toBe('false')
  expect(quick.textContent).not.toContain('本地问题')
  expect(pending.textContent).not.toContain('本地问题')
  expect(button('提交回复')).toBeUndefined()
  expect(button('通知').getAttribute('aria-label')).toBe('通知 · 其他项目有待拍板')
  const optimistic = currentOverview()
  expect(optimistic).toMatchObject({ needs_you: [], needs_you_count: 0, global_needs_you_count: 4, other_pending_count: 4 })
  act(sse)
  expect(currentOverview()).toBe(optimistic)
  // The fixtures still return the stale card from both overview and approvals.
  await act(async () => { await vi.advanceTimersByTimeAsync(150) })
  expect(reads()).toBe(before + 1)
  expect(currentOverview()?.global_needs_you_count).toBe(4)
  expect(pending.textContent).not.toContain('本地问题')
  expect(quick.textContent).not.toContain('本地问题')
  expect(writes).toHaveLength(0)
})

it('refreshes the handled tab and counts only global approvals on the global bell without leaking project approvals', async () => {
  vi.useFakeTimers()
  const globalCard = { ...card, request_id: 'req-global-1', project_id: '__global__', prompt: { ...card.prompt, title: '全局待拍板' } }
  const projectCard = { ...card, request_id: 'req-proj-1', project_id: 'a', prompt: { ...card.prompt, title: '项目待拍板' } }
  data.needs_you = [globalCard, projectCard]
  await show('approvals', true)
  await click('已处理')
  // Global bell excludes business project 'a' and counts only globalCard (1).
  expect(button('通知').getAttribute('aria-label')).toBe('通知 · 1 项待拍板')
  await click('通知')
  await act(async () => { await vi.dynamicImportSettled() })
  const quick = document.querySelector('[aria-label="快速拍板"]')!
  expect(quick.textContent).toContain('全局待拍板')
  expect(quick.textContent).not.toContain('项目待拍板')
  expect(quick.textContent).toContain('其他项目 1')

  settledMeeting = { ...globalCard, prompt: { title: '新处理的提问' } }
  await act(async () => settleAsk(globalCard.request_id))
  expect(host.querySelector('.sv-approvals')?.textContent).toContain('新处理的提问')
  // Plan A: once the global card is settled, global bell drops count to 0 and shows the cross-project dot.
  expect(button('通知').getAttribute('aria-label')).toBe('通知 · 其他项目有待拍板')

  // Business project SSE turn_done / approval_created must not fire desktop notices in global workspace.
  const { observeNotices } = await import('../sessions/summary')
  const seenNotices: string[] = []
  const stopNotices = observeNotices((ev) => seenNotices.push(`${ev.type}:${ev.request_id}`))
  try {
    streams[0].onmessage!({ data: JSON.stringify({ type: 'turn_done', request_id: 'td-proj', project_id: 'a', session_key: 'web:project:a:1', title: 'Proj Done' }) })
    streams[0].onmessage!({ data: JSON.stringify({ type: 'approval_created', request_id: 'ask-proj', project_id: 'a', session_key: 'web:project:a:1', title: 'Proj Ask' }) })
    streams[0].onmessage!({ data: JSON.stringify({ type: 'turn_done', request_id: 'td-glob', project_id: '__global__', session_key: 'web:global:1', title: 'Global Done' }) })
    expect(seenNotices).toEqual(['turn_done:td-glob'])
  } finally {
    stopNotices()
  }
})

it('changes the default checkout through the live switcher without touching tabs or a terminal', async () => {
  const { WorktreeSwitcher } = await import('../WorktreeSwitcher')
  const { useTreeSelection } = await import('../sessions/navigation')
  const layout = useStore.getState().paneLayout
  const checkout = data.fleet[0].checkouts[1]
  checkout.occupancy = { session_key: 'busy', title: '检查', origin_kind: 'channel', execution_state: 'waiting_ask' }
  checkout.locked_by_local_nvim = true
  try {
    await act(async () => root.render(createElement(WorktreeSwitcher)))
    await click('Alpha / main')
    expect(host.textContent).toContain('等待拍板 · 检查')
    expect(host.textContent).toContain('本地 Neovim 占用')
    await click('dev')
    expect(useTreeSelection.getState()).toEqual({projectId:'a',checkout:'/dev'})
    expect(JSON.parse(localStorage.getItem('zen:worktree-selection:v1') || '{}')).toEqual({ a: '/dev' })
    expect(host.textContent).toContain('Alpha / dev')
    expect(useStore.getState().paneLayout).toBe(layout)
    expect(writes).toHaveLength(0)
    expect(sockets).toHaveLength(0)
    await showPanel()
    await newChat()
    expect(host.querySelector<HTMLSelectElement>('select[aria-label="目标 Worktree"]')?.value).toBe('/dev')
  } finally {
    await act(async () => useTreeSelection.setState({projectId:undefined,checkout:undefined}))
  }
})

it('persists worktree selections per project, restores on reload, falls back when unavailable, and preserves memory on global clear', async () => {
  const { WorktreeSwitcher } = await import('../WorktreeSwitcher')
  setTreeSelection('a', '/dev')
  setTreeSelection('b', '/feat')
  expect(JSON.parse(localStorage.getItem('zen:worktree-selection:v1') || '{}')).toEqual({ a: '/dev', b: '/feat' })

  // Clearing in-memory state (e.g. switching to global scope in SessionsPanel) must not erase saved project memory.
  await act(async () => useTreeSelection.setState({ projectId: undefined, checkout: undefined }))
  expect(getSavedTree('a')).toBe('/dev')
  expect(getSavedTree('b')).toBe('/feat')

  await act(async () => root.render(createElement(WorktreeSwitcher)))
  expect(host.textContent).toContain('Alpha / dev')

  // Switching to global scope clears memory without losing project memory.
  await showPanel(true)
  expect(getSavedTree('a')).toBe('/dev')
  expect(useTreeSelection.getState()).toEqual({ projectId: undefined, checkout: undefined })

  // Unavailable saved checkout falls back to primary.
  localStorage.setItem('zen:worktree-selection:v1', JSON.stringify({ a: '/removed', b: '/feat' }))
  await act(async () => {
    useTreeSelection.setState({ projectId: undefined, checkout: undefined })
    Object.assign(webWorkspace, { scope: 'project', projectId: 'a', apiBase: '/zen/p/alpha/api', workspaceBase: '/zen/p/alpha' })
    root.render(createElement(WorktreeSwitcher))
  })
  expect(host.textContent).toContain('Alpha / main')
  expect(getSavedTree('b')).toBe('/feat')
})

it('defaults MeetingEditor to default meeting pack and supports keyboard and outside close on IconSelect', async () => {
  data.fleet[0].automation_tier = 'supervised'
  const defaultPack = {
    ...pack,
    type: 'default',
    display_name: '默认协作会话',
    icon: 'messages-square',
    require_human_verdict: false,
  }
  fixture = ({ pathname }) =>
    pathname.endsWith('/meetings/catalog') ? { items: [pack, defaultPack] } : undefined
  await showPanel()
  await newChat()
  await click('多角色会议')
  const trigger = host.querySelector<HTMLButtonElement>('dialog button[aria-label="会议类型"]')!
  expect(trigger.textContent).toContain('默认协作会话')
  expect(trigger.textContent).not.toContain('default')
  expect(trigger.querySelector('[data-meeting-icon="messages-square"]')).toBeTruthy()
  // No duplicate outer icon next to the trigger.
  expect(trigger.closest('.sv-field')!.querySelectorAll('[data-meeting-icon]')).toHaveLength(1)

  // Open via ArrowDown, move up to spec-review, select with Enter.
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  })
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  const listbox = host.querySelector<HTMLElement>('[role="listbox"]')!
  expect(listbox.style.position).toBe('fixed')
  const options = listbox.querySelectorAll('[role="option"]')
  expect(options).toHaveLength(2)
  expect(options[0].querySelector('[data-meeting-icon]')).toBeTruthy()
  expect(options[1].querySelector('[data-meeting-icon="messages-square"]')).toBeTruthy()
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
  })
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(trigger.textContent).toContain('规格评审')

  // Escape closes dropdown without closing modal.
  await act(async () => trigger.click())
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(host.querySelector('dialog')?.open).toBe(true)

  // Outside pointerdown closes dropdown.
  await act(async () => trigger.click())
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  await act(async () => {
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})

it('loads manager icons for meetings, renders aliases and icons without duplicate icons, and excludes every groupmanager from the single-role picker', async () => {
  const { roleToken, observeNotices } = await import('../sessions/summary')
  const defaultRole = { role_id: '@default', display_name: '默认助手', description: '', read_only: false, icon: 'bot' }
  const manager = {role_id:'custom-chair',display_name:'主持',description:'',read_only:false,tags:['groupmanager'],icon:'gavel'}
  const engineer = { ...manager, role_id: 'engineer', display_name: '工程师', tags: [], icon: 'cpu' }
  data.roles_catalog = [defaultRole, manager, { ...engineer, display_name: '' }]
  fixture = ({pathname}) => pathname.endsWith('/roles') ? page([defaultRole, manager, engineer, {...manager,role_id:'group-manager',icon:'users'}]) : undefined
  await showPanel()
  expect(http.mock.calls.some(([url])=>url.endsWith('/roles?include_groupmanager=true'))).toBe(true)
  expect(roleToken('custom-chair')).toBe('gavel')
  expect(roleToken('group-manager')).toBe('users')
  await newChat()
  const picker = host.querySelector<HTMLButtonElement>('button[aria-label="执行角色"]')!
  expect(picker.textContent).toContain('默认助手')
  expect(picker.textContent).not.toContain('@default')
  expect(picker.querySelector('[data-role-icon="bot"]')).toBeTruthy()
  expect(picker.closest('.sv-field')!.querySelectorAll('[data-role-icon]')).toHaveLength(1)
  await act(async () => picker.click())
  const options = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'))
  const values = options.map((option) => option.dataset.value)
  expect(values).not.toContain('@custom-chair')
  expect(values).toContain('@engineer')
  const engineerOption = options.find((option) => option.dataset.value === '@engineer')!
  expect(engineerOption.textContent).toContain('工程师')
  expect(engineerOption.textContent).not.toContain('@engineer')
  expect(engineerOption.querySelector('[data-role-icon="cpu"]')).toBeTruthy()
  const listener = vi.fn()
  const stop = observeNotices(listener)
  try {
    for (const field of ['body','text','message']) {
      streams[0].onmessage!({data:JSON.stringify({type:'human_notify',request_id:field,title:'标题',[field]:'通知正文'})})
      expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({message:'通知正文'}))
    }
  } finally { stop() }
})

it('keeps notification popover open when manually opened with zero pending approvals', async () => {
  vi.useFakeTimers()
  data.needs_you = []
  data.other_pending_count = 0
  await show('approvals')
  await click('通知')
  await act(async () => { await vi.dynamicImportSettled() })
  expect(button('通知').getAttribute('aria-expanded')).toBe('true')
  expect(document.querySelector('[aria-label="快速拍板"]')?.textContent).toContain('没有待拍板事项')
})

it('keeps notification popover open while approvals remain and auto-hides when the last one settles', async () => {
  vi.useFakeTimers()
  const first = { ...card, request_id: 'req-drain-1', kind: 'ask' as const, prompt: { title: '第一条拍板', mode: 'input' as const } }
  const second = { ...card, request_id: 'req-drain-2', kind: 'ask' as const, prompt: { title: '第二条拍板', mode: 'input' as const } }
  data.needs_you = [first, second]
  await show('approvals')
  await click('通知')
  await act(async () => { await vi.dynamicImportSettled() })
  expect(button('通知').getAttribute('aria-expanded')).toBe('true')

  act(() => settleAsk('req-drain-1'))
  expect(button('通知').getAttribute('aria-expanded')).toBe('true')
  expect(document.querySelector('[aria-label="快速拍板"]')?.textContent).toContain('第二条拍板')

  act(() => settleAsk('req-drain-2'))
  expect(button('通知').getAttribute('aria-expanded')).toBe('false')
})

it('shows 全局 as the global target option and creates global multi-role meetings without TreeSelect', async () => {
  const open = vi.spyOn(useStore.getState(), 'openNoteInPane').mockResolvedValue(undefined)
  await showPanel(true)
  await newChat()
  const chatSelect = host.querySelector<HTMLSelectElement>('dialog select[aria-label="目标项目"]')!
  expect(chatSelect.options[0].value).toBe('')
  expect(chatSelect.options[0].textContent).toBe('全局')
  expect(chatSelect.textContent).not.toContain('OPC 总控助手')

  await click('多角色会议')
  const meetSelect = host.querySelector<HTMLSelectElement>('dialog select[aria-label="目标项目"]')!
  expect(meetSelect.options[0].value).toBe('')
  expect(meetSelect.options[0].textContent).toBe('全局')
  expect(meetSelect.value).toBe('')
  expect(
    http.mock.calls.filter(([url]) => url === base + '/meetings/catalog?project_id=__global__'),
  ).toHaveLength(1)
  const modal = host.querySelector('dialog')!
  expect(modal.querySelector('select[aria-label="工作树"]')).toBeNull()
  expect(modal.textContent).not.toContain('只读观察项目')
  expect(button('创建会议').disabled).toBe(false)
  await click('创建会议')
  await act(async () => {
    await vi.dynamicImportSettled()
  })
  expect(writes).toEqual([
    {
      url: base + '/sessions',
      body: {
        scope: 'global',
        session_kind: 'meeting',
        meeting_type: pack.type,
        members: ['architect'],
      },
    },
  ])
  expect(open).toHaveBeenCalledWith(expect.any(String), expect.stringMatching(/^zen:\/\/chat\//))
})

it('resolves global meeting minutes safely and opens them from SessionsPanel, Runs, and Approvals in global scope only', async () => {
  const { minutesNote } = await import('../Meetings')
  expect(minutesNote('meetings/2026-12-26-sync.md')).toBe('meetings/2026-12-26-sync.md')
  expect(minutesNote('.maxa/meetings/2026-12-26-sync.md')).toBe('meetings/2026-12-26-sync.md')
  expect(minutesNote('/home/maxzhao/.maxa/meetings/2026-12-26-sync.md')).toBe('meetings/2026-12-26-sync.md')
  expect(minutesNote('../etc/passwd.md')).toBeUndefined()
  expect(minutesNote('/tmp/evil/meetings/2026-12-26-sync.md')).toBeUndefined()

  const open = vi.spyOn(useStore.getState(), 'openNoteInPane').mockResolvedValue(undefined)
  const globalMeetingSession = {
    ...session,
    session_key: 'web:meeting:__global__:abc123456789',
    project_id: '__global__',
    title: '全局同步会',
    session_mode: 'meeting' as const,
    meeting_type: pack.type,
    minutes_path: 'meetings/2026-12-26-sync.md',
  }
  fixture = ({ pathname }) => (pathname.endsWith('/sessions') ? page([globalMeetingSession]) : undefined)
  await showPanel(true)
  const row = Array.from(host.querySelectorAll('.zn-session-row')).find((el) => el.textContent?.includes('全局同步会'))
  expect(row).toBeTruthy()
  await act(async () => {
    row!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }))
  })
  const viewItem = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-ctx-menu] button')).find((b) =>
    b.textContent?.includes('查看会议纪要'),
  )!
  expect(viewItem.disabled).toBe(false)
  await act(async () => viewItem.click())
  expect(open).toHaveBeenCalledWith(expect.any(String), 'meetings/2026-12-26-sync.md')

  // Approvals meeting_verdict card for __global__ exposes MinutesLink in global scope and disables it in project scope.
  open.mockClear()
  data.needs_you = [
    {
      ...card,
      request_id: 'req-global-meet',
      project_id: '__global__',
      kind: 'meeting_verdict',
      prompt: {
        title: '全局会议裁决',
        meeting_type: pack.type,
        minutes_path: 'meetings/2026-12-26-sync.md',
        verdicts: ['approve', 'reject'],
      },
    },
  ]
  await show('approvals', true)
  const globalMinutesBtn = button('查看会议纪要')
  expect(globalMinutesBtn.disabled).toBe(false)
  await click('查看会议纪要')
  expect(open).toHaveBeenCalledWith(expect.any(String), 'meetings/2026-12-26-sync.md')

})

it('disables global meeting MinutesLink when rendered inside a project vault', async () => {
  const { MinutesLink } = await import('../Meetings')
  await act(async () =>
    root.render(
      createElement(ServiceScope, {
        children: createElement(MinutesLink, {
          path: 'meetings/2026-12-26-sync.md',
          owner: undefined,
          thread: 'web:meeting:__global__:abc123456789',
        }),
      }),
    ),
  )
  const projectScopedGlobalBtn = button('查看会议纪要')
  expect(projectScopedGlobalBtn.disabled).toBe(true)
})

it('enables create button immediately when ThreadForm opens from a global pending chat dispatch (__global__)', async () => {
  const { setPendingChatDispatch, usePendingChatDispatch } = await import('../sessions/pending-dispatch')
  const open = vi.spyOn(useStore.getState(), 'openNoteInPane').mockResolvedValue(undefined)
  setPendingChatDispatch({
    projectId: '__global__',
    checkout: '/home/maxzhao/.maxa',
    prompt: '请为全局知识库初始化 Git 仓库',
  })
  try {
    await showPanel(true)
    await newChat()
    const select = host.querySelector<HTMLSelectElement>('dialog select[aria-label="目标项目"]')!
    expect(select.value).toBe('')
    expect(select.options[0].textContent).toBe('全局')
    const draftBox = host.querySelector<HTMLTextAreaElement>('dialog textarea[aria-label="预填草稿"]')!
    expect(draftBox.value).toBe('请为全局知识库初始化 Git 仓库')
    const submitBtn = button('创建会话')
    expect(submitBtn.disabled).toBe(false)

    await click('创建会话')
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(writes).toEqual([
      {
        url: base + '/sessions',
        body: {
          scope: 'global',
          session_kind: 'single_role',
          default_role: '@default',
        },
      },
    ])
    expect(usePendingChatDispatch.getState().pending).toBeNull()
    expect(open).toHaveBeenCalledWith(expect.any(String), expect.stringMatching(/^zen:\/\/chat\//))
  } finally {
    setPendingChatDispatch(null)
  }
})

it('opens the linked session and sets a jump target from a pending approval card in Notifications', async () => {
  const { useSessionJumpTarget, clearSessionJumpTarget, takePendingMaxaLinkJump } = await import(
    '../sessions/navigation'
  )
  const { navigateMaxaLink } = await import('../../lib/navigate-maxa-link')
  const open = vi.spyOn(useStore.getState(), 'openNoteInPane').mockResolvedValue(undefined)
  useSessionJumpTarget.setState({ target: null })
  data.needs_you = [
    {
      ...card,
      request_id: 'worker_ask:jump-1',
      kind: 'ask',
      project_id: 'a',
      prompt: {
        title: '需要确认部署范围',
        mode: 'input',
        session_key: 'web:project:a:sess-1',
        message_id: 'msg-42',
      },
    },
  ]
  await render()
  await click('通知')
  await act(async () => {
    await vi.dynamicImportSettled()
  })
  const openBtn = document.body.querySelector<HTMLButtonElement>('[data-open-approval-session]')
  expect(openBtn).not.toBeNull()
  expect(openBtn!.disabled).toBe(false)
  await act(async () => {
    openBtn!.click()
  })
  expect(open).toHaveBeenCalledWith(expect.any(String), 'zen://chat/web%3Aproject%3Aa%3Asess-1')
  const jump = useSessionJumpTarget.getState().target
  expect(jump).toMatchObject({
    sessionKey: 'web:project:a:sess-1',
    messageId: 'msg-42',
    requestId: 'worker_ask:jump-1',
  })
  if (jump) clearSessionJumpTarget(jump.nonce)

  // Cross-workspace approval card stashes jump intent in sessionStorage and navigates to target workspace.
  act(() => root.unmount())
  root = createRoot(host)
  data.needs_you = [
    {
      ...card,
      request_id: 'worker_ask:jump-global',
      kind: 'ask',
      project_id: '__global__',
      prompt: {
        title: '全局确认',
        mode: 'input',
        session_key: 'web:global:sess-g',
        message_id: 'msg-g-9',
      },
    },
  ]
  useApprovalSelection.setState({ id: 'worker_ask:jump-global', all: true })
  await show('approvals')
  const crossBtn = host.querySelector<HTMLButtonElement>('[data-open-approval-session]')
  expect(crossBtn).not.toBeNull()
  expect(crossBtn!.disabled).toBe(false)
  await act(async () => {
    crossBtn!.click()
  })
  expect(navigateWorkspace).toHaveBeenCalledWith(
    `${webWorkspace.globalURL}#chat/web%3Aglobal%3Asess-g?msg=msg-g-9&req=worker_ask%3Ajump-global`,
    { newTab: true },
  )
  expect(sessionStorage.getItem('zen:pending-maxa-link-jump:v1')).toBeNull()

  // Cold-start landing on the destination workspace via the hash route jumps straight to the session.
  open.mockClear()
  const prevPath = location.pathname
  const prevHash = location.hash
  const prevScope = webWorkspace.scope
  Object.assign(webWorkspace, { scope: 'global' })
  history.replaceState(
    null,
    '',
    `${new URL(webWorkspace.globalURL, location.origin).pathname}#chat/web%3Aglobal%3Asess-g?msg=msg-g-9&req=worker_ask%3Ajump-global`,
  )
  try {
    navigateMaxaLink(location.hash, { source: 'hash' })
    expect(useSessionJumpTarget.getState().target).toMatchObject({
      sessionKey: 'web:global:sess-g',
      messageId: 'msg-g-9',
      requestId: 'worker_ask:jump-global',
    })
    expect(takePendingMaxaLinkJump()).toBeNull()
  } finally {
    Object.assign(webWorkspace, { scope: prevScope })
    history.replaceState(null, '', prevPath + prevHash)
    const remaining = useSessionJumpTarget.getState().target
    if (remaining) clearSessionJumpTarget(remaining.nonce)
  }
})

it('renders DecisionModelPanel provider/model linkage, disables missing-key providers, saves live, resets, and probes', async () => {
  const hostBase = webWorkspace.hostApiBase + '/maxa/supervisor/v1'
  const closedBreaker = {
    state: 'closed',
    blocking: false,
    reason: null as string | null,
    status_code: null as number | null,
    cooldown_until: null as string | null,
    cooldown_remaining_s: 0,
    consecutive_transient_failures: 0,
    requests_last_60s: 1,
    max_requests_per_minute: 30,
  }
  const providers = [
    {
      id: 'gemini',
      label: 'Google Gemini Direct',
      key_configured: true,
      key_env_name: 'GEMINI_API_KEY',
      supports_zdr: false,
      models: [
        {
          id: 'gemini-decision-2',
          label: 'Gemini Decision 2 (Direct)',
          default: true,
          zdr_verified: false,
          price_input_per_1m_usd: null,
        },
      ],
    },
    {
      id: 'openrouter',
      label: 'OpenRouter Decisions',
      key_configured: true,
      key_env_name: 'OPENROUTER_API_KEY',
      supports_zdr: true,
      models: [
        {
          id: 'google/gemini-decision-2',
          label: 'Gemini Decision 2',
          default: true,
          zdr_verified: true,
          price_input_per_1m_usd: 0.1,
        },
        {
          id: 'typesafe/jev-1.16',
          label: 'TypeSafe Jev 1.16',
          default: false,
          zdr_verified: true,
          price_input_per_1m_usd: 0.042,
        },
      ],
    },
    {
      id: 'typesafe',
      label: 'TypeSafe Direct',
      key_configured: false,
      key_env_name: 'TYPESAFE_API_KEY',
      supports_zdr: false,
      models: [
        {
          id: 'jev-1.16.0',
          label: 'Jev 1.16',
          default: true,
          zdr_verified: false,
          price_input_per_1m_usd: 0.042,
        },
      ],
    },
  ]
  const envDefault = { provider: 'gemini', model: 'gemini-decision-2', zdr: true }
  let settingsState = {
    source: 'env' as 'kv' | 'env',
    active: {
      provider: 'gemini',
      model: 'gemini-decision-2',
      zdr: true,
      key_configured: true,
      endpoint_host: 'generativelanguage.googleapis.com',
      updated_at: null as string | null,
    },
    env_default: envDefault,
    providers,
    circuit_breaker: closedBreaker,
  }
  let probeNext: {
    ok: boolean
    provider: string
    model: string
    resolved_model: string | null
    latency_ms: number | null
    input_tokens: number | null
    cost_micro_usd: number | null
    status_code: number | null
    reason: string | null
    circuit_breaker: typeof closedBreaker
  } = {
    ok: true,
    provider: 'openrouter',
    model: 'typesafe/jev-1.16',
    resolved_model: 'typesafe/jev-1.16-20261216',
    latency_ms: 412,
    input_tokens: 180,
    cost_micro_usd: 8,
    status_code: 200,
    reason: null,
    circuit_breaker: closedBreaker,
  }
  const decisionCalls: Array<{ method: string; url: string; body?: unknown }> = []
  const customFetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = (init.method ?? 'GET').toUpperCase()
    if (url.endsWith('/decisions/settings') && method === 'GET') {
      return Response.json(settingsState)
    }
    if (url.endsWith('/decisions/settings') && method === 'PUT') {
      const body = JSON.parse(String(init.body ?? '{}')) as {
        provider?: string
        model?: string
        zdr?: boolean
        reset_to_env?: boolean
      }
      decisionCalls.push({ method, url, body })
      if (body.reset_to_env) {
        settingsState = {
          ...settingsState,
          source: 'env',
          active: {
            provider: envDefault.provider,
            model: envDefault.model,
            zdr: envDefault.zdr,
            key_configured: true,
            endpoint_host: 'generativelanguage.googleapis.com',
            updated_at: '2027-01-02T05:05:00Z',
          },
          circuit_breaker: closedBreaker,
        }
      } else {
        const provider = providers.find((p) => p.id === body.provider)!
        const model = body.model ?? provider.models.find((m) => m.default)!.id
        settingsState = {
          ...settingsState,
          source: 'kv',
          active: {
            provider: provider.id,
            model,
            zdr: provider.supports_zdr ? (body.zdr ?? true) : false,
            key_configured: true,
            endpoint_host: provider.id === 'openrouter' ? 'openrouter.ai' : 'generativelanguage.googleapis.com',
            updated_at: '2027-01-02T05:04:00Z',
          },
          circuit_breaker: closedBreaker,
        }
      }
      data.budget = {
        ...data.budget,
        active_provider: settingsState.active.provider,
        active_model: settingsState.active.model,
        active_zdr: settingsState.active.zdr,
      }
      return Response.json({ ...settingsState, ok: true, reloaded: true, breaker_reset: true })
    }
    if (url.endsWith('/decisions/settings/probe') && method === 'POST') {
      decisionCalls.push({ method, url, body: JSON.parse(String(init.body ?? '{}')) })
      return Response.json(probeNext)
    }
    return http(url, init)
  })
  const setSelectValue = (el: HTMLSelectElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }

  vi.stubGlobal('fetch', customFetch)
  try {
    await act(async () => {
      root.render(
        createElement(ServiceScope, { host: true, children: createElement(DecisionModelPanel) }),
      )
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    // Initial single-model provider shows read-only model and disables missing-key option.
    expect(host.querySelector('[data-decision-source="env"]')).toBeTruthy()
    expect(host.querySelector('[data-decision-single-model]')?.textContent).toContain('gemini-decision-2')
    expect(host.querySelector('select[aria-label="模型"]')).toBeNull()
    const providerSelect = host.querySelector<HTMLSelectElement>('select[aria-label="渠道"]')!
    const missingOption = Array.from(providerSelect.options).find((opt) => opt.value === 'typesafe')!
    expect(missingOption.disabled).toBe(true)
    expect(host.querySelector('[data-decision-missing-keys]')?.textContent).toContain('TYPESAFE_API_KEY')
    const saveBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('保存并生效'))!
    const resetBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('恢复默认'))!
    expect(saveBtn.disabled).toBe(true)
    expect(resetBtn.disabled).toBe(true)

    // Switching to multi-model provider reveals model select and ZDR toggle.
    await act(async () => setSelectValue(providerSelect, 'openrouter'))
    const modelSelect = host.querySelector<HTMLSelectElement>('select[aria-label="模型"]')!
    expect(modelSelect.value).toBe('google/gemini-decision-2')
    const zdrCheckbox = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    expect(zdrCheckbox.checked).toBe(true)

    await act(async () => setSelectValue(modelSelect, 'typesafe/jev-1.16'))
    await act(async () => zdrCheckbox.click())
    expect(saveBtn.disabled).toBe(false)
    await act(async () => saveBtn.click())

    expect(decisionCalls[0]).toEqual({
      method: 'PUT',
      url: `${hostBase}/decisions/settings`,
      body: { provider: 'openrouter', model: 'typesafe/jev-1.16', zdr: false },
    })
    expect(host.querySelector('[data-decision-source="kv"]')).toBeTruthy()
    expect(resetBtn.disabled).toBe(false)

    // Probe success renders latency, tokens, and resolved model.
    const probeBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('测试连通性'))!
    await act(async () => probeBtn.click())
    expect(decisionCalls[1]).toEqual({
      method: 'POST',
      url: `${hostBase}/decisions/settings/probe`,
      body: {},
    })
    const okResult = host.querySelector('[data-decision-probe-result="ok"]')
    expect(okResult?.textContent).toContain('typesafe/jev-1.16-20261216')
    expect(okResult?.textContent).toContain('412')
    expect(okResult?.textContent).toContain('180')

    // Probe failure updates breaker badge to blocking and shows alert.
    probeNext = {
      ok: false,
      provider: 'openrouter',
      model: 'typesafe/jev-1.16',
      resolved_model: null,
      latency_ms: null,
      input_tokens: null,
      cost_micro_usd: null,
      status_code: 403,
      reason: 'auth_circuit_open:http_403',
      circuit_breaker: {
        ...closedBreaker,
        state: 'open_auth',
        blocking: true,
        reason: 'auth_circuit_open:http_403',
        status_code: 403,
        cooldown_remaining_s: 3500,
      },
    }
    await act(async () => probeBtn.click())
    expect(host.querySelector('[data-decision-breaker="blocking"]')?.textContent).toContain('熔断阻塞中')
    expect(host.querySelector('[data-decision-probe-result="error"]')?.textContent).toContain('HTTP 403')

    // Reset restores env default.
    await act(async () => resetBtn.click())
    expect(decisionCalls[3]).toEqual({
      method: 'PUT',
      url: `${hostBase}/decisions/settings`,
      body: { reset_to_env: true },
    })
    expect(host.querySelector('[data-decision-source="env"]')).toBeTruthy()

    // DecisionAudit heading reflects dynamic active_model instead of hardcoded gemini-decision-2.
    data.budget = {
      ...data.budget,
      active_provider: 'openrouter',
      active_model: 'typesafe/jev-1.16',
      active_zdr: true,
    }
    await act(async () => {
      root.unmount()
    })
    root = createRoot(host)
    await act(async () => {
      root.render(
        createElement(ServiceScope, { host: true, children: createElement(DecisionAudit) }),
      )
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    const budgetHeading = Array.from(host.querySelectorAll('section.sv-card > h3')).find((el) =>
      el.textContent?.includes('typesafe/jev-1.16'),
    )
    expect(budgetHeading).toBeTruthy()
    expect(host.textContent).not.toContain('gemini-decision-2')
  } finally {
    vi.stubGlobal('fetch', http)
  }
})
