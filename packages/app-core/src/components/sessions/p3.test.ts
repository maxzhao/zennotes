// @vitest-environment jsdom
import { act, createElement as h, Fragment } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SupervisorOverview, SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import * as feed from '../supervisor/feed'
import { SessionChannel } from './channel'
import { SessionTree } from './SessionTree'
import { ChildCards } from './TurnActivity'
import { ChildPreview } from './ChildPreview'
import { applyRoleIcons, resetSummaries } from './summary'
import { RoleIcon } from './SessionIndicator'
import { roleGlyph, rolePath } from '../supervisor/Glyph'
import { ProjectBackground, BackgroundSettings } from './ProjectBackground'

let host: HTMLElement, root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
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
  resetSummaries()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const click = async (label: string) =>
  act(async () => {
    Array.from(host.querySelectorAll('button'))
      .find((b) => b.textContent?.includes(label))!
      .click()
  })

it('hydrates and updates a grouped meeting; selects a mention and dispatches /kick through the channel', async () => {
  const c = new SessionChannel('s', '/v1')
  c.state.setState({session:{execution_state:'idle'} as import('@zennotes/bridge-contract/web-chat').WebSession})
  const insert = vi.fn(),
    slash = vi.spyOn(c, 'slash').mockResolvedValue({ mode: 'action' })
  c.receive({
    sessionKey: 's',
    seq: 1,
    type: 'session.hydrated',
    messages: [],
    group: {
      members: [
        { role: 'chief', displayName: '甲', seatKind: 'manager' },
        { role: 'dev', displayName: '乙', seatKind: 'member' },
        { role: 'qa', displayName: '丙', seatKind: 'departed' },
      ],
    },
  })
  c.receive({
    sessionKey: 's',
    seq: 2,
    type: 'group.wave_status',
    members: [{ role: 'dev', status: 'running_tool', currentTool: 'read' }],
  })
  act(() =>
    root.render(
      h(SessionTree, {
        channel: c,
        seats: c.state.getState().seats,
        drawer: false,
        writable: true,
        insert,
      }),
    ),
  )
  expect(host.querySelector('[aria-label="主持"]')?.textContent).toContain('甲')
  expect(host.querySelector('[aria-label="参会成员"]')?.textContent).toContain('调用工具: read')
  expect(host.querySelector('[aria-label="已离席"]')?.textContent).toContain('丙')
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="提及 dev"]')!.click())
  expect(insert).toHaveBeenCalledWith('@dev ')
  expect(host.querySelector('[aria-label="移出成员"]')).toBeNull()
  act(() => c.receive({sessionKey: c.key, seq: 3, type: "group.wave_status", members: [{role:"dev", status:"idle"}]}))
  act(() => root.render(h(SessionTree, {
    channel: c, seats: c.state.getState().seats,
    drawer: false, writable: true, insert,
  })))
  const buttons = host.querySelectorAll<HTMLButtonElement>('button[aria-label="移出成员"]')
  expect(buttons).toHaveLength(1)
  act(() => buttons[0].click())
  expect(host.querySelector('dialog[open]')?.textContent).toContain('乙')
  await click('取消')
  expect(slash).not.toHaveBeenCalled()
  act(() => buttons[0].click())
  await click('确认移出')
  expect(slash).toHaveBeenCalledExactlyOnceWith('/kick', 'dev')
  expect(insert).toHaveBeenCalledTimes(1)
})

function openInviteDialog(overview: Partial<SupervisorOverview> = {}) {
  vi.spyOn(feed, 'useSupervisor').mockReturnValue({ global: true, base: '/v1', overview: overview as SupervisorOverview })
  const channel = new SessionChannel('s', '/v1')
  channel.state.setState({session:{execution_state:'idle'} as import('@zennotes/bridge-contract/web-chat').WebSession})
  const slash = vi.spyOn(channel, 'slash').mockResolvedValue({ mode: 'action' })
  act(() =>
    root.render(
      h(SessionTree, {
        channel,
        seats: [
          { role: '@dev', seatKind: 'member' },
          { role: 'qa', seatKind: 'departed' },
        ],
        drawer: false,
        writable: true,
        insert: vi.fn(),
      }),
    ),
  )
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="添加成员"]')!.click())
  return { dialog: host.querySelector<HTMLDialogElement>('dialog[open]')!, slash }
}

