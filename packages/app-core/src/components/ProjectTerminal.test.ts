// @vitest-environment jsdom
import { act, createElement, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isProjectTerminalSupported, useProjectTerminal } from '../lib/project-terminal-state'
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
  if (op === 'ticket') return Response.json({ ticket: 'a+b', instance })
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
const open = async (global = false, projectId = 'p') => {
  Object.assign(
    webWorkspace,
    global
      ? { scope: 'global', projectId: null, apiBase: '/zen/api' }
      : { scope: 'project', projectId, apiBase: '/zen/p/demo/api' },
  )
  base = webWorkspace.apiBase + '/maxa/supervisor/v1'
  const { default: ProjectTerminal } = await import('./ProjectTerminal')
  await act(async () => {
    root.render(createElement(StrictMode, null, createElement(ProjectTerminal)))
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
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  useProjectTerminal.setState(useProjectTerminal.getInitialState(), true)
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  http.mockClear()
})

it.each([false, true])(
  'opens the inventory without a ticket and shows read-only host logs (global: %s)',
  async (global) => {
    await open(global)
    expect(isProjectTerminalSupported()).toBe(true)
    expect(document.querySelector('dialog[open]')?.getAttribute('aria-label')).toBe('Neovim 实例管理')
    const host = document.querySelector('[aria-label="工作树会话宿主"]')!
    expect(Array.from(host.querySelectorAll('button'), (b) => b.textContent)).toEqual(['详情 / 日志', '关闭'])
    for (const text of ['Demo', 'running', '/demo', 'PID 24', '1.5 MB', '2 slots', '评审中', '重试失败'])
      expect(host.textContent).toContain(text)
    expect(document.body.textContent).toContain('编辑器')
    const scope = global ? '' : '?project_id=p'
    expect(reads('/worktree-hosts' + scope)).toBe(1)
    expect(reads('/nvim-instances' + scope)).toBe(1)
    const logs = '/worktree-hosts/1234abcd/logs?lines=100'
    expect(reads(logs)).toBe(0)
    expect(host.querySelector('[data-terminal-grid="hosts"]')?.classList.contains('zn-project-grid')).toBe(true)
    expect(
      document.querySelector('[data-terminal-grid="instances"]')?.classList.contains('zn-project-grid'),
    ).toBe(true)
    expect(host.querySelector('[data-terminal-card="host"] header')).not.toBeNull()
    expect(document.querySelector('[data-terminal-card="instance"] header')).not.toBeNull()
    expect(host.querySelector('[data-terminal-card="host"] [title*="PID 24"]')).not.toBeNull()
    expect(document.querySelector('[data-terminal-card="instance"] [title="nvim /demo"]')).not.toBeNull()
    const slider = document.querySelector<HTMLInputElement>('input[aria-label="终端卡片尺寸"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '360')
      slider.dispatchEvent(new Event('input', { bubbles: true }))
      slider.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(host.querySelector<HTMLElement>('[data-terminal-grid="hosts"]')?.style.getPropertyValue('--zn-card-min')).toBe('360px')
    expect(localStorage.getItem('zen:terminal-card-size:v1')).toBe('360')
    await click('详情 / 日志')
    expect(host.querySelector('article')?.classList.contains('col-span-full')).toBe(true)
    expect(host.textContent).toContain('常驻会话')
    expect(host.querySelector('pre')!.textContent).toBe('line one\nline two')
    await click('刷新日志')
    expect(reads(logs)).toBe(2)
    expect(writes()).toEqual([])
    expect(sockets).toHaveLength(0)
    vi.stubGlobal('zen', { getAppInfo: () => ({ runtime: 'desktop' }) })
    expect(isProjectTerminalSupported()).toBe(false)
  },
)

it.each([
  ['running', true],
  ['waiting_ask', false],
  ['idle', false],
  ['failed', false],
] as const)('confirms closing %s hosts with force=%s', async (state, force) => {
  hosts[0].execution_state = state
  await open()
  await click('关闭')
  const dialog = document.querySelector('dialog dialog')!
  if (state === 'running' || state === 'waiting_ask') {
    expect(dialog.textContent).toContain('评审中')
    expect(button('强制终止', dialog)).toBeTruthy()
  } else expect(dialog.textContent).not.toContain('强制终止')
  await click('取消')
  expect(writes()).toEqual([])
  await click('关闭')
  await click(force ? '强制终止' : '优雅关闭')
  expect(writes()).toEqual([['POST', `${base}/worktree-hosts/1234abcd/close`, { force }]])
  expect(document.body.textContent).toContain('暂无工作树宿主')
})

it.each([false, true])('filters unscoped inventory responses across all project worktrees (global: %s)', async (global) => {
  hosts.push({ ...tree, host_id: 'dev', checkout: '/another-tree' },
    { ...tree, host_id: 'other', project_id: 'x', checkout: '/foreign-tree' })
  instances.push({ ...standalone, instance_id: 'n2', name: 'Other instance', project_id: 'x' },
    { ...standalone, instance_id: 'n3', name: 'Project terminal', cwd: '/another-tree' })
  await open(global)
  expect(document.body.textContent).toContain('Project terminal')
  const hostList = document.querySelector('[aria-label="工作树会话宿主"]')!
  expect(hostList.textContent).toContain('/another-tree')
  expect(hostList.textContent?.includes('/foreign-tree')).toBe(global)
  expect(document.body.textContent?.includes('Other instance')).toBe(global)
})

it('scopes inventory by the Supervisor project ID when the ZenNotes vault ID differs', async () => {
  const vaultId = 'd565a86a36f82646fe987f6d'
  overviewProjectId = '48484bb92d553f6291b7ab00756db6e7'
  hosts[0].project_id = overviewProjectId
  instances[0].project_id = overviewProjectId
  hosts.push({ ...tree, host_id: 'other', project_id: 'other', project_name: 'Foreign host' })
  instances.push({ ...standalone, instance_id: 'other', project_id: 'other', name: 'Foreign instance' })

  await open(false, vaultId)

  const names = (label: string) =>
    Array.from(document.querySelectorAll(`[aria-label="${label}"] article h3`), (el) => el.textContent)
  expect(names('工作树会话宿主')).toEqual(['Demo'])
  expect(names('独立 Neovim 实例')).toEqual(['编辑器'])
  for (const path of ['/worktree-hosts', '/nvim-instances']) {
    expect(reads(`${path}?project_id=${overviewProjectId}`)).toBe(1)
    expect(reads(`${path}?project_id=${vaultId}`)).toBe(0)
  }
})

it('keeps slug-scoped inventory without a project query while the overview is pending', async () => {
  vi.stubGlobal('zen', { ...window.zen, getServerCapabilities: () => new Promise(() => {}) })
  await open(false, 'd565a86a36f82646fe987f6d')
  expect(reads('/worktree-hosts')).toBe(1)
  expect(reads('/nvim-instances')).toBe(1)
  expect(document.body.textContent).toContain(tree.project_name)
  expect(document.body.textContent).toContain(standalone.name)
})

it('updates the occupant and force option when a host becomes active during confirmation', async () => {
  hosts[0].execution_state = 'idle'
  await open()
  await click('关闭')
  expect(document.querySelector('dialog dialog')?.textContent).not.toContain('强制终止')
  vi.useFakeTimers()
  hosts[0].execution_state = 'waiting_ask'
  hosts[0].occupying_title = '新会话'
  stream.dispatchEvent(new MessageEvent('worktree_host_changed', { data: '{}' }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120)
  })
  expect(document.querySelector('dialog dialog')?.textContent).toContain('新会话')
  expect(button('强制终止')).toBeTruthy()
  expect(writes()).toEqual([])
})

it('shares and throttles named and default SSE invalidations, and stops reads on hide', async () => {
  await open()
  vi.useFakeTimers()
  let expected = 1
  for (const type of [
    'host_restarted',
    'host_state_changed',
    'worktree_host_changed',
    'nvim_instance_changed',
  ]) {
    instances[0].name = type
    stream.dispatchEvent(new MessageEvent(type, { data: '{}' }))
    stream.dispatchEvent(new MessageEvent(type, { data: '{}' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(119)
    })
    expect(reads('/nvim-instances?project_id=p')).toBe(expected)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expected++
    expect(reads('/nvim-instances?project_id=p')).toBe(expected)
    expect(reads('/worktree-hosts?project_id=p')).toBe(expected)
    expect(document.body.textContent).toContain(type)
  }
  stream.onmessage!(new MessageEvent('message', { data: JSON.stringify({ type: 'nvim_instance_changed' }) }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120)
  })
  expect(reads('/nvim-instances?project_id=p')).toBe(++expected)
  await click('收起面板')
  stream.dispatchEvent(new MessageEvent('host_state_changed', { data: '{}' }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120)
  })
  expect(reads('/nvim-instances?project_id=p')).toBe(expected)
})

