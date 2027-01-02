// @vitest-environment jsdom
import { setLocale } from '@shared/i18n'
import { usePreferences, layers } from '../lib/server-preferences'
import { act, createElement, Fragment } from 'react'
import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { chatTabPath } from '@shared/web-chat'
import { APPROVALS_TAB_PATH } from '@shared/workspace-tools'
import { findLeaf, makeLeaf } from '../lib/pane-layout'
import { navigateWorkspace, webWorkspace } from '../lib/web-workspace'
import { useStore } from '../store'
import { ActivityBar, activeSessionCount, formatActivityBadge } from './ActivityBar'
import { useSummaries } from './sessions/summary'
import { useApprovalSelection } from './sessions/navigation'
import { GlobalWorkspace } from './GlobalWorkspace'
import { ProjectDirectoryView } from './ProjectDirectory'
import { ExtensionRuntime, ExtensionTab, useExtensions, type Extension, makeExtensionAPI, type ExtensionViewProps } from './ExtensionHost'
import { assetTabPath } from '../lib/asset-tabs'
import { followApplicationLink } from '../lib/application-link-open'

vi.mock('../lib/web-workspace', () => ({
  webWorkspace: {
    mode: 'multi-project', scope: 'project', projectId: 'demo', deploymentBase: '/host',
    workspaceBase: '/host/p/demo', apiBase: '/host/p/demo/api', hostApiBase: '/host/api',
  },
  navigateWorkspace: vi.fn(async () => {}),
  listHostProjects: async () => ({ projects: [] }),
}))
vi.mock('./Editor', () => ({ Editor: () => null }))
vi.mock('../lib/editor-focus', () => ({ focusEditorNormalMode: vi.fn() }))
vi.mock('/host/api/ext/board/web/index.js?v=test', () => ({
  activate: (api: ReturnType<typeof makeExtensionAPI>) => ({
    main: () => createElement('output', null, api.service.url('status')),
  }),
}))

vi.mock('/host/p/demo/api/ext/zenbundle/web/index.js?v=test', () => ({
  activate: () => ({
    apps: ({ search, query, replaceSearch }: ExtensionViewProps) => createElement('button', {
      onClick: () => replaceSearch(new URLSearchParams({ app: 'second dir' })),
      'data-search': search,
    }, query.get('app')),
  }),
}))

let pipelineWorkbenchMounts = 0
vi.mock('/host/p/demo/api/ext/pipeline-admin/web/index.js?v=test', () => ({
  activate: () => ({
    pipelines: () => createElement('div', { 'data-pipeline-sidebar': '' }, 'pipelines sidebar'),
    workbench: ({ search, query }: ExtensionViewProps) => {
      pipelineWorkbenchMounts += 1
      return createElement('output', {
        'data-pipeline-workbench': '',
        'data-search': search,
        'data-slug': query.get('slug') ?? '',
      }, query.get('slug') ?? '')
    },
  }),
}))
const packages: Extension = {
  name: 'zenbundle', source: 'project', error: null, version: 'test',
  module: '/host/p/demo/api/ext/zenbundle/web/index.js', views: [{ id: 'apps', title: '应用' }],
}
const dashboard: Extension = {
  name: 'board', source: 'project', order: 10, error: null, views: [{ id: 'main', title: '仪表盘' }],
}
const tasks: Extension = {
  name: 'tasks', source: 'project', order: 20, error: null, views: [{ id: 'main', title: '任务看板' }],
}
const singleton: Extension = {
  name: 'board', source: 'global', scope: 'singleton', error: null, version: 'test',
  module: '/host/api/ext/board/web/index.js',
  views: [{ id: 'main', title: '全局看板' }, { id: 'other', title: '全局视图' }],
}
const projectWorkspace = { ...webWorkspace }
const original = useStore.getState()
let host: HTMLDivElement
let root: Root
const bar = () => createElement(ActivityBar, {
  projectName: 'Demo', canOpenProjectMenu: true, openProjectMenu: vi.fn(),
})
const button = (title: string) => host.querySelector<HTMLButtonElement>(`button[title="${title}"]`)!
const ids = () => Array.from(host.querySelectorAll<HTMLElement>('[data-activity-id]'), el => el.dataset.activityId)
const pane = () => {
  const state = useStore.getState()
  return findLeaf(state.paneLayout, state.activePaneId)!
}

beforeEach(() => {
  usePreferences.setState(layers({}))
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){}}))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('zen', {
    getSchedule: vi.fn(), getAppInfo: () => ({ runtime: 'web' }),
    getAppUpdateState: async () => null, onAppUpdateState: () => () => {},
  })
  history.replaceState(null, '', '/host/p/demo/')
  const leaf = makeLeaf()
  useStore.setState({
    paneLayout: leaf, activePaneId: leaf.id, vault: { root: '/demo', name: 'Demo' }, workspaceRestored: true,
  })
  useExtensions.setState({ extensions: [tasks, dashboard], globalExtensions: [singleton], loaded: true })
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  useStore.setState(original, true)
  useExtensions.setState(useExtensions.getInitialState(), true)
  history.replaceState(null, '', '/')
  Object.assign(webWorkspace, projectWorkspace)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const openCenter = async () => {
  await act(async()=>button('通知').click())
  await act(async()=>{await vi.dynamicImportSettled()})
  await act(async()=>[...document.querySelectorAll<HTMLButtonElement>('[aria-label="快速拍板"] button')].find(b=>b.textContent?.includes('打开审批与通知'))!.click())
}
it('keeps only directory and notifications above the ordered middle and only fullscreen and settings below',async()=>{
  Object.assign(webWorkspace,{scope:'global',projectId:null})
  await act(async()=>root.render(bar()))
  expect(ids()).toEqual(['builtin:knowledge','builtin:sessions','ext:board/main','ext:tasks/main','builtin:schedule','builtin:terminal'])
  expect(button('帮助')).toBeNull()
  expect(button('更多')).toBeNull()
  expect(host.querySelectorAll('button')[1]).toBe(button('通知'))
  expect([...host.querySelectorAll('[data-zone=bottom] button')].map(b=>b.textContent)).toEqual(['全屏','设置'])
  await act(async()=>button('日程').click())
  expect(pane().activeTab).toBe(SCHEDULE_TAB_PATH)
  expect(button('日程').getAttribute('aria-current')).toBe('page')
  expect(navigateWorkspace).not.toHaveBeenCalled()
})
it('does not mount project schedule or retired built-in pipeline discovery icon',async()=>{
  Object.assign(window.zen,{getHostWorkspace:async()=>({has_global_vault:false}),onVaultChange:()=>()=>{}})
  await act(async()=>root.render(bar()))
  expect(button('日程')).toBeNull();expect(button('流水线')).toBeNull()
})
it('reuses the single approvals tab through the bell without a second activity item',async()=>{
  await act(async()=>root.render(bar()))
  expect(button('监督')).toBeNull();expect(button('拍板')).toBeNull()
  expect(button('通知').closest('[aria-label="扩展"]')).toBeNull()
  await openCenter(); await act(async()=>button("通知").click()); await openCenter()
  expect(pane().tabs).toEqual([APPROVALS_TAB_PATH]);expect(pane().activeTab).toBe(APPROVALS_TAB_PATH)
  expect(host.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
  expect(button('通知').getAttribute('aria-current')).toBe('page')
})
const zone = (name: string) => host.querySelector<HTMLElement>(`[data-zone=${name}]`)!
const zoneIds = (el: Element) => Array.from(el.querySelectorAll<HTMLElement>('[data-activity-id]'), node => node.dataset.activityId)
const savedPins = () => usePreferences.getState().global.pinnedActivityIds
const moreGrid = () => document.querySelector<HTMLElement>('[role=dialog][aria-label=更多]')

async function layout(height = 240) {
  let resize!: (height: number) => void
  vi.stubGlobal('ResizeObserver', class implements ResizeObserver {
    constructor(private cb: ResizeObserverCallback) {}
    observe(target: Element) {
      if (!target.matches('[data-zone=middle]')) return
      resize = height => {
        Object.defineProperty(target, 'clientHeight', { configurable: true, value: height })
        const contentRect = new DOMRect(0, 0, 64, height)
        const size = [{ inlineSize: contentRect.width, blockSize: height }]
        this.cb([{ target, contentRect, borderBoxSize: size, contentBoxSize: size, devicePixelContentBoxSize: size }], this)
      }
    }
    unobserve() {}
    disconnect() {}
  })
  await act(async () => root.render(bar()))
  const nav = host.querySelector('nav')!
  const middle = zone('middle')
  const pinned = zone('pinned')
  vi.spyOn(nav, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 72, 640))
  vi.spyOn(pinned, 'getBoundingClientRect').mockImplementation(() =>
    new DOMRect(4, 120, 64, zoneIds(pinned).length * 60 || (pinned.childElementCount ? 32 : 0)))
  for (const row of pinned.querySelectorAll<HTMLElement>('[data-activity-id]')) {
    vi.spyOn(row, 'getBoundingClientRect').mockImplementation(() =>
      new DOMRect(4, 120 + Array.from(pinned.children).indexOf(row) * 60, 64, 60))
  }
  const measure = (height: number) => {
    vi.spyOn(middle.firstElementChild!, 'getBoundingClientRect').mockReturnValue(new DOMRect(4, 250, 64, 60))
    act(() => resize(height))
  }
  measure(height)
  vi.useFakeTimers()
  return { nav, middle, pinned, measure }
}

function pointer(target: Element, type: string, x: number, y: number, pointerType = 'mouse') {
  act(() => {
    target.dispatchEvent(Object.assign(new MouseEvent(type, {
      bubbles: true, cancelable: true, clientX: x, clientY: y,
    }), { pointerId: 1, isPrimary: true, pointerType }))
  })
}
const waitForHold = (ms = 300) => act(() => { vi.advanceTimersByTime(ms) })

it('separates pinned, middle and bottom, switching at four measured slots regardless of item count', async () => {
  useExtensions.setState({ extensions: [tasks], globalExtensions: [] })
  const { nav, pinned, middle, measure } = await layout(239)
  const separators = [...nav.querySelectorAll('hr')]
  expect(separators).toHaveLength(2)
  expect(pinned.nextElementSibling).toBe(separators[0])
  expect(separators[0].nextElementSibling?.contains(middle)).toBe(true)
  expect(separators[1].previousElementSibling?.contains(middle)).toBe(true)
  expect(separators[1].nextElementSibling).toBe(zone('bottom'))
  expect([...middle.querySelectorAll('button')]).toEqual([button('更多')])
  expect(zoneIds(pinned)).toEqual(['builtin:knowledge', 'builtin:sessions'])
  act(() => button('更多').click())
  expect(moreGrid()).not.toBeNull()
  measure(240)
  expect(button('更多')).toBeNull()
  expect(moreGrid()).toBeNull()
  expect(zoneIds(middle)).toEqual(['ext:tasks/main', 'builtin:terminal'])
  measure(60)
  expect([...middle.querySelectorAll('button')]).toEqual([button('更多')])
})

