import type { ApprovalCard, EventFeedTarget, NotificationItem, SupervisorOverview, SupervisorProject } from '@zennotes/bridge-contract/supervisor'
const PIPELINE_WORKBENCH_TAB_PATH = 'ext:pipeline-admin/workbench'
import { globalExtensionTabPath, replaceExtensionHash } from '../../lib/extension-path'
import { navigateWorkspace, webWorkspace } from '../../lib/web-workspace'
import { useExtensions, openExtensionView } from '../ExtensionHost'
import { minutesNote } from '../Meetings'
import {
  focus,
  openApprovals,
  openChatSessionAt,
  stashPendingSessionJump,
  stashPendingWorkspaceJump,
} from '../sessions/navigation'
import { isGlobalApprovalProjectId } from '../sessions/scope'
import { markDailyReportReadIfNeeded } from './feed'
import { openHost, text } from './controls'

export function resolveWorkspaceDestination(
  projectId: string | null | undefined,
  data?: SupervisorOverview,
  currentProject?: SupervisorProject,
): { isGlobal: boolean; sameWorkspace: boolean; crossWorkspaceDestination: string; targetProject?: SupervisorProject } {
  const isGlobal = isGlobalApprovalProjectId(projectId)
  const targetProject = !isGlobal ? data?.fleet.find((p) => p.project_id === projectId) : undefined
  const sameWorkspace =
    webWorkspace.mode === 'legacy'
      ? true
      : webWorkspace.scope === 'global'
        ? isGlobal
        : !isGlobal &&
          !!projectId &&
          (projectId === webWorkspace.projectId || projectId === currentProject?.project_id)
  const crossWorkspaceDestination = sameWorkspace
    ? ''
    : isGlobal
      ? webWorkspace.globalURL
      : targetProject?.zennotes_slug
        ? `${webWorkspace.deploymentBase}/p/${encodeURIComponent(targetProject.zennotes_slug)}/`
        : ''
  return { isGlobal, sameWorkspace, crossWorkspaceDestination, targetProject }
}

export function extractPipelineSlug(prompt: ApprovalCard['prompt']): string {
  const direct = text(prompt.slug) || text(prompt.pipeline_slug)
  if (direct && /^[a-z0-9-]+$/.test(direct)) return direct
  const ref = text(prompt.pipeline_ref)
  if (ref) {
    const slug = ref.split('#', 1)[0]?.trim() ?? ''
    if (slug && /^[a-z0-9-]+$/.test(slug)) return slug
  }
  return ''
}

export function resolveApprovalSessionKey(card: ApprovalCard, data?: SupervisorOverview): string {
  const mandate = card.mandate_id
    ? (data?.active_mandates.find((m) => m.id === card.mandate_id)?.value as Record<string, unknown> | undefined)
    : undefined
  return (
    text(card.prompt.session_key) ||
    text(card.prompt.thread_key) ||
    text(mandate?.thread_key) ||
    text(mandate?.session_key)
  )
}

export function openSessionInWorkspace(args: {
  sessionKey: string
  projectId?: string | null
  messageId?: string
  requestId?: string
  data?: SupervisorOverview
  currentProject?: SupervisorProject
  onBeforeNavigate?: () => void
}): boolean {
  if (!args.sessionKey) return false
  const { sameWorkspace, crossWorkspaceDestination } = resolveWorkspaceDestination(
    args.projectId,
    args.data,
    args.currentProject,
  )
  if (sameWorkspace) {
    args.onBeforeNavigate?.()
    openChatSessionAt(args.sessionKey, {
      messageId: args.messageId,
      requestId: args.requestId,
    })
    return true
  }
  if (!crossWorkspaceDestination) return false
  stashPendingSessionJump(crossWorkspaceDestination, {
    sessionKey: args.sessionKey,
    messageId: args.messageId,
    requestId: args.requestId,
  })
  args.onBeforeNavigate?.()
  void navigateWorkspace(crossWorkspaceDestination)
  return true
}

export function openExtensionTarget(
  extName: string,
  viewId: string,
  query?: Record<string, string>,
  onBeforeNavigate?: () => void,
): boolean {
  const { extensions, globalExtensions } = useExtensions.getState()
  const hasLocal = extensions.some((e) => e.name === extName && !e.error && e.views?.some((v) => v.id === viewId))
  const hasGlobal = globalExtensions.some((e) => e.name === extName && !e.error && e.views?.some((v) => v.id === viewId))
  if (!hasLocal && !hasGlobal) return false
  const isGlobalTarget = !hasLocal && hasGlobal && webWorkspace.scope === 'project'
  const baseTab = isGlobalTarget ? globalExtensionTabPath(extName, viewId) : `ext:${extName}/${viewId}`
  const qs = query ? new URLSearchParams(query).toString() : ''
  const fullTab = qs ? `${baseTab}?${qs}` : baseTab
  onBeforeNavigate?.()
  openExtensionView(fullTab)
  replaceExtensionHash(`#ext/${isGlobalTarget ? 'global:' : ''}${extName}/${viewId}${qs ? `?${qs}` : ''}`)
  return true
}