it('loads /roles without overview.roles_catalog, excludes managers, allows re-inviting active roles with optional alias', async () => {
  const { dialog, slash } = openInviteDialog()
  expect(dialog.textContent).toContain('正在加载角色…')
  act(() =>
    applyRoleIcons([
      { role_id: 'chair', tags: ['groupmanager'] },
      { role_id: 'dev' },
      { role_id: '@qa', display_name: '测试员', icon: 'bug' },
      { role_id: 'writer' },
    ]),
  )
  const choices = Array.from(dialog.querySelectorAll<HTMLInputElement>('input[type=checkbox]'))
  expect(choices.map((input) => input.value)).toEqual(['dev', 'qa', 'writer'])
  expect(dialog.textContent).toContain('已在会中')
  expect(dialog.textContent).toContain('测试员 @qa')
  expect(dialog.textContent).toContain('writer @writer')
  act(() => choices[0].click())
  const aliasInput = dialog.querySelector<HTMLInputElement>('input[aria-label^="dev "]')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(aliasInput, '后端')
    aliasInput.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(slash).not.toHaveBeenCalled()
  await click('确认添加')
  expect(slash).toHaveBeenCalledExactlyOnceWith('/invite', 'dev:后端')
})

it('renders multi-instance same-role seats with unique nodeId keys and kicks the targeted memberId', async () => {
  vi.spyOn(feed, 'useSupervisor').mockReturnValue({ global: true, base: '/v1', overview: {} as SupervisorOverview })
  const channel = new SessionChannel('s', '/v1')
  channel.state.setState({ session: { execution_state: 'idle' } as import('@zennotes/bridge-contract/web-chat').WebSession })
  const slash = vi.spyOn(channel, 'slash').mockResolvedValue({ mode: 'action' })
  act(() =>
    root.render(
      h(SessionTree, {
        channel,
        seats: [
          { nodeId: 'seat:dev-1', memberId: 'dev-1', role: 'dev', alias: '前端', seatKind: 'member', status: 'idle' },
          { nodeId: 'seat:dev-2', memberId: 'dev-2', role: 'dev', alias: '后端', seatKind: 'member', status: 'done' },
        ],
        drawer: false,
        writable: true,
        insert: vi.fn(),
      }),
    ),
  )
  expect(host.querySelector('[data-node-id="seat:dev-1"]')?.textContent).toContain('前端')
  expect(host.querySelector('[data-node-id="seat:dev-2"]')?.textContent).toContain('后端')
  expect(host.querySelector('[data-node-id="seat:dev-1"] [data-status="idle"]')?.textContent).toBe('待命')
  expect(host.querySelector('[data-node-id="seat:dev-2"] [data-status="done"]')?.textContent).toBe('完成')
  act(() => host.querySelector<HTMLButtonElement>('[data-node-id="seat:dev-2"] button[aria-label="移出成员"]')!.click())
  expect(host.querySelector('dialog[open]')?.textContent).toContain('后端')
  await click('确认移出')
  expect(slash).toHaveBeenCalledExactlyOnceWith('/kick', 'dev-2')
})

it('uses the overview fallback only before the catalog loads or after reset', () => {
  const { dialog } = openInviteDialog({
    roles_catalog: [{ role_id: 'writer', display_name: '作者', description: '', read_only: false }],
  })
  expect(dialog.textContent).toContain('作者')
  act(() => applyRoleIcons([]))
  expect(dialog.textContent).toContain('暂无可添加的角色')
  act(() => applyRoleIcons([{ role_id: 'chair', tags: ['groupmanager'] }]))
  expect(dialog.textContent).toContain('暂无可添加的角色')
  act(() => resetSummaries())
  expect(dialog.textContent).toContain('作者')
})