it('offers only unpinned icon/label tiles and transfers a held grid tile to an exact pin slot', async () => {
  usePreferences.setState(layers({ pinnedActivityIds: ['missing/view', 'builtin:knowledge', 'builtin:sessions'] }))
  const { nav, middle } = await layout(180)
  expect(zoneIds(middle)).toEqual([])
  act(() => button('更多').click())
  const grid = moreGrid()!
  expect(grid.classList.contains('grid')).toBe(true)
  expect(grid.classList.contains('grid-cols-3')).toBe(true)
  const tiles = [...grid.querySelectorAll('button')]
  expect(zoneIds(grid)).toEqual(['ext:board/main', 'ext:tasks/main', 'builtin:terminal', 'ext:global:board/main', 'ext:global:board/other'])
  expect(tiles).toHaveLength(5)
  for (const tile of tiles) {
    expect(tile.dataset.activityId).toBeTruthy()
    expect(tile.querySelector('.zn-activity-icon')).not.toBeNull()
    expect(tile.querySelector(':scope > span:last-child')?.textContent).toBeTruthy()
  }
  const tile = tiles[1]
  expect(tile.textContent).toContain('任务看板')
  Object.assign(nav, { setPointerCapture: vi.fn() })
  pointer(tile, 'pointerdown', 150, 300, 'touch')
  waitForHold(299)
  expect(tile.dataset.dragging).toBeUndefined()
  waitForHold(1)
  expect(tile.dataset.dragging).toBe('true')
  expect(nav.setPointerCapture).toHaveBeenCalledWith(1)
  pointer(tile, 'lostpointercapture', 150, 300, 'touch')
  pointer(nav, 'pointermove', 26, 185, 'touch')
  pointer(nav, 'pointerup', 26, 185, 'touch')
  expect(savedPins()).toEqual(['missing/view', 'builtin:knowledge', 'ext:tasks/main', 'builtin:sessions'])
  expect(moreGrid()).toBeNull()
  expect(pane().activeTab).toBeNull()
})

it('scrolls all ordered unpinned items immediately without a late pickup or an accidental click', async () => {
  usePreferences.setState(layers({ activityMruTimestamps: { 'ext:tasks/main': 99 } }))
  const { middle, measure } = await layout()
  expect(button('更多')).toBeNull()
  expect(zoneIds(middle)).toEqual(['ext:board/main', 'ext:tasks/main', 'builtin:terminal', 'ext:global:board/main', 'ext:global:board/other'])
  expect(middle.classList.contains('overflow-y-auto')).toBe(true)
  expect(middle.classList.contains('zn-activity-extensions')).toBe(true)
  const cues = () => Array.from(host.querySelectorAll<HTMLElement>('[data-overflow]'), el => el.dataset.overflow)
  Object.defineProperty(middle, 'scrollHeight', { value: 300 })
  measure(240)
  expect(cues()).toEqual(['bottom'])
  const item = button('仪表盘 · board')
  pointer(item, 'pointerdown', 20, 320)
  pointer(item, 'pointermove', 20, 315)
  expect(middle.scrollTop).toBe(0)
  waitForHold(299)
  pointer(item, 'pointermove', 20, 314)
  expect(middle.scrollTop).toBe(6)
  waitForHold(500)
  expect(item.dataset.dragging).toBeUndefined()
  pointer(item, 'pointermove', 20, 300)
  expect(middle.scrollTop).toBe(20)
  act(() => { middle.dispatchEvent(new Event('scroll')) })
  expect(cues()).toEqual(['top', 'bottom'])
  pointer(item, 'pointerup', 20, 300)
  act(() => { item.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })) })
  expect(pane().activeTab).toBeNull()
  expect(savedPins()).toBeUndefined()
  middle.scrollTop = 59
  act(() => { middle.dispatchEvent(new Event('scroll')) })
  expect(cues()).toEqual(['top'])
  middle.scrollTop = 1
  act(() => { middle.dispatchEvent(new Event('scroll')) })
  expect(cues()).toEqual(['bottom'])
  measure(300)
  expect(cues()).toEqual([])
  pointer(item, 'pointerdown', 20, 300)
  pointer(item, 'pointerup', 20, 300)
  act(() => { item.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })) })
  expect(pane().activeTab).toBe('ext:board/main')
})

it('requires a long press to reorder pins and only unpins beyond the bar bounds', async () => {
  const initial = ['missing/view', 'builtin:knowledge', 'builtin:sessions']
  usePreferences.setState(layers({ pinnedActivityIds: initial }))
  const { nav, middle, pinned } = await layout()
  const library = button('知识库')
  pointer(library, 'pointerdown', 20, 150)
  pointer(library, 'pointermove', 20, 228)
  waitForHold()
  pointer(library, 'pointerup', 20, 228)
  expect(savedPins()).toEqual(initial)
  pointer(library, 'pointerdown', 20, 150)
  waitForHold()
  expect(library.dataset.dragging).toBe('true')
  pointer(nav, 'pointermove', 20, 228)
  pointer(nav, 'pointerup', 20, 228)
  expect(savedPins()).toEqual(['missing/view', 'builtin:sessions', 'builtin:knowledge'])
  for (const [x, y] of [[20, 320], [84, 210]]) {
    pointer(library, 'pointerdown', 20, 210)
    waitForHold()
    pointer(nav, 'pointermove', x, y)
    pointer(nav, 'pointerup', x, y)
    expect(zoneIds(pinned)).toEqual(['builtin:sessions', 'builtin:knowledge'])
  }
  pointer(library, 'pointerdown', 20, 210)
  waitForHold()
  pointer(nav, 'pointermove', 85, 210)
  expect(library.closest('[data-unpin=true]')).not.toBeNull()
  pointer(nav, 'pointerup', 85, 210)
  expect(savedPins()).toEqual(['missing/view', 'builtin:sessions'])
  expect(zoneIds(middle).slice(0, 3)).toEqual(['builtin:knowledge', 'ext:board/main', 'ext:tasks/main'])
})

it('keeps middle drops inert, cancels safely, and expands an empty pin target on pickup', async () => {
  usePreferences.setState(layers({ pinnedActivityIds: [] }))
  const { nav, middle, pinned } = await layout()
  const dashboard = button('仪表盘 · board')
  const order = zoneIds(middle)
  expect(pinned.childElementCount).toBe(0)
  pointer(dashboard, 'pointerdown', 20, 280)
  waitForHold()
  expect(pinned.childElementCount).toBe(1)
  pointer(nav, 'pointermove', 20, 380)
  pointer(nav, 'pointerup', 20, 380)
  expect(savedPins()).toEqual([])
  expect(zoneIds(middle)).toEqual(order)
  pointer(dashboard, 'pointerdown', 20, 280)
  waitForHold()
  pointer(nav, 'pointercancel', 20, 135)
  expect(pinned.childElementCount).toBe(0)
  expect(savedPins()).toEqual([])
  pointer(dashboard, 'pointerdown', 20, 280, 'pen')
  waitForHold()
  pointer(nav, 'pointermove', 20, 135, 'pen')
  expect(middle.scrollTop).toBe(0)
  pointer(nav, 'pointerup', 20, 135, 'pen')
  expect(savedPins()).toEqual(['ext:board/main'])
  expect(zoneIds(middle)).not.toContain('ext:board/main')
})
it('transfers the single active indicator to the open grid, retaining MRU and live translations',async()=>{
  let resize!:(height:number)=>void
  vi.stubGlobal('ResizeObserver',class {constructor(private cb:ResizeObserverCallback){} observe(target:Element){resize=height=>this.cb([{target,contentRect:{height}} as ResizeObserverEntry],this as unknown as ResizeObserver)} disconnect(){} })
  const api=makeExtensionAPI(dashboard), changed=vi.fn(), off=api.i18n.onChange(changed)
  useExtensions.setState({extensions:[{...dashboard,title_i18n:{'en-US':'Board'},views:[{id:'main',title:'仪表盘',title_i18n:{'en-US':'Dashboard'}}]},tasks]})
  await act(async()=>root.render(bar()))
  await act(async()=>button('仪表盘 · board').click())
  act(()=>resize(140))
  expect(button('更多').getAttribute('aria-current')).toBe('page')
  await act(async()=>button('更多').click())
  const menu=document.querySelector('[role=dialog][aria-label=更多]')!
  expect(menu.querySelector('button')!.textContent).toContain('仪表盘')
  expect(host.querySelectorAll('[aria-current=page]')).toHaveLength(0)
  expect([...menu.querySelectorAll('[aria-current=page]')]).toEqual([menu.querySelector('button')])
  act(()=>setLocale('en-US'))
  expect(document.documentElement.lang).toBe('en-US')
  expect(api.i18n.locale).toBe('en-US')
  expect(changed).toHaveBeenCalledWith('en-US')
  expect(menu.querySelector('button')!.title).toBe('Dashboard · Board')
  await act(async()=>menu.querySelector('button')!.click())
  expect(host.querySelectorAll('[aria-current=page]')).toHaveLength(0)
  off();act(()=>{resize(1000);setLocale('zh-CN')})
  expect(document.documentElement.lang).toBe('zh-CN')
  expect(button('更多')).toBeNull()
})
it('opens a same-name singleton in the current pane on ordinary, Ctrl and Cmd clicks and mounts the host module', async () => {
  const popup = vi.spyOn(window, 'open').mockImplementation(() => null)
  await act(async () => root.render(bar()))
  const project = button('仪表盘 · board')
  const global = button('全局看板 · board · 全局')
  for (const modifiers of [{}, { ctrlKey: true }, { metaKey: true }]) {
    await act(async () => project.click())
    expect(pane().activeTab).toBe('ext:board/main')
    await act(async () => { global.dispatchEvent(new MouseEvent('click', { bubbles: true, ...modifiers })) })
    expect(pane().activeTab).toBe('ext:global:board/main')
    expect(host.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(global.getAttribute('aria-current')).toBe('page')
  }
  expect(pane().tabs).toEqual(['ext:board/main', 'ext:global:board/main'])
  await act(async () => root.render(createElement(ExtensionTab, { path: pane().activeTab! })))
  await act(async () => { await vi.dynamicImportSettled() })
  expect(host.textContent).toBe('/host/api/ext/board/svc/status')
  expect(location.pathname).toBe('/host/p/demo/')
  expect(navigateWorkspace).not.toHaveBeenCalled()
  expect(popup).not.toHaveBeenCalled()
})

it('exposes only host singletons in projects even when the global vault has disabled-by-project views', async () => {
  const radar = { ...dashboard, name: 'signal-radar', scope: 'project', global_vault: true, views: [{id:'main', title:'信号采集'}] }
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/host/api/ext') return Response.json({ extensions: [radar, { ...dashboard, scope:'project',global_vault:true }, singleton] })
    if (url === '/host/p/demo/api/ext') return Response.json({ extensions: [dashboard] })
    return Response.json({ order: [] })
  })
  await act(async()=>root.render(createElement(Fragment,null,createElement(ExtensionRuntime),bar())))
  expect(useExtensions.getState().globalExtensions.map(e=>e.scope)).toEqual(['singleton'])
  expect(button('全局看板 · board · 全局')).not.toBeNull()
  expect(button('仪表盘 · board')).not.toBeNull()
  expect(button('仪表盘 · board · 全局')).toBeNull()
  expect(host.textContent).not.toContain('信号采集')
})

