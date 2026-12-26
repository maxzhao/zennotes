// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseProjectTab } from '@shared/workbench'
import { useStore } from '../store'
import { useProjectTerminal } from '../lib/project-terminal-state'
import { useWorkbench } from './sessions/workbench'
import { SearchPalette } from './SearchPalette'
import { CommandPalette } from './CommandPalette'

vi.mock('../lib/web-workspace', () => ({
  webWorkspace: {
    mode: 'multi-project',
    scope: 'project',
    projectId: 'p',
    workspaceBase: '/p/p',
    apiBase: '/api',
  },
}))
vi.mock('../lib/editor-focus', () => ({ focusEditorNormalMode: vi.fn() }))
vi.mock('../lib/commands', async (actual) => ({
  ...(await actual<typeof import('../lib/commands')>()),
  buildCommands: () => [],
}))
const original = useStore.getState()
const scroll = Element.prototype.scrollIntoView
let root: ReturnType<typeof createRoot>
const http = vi.fn(async (url: string, _init?: RequestInit) => {
  if (url.includes('/overview'))
    return Response.json({
      fleet: [
        {
          project_id: 'p',
          automation_tier: 'supervised',
          checkouts: [{ path: '/dev', available: true, is_primary: true }],
        },
      ],
      needs_you: [],
      triggers: [],
      active_mandates: [],
    })
  if (url.endsWith('/project-terminal/exec')) return Response.json({ instance_id: 'recipe-instance' })
  if (url.includes('/files?')) return Response.json({ items: [{ path: 'src/main.ts' }] })
  if (url.includes('/commands?'))
    return Response.json({
      checkout: '/dev',
      just_available: true,
      recipes: [{ name: 'build', doc: '编译项目', parameters: ['target', 'name'] }],
    })
  return Response.json({ ok: true })
})
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('zen', {
    getAppInfo: () => ({ runtime: 'web' }),
    getServerCapabilities: async () => ({ supportsSupervisor: true }),
  })
  vi.stubGlobal('fetch', http)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  Element.prototype.scrollIntoView = vi.fn()
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
  Element.prototype.scrollIntoView = scroll
  useStore.setState(original, true)
  useWorkbench.setState({ commandQuery: '' })
  useProjectTerminal.setState(useProjectTerminal.getInitialState(), true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  http.mockClear()
})
function type(value: string) {
  const input = document.querySelector('input')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
it('opens the fuzzy worktree path with a line in a side split and hands > to CMD mode', async () => {
  const split = vi.spyOn(original, 'splitPaneWithTab').mockResolvedValue(undefined)
  await act(async () => root.render(createElement(SearchPalette)))
  for (const name of ['全部', '项目文件', '知识库', '已打开'])
    expect(document.body.textContent).toContain(name)
  type('smts:12')
  await act(async () => {
    document
      .querySelector('input')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))
  })
  expect(split).toHaveBeenCalledOnce()
  expect(parseProjectTab(split.mock.calls[0][0].path)).toEqual({
    project_id: 'p',
    checkout: '/dev',
    path: 'src/main.ts',
    line: 12,
  })
  type('> build')
  expect(useWorkbench.getState().commandQuery).toBe('build')
  expect(useStore.getState().commandPaletteOpen).toBe(true)
})
it('collects arguments step by step and expands ProjectTerminal only on successful exec', async () => {
  await act(async () => root.render(createElement(CommandPalette)))
  const button = (name: string) =>
    Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes(name))!
  await act(async () => button('just build').click())
  type('two words')
  await act(async () => button('下一步').click())
  expect(useProjectTerminal.getState().open).toBe(false)
  type('a;b')
  await act(async () => button('运行配方').click())
  const writes = http.mock.calls.filter(([, init]) => init?.method === 'POST')
  expect(writes).toHaveLength(1)
  expect(writes[0][0]).toBe('/api/maxa/supervisor/v1/project-terminal/exec')
  expect(JSON.parse(String(writes[0][1]?.body))).toEqual({
    command: 'just',
    argv: ['build', 'two words', 'a;b'],
    title: 'just build',
    project_id: 'p',
    checkout: '/dev',
  })
  expect(useProjectTerminal.getState()).toMatchObject({ open: false, target: { id: 'recipe-instance' } })
  expect(useProjectTerminal.getState().sessions['recipe-instance']).toBeTruthy()
})

it('does not open on exec failure and only selects the legacy ticket when the id is absent', async () => {
  const { executeRecipe } = await import('./sessions/workbench-commands')
  const run = () => executeRecipe('/api/maxa/supervisor/v1', 'p', '/dev', 'build', [])
  http.mockResolvedValueOnce(new Response('{}', { status: 503 }))
  await expect(run()).rejects.toThrow()
  expect(useProjectTerminal.getState().open).toBe(false)
  http.mockResolvedValueOnce(Response.json({ ok: true }))
  await run()
  expect(useProjectTerminal.getState()).toMatchObject({ open: false, target: { id: null } })
  expect(useProjectTerminal.getState().sessions['project']).toBeTruthy()
})
