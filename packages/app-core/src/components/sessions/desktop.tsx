import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useEffect, useState } from 'react'
import type { WorkspaceNotice } from '@zennotes/bridge-contract/web-chat'
import { currentChat, useChatLayout, clearChatLayout } from './layout'
import { useStore } from '../../store'
import { openApprovals, openChatTab } from './navigation'
import { askKey, markSeen, useSummaries, observeNotices, resetSummaries, useSettled } from './summary'

const preference = 'zen:desktop-notifications'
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
  if (!enabled() || seen.has(id) || (key && key === activeSessionKey())) return
  if (type === 'approval_created' && useSettled.getState().has(id)) return
  const title = type === 'approval_created' ? tr('nav.awaitingApproval') : type === 'turn_done' ? tr('sessions.sessionCompleted') : tr('sessions.maxaNotifications')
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

  const [checked, set] = useState(enabled)
  const [error, report] = useState('')
  const supported =
    typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function'
  async function change(on: boolean) {
    try {
      report('')
      if (on && (await Notification.requestPermission()) !== 'granted') {
        report(tr('sessions.allowNotificationsInBrowserSiteSettings'))
        return
      }
      localStorage.setItem(preference, on ? 'on' : 'off')
      set(on)
      if (!on) closeAll()
    } catch {
      report(tr('sessions.couldNotSaveNotificationSettings'))
    }
  }
  return (
    <div className="px-5 py-4">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={checked}
          disabled={!supported}
          onChange={(e) => void change(e.target.checked)}
        />
        {tr('sessions.enableDesktopNotifications')}
      </label>
      <p className="mt-1 text-xs text-ink-500" role="status">
        {!supported
          ? tr('sessions.desktopNotificationsNotSupported')
          : error || tr('sessions.onlyNotifyAboutApprovalsMessagesAndCompletions')}
      </p>
    </div>
  )
}
