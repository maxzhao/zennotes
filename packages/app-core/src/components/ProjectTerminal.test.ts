// @vitest-environment jsdom
import { act, createElement, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  isProjectTerminalSupported,
  isTerminalTabPath,
  parseTerminalTab,
  registerTerminalTabOpener,
  terminalTabPath,
  useProjectTerminal,
} from '../lib/project-terminal-state'
import { disposeAllTerminalSessions, disposeTerminalSession } from '../lib/terminal-session-pool'
import { webWorkspace } from '../lib/web-workspace'
import { executeRecipe } from './sessions/workbench-commands'

vi.mock('../lib/web-workspace', () => ({
  webWorkspace: {
    mode: 'multi-project',
    scope: 'project',
    projectId: 'p',
    workspaceBase: '/zen/p/demo',
    apiBase: '/zen/p/demo/api',
    hostApiBase: '/zen/api',
  },
}))

const tree = {
  host_id: '1234abcd',
  checkout: '/demo',
  project_name: 'Demo',
  project_id: 'p',
  unit: 'host.service',
  host_state: 'ready',
  execution_state: 'running',
  pid: 24,
  rss_kb: 1536,
  slot_count: 2,
  occupying_title: '评审中',
  occupying_save_id: 'save1',
  active_exec_key: 'key1',
  active_async_tasks: 3,
  started_at: '2026-12-22',
  last_error: '重试失败',
  slots: [{ session_key: 'key1', title: '常驻会话', save_id: 'save1' }],
}
const standalone = {
  instance_id: 'n1',
  name: '编辑器',
  cwd: '/demo',
  project_id: 'p',
  unit: 'nvim.service',
  status: 'running',
  pid: 100,
  attached: false,
  created_at: '2026-12-21',
  started_at: '2026-12-22',
}
let overviewProjectId: string
let hosts: (typeof tree)[]
let instances: (typeof standalone)[]
let root: Root
let base: string
let stream: Stream
let openedTabs: string[]
const sockets: Socket[] = []

class Stream extends EventTarget {
  static OPEN = 1
  readyState = Stream.OPEN
  onmessage?: (event: MessageEvent) => void
  close = vi.fn()
  constructor() {
    super()
    stream = this
  }
}
class Socket {
  static OPEN = 1
  readyState = 1
  onopen?: () => void
  onclose?: (event: { code: number }) => void
  send = vi.fn()
  close = vi.fn()
  constructor(readonly url: string) {
    sockets.push(this)
  }
}

const http = vi.fn(async (url: string, init: RequestInit = {}) => {
  const path = url.slice(base.length).split('?')[0]
  if (path === '/overview')
    return Response.json({
      needs_you: [],
      active_mandates: [],
      triggers: [],
      fleet: [
        {
          project_id: overviewProjectId,
          zennotes_slug: 'demo',
          name: 'Demo',
          checkouts: [
            { path: '/demo', is_primary: true, available: true },
            { path: '/dev', available: true },
          ],
        },
      ],
    })
  if (path === '/roles') return Response.json({ items: [] })
  if (path === '/worktree-hosts') return Response.json({ hosts })
  if (path === '/worktree-hosts/1234abcd/logs')
    return Response.json({ lines: 100, logs: 'line one\nline two' })
  if (path === '/worktree-hosts/1234abcd/close') {
    hosts = []
    return Response.json({ closed: true })
  }
  if (path === '/project-terminal/exec') return Response.json({ instance_id: 'n1' })
  if (path === '/nvim-instances' && !init.method) return Response.json({ instances })
  const body = JSON.parse(String(init.body ?? '{}'))
  if (path === '/nvim-instances' && init.method === 'POST') {
    const instance = { ...standalone, ...body, instance_id: 'new' }
    instances.push(instance)
    return Response.json({ instance })
  }
  const [, , id, op] = path.split('/')
  const instance = instances.find((i) => i.instance_id === id)
  if (!instance) return new Response('{}', { status: 404 })
  if (op === 'ticket') return Response.json({ ticket: `tk-${id}`, instance })
  if (op === 'start' || op === 'stop') instance.status = op === 'start' ? 'running' : 'stopped'
  if (init.method === 'PATCH') instance.name = body.name
  if (init.method === 'DELETE') {
    instances = instances.filter((i) => i !== instance)
    return new Response(null, { status: 204 })
  }
  return Response.json({ instance })
})

