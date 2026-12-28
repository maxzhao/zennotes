// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { chatTabPath } from '@shared/web-chat'
import { makeLeaf } from '../../lib/pane-layout'
import { useStore } from '../../store'
import {
  COMPLETION_SOUND_PREF,
  DEFAULT_SCENE_SOUNDS,
  DesktopPreference,
  MASTER_VOLUME_PREF,
  NOTIFY_ASK_PREF,
  NOTIFY_DONE_PREF,
  SOUNDS_PREF,
  TAB_FLASH_PREF,
  TAB_STATUS_PREF,
  getNotificationPrefs,
  notifyDesktop,
  playCompletionSound,
  playNotificationSound,
  resetSoundThrottle,
  updateNotificationPref,
  updateSceneSound,
  useNotificationPrefs,
  useWorkspaceNotices,
} from './desktop'
import { useApprovalSelection } from './navigation'
import { resetSummaries, summarize, useSummaries, workspaceNotice, useSettled } from './summary'
import { SessionIndicator } from './SessionIndicator'
import { SessionChannel } from './channel'

function Surface() {
  useWorkspaceNotices()
  return createElement(
    Fragment,
    null,
    createElement(DesktopPreference),
    createElement(SessionIndicator, { sessionKey: 'target' }),
  )
}
afterEach(() => {
  resetSummaries()
  localStorage.removeItem('zen:desktop-notifications')
  localStorage.removeItem(TAB_STATUS_PREF)
  localStorage.removeItem(TAB_FLASH_PREF)
  localStorage.removeItem(NOTIFY_ASK_PREF)
  localStorage.removeItem(NOTIFY_DONE_PREF)
  localStorage.removeItem(COMPLETION_SOUND_PREF)
  localStorage.removeItem(MASTER_VOLUME_PREF)
  localStorage.removeItem(SOUNDS_PREF)
  resetSoundThrottle()
  useNotificationPrefs.setState(getNotificationPrefs())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
it('opts in on click, skips active sessions, deduplicates and closes cards, and navigates to either target', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const alerts: Notice[] = []
  class Notice {
    static permission = 'granted'
    static requestPermission = vi.fn(async () => 'granted')
    onclick?: () => void
    close = vi.fn()
    constructor(
      readonly title: string,
      readonly options: NotificationOptions,
    ) {
      alerts.push(this)
    }
  }
  vi.stubGlobal('Notification', Notice)
  const pane = makeLeaf([chatTabPath('target')], chatTabPath('target'))
  useStore.setState({ paneLayout: pane, activePaneId: pane.id, projectDirectoryOpen: false })
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const bring = vi.spyOn(window, 'focus').mockImplementation(() => {})
  const open = vi.spyOn(useStore.getState(), 'openNoteInPane').mockResolvedValue(undefined)
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    await act(async () => root.render(createElement(Surface)))
    expect(Notice.requestPermission).not.toHaveBeenCalled()
    await act(async () => host.querySelector('input')!.click())
    expect(Notice.requestPermission).toHaveBeenCalledOnce()
    const event = { type: 'approval_created' as const, request_id: 'worker_ask:77', session_key: 'target' }
    workspaceNotice(event)
    expect(alerts).toHaveLength(0)
    focus.mockReturnValue(false)
    workspaceNotice(event)
    workspaceNotice(event)
    expect(alerts).toHaveLength(1)
    expect(alerts[0].options.tag).toBe('worker_ask:77')
    workspaceNotice({ ...event, type: 'approval_settled' })
    expect(alerts[0].close).toHaveBeenCalledOnce()
    expect(useSettled.getState().has('77')).toBe(true)
    workspaceNotice({ ...event, request_id: 'second' })
    alerts[1].onclick!()
    expect(useApprovalSelection.getState().id).toBe('second')
    focus.mockReturnValue(true)
    workspaceNotice({ type: 'human_notify', request_id: 'note', session_key: 'other' })
    alerts[2].onclick!()
    expect(open).toHaveBeenLastCalledWith(pane.id, chatTabPath('other'))
    expect(bring).toHaveBeenCalledTimes(2)
    focus.mockReturnValue(false)
    act(() => {
      summarize('target', { execution_state: 'running' })
      summarize('target', { execution_state: 'idle' })
    })
    expect(host.querySelector('[aria-label="已完成未查看"]')).toBeTruthy()
    focus.mockReturnValue(true)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(host.querySelector('[aria-label="空闲"]')).toBeTruthy()
  } finally {
    act(() => root.unmount())
    useStore.setState({ paneLayout: makeLeaf() })
  }
})
it.each([
  ['worker_ask:one', 'one'],
  ['two', 'worker_ask:two'],
  ['local_ask:three', 'worker_ask:three'],
  ['four', 'local_ask:four'],
])('deduplicates and closes desktop notification %s on settlement %s', (created, settled) => {
  localStorage.setItem('zen:desktop-notifications', 'on')
  const close = vi.fn()
  const notice = vi.fn(() => ({ close }))
  vi.stubGlobal('Notification', Object.assign(notice, { permission: 'granted' }))
  notifyDesktop({ type: 'approval_created', request_id: created })
  notifyDesktop({ type: 'approval_created', request_id: settled })
  expect(notice).toHaveBeenCalledOnce()
  notifyDesktop({ type: 'approval_settled', request_id: settled })
  notifyDesktop({ type: 'approval_settled', request_id: created })
  expect(close).toHaveBeenCalledOnce()
})

