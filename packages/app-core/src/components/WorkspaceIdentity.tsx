import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { SupervisorOverview } from '@zennotes/bridge-contract/supervisor'
import type { SessionSummary } from '@shared/web-chat'
import { recordProjectVisit } from '../lib/project-list-prefs'
import { listHostProjects, webWorkspace, type ProjectBrand } from '../lib/web-workspace'
import { useExtensions } from './ExtensionHost'
import { useSupervisor } from './supervisor/feed'
import { activeSessionKey, playCompletionSound, useNotificationPrefs } from './sessions/desktop'
import {
  collectScopedHostOccupancies,
  matchesApprovalScope,
  matchesSessionSummaryScope,
  resolveAllowedProjects,
  type WorkspaceActivityScope,
} from './sessions/scope'
import { askKey, useSettled, useSummaries } from './sessions/summary'

export type TabActivityStatus = 'idle' | 'waiting_ask' | 'running' | 'completed_unread' | 'failed'

export interface TabActivity {
  status: TabActivityStatus
  runningCount: number
  askCount: number
  unreadKeys: string[]
  failedKeys: string[]
}

const EXECUTING_MANDATE_STATUSES = new Set(['queued', 'running', 'repairing'])

export function computeTabActivity(
  overview?: Pick<SupervisorOverview, 'active_mandates' | 'fleet' | 'global_host' | 'needs_you'>,
  summaries?: Record<string, SessionSummary>,
  settled?: ReadonlySet<string>,
  scope?: WorkspaceActivityScope,
): TabActivity {
  const isGlobal = scope?.global ?? true
  const allowedProjects = resolveAllowedProjects(overview, scope)

  const settledSessions = new Set<string>()
  const runningKeys = new Set<string>()
  const askKeys = new Set<string>()
  const unreadKeys: string[] = []
  const failedKeys: string[] = []

  for (const [key, summary] of Object.entries(summaries ?? {})) {
    if (!key) continue
    if (!matchesSessionSummaryScope(key, summary.project_id, allowedProjects, isGlobal)) continue
    if (summary.execution_state === 'waiting_ask') {
      askKeys.add(key)
    } else if (summary.execution_state === 'running' || summary.execution_state === 'queued') {
      runningKeys.add(key)
    } else if (summary.execution_state) {
      settledSessions.add(key)
    }
    if (summary.execution_state === 'failed') failedKeys.push(key)
    if (summary.completed_unread) unreadKeys.push(key)
  }

  for (const card of overview?.needs_you ?? []) {
    if (card.status !== 'pending') continue
    if (!matchesApprovalScope(card.project_id, allowedProjects, isGlobal)) continue
    if (settled?.has(askKey(card.request_id))) continue
    const sessionKey = typeof card.prompt?.session_key === 'string' ? card.prompt.session_key : undefined
    askKeys.add(sessionKey || `ask:${card.request_id}`)
  }

  for (const occ of collectScopedHostOccupancies(overview, allowedProjects, isGlobal)) {
    if (
      occ.session_key &&
      (occ.execution_state === 'running' || occ.execution_state === 'queued') &&
      !settledSessions.has(occ.session_key)
    ) {
      runningKeys.add(occ.session_key)
    }
  }

  for (const mandate of overview?.active_mandates ?? []) {
    if (!EXECUTING_MANDATE_STATUSES.has(mandate.status)) continue
    if (!allowedProjects.has(mandate.project_id)) continue
    const key = mandate.value?.thread_key || `mandate:${mandate.id}`
    if (!settledSessions.has(key)) runningKeys.add(key)
  }

  let status: TabActivityStatus = 'idle'
  if (askKeys.size > 0) status = 'waiting_ask'
  else if (runningKeys.size > 0) status = 'running'
  else if (failedKeys.length > 0) status = 'failed'
  else if (unreadKeys.length > 0) status = 'completed_unread'

  return {
    status,
    runningCount: runningKeys.size,
    askCount: askKeys.size,
    unreadKeys,
    failedKeys,
  }
}

export const TAB_TITLE_SYMBOLS: Record<Exclude<TabActivityStatus, 'idle'>, string> = {
  waiting_ask: '◉ ',
  running: '● ',
  completed_unread: '✓ ',
  failed: '✕ ',
}

export function isMobileBrowser(userAgent?: string): boolean {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true
  if (
    userAgent === undefined &&
    typeof navigator !== 'undefined' &&
    navigator.maxTouchPoints > 1 &&
    /Macintosh/i.test(ua)
  ) {
    return true
  }
  return false
}

