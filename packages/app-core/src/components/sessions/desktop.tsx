import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import type { WorkspaceNotice } from '@zennotes/bridge-contract/web-chat'
import { currentChat, useChatLayout, clearChatLayout } from './layout'
import { useStore } from '../../store'
import { isWorkspaceTransitionPending } from '../../lib/workspace-transition'
import {
  consumePendingSessionJump,
  consumePendingWorkspaceJump,
  openApprovals,
  openChatTab,
  peekPendingMaxaLinkJump,
  peekPendingWorkspaceJump,
  takePendingMaxaLinkJump,
} from './navigation'
import { isMaxaExtensionHostLoaded, navigateMaxaLink } from '../../lib/navigate-maxa-link'
import { useExtensions } from '../ExtensionHost'
import { askKey, markSeen, useSummaries, observeNotices, resetSummaries, useSettled } from './summary'
import { currentSupervisor, markDailyReportReadIfNeeded, subscribeSupervisor } from '../supervisor/feed'

const preference = 'zen:desktop-notifications'
export const TAB_STATUS_PREF = 'zen:tab-status-enabled'
export const TAB_FLASH_PREF = 'zen:tab-flash-enabled'
export const NOTIFY_ASK_PREF = 'zen:desktop-notify-ask'
export const NOTIFY_DONE_PREF = 'zen:desktop-notify-done'
export const COMPLETION_SOUND_PREF = 'zen:completion-sound-enabled'
export const MASTER_VOLUME_PREF = 'zen:notification-master-volume'
export const SOUNDS_PREF = 'zen:notification-sounds'

export type SoundScene = 'done' | 'ask' | 'failed' | 'notice'

export interface SoundOption {
  id: string
  label: string
  file?: string
}

export const SOUND_SCENES: readonly { id: SoundScene; label: string; defaultId: string }[] = [
  { id: 'done', label: '回复 / 任务完成', defaultId: 'notification-success-soft' },
  { id: 'ask', label: '需审批 / 提问', defaultId: 'notification-alert-soft' },
  { id: 'failed', label: '任务失败 / 异常', defaultId: 'notification-error-soft' },
  { id: 'notice', label: '知会 / 昨日汇报', defaultId: 'notification-message-in-soft' },
]

export const DEFAULT_SCENE_SOUNDS: Record<SoundScene, string> = {
  done: 'notification-success-soft',
  ask: 'notification-alert-soft',
  failed: 'notification-error-soft',
  notice: 'notification-message-in-soft',
}