it('creates on a selected worktree without attaching, renames, stops, starts and confirms running deletion', async () => {
  instances = []
  await open()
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
  expect(document.querySelector('dialog dialog')?.textContent).toContain('正在运行')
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

it('creates with custom cwd, preserves a live terminal through list and hide, then disconnects without stopping', async () => {
  await open(true)
  await click('+ 新建实例')
  document.querySelector<HTMLInputElement>('[name=name]')!.value = '个人'
  document.querySelector<HTMLInputElement>('[name=cwd]')!.value = '/custom'
  await click('创建')
  expect(sockets).toHaveLength(1)
  expect(sockets[0].url).toBe(`ws://${location.host}${base}/terminal?ticket=a%2Bb`)
  await act(async () => sockets[0].onopen!())
  const term = document.querySelector('.xterm')!
  expect(term).toBeTruthy()
  await click('实例列表')
  await click('返回终端')
  await click('隐藏（保活）')
  expect(document.querySelector('dialog[open]')).toBeNull()
  expect(sockets[0].close).not.toHaveBeenCalled()
  await act(async () => useProjectTerminal.getState().toggleOpen())
  expect(document.querySelector('dialog[open] .xterm')).toBe(term)
  expect(document.querySelector('header')?.textContent).toContain('个人')
  await click('断开')
  expect(sockets[0].close).toHaveBeenCalledOnce()
  expect(document.querySelector('.xterm')).toBeNull()
  expect(writes()).toEqual([
    ['POST', `${base}/nvim-instances`, { name: '个人', cwd: '/custom' }],
    ['POST', `${base}/nvim-instances/new/ticket`, { origin: location.origin }],
  ])
})

it('connects explicitly, stops from the terminal, and routes recipe exec to the returned independent id', async () => {
  await open()
  await click('连接')
  await act(async () => sockets[0].onopen!())
  await click('停止')
  await click('确认停止')
  expect(sockets[0].close).toHaveBeenCalledOnce()
  expect(document.body.textContent).toContain('stopped')
  await click('收起面板')
  await act(async () => executeRecipe(base, 'p', '/demo', 'build', []))
  expect(writes().map((w) => w[1])).toEqual([
    `${base}/nvim-instances/n1/ticket`,
    `${base}/nvim-instances/n1/stop`,
    `${base}/project-terminal/exec`,
    `${base}/nvim-instances/n1/ticket`,
  ])
  expect(sockets).toHaveLength(2)
  expect(document.querySelector('header')?.textContent).toContain('编辑器')
})

it('passes double Escape through to Neovim without closing the terminal modal', async () => {
  await open()
  await click('连接')
  await act(async () => sockets[0].onopen!())
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
  expect(dialog.getAttribute('closedby')).toBe('none')
  const canvas = document.querySelector<HTMLElement>('[aria-label="Neovim 终端画布"]')!
  const windowEsc = vi.fn()
  window.addEventListener('keydown', windowEsc)
  try {
    for (let i = 0; i < 2; i++) {
      const down = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      const up = new KeyboardEvent('keyup', { key: 'Escape', bubbles: true, cancelable: true })
      act(() => {
        canvas.dispatchEvent(down)
        canvas.dispatchEvent(up)
      })
      expect(down.defaultPrevented).toBe(true)
      expect(up.defaultPrevented).toBe(true)
    }
    expect(windowEsc).not.toHaveBeenCalled()
    // Simulate Chromium's non-cancelable CloseWatcher cancel + close on repeated Esc.
    act(() => {
      const forcedCancel = new Event('cancel', { cancelable: false })
      dialog.dispatchEvent(forcedCancel)
      dialog.open = false
      dialog.dispatchEvent(new Event('close'))
    })
    expect(useProjectTerminal.getState().open).toBe(true)
    expect(dialog.open).toBe(true)
    expect(sockets[0].close).not.toHaveBeenCalled()
    // Explicit hide still closes cleanly.
    await click('隐藏（保活）')
    expect(useProjectTerminal.getState().open).toBe(false)
    expect(dialog.open).toBe(false)
  } finally {
    window.removeEventListener('keydown', windowEsc)
  }
})