const reads = (path: string) =>
  http.mock.calls.filter(([url, init]) => url === base + path && !init?.method).length
const writes = () =>
  http.mock.calls
    .filter(([, init]) => init?.method)
    .map(([url, init]) => [init!.method, url, init!.body ? JSON.parse(String(init!.body)) : undefined])
const button = (name: string, container: ParentNode = document) => {
  const el = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === name)
  if (!el) throw Error(`Missing button: ${name}`)
  return el
}
const click = (name: string) => act(async () => button(name).click())

const openPopover = async (global = false, projectId = 'p') => {
  Object.assign(
    webWorkspace,
    global
      ? { scope: 'global', projectId: null, apiBase: '/zen/api' }
      : { scope: 'project', projectId, apiBase: '/zen/p/demo/api' },
  )
  base = webWorkspace.apiBase + '/maxa/supervisor/v1'
  const { TerminalPopoverContent } = await import('./ProjectTerminal')
  await act(async () => {
    root.render(
      createElement(
        StrictMode,
        null,
        createElement(TerminalPopoverContent, { onClose: () => useProjectTerminal.getState().setOpen(false) }),
      ),
    )
    useProjectTerminal.getState().setOpen(true)
  })
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('zen', {
    getAppInfo: () => ({ runtime: 'web' }),
    getServerCapabilities: async () => ({ supportsSupervisor: true }),
  })
  vi.stubGlobal('EventSource', Stream)
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal('fetch', http)
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true
    },
    close(this: HTMLDialogElement) {
      this.open = false
    },
  })
  overviewProjectId = tree.project_id
  hosts = [structuredClone(tree)]
  instances = [{ ...standalone }]
  sockets.length = 0
  openedTabs = []
  registerTerminalTabOpener((tabPath) => openedTabs.push(tabPath))
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(() => {
  act(() => root.unmount())
  disposeAllTerminalSessions()
  registerTerminalTabOpener(null)
  useProjectTerminal.setState(useProjectTerminal.getInitialState(), true)
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  http.mockClear()
})

it('roundtrips terminal tab URIs for named instances and legacy project terminal', () => {
  expect(terminalTabPath('n1')).toBe('zen://terminal/n1')
  expect(terminalTabPath('a/b c')).toBe('zen://terminal/a%2Fb%20c')
  expect(terminalTabPath(null)).toBe('zen://terminal/project')
  expect(parseTerminalTab('zen://terminal/n1')).toEqual({ key: 'n1', id: 'n1' })
  expect(parseTerminalTab('zen://terminal/project')).toEqual({ key: 'project', id: null })
  expect(isTerminalTabPath('zen://terminal/n1')).toBe(true)
  expect(isTerminalTabPath('zen://terminal/')).toBe(false)
  expect(isTerminalTabPath('zen://chat/a')).toBe(false)
})

it.each([false, true])(
  'opens the popover inventory without a ticket and shows read-only host logs (global: %s)',
  async (global) => {
    await openPopover(global)
    expect(isProjectTerminalSupported()).toBe(true)
    expect(document.querySelector('h2')?.textContent).toBe('Neovim 实例管理')
    expect(document.querySelector('dialog[open]')).toBeNull()
    const host = document.querySelector('[aria-label="工作树会话宿主"]')!
    expect(Array.from(host.querySelectorAll('button:not([data-copy-btn])'), (b) => b.textContent)).toEqual(['详情 / 日志', '关闭'])
    for (const text of ['Demo', 'running', '/demo', 'PID 24', '1.5 MB', '2 slots', '评审中', '重试失败'])
      expect(host.textContent).toContain(text)
    expect(document.body.textContent).toContain('编辑器')
    const scope = global ? '' : '?project_id=p'
    expect(reads('/worktree-hosts' + scope)).toBe(1)
    expect(reads('/nvim-instances' + scope)).toBe(1)
    await click('详情 / 日志')
    expect(host.querySelector('pre')!.textContent).toBe('line one\nline two')
    expect(sockets).toHaveLength(0)
  },
)

