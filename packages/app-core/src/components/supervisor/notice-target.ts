import type { ApprovalCard, EventFeedTarget, NotificationItem, SupervisorOverview, SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import {
  isMaxaLinkScheme,
  parseMaxaLink,
  type MaxaWorkspaceScope,
} from '@shared/maxa-links'
import { navigateMaxaLink } from '../../lib/navigate-maxa-link'
import { webWorkspace } from '../../lib/web-workspace'
import { minutesNote } from '../Meetings'
import { openApprovals } from '../sessions/navigation'
import { isGlobalApprovalProjectId } from '../sessions/scope'
import { text } from './controls'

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

function workspaceScopeForProject(
  projectId: string | null | undefined,
  data?: SupervisorOverview,
  currentProject?: SupervisorProject,
): { scope: MaxaWorkspaceScope | null; sameWorkspace: boolean } {
  if (!projectId) return { scope: { kind: 'current' }, sameWorkspace: true }
  const { isGlobal, sameWorkspace, targetProject } = resolveWorkspaceDestination(
    projectId,
    data,
    currentProject,
  )
  if (sameWorkspace) return { scope: { kind: 'current' }, sameWorkspace: true }
  if (isGlobal) return { scope: { kind: 'global' }, sameWorkspace: false }
  if (targetProject?.zennotes_slug) {
    return { scope: { kind: 'project', slug: targetProject.zennotes_slug }, sameWorkspace: false }
  }
  return { scope: null, sameWorkspace: false }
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
  const { scope } = workspaceScopeForProject(args.projectId, args.data, args.currentProject)
  if (!scope) return false
  const res = navigateMaxaLink(
    {
      workspace: scope,
      payload: {
        kind: 'chat',
        sessionKey: args.sessionKey,
        ...(args.messageId ? { msg: args.messageId } : {}),
        ...(args.requestId ? { req: args.requestId } : {}),
      },
    },
    {
      source: 'notice',
      projectId: args.projectId,
      data: args.data,
      currentProject: args.currentProject,
      onBeforeNavigate: args.onBeforeNavigate,
    },
  )
  return res.ok
}

export function openExtensionTarget(
  extName: string,
  viewId: string,
  query?: Record<string, string>,
  onBeforeNavigate?: () => void,
): boolean {
  const qs = query ? new URLSearchParams(query).toString() : ''
  const res = navigateMaxaLink(
    {
      workspace: { kind: 'current' },
      payload: {
        kind: 'ext',
        global: false,
        name: extName,
        view: viewId,
        search: qs ? `?${qs}` : '',
      },
    },
    { source: 'notice', onBeforeNavigate },
  )
  return res.ok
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
  void navigateMaxaLink(
    {
      workspace: { kind: 'global' },
      payload: { kind: 'note', path: normalized },
    },
    {
      source: 'notice',
      dedupKey: opts?.dedupKey,
      markReportRead: true,
      hostBase: opts?.hostBase,
      onBeforeNavigate: opts?.onBeforeNavigate,
    },
  )
}

function buildQuerySearch(query?: Record<string, string>, extra?: Record<string, string>): string {
  const params = new URLSearchParams()
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (typeof v === 'string' && v.trim()) params.set(k, v.trim())
    }
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (typeof v === 'string' && v.trim()) params.set(k, v.trim())
    }
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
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
  const navOpts = {
    source: 'notice' as const,
    dedupKey: opts.dedupKey,
    hostBase: opts.hostBase,
    projectId: opts.projectId,
    data: opts.data,
    currentProject: opts.currentProject,
    onBeforeNavigate: opts.onBeforeNavigate,
  }
  const fallbackApprovals = () => {
    opts.onBeforeNavigate?.()
    openApprovals('', webWorkspace.scope === 'global')
  }

  if (kind === 'maxa' || (ref && isMaxaLinkScheme(ref))) {
    const parsed = parseMaxaLink(ref)
    if (parsed) {
      const ws =
        parsed.workspace.kind === 'current' && opts.projectId
          ? workspaceScopeForProject(opts.projectId, opts.data, opts.currentProject).scope
          : parsed.workspace
      if (ws) {
        const res = navigateMaxaLink({ workspace: ws, payload: parsed.payload }, navOpts)
        if (res.ok) return
      }
    }
    fallbackApprovals()
    return
  }

  if (kind === 'report') {
    if (ref) {
      openDailyReportNote(ref, {
        dedupKey: opts.dedupKey,
        hostBase: opts.hostBase,
        onBeforeNavigate: opts.onBeforeNavigate,
      })
      return
    }
    fallbackApprovals()
    return
  }

  if (kind === 'minutes') {
    const owner =
      opts.projectId && !isGlobalApprovalProjectId(opts.projectId)
        ? opts.data?.fleet.find((p) => p.project_id === opts.projectId)
        : undefined
    const note = ref ? minutesNote(ref, owner) : undefined
    if (note) {
      const scope: MaxaWorkspaceScope | null = owner
        ? workspaceScopeForProject(owner.project_id, opts.data, opts.currentProject).scope
        : { kind: 'global' }
      if (scope) {
        navigateMaxaLink({ workspace: scope, payload: { kind: 'note', path: note } }, navOpts)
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
    fallbackApprovals()
    return
  }

  if (kind === 'pipeline') {
    const slug = query?.slug && /^[a-z0-9-]+$/.test(query.slug) ? query.slug : ''
    const params = new URLSearchParams()
    if (slug) params.set('slug', slug)
    const phase = query?.phase?.trim()
    const tab = query?.tab?.trim()
    if (phase) params.set('phase', phase)
    if (tab) params.set('tab', tab)
    // Preserve any additional query keys when slug was not explicitly passed.
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (k !== 'slug' && k !== 'phase' && k !== 'tab' && v.trim()) params.set(k, v.trim())
      }
    }
    const qs = params.toString()
    const { scope } = workspaceScopeForProject(opts.projectId, opts.data, opts.currentProject)
    if (!scope) {
      fallbackApprovals()
      return
    }
    const res = navigateMaxaLink(
      {
        workspace: scope,
        payload: {
          kind: 'ext',
          global: false,
          name: 'pipeline-admin',
          view: 'workbench',
          search: qs ? `?${qs}` : '',
        },
      },
      navOpts,
    )
    if (res.ok) return
    fallbackApprovals()
    return
  }

  if (kind === 'cron') {
    const { scope } = workspaceScopeForProject(opts.projectId, opts.data, opts.currentProject)
    if (!scope) {
      fallbackApprovals()
      return
    }
    const res = navigateMaxaLink(
      {
        workspace: scope,
        payload: {
          kind: 'ext',
          global: false,
          name: 'supervisor-admin',
          view: 'cron',
          search: buildQuerySearch(query),
        },
      },
      navOpts,
    )
    if (res.ok) return
    fallbackApprovals()
    return
  }

  if (kind === 'session' && ref) {
    if (
      openSessionInWorkspace({
        sessionKey: ref,
        projectId: opts.projectId,
        messageId: query?.msg,
        requestId: query?.req,
        data: opts.data,
        currentProject: opts.currentProject,
        onBeforeNavigate: opts.onBeforeNavigate,
      })
    ) {
      return
    }
  }
  fallbackApprovals()
}