// Desktop browsers keep the clean title and render status via the dynamic Canvas favicon.
// Mobile browsers (e.g. Android Edge/Chrome) do not reliably update data-URI favicons, so
// fall back to a concise static symbol prefix in document.title.
export function formatTabTitle(
  baseTitle: string,
  status: TabActivityStatus,
  _runningCount: number,
  options?: { mobile?: boolean },
): string {
  if (status === 'idle') return baseTitle
  const mobile = options?.mobile ?? isMobileBrowser()
  return mobile ? `${TAB_TITLE_SYMBOLS[status]}${baseTitle}` : baseTitle
}

// Color tokens aligned with packages/app-core/src/components/sessions/sessions.css.
export const BADGE_COLORS: Record<Exclude<TabActivityStatus, 'idle'>, string> = {
  waiting_ask: '#ec7515',
  running: '#3889ec',
  completed_unread: '#16a268',
  failed: '#dc4444',
}

function renderFaviconWithBadge(
  baseImage: HTMLImageElement | null,
  status: Exclude<TabActivityStatus, 'idle'>,
  runningCount: number,
  pulseDim = false,
): string | null {
  try {
    const size = 64
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.clearRect(0, 0, size, size)
    if (baseImage && baseImage.naturalWidth > 0 && baseImage.naturalHeight > 0) {
      ctx.drawImage(baseImage, 0, 0, size, size)
    } else {
      ctx.fillStyle = '#1f2937'
      ctx.beginPath()
      ctx.arc(size / 2, size / 2, 26, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#f9fafb'
      ctx.font = 'bold 30px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('M', size / 2, size / 2 + 2)
    }
    const color = BADGE_COLORS[status]
    const showCount = status === 'running' && runningCount > 1
    const radius = status === 'running' ? (showCount ? 18 : 15) : 18
    const cx = size - radius - 2
    const cy = size - radius - 2

    if (pulseDim && status !== 'running') {
      // Alternate frame for background alert flash: omit the badge to pulse clearly.
      return canvas.toDataURL('image/png')
    }

    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(cx, cy, radius + 3.5, 0, Math.PI * 2)
    ctx.fill()

    if (typeof ctx.save === 'function' && typeof ctx.restore === 'function') {
      ctx.save()
      if (pulseDim && status === 'running') {
        ctx.globalAlpha = 0.35
      }
    }

    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.fill()

    if (status === 'running') {
      if (showCount) {
        ctx.fillStyle = '#ffffff'
        ctx.font = 'bold 20px system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(runningCount > 9 ? '9+' : String(runningCount), cx, cy + 1)
      }
    } else if (status === 'completed_unread') {
      if (typeof ctx.moveTo === 'function' && typeof ctx.lineTo === 'function' && typeof ctx.stroke === 'function') {
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 4.5
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.beginPath()
        ctx.moveTo(cx - 8, cy + 0.5)
        ctx.lineTo(cx - 2.5, cy + 6.5)
        ctx.lineTo(cx + 8.5, cy - 6)
        ctx.stroke()
      }
    } else if (status === 'failed') {
      if (typeof ctx.moveTo === 'function' && typeof ctx.lineTo === 'function' && typeof ctx.stroke === 'function') {
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 4.5
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(cx - 6.5, cy - 6.5)
        ctx.lineTo(cx + 6.5, cy + 6.5)
        ctx.moveTo(cx + 6.5, cy - 6.5)
        ctx.lineTo(cx - 6.5, cy + 6.5)
        ctx.stroke()
      }
    } else if (status === 'waiting_ask') {
      ctx.fillStyle = '#ffffff'
      ctx.font = 'bold 24px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('?', cx, cy + 1.5)
    }

    if (typeof ctx.restore === 'function') {
      ctx.restore()
    }
    return canvas.toDataURL('image/png')
  } catch {
    return null
  }
}

function isTabForeground() {
  return !document.hidden && document.hasFocus()
}

export function WorkspaceIdentity({
  title = 'Maxa',
  icon,
  projectIds,
}: {
  title?: string
  icon?: string | null
  projectIds?: readonly string[]
}) {
  const loggedOut = useRef(false)
  const fallback = useRef('')
  const baseIconHref = useRef('')
  const baseIconImage = useRef<HTMLImageElement | null>(null)
  const [iconReadyVersion, setIconReadyVersion] = useState(0)

  const { overview, global } = useSupervisor()
  const summaries = useSummaries()
  const settled = useSettled()
  const tabStatusEnabled = useNotificationPrefs((s) => s.tabStatus)
  const tabFlashEnabled = useNotificationPrefs((s) => s.tabFlash)

  const effectiveGlobal = projectIds ? false : global
  const rawActivity = computeTabActivity(overview, summaries, settled, {
    global: effectiveGlobal,
    projectIds,
  })

  // Track acknowledged failed/unread keys for the tab title/favicon so focusing
  // back into the tab clears the tab alarm without mutating session-row state.
  const ackedFailedRef = useRef<Set<string>>(new Set())
  const ackedUnreadRef = useRef<Set<string>>(new Set())
  const prevFailedRef = useRef<Set<string>>(new Set())
  const prevUnreadRef = useRef<Set<string>>(new Set())
  const prevStatusRef = useRef<TabActivityStatus>('idle')
  const [ackVersion, setAckVersion] = useState(0)
  const [flashActive, setFlashActive] = useState(false)
  const [flashOn, setFlashOn] = useState(true)
  const [runPulseOn, setRunPulseOn] = useState(true)
  const flashTimerRef = useRef<ReturnType<typeof setInterval>>()
  const flashStopRef = useRef<ReturnType<typeof setTimeout>>()

  const stopFlash = () => {
    if (flashTimerRef.current) clearInterval(flashTimerRef.current)
    if (flashStopRef.current) clearTimeout(flashStopRef.current)
    flashTimerRef.current = undefined
    flashStopRef.current = undefined
    setFlashActive(false)
    setFlashOn(true)
  }

  const startFlash = () => {
    if (!tabFlashEnabled || !tabStatusEnabled) return
    stopFlash()
    setFlashActive(true)
    setFlashOn(true)
    flashTimerRef.current = setInterval(() => {
      setFlashOn((prev) => !prev)
    }, 1000)
    flashStopRef.current = setTimeout(() => {
      stopFlash()
    }, 8000)
  }

  // Prune cleared keys and auto-acknowledge completions on the currently viewed session.
  useEffect(() => {
    const failedNow = new Set(rawActivity.failedKeys)
    const unreadNow = new Set(rawActivity.unreadKeys)
    for (const k of ackedFailedRef.current) if (!failedNow.has(k)) ackedFailedRef.current.delete(k)
    for (const k of ackedUnreadRef.current) if (!unreadNow.has(k)) ackedUnreadRef.current.delete(k)

    const activeKey = activeSessionKey()
    let newlyFailed = false
    let newlyUnread = false
    for (const k of failedNow) {
      if (!prevFailedRef.current.has(k)) {
        if (k === activeKey) ackedFailedRef.current.add(k)
        else newlyFailed = true
      }
    }
    for (const k of unreadNow) {
      if (!prevUnreadRef.current.has(k)) {
        if (k === activeKey) ackedUnreadRef.current.add(k)
        else newlyUnread = true
      }
    }
    const newlyAsk =
      rawActivity.status === 'waiting_ask' && prevStatusRef.current !== 'waiting_ask'
    prevFailedRef.current = failedNow
    prevUnreadRef.current = unreadNow
    prevStatusRef.current = rawActivity.status

    if (newlyFailed || newlyUnread) {
      playCompletionSound()
      if (!isTabForeground()) startFlash()
      setAckVersion((v) => v + 1)
    } else if (newlyAsk && !isTabForeground()) {
      startFlash()
    }
  }, [
    rawActivity.status,
    rawActivity.failedKeys.join('|'),
    rawActivity.unreadKeys.join('|'),
    tabStatusEnabled,
    tabFlashEnabled,
  ])

  const currentActiveKey = activeSessionKey()
  const effectiveFailed = rawActivity.failedKeys.filter(
    (k) => !ackedFailedRef.current.has(k) && k !== currentActiveKey,
  )
  const effectiveUnread = rawActivity.unreadKeys.filter(
    (k) => !ackedUnreadRef.current.has(k) && k !== currentActiveKey,
  )
  const effectiveStatus: TabActivityStatus = !tabStatusEnabled
    ? 'idle'
    : rawActivity.askCount > 0
      ? 'waiting_ask'
      : rawActivity.runningCount > 0
        ? 'running'
        : effectiveFailed.length > 0
          ? 'failed'
          : effectiveUnread.length > 0
            ? 'completed_unread'
            : 'idle'

  void ackVersion

  // Only logout and leaving the workspace restore the shell identity. A new
  // overview or a title change must not reset an already loaded project icon.
  useLayoutEffect(() => {
    const link = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]')
    fallback.current = link?.href ?? ''
    baseIconHref.current = fallback.current
    const onFocusOrVisible = () => {
      if (!isTabForeground()) return
      stopFlash()
      let changed = false
      for (const k of prevFailedRef.current) {
        if (!ackedFailedRef.current.has(k)) {
          ackedFailedRef.current.add(k)
          changed = true
        }
      }
      for (const k of prevUnreadRef.current) {
        if (!ackedUnreadRef.current.has(k)) {
          ackedUnreadRef.current.add(k)
          changed = true
        }
      }
      if (changed) setAckVersion((v) => v + 1)
    }
    const reset = () => {
      stopFlash()
      document.title = 'Maxa'
      if (link && fallback.current) link.href = fallback.current
    }
    const logout = () => {
      loggedOut.current = true
      reset()
    }
    window.addEventListener('focus', onFocusOrVisible)
    document.addEventListener('visibilitychange', onFocusOrVisible)
    window.addEventListener('zn:workspace-logout', logout)
    return () => {
      window.removeEventListener('focus', onFocusOrVisible)
      document.removeEventListener('visibilitychange', onFocusOrVisible)
      window.removeEventListener('zn:workspace-logout', logout)
      reset()
    }
  }, [])

  useLayoutEffect(() => {
    if (effectiveStatus === 'idle' || effectiveStatus === 'running') {
      if (flashActive) stopFlash()
    }
  }, [effectiveStatus, flashActive])

  useEffect(() => {
    if (effectiveStatus !== 'running' || !tabStatusEnabled) {
      setRunPulseOn(true)
      return
    }
    setRunPulseOn(true)
    const timer = setInterval(() => {
      setRunPulseOn((prev) => !prev)
    }, 850)
    return () => clearInterval(timer)
  }, [effectiveStatus, tabStatusEnabled])

  useLayoutEffect(() => {
    if (loggedOut.current) return
    document.title = formatTabTitle(title, effectiveStatus, rawActivity.runningCount)
  }, [title, effectiveStatus, rawActivity.runningCount])

  useLayoutEffect(() => {
    const link = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (loggedOut.current || !link) return
    if (!icon) {
      baseIconHref.current = fallback.current
      baseIconImage.current = null
      setIconReadyVersion((v) => v + 1)
      if (effectiveStatus === 'idle' && fallback.current) link.href = fallback.current
      return
    }
    const url = new URL(icon, document.baseURI)
    if (url.origin !== location.origin || !url.pathname.endsWith('/brand/icon')) return
    let current = true
    const image = new Image()
    image.onload = () => {
      if (!current || loggedOut.current) return
      baseIconHref.current = url.href
      baseIconImage.current = image
      setIconReadyVersion((v) => v + 1)
      if (effectiveStatus === 'idle') link.href = url.href
    }
    image.src = url.href
    return () => { current = false }
  }, [icon])

  useLayoutEffect(() => {
    const link = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (loggedOut.current || !link) return
    if (effectiveStatus === 'idle') {
      if (baseIconHref.current) link.href = baseIconHref.current
      return
    }
    const pulseDim =
      effectiveStatus === 'running' ? !runPulseOn : flashActive && !flashOn
    const badgeUrl = renderFaviconWithBadge(
      baseIconImage.current,
      effectiveStatus,
      rawActivity.runningCount,
      pulseDim,
    )
    if (badgeUrl) link.href = badgeUrl
    else if (baseIconHref.current) link.href = baseIconHref.current
  }, [effectiveStatus, rawActivity.runningCount, iconReadyVersion, runPulseOn, flashActive, flashOn])

  return null
}