it.each(['global','project'] as const)('opens the %s approval center from a dashboard event and unsubscribes on unmount',async scope=>{
  if (scope==='global') Object.assign(webWorkspace,{scope,projectId:null,workspaceBase:'/host',apiBase:'/host/api'})
  vi.stubGlobal('fetch',async (url:string)=>url.endsWith('/ext') ? Response.json({extensions:[{...dashboard,scope:'project',global_vault:true}]}) : Response.json({order:[]}))
  const leaf=makeLeaf(['ext:board/main'],'ext:board/main')
  useStore.setState({paneLayout:leaf,activePaneId:leaf.id,projectDirectoryOpen:true})
  await act(async()=>root.render(createElement(ExtensionRuntime)))
  expect(useExtensions.getState().extensions.map(e=>e.name)).toEqual(['board'])
  const previous=useApprovalSelection.getState()
  try {
    useApprovalSelection.setState({id:'old', all:scope!=='global'})
    await act(async()=>{window.dispatchEvent(new CustomEvent('zennotes:open-approvals'))})
    expect(pane().activeTab).toBe(APPROVALS_TAB_PATH)
    expect(pane().tabs).toEqual(['ext:board/main', APPROVALS_TAB_PATH])
    expect(useStore.getState().projectDirectoryOpen).toBe(false)
    expect(useApprovalSelection.getState()).toEqual({id:'',all:scope==='global'})
    await act(async()=>root.render(null))
    useApprovalSelection.setState({id:'untouched'})
    window.dispatchEvent(new CustomEvent('zennotes:open-approvals'))
    expect(useApprovalSelection.getState().id).toBe('untouched')
  } finally {useApprovalSelection.setState(previous)}
})

it('opens a host-only hash locally, preferring project views for ambiguous unqualified hashes', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/host/api/ext') return Response.json({ extensions: [singleton] })
    if (url === '/host/p/demo/api/ext') return Response.json({ extensions: [dashboard] })
    return Response.json({ order: [] })
  })
  useExtensions.setState(useExtensions.getInitialState(), true)
  history.replaceState(null, '', '#ext/board/other')
  await act(async () => root.render(createElement(Fragment, null, createElement(ExtensionRuntime), bar())))
  expect(pane().activeTab).toBe('ext:global:board/other')
  expect(button('全局视图 · board · 全局').getAttribute('aria-current')).toBe('page')
  history.replaceState(null, '', '#ext/board/main')
  await act(async () => { window.dispatchEvent(new HashChangeEvent('hashchange')) })
  expect(pane().activeTab).toBe('ext:board/main')
  expect(location.pathname).toBe('/host/p/demo/')
  expect(navigateWorkspace).not.toHaveBeenCalled()
})

it.each(['notes/report.md', chatTabPath('demo')])('does not reopen Apps over the restored %s tab on reload', async (path) => {
  vi.stubGlobal('fetch', async (url: string) => url.endsWith('/ext')
    ? Response.json({ extensions: [packages] }) : Response.json({ order: [] }))
  Object.assign(window.zen, { readNote: async () => ({ path, title: 'Report', body: 'Report' }) })
  history.replaceState({ keep: true }, '', '?mode=wide#ext/zenbundle/apps?app=example')
  useExtensions.setState(useExtensions.getInitialState(), true)
  await act(async () => root.render(createElement(ExtensionRuntime)))
  expect(pane().activeTab).toBe('ext:zenbundle/apps')
  await act(async () => useStore.getState().openNoteInTab(path))
  expect(pane().activeTab).toBe(path)
  useStore.getState().persistWorkspace()
  const saved = JSON.parse(localStorage.getItem('zen:workspace:v1')!)['/demo']
  expect(saved.paneLayout.activeTab).toBe(path)
  act(() => root.render(null))
  useExtensions.setState(useExtensions.getInitialState(), true)
  useStore.setState({ paneLayout: saved.paneLayout, activePaneId: saved.activePaneId })
  await act(async () => root.render(createElement(ExtensionRuntime)))
  expect(pane().activeTab).toBe(path)
  expect(location.search + location.hash).toBe('?mode=wide')
  expect(history.state).toEqual({ keep: true })
  localStorage.removeItem('zen:workspace:v1')
})

it('passes hash search to a stable view and never puts the query in a tab key', async () => {
  vi.stubGlobal('fetch', async (url: string) => url.endsWith('/ext')
    ? Response.json({ extensions: [packages] }) : Response.json({ order: [] }))
  useExtensions.setState(useExtensions.getInitialState(), true)
  history.replaceState({ keep: true }, '', '?mode=wide#ext/zenbundle/apps?app=.maxa/drafts/one')
  await act(async () => root.render(createElement(Fragment, null, createElement(ExtensionRuntime),
    createElement(ExtensionTab, { path: 'ext:zenbundle/apps' }))))
  await act(async () => { await vi.dynamicImportSettled() })
  const view = host.querySelector('button')!
  expect(view.textContent).toBe('.maxa/drafts/one')
  expect(view.dataset.search).toBe('?app=.maxa/drafts/one')
  await act(async () => view.click())
  expect(location.hash).toBe('#ext/zenbundle/apps?app=second+dir')
  expect(location.search).toBe('?mode=wide')
  expect(history.state).toEqual({ keep: true })
  expect(view.textContent).toBe('second dir')
  history.replaceState(history.state, '', '#ext/zenbundle/apps?app=third')
  await act(async () => { window.dispatchEvent(new HashChangeEvent('hashchange')) })
  expect(view.textContent).toBe('third')
  expect(host.querySelector('button')).toBe(view)
  expect(pane().tabs).toEqual(['ext:zenbundle/apps'])
})

it('redirects launch, note and asset manifest opens without waiting for bundle discovery', async () => {
  history.replaceState(null, '', '?mode=wide&open=drafts%2Fa%2Fzenbundle.json')
  await useStore.getState().openNoteInTab(new URLSearchParams(location.search).get('open')!)
  expect(location.search).toBe('?mode=wide')
  expect(location.hash).toBe('#ext/zenbundle/apps?app=.maxa%2Fdrafts%2Fa')
  expect(followApplicationLink('../drafts/b/zenbundle.json', 'notes/demo.md')).toBe(true)
  expect(location.hash).toBe('#ext/zenbundle/apps?app=.maxa%2Fdrafts%2Fb')
  await useStore.getState().openNoteInPane(pane().id, assetTabPath('.maxa/drafts/c & d/zenbundle.json'))
  expect(location.hash).toBe('#ext/zenbundle/apps?app=.maxa%2Fdrafts%2Fc%20%26%20d')
  expect(pane().tabs).toEqual(['ext:zenbundle/apps'])
})

it('reveals a vault directory from an extension, preserving tabs and unrelated collapsed folders', async () => {
  const api = makeExtensionAPI(packages)
  const path = 'ext:zenbundle/apps'
  const leaf = makeLeaf(['old.md', path], path)
  useStore.setState({
    paneLayout: leaf, activePaneId: leaf.id, selectedPath: path, sidebarOpen: false, autoReveal: false,
    vaultSettings: { ...original.vaultSettings, primaryNotesLocation: 'root' },
    collapsedFolders: ['inbox:', 'inbox:specs', 'inbox:specs/items', 'inbox:other'],
    persistWorkspace: vi.fn(),
  })
  history.replaceState(null, '', '?keep=1#ext/zenbundle/apps?app=anything')
  expect(() => makeExtensionAPI(singleton).vault.reveal('specs')).toThrow(/singleton/)
  expect(() => api.vault.reveal('../outside')).toThrow(/vault-relative/)
  expect(pane().activeTab).toBe(path)
  api.vault.reveal('.maxa/specs/items/demo')
  expect(location.search + location.hash).toBe('?keep=1')
  expect(pane().activeTab).toBeNull()
  expect(pane().tabs).toEqual(leaf.tabs)
  expect(useStore.getState()).toMatchObject({
    sidebarOpen: true, focusedPanel: 'sidebar', selectedPath: null,
    view: { kind: 'folder', folder: 'inbox', subpath: 'specs/items/demo' },
    collapsedFolders: ['inbox:other'], autoReveal: false,
  })
  const select = vi.spyOn(useStore.getState(), 'selectNote').mockResolvedValueOnce()
  await api.vault.open('old.md')
  expect(select).toHaveBeenCalledWith('old.md')
})

it('switches a closed Recent sidebar to Files and targets the revealed folder row', async () => {
  const { Sidebar } = await import('./Sidebar')
  const path = 'ext:zenbundle/apps'
  const leaf = makeLeaf([path])
  useStore.setState({
    paneLayout: leaf, activePaneId: leaf.id, selectedPath: path, sidebarOpen: false,
    folders: [{ folder: 'inbox', subpath: 'Work/Items', siblingOrder: 0 }],
    vaultSettings: { ...original.vaultSettings, primaryNotesLocation: 'inbox' },
    collapsedFolders: ['inbox:', 'inbox:Work'], persistWorkspace: vi.fn(),
  })
  const scroll = vi.fn()
  const originalScroll = HTMLElement.prototype.scrollIntoView
  HTMLElement.prototype.scrollIntoView = scroll
  localStorage.setItem('zen:knowledge-panel-tab', 'recent')
  document.body.appendChild(host)
  try {
    await act(async () => root.render(createElement(Sidebar, { narrow: false })))
    await act(async () => makeExtensionAPI(packages).vault.reveal('inbox/Work/Items'))
    const row = host.querySelector<HTMLElement>('[data-sidebar-subpath="Work/Items"]')
    expect(row).not.toBeNull()
    expect(row!.dataset.sidebarIdx).toBe(String(useStore.getState().sidebarCursorIndex))
    await new Promise(requestAnimationFrame)
    expect(scroll.mock.contexts).toContain(row)
  } finally {
    HTMLElement.prototype.scrollIntoView = originalScroll
    host.remove()
    localStorage.removeItem('zen:knowledge-panel-tab')
  }
})