export function notificationToTarget(item: NotificationItem): EventFeedTarget {
  const sref = item.source_ref ?? {}
  const rawUrl = text(sref.url)
  if (rawUrl && isMaxaLinkScheme(rawUrl) && parseMaxaLink(rawUrl)) {
    return { kind: 'maxa', ref: rawUrl }
  }
  const tkind = text(sref.target_kind)
  if (tkind === 'report' || item.kind === 'daily_report') {
    return { kind: 'report', ref: text(sref.note_path) }
  }
  if (tkind === 'minutes' || item.kind === 'minutes') {
    return { kind: 'minutes', ref: text(sref.note_path) || text(sref.session_key) }
  }
  if (tkind === 'pipeline') {
    const query: Record<string, string> = {}
    const slug = text(sref.slug) || text(sref.pipeline_slug)
    if (slug) query.slug = slug
    const phase = text(sref.phase)
    if (phase) query.phase = phase
    const tab = text(sref.tab)
    if (tab) query.tab = tab
    return {
      kind: 'pipeline',
      ref: slug || text(sref.pipeline_ref),
      ...(Object.keys(query).length ? { query } : {}),
    }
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
  const msgId = text(sref.message_id)
  return {
    kind: 'session',
    ref: text(sref.session_key),
    ...(msgId ? { query: { msg: msgId } } : {}),
  }
}
