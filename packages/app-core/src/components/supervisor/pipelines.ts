import { t as tr } from '@shared/i18n'
import { useEffect, useState } from 'react'
import type { PipelineDetailDTO, PipelineListResponse, PipelinePatchRequest } from '@zennotes/bridge-contract/pipelines'
import type { SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import { webWorkspace } from '../../lib/web-workspace'
import { request } from './feed'

export function pipelineBase(project: SupervisorProject): string | undefined {
  if (webWorkspace.mode !== 'multi-project') return webWorkspace.apiBase
  const slug = project.zennotes_slug ?? (project.project_id === webWorkspace.projectId ? webWorkspace.workspaceBase.split('/').pop() : undefined)
  if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return
  return `${webWorkspace.deploymentBase}/p/${slug}/api`
}

export interface PipelineState {
  drift: string
  items: { slug: string; title: string; phase: string; status: string; comments?: number; blocked: boolean }[]
}

async function readPipelines(api: string, signal: AbortSignal): Promise<PipelineState> {
  const list = await request<PipelineListResponse>(`${api}/maxa/pipelines`, { signal })
  const active = list.items.filter(item => !['completed', 'cancelled', 'archived', 'done'].includes(item.status))
  const items = await Promise.all(active.map(async item => {
    const comments = await request<{ resolvedAt: number | null }[]>(`${api}/comments/read?path=${encodeURIComponent(item.path)}`, { signal })
      .then(rows => rows.filter(row => row.resolvedAt == null).length).catch(() => undefined)
    return {
      slug: item.slug, title: item.title, status: item.status, phase: item.current_phase_id, comments,
      blocked: !!item.appetite?.circuit_breaker_tripped || !!item.branch_states?.diverged_or_stale ||
        !!item.task_summary?.blocked_by_meeting_count || ['blocked', 'waiting_human', 'external_wait'].includes(item.status)
    }
  }))
  return { drift: list.drift_state, items }
}

// Never fan out pipeline requests from the activity badge or on every SSE invalidation.
export function usePipelines(projects: SupervisorProject[], revision: number) {
  const [data, setData] = useState<Record<string, PipelineState | null>>({})
  const routes = JSON.stringify(projects.filter(p => p.enabled && p.available && pipelineBase(p)).map(p => [p.project_id, pipelineBase(p)]))
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const queue: [string, string][] = JSON.parse(routes)
    async function worker() {
      // Let StrictMode discard its first effect before starting any network requests.
      await Promise.resolve()
      while (queue.length && !signal.aborted) {
        const [id, api] = queue.shift()!
        const result = await readPipelines(api, signal).catch(() => null)
        if (!signal.aborted) setData(prev => ({ ...prev, [id]: result }))
      }
    }
    void Promise.all([worker(), worker(), worker()])
    return () => controller.abort()
  }, [routes, revision])
  return data
}

export async function appendNote(api: string, slug: string, note: string) {
  if (!slug || slug === '.' || slug === '..') throw new Error(tr('supervisor.invalidPipelineID'))
  const url = `${api}/maxa/pipelines/${encodeURIComponent(slug)}`
  const detail = await request<PipelineDetailDTO>(url)
  if (detail.slug !== slug || !detail.version || typeof detail.human_notes_markdown !== 'string') throw new Error(tr('supervisor.invalidPipelineVersion'))
  const patch: PipelinePatchRequest = {
    action: 'update_human_notes', baseVersion: detail.version,
    human_notes_markdown: [detail.human_notes_markdown, note].filter(Boolean).join('\n\n')
  }
  // Never retry a conflicting write. The editor keeps the draft for explicit resubmission.
  await request<PipelineDetailDTO>(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
}