it('keeps the global sidebar on the same host page through extension, directory and logout clicks', async () => {
  Object.assign(webWorkspace, { scope: 'global', projectId: null, workspaceBase: '/host', apiBase: '/host/api' })
  history.replaceState(null, '', '/host/?mode=wide')
  useStore.setState({ vault: null })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('fetch', async () => Response.json({ extensions: [singleton] }))
  Object.assign(window.zen, {
    getServerSession: async () => ({ authenticated: true }), logoutServerSession: async () => {},
  })
  await act(async () => root.render(createElement(GlobalWorkspace)))
  expect(button('Neovim 实例管理')).toBeTruthy()
  await act(async () => button('全局看板 · board · 全局').click())
  await act(async () => { await vi.dynamicImportSettled() })
  expect(pane().activeTab).toBe('ext:board/main')
  expect(location.hash).toBe('#ext/board/main')
  await openCenter()
  expect(pane().activeTab).toBe(APPROVALS_TAB_PATH)
  expect(button('通知').getAttribute('aria-current')).toBe('page')
  expect(host.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
  expect(location.hash).toBe('')
  await act(async () => button('全局工作区').click())
  expect(button('全局工作区').getAttribute('aria-current')).toBe('page')
  expect(host.querySelector('[aria-label="项目列表"]')).not.toBeNull()
  await act(async () => button('全局工作区').click())
  expect(host.querySelector('[aria-label="项目列表"]')).toBeNull()
  expect(pane().activeTab).toBe(APPROVALS_TAB_PATH)
  await act(async () => button('全局工作区').click())
  const signOut = [...host.querySelectorAll('button')].find(b=>b.textContent==='退出登录')!
  expect(signOut.closest('[aria-label=项目列表]')).not.toBeNull()
  const logout=vi.fn().mockRejectedValue(new Error('offline'))
  Object.assign(window.zen,{logoutServerSession:logout})
  await act(async()=>signOut.click())
  expect(logout).toHaveBeenCalledOnce()
  expect(location.pathname + location.search).toBe('/host/?mode=wide')
  expect(navigateWorkspace).not.toHaveBeenCalled()
})


it.each(['global', 'project'] as const)('toggles the %s directory without replacing the pane or opening a popover', async scope => {
  Object.assign(webWorkspace, {scope, projectId:scope==='global'?null:'demo'})
  const badge=scope==='global'?'全局工作区':'Demo'
  const showMenu=vi.fn()
  const path='zen://chat/a'
  const leaf=makeLeaf(['article.md',path],path)
  useStore.setState({paneLayout:leaf,activePaneId:leaf.id,sidebarOpen:true,sidebarPanel:'knowledge'})
  await act(async()=>root.render(createElement(Fragment,null,
    createElement(ActivityBar,{projectName:'Demo',canOpenProjectMenu:true,openProjectMenu:showMenu}),
    createElement(ProjectDirectoryView,{children:createElement('textarea',{defaultValue:'草稿'})})
  )))
  expect(button('Neovim 实例管理')).toBeTruthy()
  const originalEditor=host.querySelector('textarea')!
  const toggle=()=>act(async()=>button(badge).click())
  await toggle()
  expect(showMenu).not.toHaveBeenCalled()
  expect(host.querySelector('.zn-project-grid')).not.toBeNull()
  expect(button(badge).getAttribute('aria-expanded')).toBe('true')
  expect(host.querySelectorAll('[aria-current=page]')).toHaveLength(1)
  await toggle()
  expect(host.querySelector('.zn-project-grid')).toBeNull()
  expect(host.querySelector('textarea')).toBe(originalEditor)
  expect(pane().tabs).toEqual(['article.md',path])
  expect(pane().activeTab).toBe(path)
  for(const [name,panel] of [['知识库','knowledge'],['会话','sessions']]){
    await toggle()
    await act(async()=>button(name).click())
    expect(useStore.getState()).toMatchObject({projectDirectoryOpen:false, sidebarOpen:true, sidebarPanel:panel})
    expect(pane().activeTab).toBe(path)
  }
  for(const [name,tab] of [['通知',APPROVALS_TAB_PATH],['仪表盘 · board','ext:board/main'],...(scope==='global'?[['日程',SCHEDULE_TAB_PATH]]:[])]){
    await toggle()
    if(name==='通知')await openCenter();else await act(async()=>button(name).click())
    expect(host.querySelector('.zn-project-grid')).toBeNull()
    expect(pane().activeTab).toBe(tab)
    expect(pane().tabs).toEqual(expect.arrayContaining(['article.md',path]))
  }
  await toggle()
  await act(async()=>button('设置').click())
  expect(useStore.getState()).toMatchObject({projectDirectoryOpen:false, settingsOpen:true})
  expect(navigateWorkspace).not.toHaveBeenCalled()
})

it('keeps one selection across shortcuts, sidebars and extensions, and returns without closing tabs', async () => {
  const leaf = makeLeaf(['zen://chat/b'], 'zen://chat/b')
  useStore.setState({paneLayout:leaf, activePaneId:leaf.id, sidebarOpen:false})
  useExtensions.setState({extensions:[{...dashboard, active: true} as Extension]})
  await act(async()=>root.render(bar()))
  const current = () => host.querySelectorAll('[aria-current=page]')
  expect(current()).toHaveLength(0)
  for(const label of ['知识库','会话']) {
    await act(async()=>button(label).click())
    expect([...current()]).toEqual([button(label)])
  }
  act(()=>useStore.setState({sidebarOpen:false}))
  expect(current()).toHaveLength(0)
  const view=button('仪表盘 · board')
  await act(async()=>view.click())
  expect([...current()]).toEqual([view])
  await act(async()=>view.click())
  expect(pane().activeTab).toBe('zen://chat/b')
  expect(pane().tabs).toContain('ext:board/main')
  expect(current()).toHaveLength(0)
})

it('centers fallback and loaded extension glyphs on the same 24px axis and row spacing as built-ins', async () => {
  const loads: Array<() => void> = []
  vi.stubGlobal('Image', class { onload!: () => void; set src(_: string) { loads.push(this.onload) } })
  await act(async () => root.render(bar()))
  const builtin = button('知识库')
  const extension = button('仪表盘 · board')
  const slot = (button: HTMLElement) => button.querySelector<HTMLElement>('.zn-activity-icon')!
  expect(slot(builtin).querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 24 24')
  expect(slot(extension).className).toBe(slot(builtin).className)
  expect(slot(extension).querySelector('.zn-extension-glyph')?.textContent).toBe('仪')
  expect(extension.closest('[data-activity-id]')?.className).toBe(builtin.closest('[data-activity-id]')?.className)
  act(() => loads.forEach(load => load()))
  const mask = slot(extension).querySelector<HTMLElement>('.zn-extension-glyph')!
  expect(mask.style.maskPosition).toBe('center')
  expect(mask.style.maskSize).toBe('contain')
  const css = readFileSync(new NodeURL('../styles/index.css', import.meta.url), 'utf8')
  expect(css).toMatch(/\.zn-activity-icon > svg, \.zn-activity-icon > \.zn-extension-glyph\s*\{\s*width: 24px;\s*height: 24px;/)
  expect(css).toMatch(/\.zn-activity-extensions\s*\{\s*scrollbar-width: none;/)
})

it('keeps the project title and versioned icon through late slug-matched fleet metadata and rail unmount', async () => {
  const { ProjectIdentity } = await import('./WorkspaceIdentity')
  const feed = await import('./supervisor/feed')
  const base = '/host/p/demo/api/maxa/supervisor/v1'
  const supervisor = vi.spyOn(feed, 'useSupervisor').mockReturnValue({ global: false, base })
  const link = document.head.appendChild(document.createElement('link'))
  link.rel = 'icon'
  link.href = '/favicon.png'
  const loads = new Map<string, () => void>()
  vi.stubGlobal('Image', class { onload!: () => void; set src(url: string) { loads.set(url, this.onload) } })
  const project = { name: 'Directory name', icon_url: '/host/api/projects/demo/brand/icon?v=1' }
  const render = (rail: boolean) => act(async () => root.render(createElement(Fragment, null,
    createElement(ProjectIdentity, { name: 'Maxa', project }), rail && bar())))
  try {
    await render(true)
    expect(document.title).toBe('Directory name')
    loads.get(location.origin + project.icon_url)!()
    const item = { project_id: 'other-id', zennotes_slug: 'demo', alias: 'Project alias', icon_path: null as string | null }
    const snapshot = () => supervisor.mockReturnValue({ global: false, base, overview: {
      fleet: [item], needs_you: [],
    } as unknown as NonNullable<ReturnType<typeof feed.useSupervisor>['overview']> })
    snapshot()
    await render(false)
    expect(document.title).toBe('Project alias')
    expect(link.href).toBe(location.origin + project.icon_url)
    item.icon_path = '/projects/other-id/brand/icon?v=2'
    snapshot()
    await render(false)
    expect(link.href).toBe(location.origin + project.icon_url)
    loads.get(location.origin + base + item.icon_path)!()
    expect(link.href).toBe(location.origin + base + item.icon_path)
    expect(document.title).toBe('Project alias')
  } finally { link.remove() }
})

it('preloads a same-origin project icon and ignores late loads across switches and logout', async()=>{
  const {WorkspaceIdentity}=await import('./WorkspaceIdentity')
  const link=document.createElement('link');link.rel='icon';link.href='/favicon.png';document.head.append(link)
  const loads: Array<()=>void>=[]
  vi.stubGlobal('Image', class { onload!:()=>void; set src(_:string){loads.push(this.onload)} })
  const render = (title?:string,icon?:string)=>act(async()=>root.render(createElement(WorkspaceIdentity,{title,icon})))
  try {
    await render('Demo','/api/maxa/supervisor/v1/projects/a/brand/icon?v=1')
    expect(document.title).toBe('Demo');expect(link.href).toMatch(/favicon.png$/)
    loads[0]();expect(link.href).toContain('?v=1')
    await render('Other');expect(link.href).toMatch(/favicon.png$/);expect(loads).toHaveLength(1)
    await render('Demo','/api/maxa/supervisor/v1/projects/a/brand/icon?v=2')
    window.dispatchEvent(new Event('zn:workspace-logout'));loads[1]()
    expect(document.title).toBe('Maxa');expect(link.href).toMatch(/favicon.png$/)
  } finally { link.remove() }
})

it('scales rail width, icons, labels, bell, badge, and ResizeObserver threshold across small, medium, and large', async () => {
  const cases = [
    { size: 'small' as const, widthClass: 'w-[60px]', labelClass: 'text-[10px]', iconClass: 'h-[22px]', bell: '20px', badge: 22, overflowAt: 162, showAt: 216 },
    { size: 'medium' as const, widthClass: 'w-[72px]', labelClass: 'text-xs', iconClass: 'h-7', bell: '26px', badge: 28, overflowAt: 204, showAt: 272 },
    { size: 'large' as const, widthClass: 'w-[88px]', labelClass: 'text-sm', iconClass: 'h-8', bell: '30px', badge: 34, overflowAt: 240, showAt: 320 },
  ]
  const css = readFileSync(new NodeURL('../styles/index.css', import.meta.url), 'utf8')
  expect(css).toMatch(/\.zn-activity-bar\[data-size='small'\] \.zn-activity-icon > svg[\s\S]*?width: 18px;\s*height: 18px;/)
  expect(css).toMatch(/\.zn-activity-bar\[data-size='large'\] \.zn-activity-icon > svg[\s\S]*?width: 28px;\s*height: 28px;/)
  for (const spec of cases) {
    let resize!: (height: number) => void
    vi.stubGlobal('ResizeObserver', class implements ResizeObserver {
      constructor(private cb: ResizeObserverCallback) {}
      observe(target: Element) {
        if (!target.matches('[data-zone=middle]')) return
        resize = (height) => {
          Object.defineProperty(target, 'clientHeight', { configurable: true, value: height })
          const contentRect = new DOMRect(0, 0, 64, height)
          const size = [{ inlineSize: contentRect.width, blockSize: height }]
          this.cb([{ target, contentRect, borderBoxSize: size, contentBoxSize: size, devicePixelContentBoxSize: size }], this)
        }
      }
      unobserve() {}
      disconnect() {}
    })
    act(() => usePreferences.setState(layers({ activityBarSize: spec.size })))
    await act(async () => root.render(bar()))
    const nav = host.querySelector('nav')!
    expect(nav.dataset.size).toBe(spec.size)
    expect(nav.classList.contains(spec.widthClass)).toBe(true)
    const knowledge = button('知识库')
    expect(knowledge.classList.contains(spec.labelClass)).toBe(true)
    expect(knowledge.querySelector('.zn-activity-icon')?.classList.contains(spec.iconClass)).toBe(true)
    const bellGlyph = button('通知').querySelector<HTMLElement>('.zn-activity-icon > span')!
    expect(bellGlyph.style.fontSize).toBe(spec.bell)
    const sessionsSvg = button('会话').querySelector<SVGElement>('svg')!
    expect(sessionsSvg.getAttribute('width')).toBe(String(spec.size === 'small' ? 18 : spec.size === 'large' ? 28 : 24))
    expect(button('Demo').querySelector('span[style]')?.getAttribute('style')).toMatch(new RegExp(`width:\\s*${spec.badge}px|${spec.badge}px`))
    // Fallback item heights (when DOM measurement is 0 in jsdom) drive the <= 3 slot threshold.
    act(() => resize(spec.overflowAt))
    expect(button('更多')).not.toBeNull()
    act(() => resize(spec.showAt))
    expect(button('更多')).toBeNull()
  }
})

it('shows deduplicated executing session badge on the Sessions activity icon and caps overflow counts at 99+', async () => {
  expect(formatActivityBadge(0)).toBe('')
  expect(formatActivityBadge(1)).toBe('1')
  expect(formatActivityBadge(99)).toBe('99')
  expect(formatActivityBadge(100)).toBe('99+')
  expect(formatActivityBadge(240)).toBe('99+')
  expect(
    activeSessionCount(
      {
        fleet: [
          {
            project_id: 'p1',
            checkouts: [
              { path: '/a', occupancy: { session_key: 's1', execution_state: 'running', title: 'A', origin_kind: 'manual' } },
              { path: '/b', occupancy: { session_key: 's2', execution_state: 'waiting_ask', title: 'B', origin_kind: 'manual' } },
            ],
          } as never,
        ],
        active_mandates: [
          { id: 'm1', project_id: 'p1', checkout: '/a', status: 'running', updated_at: '', value: { thread_key: 's1' } },
          { id: 'm2', project_id: 'p1', checkout: '/c', status: 'queued', updated_at: '', value: { thread_key: 's3' } },
          { id: 'm3', project_id: 'p1', checkout: '/d', status: 'waiting_human', updated_at: '', value: { thread_key: 's4' } },
        ],
      },
      {
        s1: { execution_state: 'running', project_id: 'p1' },
        s5: { execution_state: 'queued', project_id: 'p1' },
        s6: { execution_state: 'idle', project_id: 'p1' },
      },
      { global: false, projectId: 'p1' },
    ),
  ).toBe(3)

  await act(async () => root.render(bar()))
  expect(host.querySelector('[data-session-activity-badge]')).toBeNull()

  const many: Record<string, { execution_state: 'running' }> = {}
  for (let i = 0; i < 105; i++) many[`run:${i}`] = { execution_state: 'running' }
  try {
    act(() => useSummaries.setState(many, true))
    const badge = host.querySelector<HTMLElement>('[data-session-activity-badge]')!
    expect(badge.textContent).toBe('99+')
    const sessionsBtn = host.querySelector<HTMLButtonElement>('[data-activity-id="builtin:sessions"] button')!
    expect(sessionsBtn.getAttribute('aria-label')).toContain('105')
    expect(sessionsBtn.getAttribute('title')).toContain('105')
  } finally {
    act(() => useSummaries.setState({}, true))
  }
})

it('isolates executing session counts per project and excludes all business projects in global scope', () => {
  const overview = {
    fleet: [
      {
        project_id: 'p1',
        checkouts: [
          { path: '/p1', occupancy: { session_key: 's-stale', execution_state: 'running', title: 'Stale', origin_kind: 'manual' } },
          { path: '/p1b', occupancy: { session_key: 's-live', execution_state: 'running', title: 'Live', origin_kind: 'manual' } },
        ],
      } as never,
      {
        project_id: 'p2',
        checkouts: [
          { path: '/p2', occupancy: { session_key: 's-p2', execution_state: 'running', title: 'Other', origin_kind: 'manual' } },
        ],
      } as never,
    ],
    global_host: {
      host_state: 'ready' as const,
      occupancy: { session_key: 'web:global:run1', execution_state: 'running' as const, title: 'Global Run', origin_kind: 'manual' as const },
      occupying_sessions: [
        { session_key: 'web:global:run1', execution_state: 'running' as const, title: 'Global Run', origin_kind: 'manual' as const },
        { session_key: 'web:global:stale', execution_state: 'running' as const, title: 'Global Stale', origin_kind: 'manual' as const },
      ],
    },
    active_mandates: [
      { id: 'm1', project_id: 'p1', checkout: '/p1', status: 'running', updated_at: '', value: { thread_key: 's-stale' } },
      { id: 'm2', project_id: 'p2', checkout: '/p2', status: 'queued', updated_at: '', value: { thread_key: 's-p2-m' } },
      { id: 'm3', project_id: '__global__', checkout: '__global__', status: 'queued', updated_at: '', value: { thread_key: 'web:global:m3' } },
    ],
  }
  const summaries = {
    's-stale': { execution_state: 'idle' as const, project_id: 'p1' },
    's-p2-summary': { execution_state: 'running' as const, project_id: 'p2' },
    'web:global:stale': { execution_state: 'idle' as const, project_id: '__global__' },
    'web:global:s2': { execution_state: 'running' as const, project_id: '__global__' },
    'web:project:p2:orphan': { execution_state: 'running' as const },
  }
  expect(activeSessionCount(overview, summaries, { global: false, projectId: 'p1' })).toBe(1)
  // Global scope counts ONLY global sessions (web:global:run1, web:global:m3, web:global:s2), excluding all p1/p2 activity.
  expect(activeSessionCount(overview, summaries, { global: true })).toBe(3)
})

it('shows project-scoped 4-state tab title and favicon badge, flashes in background, and stays quiet on active foreground session', async () => {
  vi.useFakeTimers()
  const { WorkspaceIdentity, computeTabActivity, formatTabTitle } = await import('./WorkspaceIdentity')
  const { useSummaries, resetSummaries } = await import('./sessions/summary')
  const { TAB_FLASH_PREF, TAB_STATUS_PREF, getNotificationPrefs, useNotificationPrefs } = await import('./sessions/desktop')
  const feed = await import('./supervisor/feed')
  const { makeLeaf } = await import('../lib/pane-layout')
  const { chatTabPath } = await import('@shared/web-chat')
  const supervisor = vi.spyOn(feed, 'useSupervisor').mockReturnValue({ global: false, base: '/api', overview: undefined })
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  const link = document.head.appendChild(document.createElement('link'))
  link.rel = 'icon'
  link.href = '/favicon.png'
  const origCreate = document.createElement.bind(document)
  const fillStyles: string[] = []
  const fakeCtx = {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(() => { fillStyles.push(fakeCtx.fillStyle) }),
    fillText: vi.fn(),
    fillStyle: '',
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
  }
  const createEl = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag === 'canvas') {
      return {
        width: 64,
        height: 64,
        getContext: () => fakeCtx,
        toDataURL: () => `data:image/png;base64,badge-${fillStyles.join(',')}`,
      } as unknown as HTMLCanvasElement
    }
    return origCreate(tag)
  }) as typeof document.createElement)
  try {
    expect(
      computeTabActivity(
        {
          fleet: [],
          active_mandates: [],
          needs_you: [{ request_id: 'r1', project_id: 'p2', status: 'pending' } as never],
        },
        { 's-p2': { execution_state: 'running', project_id: 'p2' } },
        new Set(),
        { global: false, projectIds: ['p1'] },
      ).status,
    ).toBe('idle')
    // Global tab activity MUST exclude every business project's fleet occupancy, mandates, approvals, and summaries.
    expect(
      computeTabActivity(
        {
          fleet: [
            {
              project_id: 'p1',
              checkouts: [
                { path: '/p1', occupancy: { session_key: 's-p1-run', execution_state: 'running', title: 'P1', origin_kind: 'manual' } },
              ],
            } as never,
          ],
          active_mandates: [
            { id: 'm1', project_id: 'p1', checkout: '/p1', status: 'running', updated_at: '', value: { thread_key: 's-p1-m' } },
          ],
          needs_you: [{ request_id: 'r-p1', project_id: 'p1', status: 'pending' } as never],
        },
        {
          's-p1-fail': { execution_state: 'failed', project_id: 'p1' },
          's-p2-unread': { execution_state: 'idle', completed_unread: true, project_id: 'p2' },
          's-p2-ask': { execution_state: 'waiting_ask', project_id: 'p2' },
        },
        new Set(),
        { global: true },
      ),
    ).toMatchObject({ status: 'idle', runningCount: 0, askCount: 0, unreadKeys: [], failedKeys: [] })
    // Global tab activity DOES track __global__ host sessions, mandates, summaries, and global approvals.
    expect(
      computeTabActivity(
        {
          fleet: [],
          global_host: {
            host_state: 'ready',
            occupancy: { session_key: 'web:global:1', execution_state: 'running', title: 'G1', origin_kind: 'manual' },
          },
          active_mandates: [],
          needs_you: [],
        },
        { 'web:global:2': { execution_state: 'running', project_id: '__global__' } },
        new Set(),
        { global: true },
      ),
    ).toMatchObject({ status: 'running', runningCount: 2 })
    expect(
      computeTabActivity(
        {
          fleet: [],
          active_mandates: [],
          needs_you: [{ request_id: 'r-g', project_id: '__global__', status: 'pending' } as never],
        },
        {},
        new Set(),
        { global: true },
      ),
    ).toMatchObject({ status: 'waiting_ask', askCount: 1 })
    expect(formatTabTitle('Demo', 'waiting_ask', 0, { mobile: false })).toBe('Demo')
    expect(formatTabTitle('Demo', 'running', 2, { mobile: false })).toBe('Demo')
    expect(formatTabTitle('Demo', 'failed', 0, { mobile: false })).toBe('Demo')
    expect(formatTabTitle('Demo', 'completed_unread', 0, { mobile: false })).toBe('Demo')
    expect(formatTabTitle('Demo', 'idle', 0, { mobile: true })).toBe('Demo')
    expect(formatTabTitle('Demo', 'waiting_ask', 0, { mobile: true })).toBe('◉ Demo')
    expect(formatTabTitle('Demo', 'running', 2, { mobile: true })).toBe('● Demo')
    expect(formatTabTitle('Demo', 'failed', 0, { mobile: true })).toBe('✕ Demo')
    expect(formatTabTitle('Demo', 'completed_unread', 0, { mobile: true })).toBe('✓ Demo')

    const leaf = makeLeaf([chatTabPath('fg')], chatTabPath('fg'))
    useStore.setState({ paneLayout: leaf, activePaneId: leaf.id, projectDirectoryOpen: false })
    await act(async () => root.render(createElement(WorkspaceIdentity, { title: 'Proj1', projectIds: ['p1'] })))
    expect(document.title).toBe('Proj1')

    // Other project activity must not leak into Proj1's tab.
    act(() => useSummaries.setState({ 's-p2': { execution_state: 'running', project_id: 'p2' } }))
    expect(document.title).toBe('Proj1')

    // Background completion keeps title clean, shows green favicon badge (#16a268), and flashes favicon in background.
    fillStyles.length = 0
    act(() => useSummaries.setState({ 's-p1': { execution_state: 'idle', completed_unread: true, project_id: 'p1' } }))
    expect(document.title).toBe('Proj1')
    expect(link.href).toContain('data:image/png;base64,badge-')
    expect(link.href).toContain('#16a268')
    const hrefOn = link.href
    act(() => { vi.advanceTimersByTime(1000) })
    expect(document.title).toBe('Proj1')
    expect(link.href).not.toBe(hrefOn)
    act(() => { vi.advanceTimersByTime(1000) })
    expect(document.title).toBe('Proj1')
    expect(link.href).toContain('#16a268')

    // Returning focus stops flashing and clears the tab alarm.
    focus.mockReturnValue(true)
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(document.title).toBe('Proj1')
    expect(link.href).toMatch(/favicon\.png$/)

    // Running uses blue favicon badge (#3889ec) without mutating document.title; foreground completion stays quiet.
    act(() => useSummaries.setState({ fg: { execution_state: 'running', project_id: 'p1' } }))
    expect(document.title).toBe('Proj1')
    expect(link.href).toContain('#3889ec')
    act(() => useSummaries.setState({ fg: { execution_state: 'idle', completed_unread: true, project_id: 'p1' } }))
    expect(document.title).toBe('Proj1')
    expect(link.href).toMatch(/favicon\.png$/)

    // Mobile browsers (e.g. Android Edge/Chrome) fall back to concise static title symbols.
    const uaSpy = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0',
    )
    try {
      const { isMobileBrowser } = await import('./WorkspaceIdentity')
      expect(isMobileBrowser()).toBe(true)
      expect(isMobileBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/131.0.0.0')).toBe(false)
      act(() => useSummaries.setState({ 's-p1-mob': { execution_state: 'running', project_id: 'p1' } }))
      await act(async () => root.render(createElement(WorkspaceIdentity, { title: 'Proj1', projectIds: ['p1'] })))
      expect(document.title).toBe('● Proj1')
      act(() => useSummaries.setState({ 's-p1-mob': { execution_state: 'idle', completed_unread: true, project_id: 'p1' } }))
      expect(document.title).toBe('✓ Proj1')
    } finally {
      uaSpy.mockRestore()
    }
  } finally {
    act(() => root.render(null))
    createEl.mockRestore()
    supervisor.mockRestore()
    focus.mockRestore()
    resetSummaries()
    localStorage.removeItem(TAB_STATUS_PREF)
    localStorage.removeItem(TAB_FLASH_PREF)
    useNotificationPrefs.setState(getNotificationPrefs())
    link.remove()
    vi.useRealTimers()
  }
})