it('keeps the child card on commit, requests a public trace only on click, and never prints reasoning', async () => {
  const c = new SessionChannel('s:1', '/v1')
  const steps = [
    { kind: 'tool_call' as const, callId: 't', summary: '检查文件', status: 'done', name: 'read' },
    { kind: 'reasoning' as const, content: 'private reason' },
  ]
  const fetch = vi.fn(async (_url: string, _options?: RequestInit) =>
    Response.json({
      messages: [
        { role: 'assistant', content: '公开结论' },
        { role: 'reasoning', content: 'private reason' },
      ],
      traces: [
        { cycle: 1, save_id: 'abc:1', steps },
        {
          cycle: 2,
          save_id: 'abc:1',
          steps: [{ kind: 'assistant_intermediate', content: '第二轮公开摘要' }],
        },
      ],
    }),
  )
  vi.stubGlobal('fetch', fetch)
  c.receive({
    type: 'subagent.activity',
    sessionKey: c.key,
    seq: 1,
    parentCallId: 'child',
    title: '审查',
    role: 'qa',
    childSaveId: 'abc:1',
    recentSteps: steps,
    streamTail: '检查完成',
  })
  c.receive({
    type: 'subagent.activity',
    sessionKey: c.key,
    seq: 2,
    parentCallId: 'child',
    status: 'done',
  })
  c.receive({
    type: 'message.committed',
    sessionKey: c.key,
    seq: 3,
    message: { role: 'assistant', id: 'm', content: '完成', cycle: 1 },
  })
  const view = c.state.getState()
  expect(view.children).toHaveLength(0)
  expect(view.messages[0].children).toBeUndefined()
  const items = [
    {
      id: 'abc:1',
      parentCallId: 'child',
      role: 'qa',
      status: 'done',
      childSaveId: 'abc:1',
      steps,
      stageTail: '检查完成',
    },
  ]
  act(() => root.render(h(ChildCards, { channel: c, items })))
  expect(host.textContent).toContain('子会话')
  expect(host.textContent).not.toContain('检查文件')
  await click('展开过程')
  expect(host.textContent).toContain('检查完成')
  expect(host.textContent).toContain('检查文件')
  expect(fetch).not.toHaveBeenCalled()
  await click('独立查看')
  expect(fetch.mock.calls[0][0]).toBe('/v1/sessions/s%3A1/children/abc%3A1/trace')
  expect(host.textContent).toContain('公开结论')
  expect(host.textContent).toContain('第二轮公开摘要')
  expect(host.textContent).not.toContain('private reason')
  act(() =>
    root.render(h(ChildCards, { channel: c, items: [{ ...items[0], ephemeral: true }, { id: 'no-save' }] })),
  )
  expect(host.textContent).not.toContain('独立查看')
})
it('maps every builtin semantic icon and uses bot for missing or unknown tokens', () => {
  const tokens =
    'paintbrush box compass volume-2 server bot search layout-template gamepad-2 rocket bug cpu users trending-up wrench sparkles book-open network globe binary gavel shield-check calendar-clock clapperboard palette joystick'.split(
      ' ',
    )
  expect(tokens.map(token => roleGlyph(token))).toEqual(tokens)
  expect(new Set(tokens.map(rolePath)).size).toBe(tokens.length)
  expect(roleGlyph('constructor')).toBe('bot')
  applyRoleIcons([
    { role_id: 'designer', icon: 'palette' },
    { role_id: 'other', icon: 'unknown' },
  ])
  act(() =>
    root.render(
      h(Fragment, null, ...['@designer', 'other', 'missing'].map((role) => h(RoleIcon, { role, key: role }))),
    ),
  )
  expect(
    Array.from(host.querySelectorAll<HTMLElement>('[data-role-icon]')).map((n) => n.dataset.roleIcon),
  ).toEqual(['palette', 'bot', 'bot'])
})
it('uses the scoped background route and intensity, fades to solid on error and honors the toggle', async () => {
  const project = {
    project_id: 'abc',
    background_path: '/v1/projects/abc/brand/background?v=2',
  } as SupervisorProject
  await act(async () =>
    root.render(h(Fragment, null, h(ProjectBackground, { project }), h(BackgroundSettings, { project }))),
  )
  const image = host.querySelector('img')!
  expect(image.src).toContain('/maxa/supervisor/v1/projects/abc/brand/background?v=2')
  act(() => {
    image.dispatchEvent(new Event('load'))
  })
  const range = host.querySelector('input[type=range]')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(range, '75')
    range.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(image.style.opacity).toBe('0.75')
  act(() => {
    image.dispatchEvent(new Event('error'))
  })
  expect(image.style.opacity).toBe('0')
  act(() => host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click())
  expect(host.querySelector('img')).toBeNull()
})

