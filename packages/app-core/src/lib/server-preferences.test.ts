// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { setLocale, t } from '@shared/i18n'
import { createPreferenceSync, layers, usePreferences } from './server-preferences'
import { createUiState } from './workspace-ui-state'
import { PreferenceScope, PreferenceRow } from '../components/SettingsModal'
import { getSettingsSearchResults } from './settings-search'

vi.mock('./web-workspace', () => ({
  webWorkspace: {
    mode: 'multi-project',
    scope: 'project',
    key: 'a',
    hostApiBase: '/api',
    apiBase: '/p/a/api',
  },
}))
afterEach(() => {
  localStorage.clear()
  setLocale('zh-CN')
  usePreferences.setState(layers({}))
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
it('migrates all legacy fields once before sparse global editing and respects a newer revision', async () => {
  localStorage.setItem('zen:prefs', JSON.stringify({ themeId: 'demo', future: 42 }))
  localStorage.setItem('zen:chat:display-prefs', JSON.stringify({ density: 'compact' }))
  localStorage.setItem('zen:activity-bar:style', 'icon-only')
  let revision = 0
  const preferences: Record<string, unknown> = {}
  const patches: unknown[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(url).toBe('/api/preferences')
    if (init.method === 'PATCH') {
      revision++
      const { patch } = JSON.parse(String(init.body))
      patches.push(patch)
      Object.assign(preferences, patch)
    }
    return Response.json({ scope: 'global', revision, preferences })
  })
  const store = createPreferenceSync('global', (value) => usePreferences.setState(value))
  await store.refresh()
  await store.edit({ scope: 'global', patch: { locale: 'en-US' } })
  preferences.themeId = 'server'
  await store.refresh()
  expect(usePreferences.getState().effective.themeId).toBe('server')
  expect(patches).toEqual([
    { themeId: 'demo', future: 42, density: 'compact', activityBarStyle: 'icon-only' },
    { locale: 'en-US' },
  ])
})
it('patches only project overrides, never seeds an empty project from local data, and resets by key', async () => {
  const calls: unknown[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(url).toBe('/p/a/api/preferences')
    if (init.method === 'PATCH') calls.push(JSON.parse(String(init.body)))
    return Response.json({
      scope: 'project',
      revision: 0,
      globalRevision: 5,
      global: { wordWrap: true },
      overrides: {},
    })
  })
  const sync = createPreferenceSync('project', (value) => usePreferences.setState(value))
  await sync.refresh()
  await sync.edit({ scope: 'project', patch: { wordWrap: false } })
  expect(usePreferences.getState().effective.wordWrap).toBe(false)
  const pending = sync.edit({ scope: 'project', resetKeys: ['wordWrap'] })
  expect(usePreferences.getState().effective.wordWrap).toBe(true)
  await pending
  expect(calls).toEqual([{ patch: { wordWrap: false } }, { resetKeys: ['wordWrap'] }])
})
it('marks a false override and immediately restores inheritance from the reset button', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  usePreferences.setState(layers({ wordWrap: true }, { wordWrap: false }))
  const host = document.createElement('div'),
    root = createRoot(host)
  act(() =>
    root.render(
      createElement(
        PreferenceScope.Provider,
        { value: 'project' },
        createElement(PreferenceRow, { settingId: 'word-wrap', children: 'Wrap' }),
      ),
    ),
  )
  const reset = host.querySelector<HTMLButtonElement>('[data-overridden=true] button')!
  expect(reset.textContent).toBe('↺')
  act(() => reset.click())
  expect(host.querySelector('[data-overridden=true]')).toBeNull()
  expect(usePreferences.getState().effective.wordWrap).toBe(true)
  act(() => root.unmount())
})
it('merges personal /vault/ui-state slices without overwriting the initial GET while editing', async () => {
  vi.useFakeTimers()
  const write = vi.fn(async () => {})
  const state = createUiState(async () => ({ future: 'preserve', workspace: { savedAt: 1 } }), write)
  state.update({ workspace: { savedAt: 2 } })
  state.update({ chatLayout: { dockWidth: 500 } })
  await vi.advanceTimersByTimeAsync(1499)
  expect(write).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(write).toHaveBeenCalledExactlyOnceWith({
    future: 'preserve',
    workspace: { savedAt: 2 },
    chatLayout: { dockWidth: 500 },
  })
})
it.each(['zh-CN', 'en-US'] as const)('searches settings in both languages while displaying %s', (locale) => {
  setLocale(locale)
  expect(document.documentElement.lang).toBe(locale)
  const categories = [
    {
      id: 'appearance',
      title: t('settings.appearance'),
      description: '',
      keywords: [],
      searchItems: [{ id: 'locale', title: t('settings.language') }],
    },
  ]
  for (const query of ['language', '语言'])
    expect(getSettingsSearchResults(categories, query)[0]).toMatchObject({ targetId: 'locale' })
})

