// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'

// A page reload drops the module-level stores but preserves origin storage.
async function reload() {
  vi.resetModules()
  return import('./layout')
}

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
  document.head.querySelectorAll('meta[name^="zn-"]').forEach((node) => node.remove())
})

it.each(['dock', 'overlay'] as const)('restores the %s session, width and other side tabs, then forgets them on logout', async (mode) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const { useChatLayout } = await reload()
  const sides = { 'web:chat:active': mode, 'web:chat:other': 'dock' as const }
  useChatLayout.setState({ sides, visible: 'web:chat:active', dockWidth: 488, sideFocused: true, roster: { private: true } })
  const restored = await reload()
  expect(restored.useChatLayout.getState()).toEqual({
    sides, visible: 'web:chat:active', dockWidth: 488, rosterWidth: 220, sideFocused: false, roster: {},
  })
  const { useWorkspaceNotices } = await import('./desktop')
  function Notices() {
    useWorkspaceNotices()
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => root.render(createElement(Notices)))
    act(() => { window.dispatchEvent(new Event('zn:workspace-logout')) })
    expect(restored.useChatLayout.getState().visible).toBeNull()
    expect((await reload()).useChatLayout.getState()).toMatchObject({ sides: {}, visible: null, dockWidth: 420, rosterWidth: 220 })
  } finally {
    act(() => root.unmount())
  }
})

it('persists and clamps rosterWidth between 180 and 520', async () => {
  const { useChatLayout, clampRosterWidth, DEFAULT_ROSTER_WIDTH, ROSTER_WIDTH_MIN, ROSTER_WIDTH_MAX } = await reload()
  expect(clampRosterWidth(100)).toBe(ROSTER_WIDTH_MIN)
  expect(clampRosterWidth(900)).toBe(ROSTER_WIDTH_MAX)
  expect(clampRosterWidth(Number.NaN)).toBe(DEFAULT_ROSTER_WIDTH)
  useChatLayout.setState({ rosterWidth: 340 })
  expect((await reload()).useChatLayout.getState().rosterWidth).toBe(340)
})

it('restores the collapsed overlay, not the first dock, and refreshes its running indicator without connecting', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('zen', { getAppInfo: () => ({ runtime: 'web' }), getServerCapabilities: async () => ({}) })
  const fetch = vi.fn(async () => Response.json({ session: { session_key: 'floating', execution_state: 'running' } }))
  vi.stubGlobal('fetch', fetch)
  const page = await reload()
  const sides = { other: 'dock', floating: 'overlay' } as const
  page.useChatLayout.setState({ sides, visible: 'floating' })
  page.hideSide()
  const restored = await reload()
  expect(restored.useChatLayout.getState()).toMatchObject({ sides, collapsed: 'floating', visible: null })
  const { WorktreeSwitcher } = await import('../WorktreeSwitcher')
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    await act(async () => root.render(createElement(WorktreeSwitcher)))
    const expand = Array.from(host.querySelectorAll('button')).find(b => b.textContent === '展开聊天')!
    expect(expand.querySelector('[data-state=running]')).not.toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/sessions\/floating$/), expect.anything())
    act(() => expand.click())
    expect(restored.useChatLayout.getState()).toMatchObject({ visible: 'floating', collapsed: undefined })
  } finally { act(() => root.unmount()) }
  expect((await reload()).useChatLayout.getState()).toMatchObject({ visible: 'floating', sides })
})

it('does not reopen a hidden side session or restore it under another workspace', async () => {
  const workspace = document.head.appendChild(document.createElement('meta'))
  workspace.name = 'zn-workspace-base'
  workspace.content = '/first'
  const first = await reload()
  first.useChatLayout.setState({ sides: { example: 'overlay' }, visible: 'example' })
  first.hideSide()
  workspace.content = '/second'
  expect((await reload()).useChatLayout.getState().sides).toEqual({})
  workspace.content = '/first'
  expect((await reload()).useChatLayout.getState()).toMatchObject({ sides: { example: 'overlay' }, visible: null })
})

it('persists and clamps overlayWidth and overlayPos safely within viewport bounds', async () => {
  const { useChatLayout, clampOverlayWidth, clampOverlayPos, OVERLAY_WIDTH_MIN, OVERLAY_MARGIN } = await reload()
  expect(clampOverlayWidth(120, 1200)).toBe(OVERLAY_WIDTH_MIN)
  expect(clampOverlayWidth(2000, 1000)).toBe(1000 - OVERLAY_MARGIN * 2)
  expect(clampOverlayPos({ x: -50, y: -20 }, 420, 500, 1200, 800)).toEqual({
    x: OVERLAY_MARGIN,
    y: OVERLAY_MARGIN,
  })
  expect(clampOverlayPos({ x: 9999, y: 9999 }, 420, 500, 1200, 800)).toEqual({
    x: 1200 - 420 - OVERLAY_MARGIN,
    y: 800 - 240 - OVERLAY_MARGIN,
  })
  useChatLayout.setState({ overlayWidth: 380, overlayPos: { x: 140, y: 48 } })
  const restored = await reload()
  expect(restored.useChatLayout.getState()).toMatchObject({
    overlayWidth: 380,
    overlayPos: { x: 140, y: 48 },
  })
})