export const SOUND_OPTIONS: Record<SoundScene, readonly SoundOption[]> = {
  done: [
    { id: 'notification-success-soft', label: 'Soft (柔和三音)', file: 'notification-success-soft.mp3' },
    { id: 'notification-success-warm', label: 'Warm (温润和弦)', file: 'notification-success-warm.mp3' },
    { id: 'notification-success-clear', label: 'Clear (清脆上扬)', file: 'notification-success-clear.mp3' },
    { id: 'notification-success-chime', label: 'Chime (双钟五度)', file: 'notification-success-chime.mp3' },
    { id: 'notification-success-sparkle', label: 'Sparkle (轻快卡林巴)', file: 'notification-success-sparkle.mp3' },
    { id: 'notification-success-pluck', label: 'Pluck (温润拨弦)', file: 'notification-success-pluck.mp3' },
    { id: 'synth', label: '内置合成音' },
    { id: 'mute', label: '静音' },
  ],
  ask: [
    { id: 'notification-alert-soft', label: 'Alert Soft (柔和双音)', file: 'notification-alert-soft.mp3' },
    { id: 'notification-alert-clear', label: 'Alert Clear (清脆双叮)', file: 'notification-alert-clear.mp3' },
    { id: 'notification-attention-soft', label: 'Attention Soft (轻敲提示)', file: 'notification-attention-soft.mp3' },
    { id: 'notification-attention-clear', label: 'Attention Clear (清鸣铃音)', file: 'notification-attention-clear.mp3' },
    { id: 'tone-ding-mid', label: 'Ding Mid (中音叮)', file: 'tone-ding-mid.mp3' },
    { id: 'synth', label: '内置合成音' },
    { id: 'mute', label: '静音' },
  ],
  failed: [
    { id: 'notification-error-soft', label: 'Error Soft (柔和下行)', file: 'notification-error-soft.mp3' },
    { id: 'notification-error-clear', label: 'Error Clear (清晰下行)', file: 'notification-error-clear.mp3' },
    { id: 'notification-failure-minor', label: 'Failure Minor (小调和弦)', file: 'notification-failure-minor.mp3' },
    { id: 'notification-failure-knock', label: 'Failure Knock (低沉双敲)', file: 'notification-failure-knock.mp3' },
    { id: 'notification-failure-low', label: 'Failure Low (轻柔低音)', file: 'notification-failure-low.mp3' },
    { id: 'synth', label: '内置合成音' },
    { id: 'mute', label: '静音' },
  ],
  notice: [
    { id: 'notification-message-in-soft', label: 'Message Soft (轻柔气泡)', file: 'notification-message-in-soft.mp3' },
    { id: 'notification-message-in-clear', label: 'Message Clear (清脆消息)', file: 'notification-message-in-clear.mp3' },
    { id: 'tone-ding-high', label: 'Ding High (高音叮)', file: 'tone-ding-high.mp3' },
    { id: 'tone-ding-low', label: 'Ding Low (低音叮)', file: 'tone-ding-low.mp3' },
    { id: 'synth', label: '内置合成音' },
    { id: 'mute', label: '静音' },
  ],
}

export interface NotificationPrefs {
  desktopEnabled: boolean
  notifyAsk: boolean
  notifyDone: boolean
  tabStatus: boolean
  tabFlash: boolean
  completionSound: boolean
  masterVolume: number
  sounds: Record<SoundScene, string>
}

function readBoolPref(key: string, defaultValue: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    if (raw === 'on') return true
    if (raw === 'off') return false
    return defaultValue
  } catch {
    return defaultValue
  }
}

function writeBoolPref(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? 'on' : 'off')
  } catch {
    /* local preferences are optional */
  }
}

function clampVolume(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(num)) return 70
  return Math.max(0, Math.min(100, Math.round(num)))
}

function readMasterVolume(): number {
  try {
    const raw = localStorage.getItem(MASTER_VOLUME_PREF)
    if (raw == null || raw === '') return 70
    return clampVolume(raw)
  } catch {
    return 70
  }
}

function normalizeSceneSound(scene: SoundScene, value: unknown): string {
  if (typeof value === 'string' && SOUND_OPTIONS[scene].some((opt) => opt.id === value)) {
    return value
  }
  return DEFAULT_SCENE_SOUNDS[scene]
}

function readSceneSounds(): Record<SoundScene, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(SOUNDS_PREF) ?? 'null') as Partial<Record<SoundScene, unknown>> | null
    return {
      done: normalizeSceneSound('done', parsed?.done),
      ask: normalizeSceneSound('ask', parsed?.ask),
      failed: normalizeSceneSound('failed', parsed?.failed),
      notice: normalizeSceneSound('notice', parsed?.notice),
    }
  } catch {
    return { ...DEFAULT_SCENE_SOUNDS }
  }
}

export function getNotificationPrefs(): NotificationPrefs {
  return {
    desktopEnabled: readBoolPref(preference, false),
    notifyAsk: readBoolPref(NOTIFY_ASK_PREF, true),
    notifyDone: readBoolPref(NOTIFY_DONE_PREF, true),
    tabStatus: readBoolPref(TAB_STATUS_PREF, true),
    tabFlash: readBoolPref(TAB_FLASH_PREF, true),
    completionSound: readBoolPref(COMPLETION_SOUND_PREF, false),
    masterVolume: readMasterVolume(),
    sounds: readSceneSounds(),
  }
}

export const useNotificationPrefs = create<NotificationPrefs>(() => getNotificationPrefs())