export function openDailyReportNote(
  notePath: string,
  opts?: {
    dedupKey?: string
    hostBase?: string
    onBeforeNavigate?: () => void
  },
): void {
  const normalized = notePath.trim().replace(/^\/+/, '').replace(/^\.maxa\//, '')
  if (!normalized || normalized.includes('..')) return
  opts?.onBeforeNavigate?.()
  if (webWorkspace.mode === 'legacy' || webWorkspace.scope === 'global') {
    markDailyReportReadIfNeeded(normalized, opts?.hostBase, opts?.dedupKey)
    openHost(normalized)
    return
  }
  stashPendingWorkspaceJump(webWorkspace.globalURL, {
    kind: 'note',
    path: normalized,
    dedupKey: opts?.dedupKey,
  })
  void navigateWorkspace(webWorkspace.globalURL)
}

export function openNoticeTarget(
  target: EventFeedTarget,
  opts: {
    projectId?: string | null
    dedupKey?: string
    data?: SupervisorOverview
    currentProject?: SupervisorProject
    hostBase?: string
    onBeforeNavigate?: () => void
  } = {},
): void {
  const { kind, ref, query } = target
  if (kind === 'report') {
    if (ref) {
      openDailyReportNote(ref, {
        dedupKey: opts.dedupKey,
        hostBase: opts.hostBase,
        onBeforeNavigate: opts.onBeforeNavigate,
      })
      return
    }
    opts.onBeforeNavigate?.()
    openApprovals('', webWorkspace.scope === 'global')
    return
  }
  if (kind === 'minutes') {
    const owner =
      opts.projectId && !isGlobalApprovalProjectId(opts.projectId)
        ? opts.data?.fleet.find((p) => p.project_id === opts.projectId)
        : undefined
    const note = ref ? minutesNote(ref, owner) : undefined
    const isGlobalNote = !owner
    const local = isGlobalNote ? webWorkspace.scope === 'global' || webWorkspace.mode === 'legacy' : owner.project_id === opts.currentProject?.project_id || owner.project_id === webWorkspace.projectId
    if (note && local) {
      opts.onBeforeNavigate?.()
      openHost(note)
      return
    }
    if (note && !local) {
      const { crossWorkspaceDestination } = resolveWorkspaceDestination(
        opts.projectId,
        opts.data,
        opts.currentProject,
      )
      if (crossWorkspaceDestination) {
        stashPendingWorkspaceJump(crossWorkspaceDestination, { kind: 'note', path: note })
        opts.onBeforeNavigate?.()
        void navigateWorkspace(crossWorkspaceDestination)
        return
      }
    }
    if (ref && !ref.endsWith('.md')) {
      if (
        openSessionInWorkspace({
          sessionKey: ref,
          projectId: opts.projectId,
          data: opts.data,
          currentProject: opts.currentProject,
          onBeforeNavigate: opts.onBeforeNavigate,
        })
      ) {
        return
      }
    }
    opts.onBeforeNavigate?.()
    openApprovals('', webWorkspace.scope === 'global')
    return
  }
  if (kind === 'pipeline') {
    const slug = query?.slug && /^[a-z0-9-]+$/.test(query.slug) ? query.slug : ''
    const targetPath = slug ? `${PIPELINE_WORKBENCH_TAB_PATH}?slug=${slug}` : PIPELINE_WORKBENCH_TAB_PATH
    if (opts.projectId) {
      const { sameWorkspace, crossWorkspaceDestination } = resolveWorkspaceDestination(
        opts.projectId,
        opts.data,
        opts.currentProject,
      )
      if (!sameWorkspace) {
        if (crossWorkspaceDestination) {
          stashPendingWorkspaceJump(crossWorkspaceDestination, {
            kind: 'tab',
            path: targetPath,
          })
          opts.onBeforeNavigate?.()
          void navigateWorkspace(crossWorkspaceDestination)
          return
        }
        opts.onBeforeNavigate?.()
        openApprovals('', webWorkspace.scope === 'global')
        return
      }
    }
    if (openExtensionTarget('pipeline-admin', 'workbench', slug ? { slug } : query, opts.onBeforeNavigate)) return
    opts.onBeforeNavigate?.()
    openApprovals('', webWorkspace.scope === 'global')
    return
  }
  if (kind === 'cron') {
    if (openExtensionTarget('supervisor-admin', 'cron', query, opts.onBeforeNavigate)) return
    opts.onBeforeNavigate?.()
    openApprovals('', webWorkspace.scope === 'global')
    return
  }
  if (kind === 'session' && ref) {
    if (
      openSessionInWorkspace({
        sessionKey: ref,
        projectId: opts.projectId,
        data: opts.data,
        currentProject: opts.currentProject,
        onBeforeNavigate: opts.onBeforeNavigate,
      })
    ) {
      return
    }
  }
  opts.onBeforeNavigate?.()
  openApprovals('', webWorkspace.scope === 'global')
}

export function notificationToTarget(item: NotificationItem): EventFeedTarget {
  const sref = item.source_ref ?? {}
  const tkind = text(sref.target_kind)
  if (tkind === 'report' || item.kind === 'daily_report') {
    return { kind: 'report', ref: text(sref.note_path) }
  }
  if (tkind === 'minutes' || item.kind === 'minutes') {
    return { kind: 'minutes', ref: text(sref.note_path) || text(sref.session_key) }
  }
  if (tkind === 'cron_run' || item.kind === 'run_failed') {
    const query: Record<string, string> = {}
    const jobId = text(sref.cron_job_id) || text(sref.job_id)
    if (jobId) {
      query.job = jobId
      query.job_id = jobId
    }
    if (text(sref.run_id)) query.run = text(sref.run_id)
    return {
      kind: 'cron',
      ref: jobId || text(sref.run_id),
      ...(Object.keys(query).length ? { query } : {}),
    }
  }
  return { kind: 'session', ref: text(sref.session_key) }
}