it('enforces strict mutual exclusivity across knowledge, sessions, sidebar extensions, tab views, and overlays', async () => {
  const { useActivityController } = await import('./useActivityController')
  const { useProjectTerminal } = await import('../lib/project-terminal-state')
  const leaf = makeLeaf(['inbox/a.md'], 'inbox/a.md')
  useStore.setState({
    paneLayout: leaf,
    activePaneId: leaf.id,
    sidebarOpen: true,
    sidebarPanel: 'knowledge',
    projectDirectoryOpen: false,
    settingsOpen: false,
    zenMode: false,
  })
  useProjectTerminal.setState({ open: false })
  window.history.replaceState(null, '', '/p/demo/')

  let latest!: ReturnType<typeof useActivityController>
  function Harness() {
    latest = useActivityController(['ext:task-admin/board'], undefined, ['ext:project-admin/files'])
    return null
  }
  const el = document.createElement('div')
  const root = createRoot(el)
  try {
    act(() => root.render(createElement(Harness)))
    expect(latest.activeActivityId).toBe('knowledge')

    // Open project files sidebar -> knowledge replaced, only files active.
    act(() => latest.toggleActivity('ext:project-admin/files', 'ext:project-admin/files'))
    expect(useStore.getState()).toMatchObject({ sidebarOpen: true, sidebarPanel: 'ext:project-admin/files' })
    expect(latest.activeActivityId).toBe('ext:project-admin/files')

    // Switch back to knowledge via hash-backed sidebar panel -> clears #ext hash and hides files.
    window.history.replaceState(null, '', '/p/demo/#ext/project-admin/files')
    act(() => latest.toggleActivity('knowledge', 'builtin:knowledge'))
    expect(useStore.getState()).toMatchObject({ sidebarOpen: true, sidebarPanel: 'knowledge' })
    expect(location.hash).toBe('')
    expect(latest.activeActivityId).toBe('knowledge')

    // Even if multiple overlays are open programmatically, clicking sidebar extension clears all of them.
    act(() => {
      useProjectTerminal.setState({ open: true })
      useStore.setState({ settingsOpen: true, projectDirectoryOpen: true })
    })
    act(() => latest.toggleActivity('ext:project-admin/files', 'ext:project-admin/files'))
    expect(useProjectTerminal.getState().open).toBe(false)
    expect(useStore.getState()).toMatchObject({
      settingsOpen: false,
      projectDirectoryOpen: false,
      sidebarOpen: true,
      sidebarPanel: 'ext:project-admin/files',
    })
    expect(latest.activeActivityId).toBe('ext:project-admin/files')

    // Opening a tab-slotted view closes the sidebar panel.
    act(() => latest.toggleActivity('ext:task-admin/board', 'ext:task-admin/board'))
    expect(useStore.getState().sidebarOpen).toBe(false)

    // Switch to sessions and toggle off -> zero active icons.
    act(() => latest.toggleActivity('sessions', 'builtin:sessions'))
    expect(useStore.getState()).toMatchObject({ sidebarOpen: true, sidebarPanel: 'sessions' })
    expect(latest.activeActivityId).toBe('sessions')
    act(() => latest.toggleActivity('sessions', 'builtin:sessions'))
    expect(useStore.getState().sidebarOpen).toBe(false)
    expect(latest.activeActivityId).toBeNull()
  } finally {
    act(() => root.render(null))
    useProjectTerminal.setState({ open: false })
  }
})