it('never publishes summary changes on stream text and propagates raw ask closures to the hub', () => {
  const c = new SessionChannel('target', '/api')
  const listener = vi.fn()
  const stop = useSummaries.subscribe(listener)
  c.receive({ sessionKey: 'target', seq: 1, type: 'stream.delta', kind: 'text', delta: 'delta' })
  expect(listener).not.toHaveBeenCalled()
  c.receive({ sessionKey: 'target', seq: 2, type: 'interaction.ask_closed', requestId: '77' })
  expect(useSettled.getState().has('77')).toBe(true)
  stop()
})

it('defaults tab status and flash on, completion sound off, and filters desktop ask/done notifications', () => {
  const defaults = getNotificationPrefs()
  expect(defaults).toMatchObject({
    desktopEnabled: false,
    notifyAsk: true,
    notifyDone: true,
    tabStatus: true,
    tabFlash: true,
    completionSound: false,
  })
  localStorage.setItem('zen:desktop-notifications', 'on')
  localStorage.setItem(NOTIFY_ASK_PREF, 'off')
  localStorage.setItem(NOTIFY_DONE_PREF, 'on')
  const notice = vi.fn(() => ({ close: vi.fn() }))
  vi.stubGlobal('Notification', Object.assign(notice, { permission: 'granted' }))
  notifyDesktop({ type: 'approval_created', request_id: 'ask-muted' })
  expect(notice).not.toHaveBeenCalled()
  notifyDesktop({ type: 'turn_done', request_id: 'done-allowed', session_key: 'bg-session' })
  expect(notice).toHaveBeenCalledOnce()

  const start = vi.fn()
  const stopOsc = vi.fn()
  const AudioCtx = vi.fn(() => ({
    currentTime: 0,
    destination: {},
    createOscillator: () => ({
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start,
      stop: stopOsc,
    }),
    createGain: () => ({
      gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    }),
    close: vi.fn(async () => {}),
  }))
  vi.stubGlobal('AudioContext', AudioCtx)
  playCompletionSound(1000)
  expect(AudioCtx).not.toHaveBeenCalled()
  localStorage.setItem(COMPLETION_SOUND_PREF, 'on')
  playCompletionSound(2000)
  expect(AudioCtx).toHaveBeenCalledOnce()
  expect(start).toHaveBeenCalledOnce()
  expect(stopOsc).toHaveBeenCalledOnce()
})

it('supports 4-scene sounds, master volume, mute, per-scene 800ms throttling, and forced preview', () => {
  expect(getNotificationPrefs().masterVolume).toBe(70)
  expect(getNotificationPrefs().sounds).toEqual(DEFAULT_SCENE_SOUNDS)

  const starts: number[] = []
  const resume = vi.fn(async () => {})
  const AudioCtx = vi.fn(() => ({
    state: 'suspended',
    currentTime: 0,
    destination: {},
    resume,
    createOscillator: () => ({
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: (t: number) => starts.push(t),
      stop: vi.fn(),
    }),
    createGain: () => ({
      gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    }),
  }))
  vi.stubGlobal('AudioContext', AudioCtx)
  vi.stubGlobal('fetch', undefined)

  updateNotificationPref('completionSound', true)
  playNotificationSound('done', { now: 1000 })
  playNotificationSound('done', { now: 1400 }) // throttled within 800ms
  playNotificationSound('ask', { now: 1400 }) // different scene plays immediately
  expect(AudioCtx).toHaveBeenCalledOnce() // singleton AudioContext reused
  expect(resume).toHaveBeenCalled()
  expect(starts).toHaveLength(2)

  // Forced preview bypasses throttle and completionSound toggle.
  updateNotificationPref('completionSound', false)
  playNotificationSound('done', { now: 1450, force: true })
  expect(starts).toHaveLength(3)

  // Muted scene or zero volume plays nothing.
  updateSceneSound('notice', 'mute')
  playNotificationSound('notice', { now: 3000, force: true })
  expect(starts).toHaveLength(3)
  updateNotificationPref('masterVolume', 0)
  playNotificationSound('failed', { now: 4000, force: true })
  expect(starts).toHaveLength(3)
})