it('keeps ephemeral tools with null saves and merges enter/return into one meeting card', () => {
  const c = new SessionChannel('s', '/v1')
  c.receive({
    sessionKey: 's',
    seq: 1,
    type: 'subagent.activity',
    parentCallId: 'analysis-1',
    childSaveId: null,
    ephemeral: true,
    liveTools: [{ name: 'read', callId: 't', summary: '临时步骤', status: 'running' }],
    streamTail: '公开片段',
  })
  expect(c.state.getState().children[0]).toMatchObject({
    id: 'analysis-1',
    steps: [{ kind: 'tool_call', name: 'read' }],
    stageTail: '公开片段',
  })
  const meeting = {
    sessionKey: 's',
    type: 'session.mode_transition' as const,
    meetingType: 'review',
    meetingSaveId: 'meeting:1',
    sourceSaveId: 'parent:1',
  }
  c.receive({ ...meeting, seq: 2, direction: 'enter_meeting' })
  expect(c.state.getState().children[1]).toMatchObject({
    kind: 'meeting',
    status: 'running',
    title: 'review',
  })
  c.receive({ ...meeting, seq: 3, direction: 'return_chat', verdict: 'APPROVE', minutesPath: 'minutes.md' })
  const items = c.state.getState().children
  expect(items).toHaveLength(2)
  expect(items[1]).toMatchObject({
    id: 'meeting:1',
    childSaveId: 'meeting:1',
    sourceSaveId: 'parent:1',
    status: 'completed',
  })
  act(() => root.render(h(ChildCards, { items, channel: c })))
  expect(host.textContent).toContain('子会议')
  expect(host.textContent).toContain('APPROVE')
  expect(host.textContent).toContain('minutes.md')
  expect(host.textContent).toContain('进入会议')
  expect(host.querySelectorAll('[data-enter-meeting]')).toHaveLength(1)
  expect(host.querySelectorAll('[aria-haspopup="dialog"]')).toHaveLength(0)
})

it('treats queued/started nodes as active, syncs saveId on mode_transition, and shows active meeting seats in RunningActivity', async () => {
  const { activeNode } = await import('./channel')
  const { RunningActivity } = await import('./TurnActivity')
  expect(activeNode({ nodeId: 'n1', kind: 'member', role: 'architect', status: 'queued' })).toBe(true)
  expect(activeNode({ nodeId: 'n2', kind: 'manager', role: 'group-manager', status: 'started' })).toBe(true)
  const c = new SessionChannel('web:project:p1:s1', '/v1')
  c.state.setState({
    session: {
      session_key: 'web:project:p1:s1',
      project_id: 'p1',
      checkout: '/repo',
      checkout_branch: 'main',
      is_primary_checkout: true,
      leaf_save_id: 'parent:1',
      origin_kind: 'manual',
      channel: 'web',
      execution_state: 'running',
      locked_by_local_nvim: false,
      action_permissions: {
        can_send: true,
        can_cancel: true,
        can_answer_ask: true,
        read_only_reason: null,
        external_reply_target: null,
      },
      loop_active: true,
      session_mode: 'chat',
      is_group: false,
      title: 'Parent',
      archived: false,
    },
  })
  c.receive({
    sessionKey: 'web:project:p1:s1',
    seq: 2,
    type: 'session.mode_transition',
    direction: 'enter_meeting',
    meetingType: 'solution-design',
    meetingSaveId: 'meeting:2',
    sourceSaveId: 'parent:1',
  })
  expect(c.state.getState().info.saveId).toBe('meeting:2')
  expect(c.state.getState().session?.leaf_save_id).toBe('meeting:2')
  const onOpenNode = vi.fn()
  act(() =>
    root.render(
      h(RunningActivity, {
        channel: c,
        tools: [],
        stream: '',
        activeNodes: [
          { nodeId: 'seat:mgr', kind: 'manager', role: 'group-manager', displayName: '群聊主持', status: 'running' },
          { nodeId: 'seat:arch', kind: 'member', role: 'architect', displayName: '架构师', status: 'tool' },
        ],
        onOpenNode,
      }),
    ),
  )
  expect(host.textContent).toContain('群聊主持组织中')
  const archBtn = [...host.querySelectorAll('[data-active-seats] button')].find((b) =>
    b.textContent?.includes('架构师'),
  ) as HTMLButtonElement
  expect(archBtn).toBeTruthy()
  act(() => archBtn.click())
  expect(onOpenNode).toHaveBeenCalledWith('seat:arch')
})