it('hides workbench views from ActivityBar, keeps sidebar open on wide screens, and updates workbench query in place without remounting', async () => {
  const { useActivityController } = await import('./useActivityController')
  const pipelineExt: Extension = {
    name: 'pipeline-admin',
    source: 'global',
    scope: 'project',
    title: '流水线',
    module: '/host/p/demo/api/ext/pipeline-admin/web/index.js',
    version: 'test',
    order: 18,
    views: [
      { id: 'pipelines', title: '流水线', slot: 'sidebar' },
      { id: 'workbench', title: '流水线工作台', slot: 'workbench' },
    ],
    error: null,
  }
  const originalStore = useStore.getState()
  const originalHash = location.hash
  const originalMatchMedia = window.matchMedia
  let narrow = false
  pipelineWorkbenchMounts = 0
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('width < 1024px') ? narrow : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }))
  const leaf = makeLeaf(['inbox/a.md'], 'inbox/a.md')
  useExtensions.setState({ extensions: [pipelineExt], globalExtensions: [], loaded: true, notice: '' })
  useStore.setState({
    paneLayout: leaf,
    activePaneId: leaf.id,
    sidebarOpen: true,
    sidebarPanel: 'ext:pipeline-admin/pipelines',
    workspaceRestored: true,
    workspaceTransitioning: false,
    zenMode: false,
  })
  window.history.replaceState(null, '', '/host/p/demo/')

  let controller!: ReturnType<typeof useActivityController>
  function Harness() {
    controller = useActivityController([], undefined, ['ext:pipeline-admin/pipelines'])
    const activeTab = useStore((s) => findLeaf(s.paneLayout, s.activePaneId)?.activeTab)
    const tabKey = activeTab?.split('?')[0] ?? activeTab ?? 'none'
    return activeTab?.startsWith('ext:') ? createElement(ExtensionTab, { key: tabKey, path: activeTab }) : null
  }
  const el = document.createElement('div')
  const r = createRoot(el)
  try {
    await act(async () => root.render(bar()))
    expect(ids()).toContain('ext:pipeline-admin/pipelines')
    expect(ids()).not.toContain('ext:pipeline-admin/workbench')
    expect(host.querySelectorAll('[data-activity-id^="ext:pipeline-admin/"]')).toHaveLength(1)

    await act(async () => r.render(createElement(Harness)))
    const api = makeExtensionAPI(pipelineExt)

    expect(() => api.workspace.openView({ viewId: 'pipelines' })).toThrow(/sidebar/i)
    expect(() => api.workspace.openView({ viewId: 'missing' })).toThrow(/Unknown extension view/)

    // First open adds one workbench tab and keeps wide sidebar open.
    await act(async () => {
      api.workspace.openView({ viewId: 'workbench', query: { slug: 'main' } })
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(pane().tabs.filter((t) => t.startsWith('ext:pipeline-admin/workbench'))).toHaveLength(1)
    expect(pane().activeTab).toBe('ext:pipeline-admin/workbench?slug=main')
    expect(useStore.getState().sidebarOpen).toBe(true)
    expect(useStore.getState().sidebarPanel).toBe('ext:pipeline-admin/pipelines')
    expect(controller.activeActivityId).toBe('ext:pipeline-admin/pipelines')
    expect(el.querySelector('[data-pipeline-workbench]')?.getAttribute('data-slug')).toBe('main')
    const initialMounts = pipelineWorkbenchMounts

    // Simulate a stale #ext/pipeline-admin/workbench hash from replaceSearch, then switch track.
    window.history.replaceState(null, '', '/host/p/demo/#ext/pipeline-admin/workbench?slug=main')
    await act(async () => {
      api.workspace.openView({ viewId: 'workbench', query: { slug: 'rel-channel-t0' } })
    })
    expect(pane().tabs.filter((t) => t.startsWith('ext:pipeline-admin/workbench'))).toHaveLength(1)
    expect(pane().activeTab).toBe('ext:pipeline-admin/workbench?slug=rel-channel-t0')
    expect(location.hash).toBe('#ext/pipeline-admin/workbench?slug=rel-channel-t0')
    expect(el.querySelector('[data-pipeline-workbench]')?.getAttribute('data-slug')).toBe('rel-channel-t0')
    // React rerenders with new query props without resetting tab mount identity.
    expect(pipelineWorkbenchMounts).toBeGreaterThanOrEqual(initialMounts)

    // Direct openNoteInPane also updates the existing workbench tab in place and syncs any matching #ext hash.
    await act(async () => {
      await useStore.getState().openNoteInPane(leaf.id, 'ext:pipeline-admin/workbench?slug=rel-channel-t1')
    })
    expect(pane().tabs.filter((t) => t.startsWith('ext:pipeline-admin/workbench'))).toHaveLength(1)
    expect(pane().activeTab).toBe('ext:pipeline-admin/workbench?slug=rel-channel-t1')
    expect(location.hash).toBe('#ext/pipeline-admin/workbench?slug=rel-channel-t1')
    expect(el.querySelector('[data-pipeline-workbench]')?.getAttribute('data-slug')).toBe('rel-channel-t1')

    // On narrow viewport (< 1024px), openView collapses the sidebar drawer.
    narrow = true
    await act(async () => {
      api.workspace.openView({ viewId: 'workbench', query: { slug: 'rel-channel-t2' } })
    })
    expect(useStore.getState().sidebarOpen).toBe(false)
    expect(pane().activeTab).toBe('ext:pipeline-admin/workbench?slug=rel-channel-t2')
  } finally {
    act(() => r.render(null))
    useExtensions.setState({ extensions: [], globalExtensions: [], loaded: true, notice: '' })
    act(() => useStore.setState(originalStore, true))
    window.history.replaceState(null, '', '/host/p/demo/' + originalHash)
    vi.stubGlobal('matchMedia', originalMatchMedia)
  }
})