export function useHostProject(enabled: boolean) {
  const [project, setProject] = useState<ProjectBrand>()
  useEffect(() => {
    if (!enabled) return
    let current = true
    void listHostProjects().then(directory => {
      if (!current) return
      setProject(directory.projects.find(p => p.project_id === webWorkspace.projectId))
      if (directory.registry_error) useExtensions.setState({ notice: directory.registry_error })
    }).catch(error => {
      if (current) useExtensions.setState({ notice: String(error) })
    })
    return () => { current = false }
  }, [enabled])
  return project
}

// The supervisor's registry ID can differ from the host directory ID. Match
// the same project slug as the scoped feed, never the active chat or worktree.
export function ProjectIdentity({ name, project }: { name: string; project?: ProjectBrand }) {
  const { overview, base } = useSupervisor()
  const slug = webWorkspace.workspaceBase.split('/').pop()
  const fleet = overview?.fleet.find(p => p.project_id === webWorkspace.projectId)
    ?? overview?.fleet.find(p => p.zennotes_slug === slug)
  useEffect(() => {
    if (webWorkspace.scope === 'project' && webWorkspace.projectId) {
      recordProjectVisit(webWorkspace.projectId)
    }
    if (fleet?.project_id) {
      recordProjectVisit(fleet.project_id)
    }
  }, [fleet?.project_id])
  const title = fleet?.alias?.trim() || project?.alias?.trim() || fleet?.name || project?.name || name
  const icon = fleet?.icon_path ? base + fleet.icon_path : project?.icon_url
  const projectIds = [fleet?.project_id, webWorkspace.projectId].filter((id): id is string => !!id)
  return <WorkspaceIdentity title={title} icon={icon} projectIds={projectIds} />
}