export function updateNotificationPref<K extends keyof NotificationPrefs>(
  field: K,
  value: NotificationPrefs[K],
): void {
  if (field === 'masterVolume') {
    const volume = clampVolume(value)
    try {
      localStorage.setItem(MASTER_VOLUME_PREF, String(volume))
    } catch {
      /* optional */
    }
    useNotificationPrefs.setState({ masterVolume: volume })
    return
  }
  if (field === 'sounds') {
    const input = value as Record<SoundScene, string>
    const next: Record<SoundScene, string> = {
      done: normalizeSceneSound('done', input.done),
      ask: normalizeSceneSound('ask', input.ask),
      failed: normalizeSceneSound('failed', input.failed),
      notice: normalizeSceneSound('notice', input.notice),
    }
    try {
      localStorage.setItem(SOUNDS_PREF, JSON.stringify(next))
    } catch {
      /* optional */
    }
    useNotificationPrefs.setState({ sounds: next })
    return
  }
  const keyMap: Record<Exclude<keyof NotificationPrefs, 'masterVolume' | 'sounds'>, string> = {
    desktopEnabled: preference,
    notifyAsk: NOTIFY_ASK_PREF,
    notifyDone: NOTIFY_DONE_PREF,
    tabStatus: TAB_STATUS_PREF,
    tabFlash: TAB_FLASH_PREF,
    completionSound: COMPLETION_SOUND_PREF,
  }
  writeBoolPref(keyMap[field as Exclude<keyof NotificationPrefs, 'masterVolume' | 'sounds'>], value as boolean)
  useNotificationPrefs.setState({ [field]: value } as Partial<NotificationPrefs>)
}

export function updateSceneSound(scene: SoundScene, soundId: string): void {
  const current = getNotificationPrefs().sounds
  updateNotificationPref('sounds', { ...current, [scene]: normalizeSceneSound(scene, soundId) })
}

function syncNotificationPrefsFromStorage() {
  const next = getNotificationPrefs()
  const prev = useNotificationPrefs.getState()
  if (
    prev.desktopEnabled !== next.desktopEnabled ||
    prev.notifyAsk !== next.notifyAsk ||
    prev.notifyDone !== next.notifyDone ||
    prev.tabStatus !== next.tabStatus ||
    prev.tabFlash !== next.tabFlash ||
    prev.completionSound !== next.completionSound ||
    prev.masterVolume !== next.masterVolume ||
    prev.sounds.done !== next.sounds.done ||
    prev.sounds.ask !== next.sounds.ask ||
    prev.sounds.failed !== next.sounds.failed ||
    prev.sounds.notice !== next.sounds.notice
  ) {
    useNotificationPrefs.setState(next)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (
      event.key === null ||
      [
        preference,
        TAB_STATUS_PREF,
        TAB_FLASH_PREF,
        NOTIFY_ASK_PREF,
        NOTIFY_DONE_PREF,
        COMPLETION_SOUND_PREF,
        MASTER_VOLUME_PREF,
        SOUNDS_PREF,
      ].includes(event.key)
    ) {
      syncNotificationPrefsFromStorage()
    }
  })
}

function enabled() {
  try {
    return (
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted' &&
      localStorage.getItem(preference) === 'on'
    )
  } catch {
    return false
  }
}
export function activeSessionKey() {
  return document.hidden || !document.hasFocus() ? null : currentChat()
}

export const SOUND_THROTTLE_MS = 800
const lastSoundAtByScene: Record<SoundScene, number> = {
  done: 0,
  ask: 0,
  failed: 0,
  notice: 0,
}

type AudioCtor = typeof AudioContext
let sharedAudioCtx: AudioContext | null = null
let sharedAudioCtxCtor: AudioCtor | null = null
let unlockInstalled = false
const audioBufferCache = new Map<string, AudioBuffer>()

function getAudioCtor(): AudioCtor | undefined {
  if (typeof window === 'undefined') return undefined
  return (
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  )
}