it('opens chat sessions docked or in main pane via api.workspace.openChatSession without auto-sending', async () => {
  const { clearChatLayout, useChatLayout } = await import('./sessions/layout')
  const { clearChatDrafts, loadChatDraft } = await import('./sessions/channel')
  const { useComposerFocus } = await import('./sessions/navigation')
  const pipelineExt: Extension = {
    name: 'pipeline-admin',
    source: 'global',
    scope: 'project',
    title: '流水线',
    views: [{ id: 'pipelines', title: '流水线', slot: 'sidebar' }],
    error: null,
  }
  const originalStore = useStore.getState()
  const leaf = makeLeaf(['inbox/a.md'], 'inbox/a.md')
  useStore.setState({ paneLayout: leaf, activePaneId: leaf.id, projectDirectoryOpen: true })
  clearChatLayout()
  clearChatDrafts()
  useComposerFocus.setState({ key: undefined })
  try {
    const api = makeExtensionAPI(pipelineExt)
    expect(() => api.workspace.openChatSession({ sessionKey: '   ' })).toThrow(/sessionKey is required/)

    const dockedRes = api.workspace.openChatSession({
      sessionKey: 'sess-r2',
      docked: true,
      draftPrompt: '请继续核对 C1',
      title: 'R2 接管会话',
    })
    expect(dockedRes).toEqual({ sessionKey: 'sess-r2', docked: true })
    expect(useChatLayout.getState()).toMatchObject({
      sides: { 'sess-r2': 'dock' },
      visible: 'sess-r2',
      sideFocused: true,
    })
    expect(useStore.getState().projectDirectoryOpen).toBe(false)
    expect(loadChatDraft('sess-r2')).toBe('请继续核对 C1')
    expect(useComposerFocus.getState().key).toBe('sess-r2')

    // Calling again with additional prompt preserves the existing draft.
    api.workspace.openChatSession({
      sessionKey: 'sess-r2',
      docked: true,
      draftPrompt: '补充说明',
    })
    expect(loadChatDraft('sess-r2')).toBe('请继续核对 C1\n\n补充说明')

    // Moving to main pane opens zen://chat/<sessionKey> and clears docked side after async move.
    const mainRes = api.workspace.openChatSession({ sessionKey: 'sess-r2', docked: false })
    expect(mainRes).toEqual({ sessionKey: 'sess-r2', docked: false })
    await act(async () => { await Promise.resolve() })
    expect(findLeaf(useStore.getState().paneLayout, leaf.id)?.activeTab).toBe(chatTabPath('sess-r2'))
  } finally {
    clearChatLayout()
    clearChatDrafts()
    useComposerFocus.setState({ key: undefined })
    act(() => useStore.setState(originalStore, true))
  }
})

it('supports left/right/bottom docking, outer corner collapse/pin pill, edge peek with popover lock, and background badge updates', async () => {
  const { useActivityBarBadges, useActivityBarPeek, useActivityBarPrefs } = await import('../lib/activity-bar-prefs')
  const { findKeymapConflict, getDefaultKeymapBinding } = await import('../lib/keymaps')
  const { buildCommands } = await import('../lib/commands')
  const prevGetCaps = window.zen.getCapabilities
  window.zen.getCapabilities = () => ({ supportsRemoteWorkspace: false, supportsCloudPublishing: false } as never)

  expect(getDefaultKeymapBinding('global.toggleActivityBar')).toBe('Alt+Mod+1')
  expect(findKeymapConflict({}, 'global.toggleActivityBar', 'Alt+Mod+1')).toBeNull()
  expect(buildCommands({} as never).some((c) => c.id === 'app.activityBar')).toBe(true)

  vi.useFakeTimers()
  try {
    act(() => {
      usePreferences.setState(layers({ activityBarSize: 'small', activityBarStyle: 'icon-text', activityBarPosition: 'left', activityBarHidden: false }))
      useActivityBarBadges.setState({ pendingCount: 0, unreadCount: 0, otherPending: false, otherUnread: false, runningSessions: 0, gitTotalCount: 0, gitHasConflicts: false })
      useActivityBarPeek.setState({ peeking: false })
    })

    for (const pos of ['left', 'right', 'bottom'] as const) {
      act(() => useActivityBarPrefs.getState().setPosition(pos))
      await act(async () => root.render(bar()))
      const nav = host.querySelector('nav')!
      expect(nav.dataset.position).toBe(pos)
      expect(nav.className).toContain('z-[35]')
      expect([...host.querySelectorAll('[data-zone=bottom] button')]).toHaveLength(2)
      const pill = nav.querySelector<HTMLButtonElement>('[data-activity-bar-collapse]')!
      expect(pill).not.toBeNull()
      expect(pill.getAttribute('aria-label')).toBe('收起菜单栏')
      expect(nav.style[pos === 'bottom' ? 'height' : 'width']).toBe(pos === 'bottom' ? '48px' : '60px')
    }

    // Collapse via outer corner pill while in bottom dock; edge zone mounts with 120ms/220ms hover reveal.
    const pill = host.querySelector<HTMLButtonElement>('[data-activity-bar-collapse]')!
    await act(async () => pill.click())
    expect(useActivityBarPrefs.getState().hidden).toBe(true)
    const nav = host.querySelector('nav')!
    expect(nav.dataset.hidden).toBe('true')
    expect(nav.className).toContain('z-[45]')
    const edge = host.querySelector<HTMLElement>('[data-activity-edge-zone]')!
    expect(edge.dataset.position).toBe('bottom')

    // Edge hover opens after 120ms and shows highlighted pin pill.
    act(() => {
      edge.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
      vi.advanceTimersByTime(119)
    })
    expect(useActivityBarPeek.getState().peeking).toBe(false)
    act(() => { vi.advanceTimersByTime(2) })
    expect(useActivityBarPeek.getState().peeking).toBe(true)
    expect(nav.dataset.peeking).toBe('true')
    expect(host.querySelector('[data-activity-bar-collapse]')?.getAttribute('aria-label')).toBe('固定菜单栏')

    // Mouseleave closes after 220ms when unlocked.
    act(() => {
      nav.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
      vi.advanceTimersByTime(225)
    })
    expect(useActivityBarPeek.getState().peeking).toBe(false)

    // Opening Notifications locks peek so mouseleave does NOT collapse.
    await act(async () => button('通知').click())
    expect(useActivityBarPeek.getState().peeking).toBe(true)
    act(() => {
      nav.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
      vi.advanceTimersByTime(500)
    })
    expect(useActivityBarPeek.getState().peeking).toBe(true)

    // Clicking pin pill restores pinned state.
    await act(async () => host.querySelector<HTMLButtonElement>('[data-activity-bar-collapse]')!.click())
    expect(useActivityBarPrefs.getState().hidden).toBe(false)
    expect(useActivityBarPeek.getState().peeking).toBe(false)

    // Background badge store remains active while hidden.
    act(() => useActivityBarPrefs.getState().setHidden(true))
    act(() => useSummaries.setState({ 's-bg': { execution_state: 'running' } }))
    await act(async () => root.render(bar()))
    expect(useActivityBarBadges.getState().runningSessions).toBeGreaterThanOrEqual(1)
  } finally {
    window.zen.getCapabilities = prevGetCaps
    vi.useRealTimers()
    act(() => {
      usePreferences.setState(layers({}))
      useActivityBarPrefs.setState({ style: 'icon-text', size: 'medium', position: 'left', hidden: false })
      useActivityBarPeek.setState({ peeking: false })
      useSummaries.setState({})
    })
  }
})