it('opens multiple independent terminal tabs, keeps sockets alive across detach/reattach, and disposes only the closed tab', async () => {
  base = webWorkspace.apiBase + '/maxa/supervisor/v1'
  instances.push({ ...standalone, instance_id: 'n2', name: '调试器' })
  const { ProjectTerminalTab } = await import('./ProjectTerminal')

  await act(async () => {
    useProjectTerminal.getState().connect('n1', '编辑器')
    useProjectTerminal.getState().connect('n2', '调试器')
  })
  expect(useProjectTerminal.getState().open).toBe(false)
  expect(openedTabs).toEqual(['zen://terminal/n1', 'zen://terminal/n2'])

  // Mount tab n1 without any <dialog> shell.
  await act(async () => {
    root.render(createElement(ProjectTerminalTab, { target: { key: 'n1', id: 'n1' }, isActive: true }))
  })
  expect(document.querySelector('dialog[open]')).toBeNull()
  expect(sockets).toHaveLength(1)
  await act(async () => sockets[0].onopen!())
  const xterm1 = document.querySelector('.xterm')!
  expect(xterm1).toBeTruthy()
  expect(document.body.textContent).not.toContain('隐藏（保活）')
  expect(document.body.textContent).not.toContain('收起面板')

  // Switch to tab n2: n1 detaches into keep-alive park without closing socket.
  await act(async () => {
    root.render(createElement(ProjectTerminalTab, { target: { key: 'n2', id: 'n2' }, isActive: true }))
  })
  expect(sockets).toHaveLength(2)
  await act(async () => sockets[1].onopen!())
  expect(sockets[0].close).not.toHaveBeenCalled()
  expect(document.querySelector('[data-terminal-keepalive-park] .xterm')).toBe(xterm1)

  // Switch back to n1: same xterm DOM is reparented back without opening a third socket.
  await act(async () => {
    root.render(createElement(ProjectTerminalTab, { target: { key: 'n1', id: 'n1' }, isActive: true }))
  })
  expect(sockets).toHaveLength(2)
  expect(document.querySelector('[data-terminal-tab="n1"] .xterm')).toBe(xterm1)

  // Closing n2 disposes only n2's socket; n1 stays live.
  act(() => disposeTerminalSession('n2'))
  expect(sockets[1].close).toHaveBeenCalledOnce()
  expect(sockets[0].close).not.toHaveBeenCalled()
  expect(useProjectTerminal.getState().sessions['n2']).toBeUndefined()
  expect(useProjectTerminal.getState().sessions['n1']?.connected).toBe(true)
})

it('routes recipe exec to the returned instance tab and closes the popover', async () => {
  base = webWorkspace.apiBase + '/maxa/supervisor/v1'
  useProjectTerminal.getState().setOpen(true)
  await act(async () => executeRecipe(base, 'p', '/demo', 'build', []))
  expect(useProjectTerminal.getState().open).toBe(false)
  expect(openedTabs).toEqual(['zen://terminal/n1'])
})

it('creates on a selected worktree without attaching, renames, stops, starts and confirms running deletion', async () => {
  instances = []
  await openPopover()
  await click('+ 新建实例')
  const select = document.querySelector('select')!
  expect(select.value).toBe('/demo')
  act(() => {
    select.value = '/dev'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  document.querySelector<HTMLInputElement>('[name=name]')!.value = '编译'
  act(() => document.querySelector<HTMLInputElement>('[name=attach]')!.click())
  await click('创建')
  expect(document.body.textContent).toContain('编译')
  await click('重命名')
  document.querySelector<HTMLInputElement>('[name=name]')!.value = '测试'
  await click('保存')
  expect(document.body.textContent).toContain('测试')
  await click('停止')
  await click('确认停止')
  expect(document.body.textContent).toContain('stopped')
  await click('启动')
  await click('删除')
  expect(document.querySelector('dialog')?.textContent).toContain('正在运行')
  await click('取消')
  expect(instances).toHaveLength(1)
  await click('删除')
  await click('确认删除')
  expect(document.body.textContent).toContain('暂无独立实例')
  const url = base + '/nvim-instances'
  expect(writes()).toEqual([
    ['POST', url, { name: '编译', cwd: '/dev', project_id: 'p' }],
    ['PATCH', `${url}/new`, { name: '测试' }],
    ['POST', `${url}/new/stop`, {}],
    ['POST', `${url}/new/start`, {}],
    ['DELETE', `${url}/new`, undefined],
  ])
})