function getSharedAudioContext(): AudioContext | null {
  const AudioCtx = getAudioCtor()
  if (!AudioCtx) return null
  if (sharedAudioCtx && sharedAudioCtxCtor === AudioCtx && sharedAudioCtx.state !== 'closed') {
    return sharedAudioCtx
  }
  sharedAudioCtx = new AudioCtx()
  sharedAudioCtxCtor = AudioCtx
  audioBufferCache.clear()
  return sharedAudioCtx
}

export function unlockNotificationAudio(): void {
  try {
    const ctx = getSharedAudioContext()
    if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {})
    }
  } catch {
    /* Ignore autoplay or headless audio restrictions. */
  }
}

function installAudioUnlockListeners(): void {
  if (unlockInstalled || typeof window === 'undefined') return
  unlockInstalled = true
  const onGesture = () => {
    unlockNotificationAudio()
  }
  window.addEventListener('pointerdown', onGesture, { passive: true, capture: true })
  window.addEventListener('keydown', onGesture, { passive: true, capture: true })
}

function soundAssetUrl(file: string): string {
  try {
    return new URL(`sounds/${file}`, document.baseURI).href
  } catch {
    return `/sounds/${file}`
  }
}

function playSynthTone(ctx: AudioContext, scene: SoundScene, volume: number): void {
  const gain = ctx.createGain()
  const peak = Math.max(0.0001, Math.min(0.18, 0.08 * volume))
  const now = ctx.currentTime
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.linearRampToValueAtTime(peak, now + 0.02)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28)
  gain.connect(ctx.destination)

  const osc = ctx.createOscillator()
  osc.type = 'sine'
  if (scene === 'ask') {
    osc.frequency.setValueAtTime(659.25, now)
    osc.frequency.setValueAtTime(783.99, now + 0.1)
  } else if (scene === 'failed') {
    osc.frequency.setValueAtTime(392.0, now)
    osc.frequency.setValueAtTime(293.66, now + 0.11)
  } else if (scene === 'notice') {
    osc.frequency.setValueAtTime(783.99, now)
    osc.frequency.setValueAtTime(987.77, now + 0.08)
  } else {
    osc.frequency.setValueAtTime(587.33, now)
    osc.frequency.setValueAtTime(880, now + 0.09)
  }
  osc.connect(gain)
  osc.start(now)
  osc.stop(now + 0.3)
}

async function playBufferFile(ctx: AudioContext, file: string, volume: number): Promise<boolean> {
  if (typeof fetch !== 'function' || typeof ctx.decodeAudioData !== 'function' || typeof ctx.createBufferSource !== 'function') {
    return false
  }
  let buffer = audioBufferCache.get(file)
  if (!buffer) {
    const res = await fetch(soundAssetUrl(file))
    if (!res.ok) return false
    const bytes = await res.arrayBuffer()
    buffer = await ctx.decodeAudioData(bytes.slice(0))
    audioBufferCache.set(file, buffer)
  }
  const source = ctx.createBufferSource()
  const gain = ctx.createGain()
  source.buffer = buffer
  gain.gain.setValueAtTime(Math.max(0, Math.min(1, volume)), ctx.currentTime)
  source.connect(gain)
  gain.connect(ctx.destination)
  source.start(ctx.currentTime)
  return true
}

export function resetSoundThrottle(): void {
  lastSoundAtByScene.done = 0
  lastSoundAtByScene.ask = 0
  lastSoundAtByScene.failed = 0
  lastSoundAtByScene.notice = 0
}