it('uses absolute moves between independent Lucide subpaths', () => {
  for (const name of ['box', 'compass', 'trending-up', 'shield-check'])
    expect(rolePath(name)).not.toMatch(/ m/)
})

it('hydrates title metadata and preserves meeting icons and generation labels across reload',async()=>{
  const {saveTabMetadata,readTabMetadata,tabMetadata}=await import('./tab-titles')
  const {SessionIcon,Generation}=await import('./SessionIndicator')
  const meta=tabMetadata({items:{a:'Title'},meta:{a:{session_kind:'meeting',meeting_type:'review',meeting_icon:'clipboard-check',role_id:'chair',handoff_generation:3}}})
  saveTabMetadata(['a'],meta.titles,meta.summaries)
  expect(readTabMetadata()).toEqual(meta)
  act(()=>root.render(h(Fragment,null,h(SessionIcon,{sessionKey:'a',fallback:meta.summaries.a}),h(SessionIcon,{sessionKey:'b',fallback:{role:'dev'}}),h(Generation,{value:1}),h(Generation,{value:3}))))
  expect(host.querySelector('[data-meeting-icon="clipboard-check"]')).toBeTruthy()
  expect(host.querySelectorAll('[data-role-icon]')).toHaveLength(1)
  expect(host.textContent).toBe('G3')
  expect(host.querySelector('[title*="已交接 2 次"]')).toBeTruthy()
})

it('falls back to users for custom meeting icons and bot for custom role icons', async () => {
  const { MeetingIcon } = await import('./SessionIndicator')
  act(() => root.render(h(Fragment, null, h(MeetingIcon, { icon: 'unregistered' }), h(RoleIcon, { icon: 'unregistered' }))))
  expect(host.querySelector('[data-meeting-icon="users"]')).toBeTruthy()
  expect(host.querySelector('[data-role-icon="bot"]')).toBeTruthy()
})

it('keeps Visual o and iw in the standalone read-only source and syncs yanks without a composer',async()=>{
  const { ReadonlySource }=await import('./ReadonlyVimSurface')
  const { ChatVim }=await import('./chat-vim')
  const { EditorView }=await import('@codemirror/view')
  const { getCM, Vim }=await import('@replit/codemirror-vim')
  const compose=vi.fn(), writeText=vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator',Object.assign(Object.create(navigator),{clipboard:{writeText}}))
  act(()=>root.render(h(ChatVim.Provider,{value:{mode:vi.fn(),delivery:vi.fn(),read:vi.fn(),compose}},h(ReadonlySource,{text:'alpha beta'}))))
  const source=host.querySelector<HTMLElement>('.cm-content')!
  const cm=getCM(EditorView.findFromDOM(source)!)!
  act(()=>{Vim.handleKey(cm,'v','user')})
  expect(cm.state.vim?.visualMode).toBe(true)
  for (const key of ['o','i','w','y']) {
    act(()=>{source.dispatchEvent(new KeyboardEvent('keydown',{key,keyCode:key.toUpperCase().charCodeAt(0),bubbles:true,cancelable:true}))})
  }
  expect(compose).not.toHaveBeenCalled()
  expect(writeText).toHaveBeenCalledWith('alpha')
})

