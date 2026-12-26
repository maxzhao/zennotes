import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import type { WorkspaceNotice } from '@zennotes/bridge-contract/web-chat'
import { currentChat, useChatLayout, clearChatLayout } from './layout'
import { useStore } from '../../store'
import { consumePendingSessionJump, openApprovals, openChatTab } from './navigation'
import { askKey, markSeen, useSummaries, observeNotices, resetSummaries, useSettled } from './summary'

const preference = 'zen:desktop-notifications'
export const TAB_STATUS_PREF = 'zen:tab-status-enabled'
export const TAB_FLASH_PREF = 'zen:tab-flash-enabled'
export const NOTIFY_ASK_PREF = 'zen:desktop-notify-ask'
export const NOTIFY_DONE_PREF = 'zen:desktop-notify-done'
export const COMPLETION_SOUND_PREF = 'zen:completion-sound-enabled'

export interface NotificationPrefs {
  desktopEnabled: boolean
  notifyAsk: boolean
  notifyDone: boolean
  tabStatus: boolean
  tabFlash: boolean
  completionSound: boolean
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

export function getNotificationPrefs(): NotificationPrefs {
  return {
    desktopEnabled: readBoolPref(preference, false),
    notifyAsk: readBoolPref(NOTIFY_ASK_PREF, true),
    notifyDone: readBoolPref(NOTIFY_DONE_PREF, true),
    tabStatus: readBoolPref(TAB_STATUS_PREF, true),
    tabFlash: readBoolPref(TAB_FLASH_PREF, true),
    completionSound: readBoolPref(COMPLETION_SOUND_PREF, false),
  }
}

export const useNotificationPrefs = create<NotificationPrefs>(() => getNotificationPrefs())

export function updateNotificationPref<K extends keyof NotificationPrefs>(
  field: K,
  value: NotificationPrefs[K],
): void {
  const keyMap: Record<keyof NotificationPrefs, string> = {
    desktopEnabled: preference,
    notifyAsk: NOTIFY_ASK_PREF,
    notifyDone: NOTIFY_DONE_PREF,
    tabStatus: TAB_STATUS_PREF,
    tabFlash: TAB_FLASH_PREF,
    completionSound: COMPLETION_SOUND_PREF,
  }
  writeBoolPref(keyMap[field], value)
  useNotificationPrefs.setState({ [field]: value } as Partial<NotificationPrefs>)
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
    prev.completionSound !== next.completionSound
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

let lastSoundAt = 0
export function playCompletionSound(now = Date.now()): void {
  if (!getNotificationPrefs().completionSound) return
  if (now - lastSoundAt < 800) return
  lastSoundAt = now
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(587.33, ctx.currentTime)
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.09)
    gain.gain.setValueAtTime(0.0001, ctx.currentTime)
    gain.gain.linearRampToValueAtTime(0.06, ctx.currentTime + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.28)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(ctx.currentTime)
    osc.stop(ctx.currentTime + 0.3)
    osc.onended = () => {
      void ctx.close?.().catch(() => {})
    }
  } catch {
    /* Autoplay restrictions or headless environments may block Web Audio. */
  }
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
  if (type === 'turn_done' && !prefs.notifyDone) return
  if (type === 'approval_created' || type === 'turn_done') {
    playCompletionSound()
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
    const update = () => {
      const key = activeSessionKey()
      if (key) markSeen(key)
    }
    const logout = () => {
      closeAll()
      seen.clear()
      lastSoundAt = 0
      clearChatLayout()
      resetSummaries()
    }
    const stop = observeNotices(notifyDesktop)
    const stopLayout = useChatLayout.subscribe(update)
    const stopSummaries = useSummaries.subscribe(update)
    const unsubscribe = useStore.subscribe((s, prev) => {
      if (
        s.activePaneId !== prev.activePaneId ||
        s.paneLayout !== prev.paneLayout ||
        s.projectDirectoryOpen !== prev.projectDirectoryOpen
      )
        update()
    })
    consumePendingSessionJump()
    update()
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    window.addEventListener('zn:workspace-logout', logout)
    return () => {
      unsubscribe()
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

      <div className="space-y-1 border-t border-paper-300/70 pt-4">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={prefs.completionSound}
            onChange={(e) => updateNotificationPref('completionSound', e.target.checked)}
          />
          后台完成提示音
        </label>
        <p className="pl-6 text-xs text-ink-500">
          在后台或非当前会话完成、失败或等待拍板时播放柔和短提示音（Web Audio API）。
        </p>
      </div>
    </div>
  )
}