export function playNotificationSound(
  scene: SoundScene,
  opts?: { now?: number; force?: boolean; soundId?: string },
): void {
  const prefs = getNotificationPrefs()
  if (!opts?.force && !prefs.completionSound) return
  const soundId = normalizeSceneSound(scene, opts?.soundId ?? prefs.sounds[scene])
  if (soundId === 'mute') return
  const volume = prefs.masterVolume / 100
  if (volume <= 0) return

  const now = opts?.now ?? Date.now()
  if (!opts?.force && lastSoundAtByScene[scene] > 0 && now - lastSoundAtByScene[scene] < SOUND_THROTTLE_MS) {
    return
  }
  lastSoundAtByScene[scene] = now

  try {
    const ctx = getSharedAudioContext()
    if (!ctx) return
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {})
    }
    const option = SOUND_OPTIONS[scene].find((opt) => opt.id === soundId)
    if (!option?.file || soundId === 'synth' || typeof fetch !== 'function' || typeof ctx.decodeAudioData !== 'function') {
      playSynthTone(ctx, scene, volume)
      return
    }
    void playBufferFile(ctx, option.file, volume)
      .then((ok) => {
        if (!ok) playSynthTone(ctx, scene, volume)
      })
      .catch(() => {
        try {
          playSynthTone(ctx, scene, volume)
        } catch {
          /* Ignore audio playback errors. */
        }
      })
  } catch {
    /* Autoplay restrictions or headless environments may block Web Audio. */
  }
}

export function playCompletionSound(now = Date.now()): void {
  playNotificationSound('done', { now })
}