it('renders directional activity bar restore button in EditorPane with badge priority and left-of-worktree ordering', async () => {
  const { useActivityBarBadges, useActivityBarPrefs } = await import('../lib/activity-bar-prefs')
  const { EditorPane } = await import('./EditorPane')
  const { useWorktreeBarCollapsed } = await import('./WorktreeSwitcher')

  const leaf = makeLeaf([], null)
  const prevState = useStore.getState()
  vi.stubGlobal('zen', {
    ...window.zen,
    getCapabilities: () => ({ supportsRemoteWorkspace: false, supportsCloudPublishing: false }),
  })
  try {
    act(() => {
      useStore.setState({
        paneLayout: leaf,
        activePaneId: leaf.id,
        zenMode: false,
      })
      useWorktreeBarCollapsed.setState({ collapsed: true })
      useActivityBarPrefs.setState({ position: 'right', hidden: true })
      useActivityBarBadges.setState({
        pendingCount: 2,
        unreadCount: 1,
        otherPending: false,
        otherUnread: false,
        runningSessions: 1,
        gitTotalCount: 4,
        gitHasConflicts: true,
      })
    })
    await act(async () => root.render(createElement(EditorPane, { pane: leaf })))
    const strip = host.querySelector('[data-inline-restore-strip]')!
    const buttons = [...strip.querySelectorAll('button')]
    expect(buttons[0]?.hasAttribute('data-activity-bar-restore')).toBe(true)
    expect(buttons[0]?.getAttribute('aria-label')).toBe('显示右侧菜单栏')
    expect(buttons[1]?.hasAttribute('data-worktree-bar-restore')).toBe(true)
    expect(strip.querySelector('[data-activity-bar-restore-badge="count"]')?.textContent).toBe('3')

    // When pending+unread drains to 0, Git conflict danger dot takes priority.
    act(() => useActivityBarBadges.setState({ pendingCount: 0, unreadCount: 0 }))
    expect(strip.querySelector('[data-activity-bar-restore-badge="danger"]')).not.toBeNull()

    // Desktop click restores hidden activity bar.
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
    await act(async () => buttons[0].click())
    expect(useActivityBarPrefs.getState().hidden).toBe(false)
  } finally {
    act(() => {
      useStore.setState(prevState, true)
      useWorktreeBarCollapsed.setState({ collapsed: false })
      useActivityBarPrefs.setState({ position: 'left', hidden: false })
      useActivityBarBadges.setState({ pendingCount: 0, unreadCount: 0, otherPending: false, otherUnread: false, runningSessions: 0, gitTotalCount: 0, gitHasConflicts: false })
    })
  }
})

it('dismisses peeking ActivityBar on sidebar/view/modal actions, transfers focus, keeps popovers locked, ignores non-keyboard focus, and re-arms edge hover >24px away across all 3 docks', async () => {
  const { useActivityBarPeek, useActivityBarPrefs } = await import('../lib/activity-bar-prefs')
  const { focusEditorNormalMode } = await import('../lib/editor-focus')
  const prevState = useStore.getState()
  const prevExtensions = useExtensions.getState().extensions
  const prevGetCaps = window.zen.getCapabilities
  const prevInnerW = window.innerWidth
  const prevInnerH = window.innerHeight
  const focusEditorSpy = vi.mocked(focusEditorNormalMode)
  focusEditorSpy.mockClear()
  window.zen.getCapabilities = () => ({ supportsRemoteWorkspace: false, supportsCloudPublishing: false } as never)
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })

  document.body.appendChild(host)
  const mockSidebar = document.body.appendChild(document.createElement('aside'))
  mockSidebar.setAttribute('data-zen-sidebar', '')
  mockSidebar.tabIndex = -1

  vi.useFakeTimers()
  try {
    act(() => {
      useExtensions.setState({ extensions: [dashboard] })
      usePreferences.setState(layers({ activityBarSize: 'small', activityBarStyle: 'icon-text', activityBarPosition: 'left', activityBarHidden: true }))
      useStore.setState({ sidebarOpen: false, sidebarPanel: 'knowledge', settingsOpen: false, zenMode: false })
      useActivityBarPeek.setState({ peeking: true })
    })
    await act(async () => root.render(bar()))

    // 1. Non-keyboard focus inside <nav> must NOT lock peek on mouseleave.
    const nav = host.querySelector('nav')!
    const filesBtn = button('知识库')
    filesBtn.focus()
    expect(document.activeElement).toBe(filesBtn)
    act(() => {
      nav.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
      vi.advanceTimersByTime(225)
    })
    expect(useActivityBarPeek.getState().peeking).toBe(false)

    // Keyboard (:focus-visible) focus DOES lock peek on mouseleave.
    act(() => useActivityBarPeek.setState({ peeking: true }))
    const origQuerySelector = nav.querySelector.bind(nav)
    const qsSpy = vi.spyOn(nav, 'querySelector').mockImplementation((sel: string) => {
      if (sel === ':focus-visible') return filesBtn
      return origQuerySelector(sel)
    })
    act(() => {
      nav.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
      vi.advanceTimersByTime(500)
    })
    expect(useActivityBarPeek.getState().peeking).toBe(true)
    qsSpy.mockRestore()

    // 2. Clicking a sidebar item opens it, immediately dismisses peek, blurs <nav>, and focuses [data-zen-sidebar] on next frame.
    filesBtn.focus()
    await act(async () => filesBtn.click())
    expect(useStore.getState().sidebarOpen).toBe(true)
    expect(useActivityBarPeek.getState().peeking).toBe(false)
    expect(nav.contains(document.activeElement)).toBe(false)
    act(() => vi.runAllTimers())
    expect(document.activeElement).toBe(mockSidebar)

    // 3. Re-arm anti-bounce check across left, right, and bottom docks (>24px away required).
    const moveCases: Array<{
      pos: 'left' | 'right' | 'bottom'
      near: MouseEventInit
      far: MouseEventInit
    }> = [
      { pos: 'left', near: { clientX: 20, clientY: 100 }, far: { clientX: 30, clientY: 100 } },
      { pos: 'right', near: { clientX: 1180, clientY: 100 }, far: { clientX: 1170, clientY: 100 } },
      { pos: 'bottom', near: { clientX: 100, clientY: 780 }, far: { clientX: 100, clientY: 770 } },
    ]
    for (const tc of moveCases) {
      act(() => {
        useActivityBarPrefs.getState().setPosition(tc.pos)
        useActivityBarPeek.setState({ peeking: true })
        useStore.setState({ settingsOpen: false })
      })
      await act(async () => root.render(bar()))
      const edge = host.querySelector<HTMLElement>('[data-activity-edge-zone]')!
      // Click modal item (settings) to dismiss and disarm edge zone.
      await act(async () => button('设置').click())
      expect(useStore.getState().settingsOpen).toBe(true)
      expect(useActivityBarPeek.getState().peeking).toBe(false)

      // Immediate re-hover while disarmed does NOT open.
      act(() => {
        edge.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
        vi.advanceTimersByTime(150)
      })
      expect(useActivityBarPeek.getState().peeking).toBe(false)

      // Pointer moving <=24px from edge still does NOT re-arm.
      act(() => {
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, ...tc.near }))
        edge.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
        vi.advanceTimersByTime(150)
      })
      expect(useActivityBarPeek.getState().peeking).toBe(false)

      // Pointer moving >24px from edge re-arms, then edge hover opens after 120ms.
      act(() => {
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, ...tc.far }))
        edge.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
        vi.advanceTimersByTime(125)
      })
      expect(useActivityBarPeek.getState().peeking).toBe(true)
    }

    // 4. Clicking an active sidebar item closes it, dismisses peek, and returns focus to editor.
    act(() => {
      useActivityBarPrefs.getState().setPosition('left')
      useStore.setState({ sidebarOpen: true, sidebarPanel: 'knowledge', settingsOpen: false })
      useActivityBarPeek.setState({ peeking: true })
    })
    await act(async () => root.render(bar()))
    await act(async () => button('知识库').click())
    expect(useStore.getState().sidebarOpen).toBe(false)
    expect(useActivityBarPeek.getState().peeking).toBe(false)
    expect(focusEditorSpy).toHaveBeenCalledTimes(1)

    // 5. Clicking a view item (extension dashboard) immediately dismisses peek.
    act(() => useActivityBarPeek.setState({ peeking: true }))
    await act(async () => button('仪表盘 · board').click())
    expect(useActivityBarPeek.getState().peeking).toBe(false)

    // 6. Popover item (通知) stays locked open.
    act(() => {
      useActivityBarPeek.setState({ peeking: true })
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 60, clientY: 100 }))
    })
    await act(async () => button('通知').click())
    act(() => {
      nav.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
      vi.advanceTimersByTime(500)
    })
    expect(useActivityBarPeek.getState().peeking).toBe(true)

    // 7. GlobalWorkspace sidebar exposes data-zen-sidebar focus target.
    const gwSrc = readFileSync(new NodeURL('./GlobalWorkspace.tsx', import.meta.url), 'utf8')
    expect(gwSrc).toContain('data-zen-sidebar')
    expect(gwSrc).toContain('tabIndex={-1}')
  } finally {
    window.zen.getCapabilities = prevGetCaps
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevInnerW })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: prevInnerH })
    vi.useRealTimers()
    mockSidebar.remove()
    host.remove()
    act(() => {
      useExtensions.setState({ extensions: prevExtensions })
      useStore.setState(prevState, true)
      usePreferences.setState(layers({}))
      useActivityBarPrefs.setState({ style: 'icon-text', size: 'medium', position: 'left', hidden: false })
      useActivityBarPeek.setState({ peeking: false })
    })
  }
})