it('migrates legacy activityBarSize and supports sparse project overrides and reset', async () => {
  localStorage.setItem('zen:activity-bar:size', 'large')
  let revision = 0
  const globalStore: Record<string, unknown> = {}
  const overrides: Record<string, unknown> = {}
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const isGlobal = url === '/api/preferences'
    if (init.method === 'PATCH') {
      const { patch, resetKeys } = JSON.parse(String(init.body))
      if (isGlobal) {
        revision++
        Object.assign(globalStore, patch)
      } else {
        Object.assign(overrides, patch)
        for (const key of resetKeys ?? []) delete overrides[key]
      }
    }
    return isGlobal
      ? Response.json({ scope: 'global', revision, preferences: globalStore })
      : Response.json({ scope: 'project', revision: 1, globalRevision: revision, global: globalStore, overrides })
  })
  const globalSync = createPreferenceSync('global', (value) => usePreferences.setState(value))
  await globalSync.refresh()
  expect(usePreferences.getState().effective.activityBarSize).toBe('large')
  const projectSync = createPreferenceSync('project', (value) => usePreferences.setState(value))
  await projectSync.refresh()
  await projectSync.edit({ scope: 'project', patch: { activityBarSize: 'small' } })
  expect(usePreferences.getState().global.activityBarSize).toBe('large')
  expect(usePreferences.getState().overrides.activityBarSize).toBe('small')
  expect(usePreferences.getState().effective.activityBarSize).toBe('small')
  await projectSync.edit({ scope: 'project', resetKeys: ['activityBarSize'] })
  expect(usePreferences.getState().overrides).not.toHaveProperty('activityBarSize')
  expect(usePreferences.getState().effective.activityBarSize).toBe('large')
})

it('migrates legacy activityBarPosition and activityBarHidden and supports sparse overrides and reset', async () => {
  localStorage.setItem('zen:activity-bar:position', 'bottom')
  localStorage.setItem('zen:activity-bar:hidden', 'true')
  let revision = 0
  const globalStore: Record<string, unknown> = {}
  const overrides: Record<string, unknown> = {}
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const isGlobal = url === '/api/preferences'
    if (init.method === 'PATCH') {
      const { patch, resetKeys } = JSON.parse(String(init.body))
      if (isGlobal) {
        revision++
        Object.assign(globalStore, patch)
      } else {
        Object.assign(overrides, patch)
        for (const key of resetKeys ?? []) delete overrides[key]
      }
    }
    return isGlobal
      ? Response.json({ scope: 'global', revision, preferences: globalStore })
      : Response.json({ scope: 'project', revision: 1, globalRevision: revision, global: globalStore, overrides })
  })
  const globalSync = createPreferenceSync('global', (value) => usePreferences.setState(value))
  await globalSync.refresh()
  expect(usePreferences.getState().effective.activityBarPosition).toBe('bottom')
  expect(usePreferences.getState().effective.activityBarHidden).toBe(true)

  const projectSync = createPreferenceSync('project', (value) => usePreferences.setState(value))
  await projectSync.refresh()
  await projectSync.edit({ scope: 'project', patch: { activityBarPosition: 'right', activityBarHidden: false } })
  expect(usePreferences.getState().global.activityBarPosition).toBe('bottom')
  expect(usePreferences.getState().effective.activityBarPosition).toBe('right')
  expect(usePreferences.getState().effective.activityBarHidden).toBe(false)

  await projectSync.edit({ scope: 'project', resetKeys: ['activityBarPosition', 'activityBarHidden'] })
  expect(usePreferences.getState().effective.activityBarPosition).toBe('bottom')
  expect(usePreferences.getState().effective.activityBarHidden).toBe(true)
})