const open = new Map<string, Notification>()
const seen = new Set<string>()
function closeAll() {
  for (const n of open.values()) n.close()
  open.clear()
}
export function notifyDesktop(event: WorkspaceNotice) {
  const { type, session_key: key, request_id: tag } = event
  if (!tag) return
  const id = askKey(tag)
  if (type === 'approval_settled') {
    open.get(id)?.close()
    open.delete(id)
    return
  }
  const activeKey = activeSessionKey()
  if (seen.has(id) || (key && key === activeKey)) return
  if (type === 'approval_created' && useSettled.getState().has(id)) return
  const prefs = getNotificationPrefs()
  if (type === 'approval_created' && !prefs.notifyAsk) return
  if (type === 'turn_done' && (event.notify_user === false || !prefs.notifyDone)) return
  if (type === 'approval_created') {
    playNotificationSound('ask')
  } else if (type === 'turn_done') {
    playNotificationSound(event.status === 'failed' ? 'failed' : 'done')
  } else if (type === 'human_notify') {
    playNotificationSound('notice')
  }
  if (!enabled()) return
  const title =
    type === 'approval_created'
      ? tr('nav.awaitingApproval')
      : type === 'turn_done'
        ? tr('sessions.sessionCompleted')
        : tr('sessions.maxaNotifications')
  try {
    const notification = new Notification(title, { tag, body: event.message || event.title || '' })
    seen.add(id)
    if (seen.size > 512) seen.delete(seen.values().next().value!)
    open.set(id, notification)
    notification.onclose = () => {
      if (open.get(id) === notification) open.delete(id)
    }
    notification.onclick = () => {
      window.focus()
      if (type === 'approval_created' || !key) openApprovals(tag)
      else openChatTab(key)
      notification.close()
    }
  } catch {
    /* Mobile browsers may support only service-worker notifications. */
  }
}
export function useWorkspaceNotices() {
  useEffect(() => {
    installAudioUnlockListeners()
    const update = () => {
      const key = activeSessionKey()
      if (key) markSeen(key)
    }
    const logout = () => {
      closeAll()
      seen.clear()
      resetSoundThrottle()
      clearChatLayout()
      resetSummaries()
    }
    const stop = observeNotices(notifyDesktop)
    const stopLayout = useChatLayout.subscribe(update)
    const stopSummaries = useSummaries.subscribe(update)
    const isWorkspaceReadyForJump = (
      state: ReturnType<typeof useStore.getState>,
      kind: 'note' | 'tab',
    ) => {
      if (!state.workspaceRestored || state.workspaceTransitioning || isWorkspaceTransitionPending()) {
        return false
      }
      if (kind === 'note') {
        return !!state.vault && !state.workspaceLoginRequired && !state.workspaceSetupError
      }
      return true
    }
    const isMaxaJumpReady = (
      state: ReturnType<typeof useStore.getState>,
      payload: NonNullable<ReturnType<typeof peekPendingMaxaLinkJump>>['target']['payload'],
    ) => {
      if (!isWorkspaceReadyForJump(state, payload.kind === 'note' ? 'note' : 'tab')) return false
      const isWeb = window.zen?.getAppInfo?.().runtime === 'web'
      const needsExtensions =
        payload.kind === 'ext' ||
        payload.kind === 'git_commit' ||
        (payload.kind === 'file' && !!payload.reveal)
      if (isWeb && needsExtensions && !isMaxaExtensionHostLoaded()) {
        return false
      }
      if (payload.kind === 'file' || payload.kind === 'git_diff') {
        const sup = currentSupervisor()
        if (!sup.global && !sup.overview) return false
      }
      return true
    }
    const tryConsumeMaxaLinkJump = () => {
      const pending = peekPendingMaxaLinkJump()
      if (!pending) return
      if (!isMaxaJumpReady(useStore.getState(), pending.target.payload)) return
      const jumped = takePendingMaxaLinkJump()
      if (!jumped) return
      navigateMaxaLink(jumped.target, {
        source: 'pending',
        dedupKey: jumped.dedupKey,
        markReportRead: jumped.target.payload.kind === 'note' && !!jumped.dedupKey,
      })
    }
    const tryConsumeWorkspaceJump = () => {
      const pending = peekPendingWorkspaceJump()
      if (!pending) return
      if (!isWorkspaceReadyForJump(useStore.getState(), pending.kind)) return
      const jumped = consumePendingWorkspaceJump()
      if (jumped?.kind === 'note') markDailyReportReadIfNeeded(jumped.path, undefined, jumped.dedupKey)
    }
    let prevTabReady = isWorkspaceReadyForJump(useStore.getState(), 'tab')
    let prevNoteReady = isWorkspaceReadyForJump(useStore.getState(), 'note')
    const unsubscribe = useStore.subscribe((s, prev) => {
      const tabReady = isWorkspaceReadyForJump(s, 'tab')
      const noteReady = isWorkspaceReadyForJump(s, 'note')
      if ((tabReady && !prevTabReady) || (noteReady && !prevNoteReady)) {
        tryConsumeWorkspaceJump()
        tryConsumeMaxaLinkJump()
      }
      prevTabReady = tabReady
      prevNoteReady = noteReady
      if (
        s.activePaneId !== prev.activePaneId ||
        s.paneLayout !== prev.paneLayout ||
        s.projectDirectoryOpen !== prev.projectDirectoryOpen
      )
        update()
    })
    const stopExt = useExtensions.subscribe((s, prev) => {
      if (s.loaded && !prev.loaded) tryConsumeMaxaLinkJump()
    })
    const stopSup = subscribeSupervisor(() => tryConsumeMaxaLinkJump())
    consumePendingSessionJump()
    tryConsumeWorkspaceJump()
    tryConsumeMaxaLinkJump()
    update()
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    window.addEventListener('zn:workspace-logout', logout)
    return () => {
      unsubscribe()
      stopExt()
      stopSup()
      stop()
      stopLayout()
      stopSummaries()
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('zn:workspace-logout', logout)
    }
  }, [])
}
export function DesktopPreference() {
  useLiveLocale()

  const prefs = useNotificationPrefs()
  const [checked, set] = useState(enabled)
  const [error, report] = useState('')
  const supported =
    typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function'
  useEffect(() => {
    syncNotificationPrefsFromStorage()
    set(enabled())
  }, [])
  async function change(on: boolean) {
    try {
      report('')
      if (on && (await Notification.requestPermission()) !== 'granted') {
        report(tr('sessions.allowNotificationsInBrowserSiteSettings'))
        return
      }
      updateNotificationPref('desktopEnabled', on)
      set(on)
      if (!on) closeAll()
    } catch {
      report(tr('sessions.couldNotSaveNotificationSettings'))
    }
  }
  return (
    <div className="space-y-4 px-5 py-4">
      <div className="space-y-2">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={checked}
            disabled={!supported}
            onChange={(e) => void change(e.target.checked)}
          />
          {tr('sessions.enableDesktopNotifications')}
        </label>
        <p className="text-xs text-ink-500" role="status">
          {!supported
            ? tr('sessions.desktopNotificationsNotSupported')
            : error || tr('sessions.onlyNotifyAboutApprovalsMessagesAndCompletions')}
        </p>
        <div className="space-y-1.5 pl-6 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={prefs.notifyAsk}
              disabled={!supported || !checked}
              onChange={(e) => updateNotificationPref('notifyAsk', e.target.checked)}
            />
            等待拍板时通知
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={prefs.notifyDone}
              disabled={!supported || !checked}
              onChange={(e) => updateNotificationPref('notifyDone', e.target.checked)}
            />
            会话完成或失败时通知
          </label>
        </div>
      </div>

      <div className="space-y-2 border-t border-paper-300/70 pt-4">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={prefs.tabStatus}
            onChange={(e) => updateNotificationPref('tabStatus', e.target.checked)}
          />
          标签页状态显示
        </label>
        <p className="pl-6 text-xs text-ink-500">
          在浏览器标签图标右下角角标中显示当前项目的待拍板、运行中与完成/失败未读状态，与会话状态圆点一致。
        </p>
        <label className="flex items-center gap-2 pl-6">
          <input
            type="checkbox"
            checked={prefs.tabFlash}
            disabled={!prefs.tabStatus}
            onChange={(e) => updateNotificationPref('tabFlash', e.target.checked)}
          />
          后台完成时标签图标闪烁
        </label>
        <p className="pl-12 text-xs text-ink-500">
          标签页处于后台或失焦时，待拍板与完成/失败图标会在前 8 秒按 1 秒间隔闪烁提醒，切回聚焦后自动停止。
        </p>
      </div>

      <div className="space-y-3 border-t border-paper-300/70 pt-4">
        <div className="space-y-1">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={prefs.completionSound}
              onChange={(e) => {
                if (e.target.checked) unlockNotificationAudio()
                updateNotificationPref('completionSound', e.target.checked)
              }}
            />
            后台完成提示音
          </label>
          <p className="pl-6 text-xs text-ink-500">
            在后台或非当前会话完成、失败、等待审批或收到知会通知时播放提示音（音效来源：SFX Kit，CC0-1.0）。
          </p>
        </div>

        <div className="space-y-2.5 pl-6">
          <label className="flex items-center gap-3 text-sm">
            <span className="w-24 shrink-0 text-ink-700">总音量</span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              aria-label="提示音总音量"
              value={prefs.masterVolume}
              onChange={(e) => updateNotificationPref('masterVolume', Number(e.target.value))}
              className="min-w-0 flex-1 accent-accent"
            />
            <span className="w-10 shrink-0 text-right font-mono text-xs tabular-nums text-ink-500">
              {prefs.masterVolume}%
            </span>
          </label>

          <div className="space-y-2">
            {SOUND_SCENES.map((scene) => (
              <div key={scene.id} className="flex items-center gap-2 text-sm">
                <span className="w-24 shrink-0 text-ink-700">{scene.label}</span>
                <select
                  aria-label={`${scene.label} 提示音`}
                  value={prefs.sounds[scene.id]}
                  onChange={(e) => updateSceneSound(scene.id, e.target.value)}
                  className="min-w-0 flex-1 rounded-md border border-paper-300 bg-paper-50 px-2 py-1 text-xs text-ink-900 outline-none focus:border-accent"
                >
                  {SOUND_OPTIONS[scene.id].map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={prefs.sounds[scene.id] === 'mute' || prefs.masterVolume <= 0}
                  onClick={() => {
                    unlockNotificationAudio()
                    playNotificationSound(scene.id, { force: true })
                  }}
                  className="shrink-0 rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 text-xs text-ink-700 hover:bg-paper-200 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  试听
                </button>
              </div>
            ))}
          </div>

          <p className="text-xs text-ink-500">
            提示：浏览器限制未交互冷启动标签页的自动播放（Autoplay）。刷新或新开标签页后请至少点击页面一次（或点击「试听」）解锁声音，并建议同时开启上方桌面通知作为后台双保险。
          </p>
        </div>
      </div>
    </div>
  )
}