it('fetches ChildPreview from /preview?limit=8 with compact 2-row header and inline single-line tool items without trace button or details', async () => {
  const c = new SessionChannel('s:p3', '/v1')
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/preview?limit=8')) {
      return Response.json({
        title: 'Inspect child preview endpoint contract',
        backend: { displayName: 'Antigravity', model: 'gemini-3-pro' },
        context_percent: 31,
        handoff_generation: 2,
        leaf_child_save_id: 'leaf:p3',
        status: 'completed',
        messages: [
          { id: 'u1', cycle: 1, role: 'user', content: 'Check status' },
          {
            id: 'a1',
            cycle: 1,
            role: 'assistant',
            content: '### Result\n\nAll **green**.',
            hasTrace: true,
            traceToolCount: 3,
            tools: [
              { callId: 't1', name: 'read', summary: 'read ChildPreview.tsx L1-80', status: 'done' },
              { callId: 't2', name: 'run', summary: '❌ vitest failed', status: 'error' },
              { callId: 't3', name: 'run', summary: 'cancelled build', status: 'cancelled' },
              { callId: 't4', name: 'reasoning', summary: 'hidden reasoning', status: 'done' },
            ],
          },
        ],
        tools: [{ callId: 't5', name: 'search', summary: '⚡ search ChildPreview', status: 'done' }],
      })
    }
    return Response.json({ messages: [], steps: [] })
  })
  vi.stubGlobal('fetch', fetch)
  await act(async () => {
    root.render(
      h(ChildPreview, {
        node: {
          nodeId: 'sub:p3',
          role: 'qa',
          displayName: '测试员',
          kind: 'subagent',
          childSaveId: 'child:p3',
          status: 'completed',
        },
        channel: c,
        drawer: false,
        close: vi.fn(),
      }),
    )
  })
  expect(fetch).toHaveBeenCalledWith('/v1/sessions/s%3Ap3/children/child%3Ap3/preview?limit=8', expect.anything())
  expect(fetch.mock.calls.some(([u]) => String(u).includes('tail_turns'))).toBe(false)
  const preview = host.querySelector<HTMLElement>('[aria-label="上下文预览"]')!
  const header = preview.querySelector('header')!
  expect(header.children).toHaveLength(2)
  expect(header.querySelector('[data-child-role]')?.textContent).toBe('测试员')
  expect(header.querySelector('[data-child-title]')?.className).toContain('truncate')
  expect(header.querySelector('[data-child-backend]')?.textContent).toBe('Antigravity · gemini-3-pro')
  expect(header.querySelector('[data-child-context]')?.textContent).toBe('31%')
  expect(header.querySelector('[data-child-context] svg')).not.toBeNull()
  expect(header.textContent).toContain('G2')
  expect(preview.querySelectorAll('details')).toHaveLength(0)
  expect(preview.querySelector('[data-child-trace-btn]')).toBeNull()
  expect(preview.textContent).not.toContain('查看过程')
  expect(preview.textContent).not.toContain('hidden reasoning')
  const toolRows = Array.from(preview.querySelectorAll<HTMLElement>('[data-preview-tool]'))
  expect(toolRows.map((el) => el.textContent)).toEqual([
    '⚡ read ChildPreview.tsx L1-80',
    '❌ vitest failed',
    '⊘ cancelled build',
    '⚡ search ChildPreview',
  ])
  expect(toolRows[0].getAttribute('title')).toBe('⚡ read ChildPreview.tsx L1-80')
  expect(toolRows[0].querySelector('.truncate')).not.toBeNull()
  // Assistant message tools appear directly above the assistant reply markdown.
  const assistantSection = preview.querySelectorAll('section')[1]
  const firstTool = assistantSection.querySelector('[data-preview-tool]')!
  const reply = assistantSection.querySelector('.zn-chat-markdown')!
  expect(firstTool.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(reply.querySelector('h3')?.textContent).toBe('Result')
  expect(host.querySelector('dialog.zn-trace-dialog')).toBeNull()
})
