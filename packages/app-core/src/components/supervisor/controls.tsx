import { getLocale, t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { RoleIcon } from '../sessions/SessionIndicator'
import { useRoleCatalog, type RoleCatalogEntry } from '../sessions/summary'
import { IconSelect, type IconSelectOption } from './IconSelect'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type {
  SupervisorOverview,
  SupervisorProject,
  CreateThread,
  ChatMessage,
  SupervisorDecision,
} from '@zennotes/bridge-contract/supervisor'

import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { findExistingTabLeaf } from '../../lib/workspace-tabs'
import { useStore } from '../../store'
import { VaultBadge } from '../VaultBadge'
import { api, enc, post, query, rememberSentMessage, useRead, type RunAction } from './feed'

export interface Plane {
  base: string
  data: SupervisorOverview
  project?: SupervisorProject
  route?: 'radar' | 'sources'
  id: string
  filter: string
  go: (
    route: 'approvals' | 'home' | 'radar' | 'sources' | 'channels' | 'memory',
    id?: string,
  ) => void
  switchTo: (
    project?: SupervisorProject,
    route?: 'approvals' | 'home' | 'radar' | 'sources' | 'channels' | 'memory',
    id?: string,
    minutes?: string,
  ) => void
  run: RunAction
  busy: boolean
  error: string
  revision: number
}
export const PlaneContext = createContext<Plane | null>(null)
export function usePlane() {
  const plane = useContext(PlaneContext)
  if (!plane) throw Error(tr('supervisor.supervisorContextMissing'))
  return plane
}
export function useResource<T>(path: string, params: Record<string, string | undefined | null> = {}) {
  const { base, data } = usePlane()
  return useRead<T>(path ? query(base + path, params) : '', data)
}
export function useItems<T>(path: string, params?: Record<string, string | undefined | null>) {
  const result = useResource<{ items: T[] }>(path, params)
  return { ...result, items: result.data?.items ?? [] }
}
export function matches(filter: string, ...values: unknown[]) {
  return (
    !filter || values.some((v) => typeof v === 'string' && v.toLowerCase().includes(filter.toLowerCase()))
  )
}
export function text(value: unknown) {
  return typeof value === 'string' ? value : ''
}
// Only format presentation strings. Keep identifiers intact in request parameters and keys.
export function display(value: string) {
  return value.replaceAll('__global__', tr('supervisor.globalControl')).replace(/\b[a-f\d]{32}\b/gi, tr('supervisor.untitledProject'))
}
export function meta(...parts: (string | number | undefined | null | false)[]) {
  return parts
    .filter((s) => typeof s === 'number' || (s && s.trim()))
    .map((s) => display(String(s).trim()))
    .join(' · ')
}
export function projectLabel(p: Pick<SupervisorProject, 'alias' | 'name' | 'zennotes_slug'>) {
  return display(p.alias?.trim() || p.name || p.zennotes_slug || tr('supervisor.untitledProject'))
}
export function projectName(data: SupervisorOverview, id?: string | null) {
  if (!id || id === '__global__') return tr('supervisor.globalControl')
  const p = data.fleet.find((p) => p.project_id === id)
  return p ? projectLabel(p) : display(id)
}
export function projectSearchTerms(data: SupervisorOverview, id?: string | null) {
  const p = data.fleet.find((p) => p.project_id === id)
  return p ? [id, p.name, p.alias, p.zennotes_slug] : [id, projectName(data, id)]
}
export function ProjectBadge({ project, size = 20 }: { project: SupervisorProject; size?: number }) {
  const { base } = usePlane()
  return (
    <VaultBadge
      name={projectLabel(project)}
      seedName={project.name}
      iconUrl={project.icon_path ? base + project.icon_path : undefined}
      size={size}
    />
  )
}
export const statuses: Record<string, string> = {
  get queued() { return tr('sessions.queued') },
  get running() { return tr('supervisor.running') },
  get repairing() { return tr('supervisor.repairing') },
  get waiting_human() { return tr('nav.awaitingApproval') },
  get waiting_later() { return tr('supervisor.retryPending') },
  get failed() { return tr('sessions.failed') },
  get completed() { return tr('supervisor.completed') },
  get cancelled() { return tr('sessions.cancelled') },
  get blocked() { return tr('supervisor.blocked') },
  get deferred() { return tr('supervisor.deferred') },
  get success() { return tr('supervisor.success') },
  get skipped() { return tr('supervisor.skipped') },
  get closed_triage() { return tr('supervisor.closed') },
}
export function statusLabel(value: string) {
  return Object.hasOwn(statuses, value) ? statuses[value] : value
}
const outcomes: Record<string, string> = {
  get closed_triage() { return tr('supervisor.filingClosed') },
  get wake_executor() { return tr('supervisor.wakeExecutor') },
  get create_risk_gate() { return tr('supervisor.submitRiskApproval') },
  get allow() { return tr('supervisor.allowExecution') },
  get quarantine_takeover() { return tr('supervisor.isolateAndHandOver') },
  get inbox() { return tr('supervisor.sendToInbox') },
  get project() { return tr('supervisor.assignProject') },
}
export function decisionLabel(d: SupervisorDecision) {
  const v = d.verdict ?? {}
  const outcome = text(v.action) || text(v.outcome) || text(v.route) || text(v.decision)
  const fallback = typeof v.is_relevant === 'boolean' ? (v.is_relevant ? tr('supervisor.relevant') : tr('supervisor.irrelevant')) : text(v.reason)
  return display(
    d.verdict_summary?.trim() ||
      text(v.verdict_summary) ||
      text(v.summary) ||
      (Object.hasOwn(outcomes, outcome) ? outcomes[outcome] : (outcome || fallback).replaceAll('_', ' ')) ||
      tr('supervisor.noDecisionSummary'),
  )
}
export function filterDecisions(data: SupervisorOverview, filter: string) {
  return data.decision_audit.filter((d) =>
    matches(filter, decisionLabel(d), d.suite_id, d.target_ref, d.verdict?.action, d.id),
  )
}
export function when(value?: string | number | null) {
  return value != null ? new Date(value).toLocaleString('zh-CN') : '—'
}
export function relativeTime(value: string | number) {
  const target = new Date(value)
  const targetMs = target.getTime()
  const now = new Date()
  const seconds = (now.getTime() - targetMs) / 1000
  if (!Number.isFinite(seconds)) return '—'
  if (seconds < 60) return tr('supervisor.justNow')
  if (seconds < 3600) return tr('supervisor.0MinAgo', {0: Math.floor(seconds / 60)})
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate()
  if (sameDay || seconds < 3600 * 6) return tr('supervisor.0HrAgo', {0: Math.max(1, Math.floor(seconds / 3600))})
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (
    target.getFullYear() === yesterday.getFullYear() &&
    target.getMonth() === yesterday.getMonth() &&
    target.getDate() === yesterday.getDate()
  ) {
    return getLocale() === 'en-US' ? 'Yesterday' : '昨天'
  }
  if (seconds < 86400) return tr('supervisor.0HrAgo', {0: Math.floor(seconds / 3600)})
  return tr('supervisor.0DaysAgo', {0: Math.max(1, Math.floor(seconds / 86400))})
}
export function Empty({
  error,
  loading,
  empty = true,
  hint = tr('supervisor.noMatches'),
}: {
  error?: string
  loading?: boolean
  empty?: boolean
  hint?: string
}) {
  useLiveLocale()

  return error ? (
    <p role="alert">{error}</p>
  ) : empty ? (
    <p className="sv-empty">{loading ? tr('supervisor.loading') : hint}</p>
  ) : null
}
export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  useLiveLocale()

  const ref = useRef<HTMLDialogElement>(null)
  const { error, busy } = usePlane()
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="sv-modal"
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!busy) close()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
        }
      }}
    >
      <div className="sv-row">
        <h2 className="sv-grow">{title}</h2>
        <button aria-label={tr('sessions.close')} disabled={busy} onClick={close}>
          ×
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {children}
    </dialog>
  )
}
export function Choices({
  labels,
  value,
  onChange,
}: {
  labels: Record<string, string>
  value: string
  onChange: (key: string) => void
}) {
  return (
    <div className="sv-row sv-choices">
      {Object.entries(labels).map(([key, label]) => (
        <button key={key} type="button" aria-pressed={key === value} onClick={() => onChange(key)}>
          {label}
        </button>
      ))}
    </div>
  )
}
export function ProjectSelect({
  value,
  onChange,
  global = true,
  label = tr('supervisor.targetProject'),
  emptyLabel,
}: {
  emptyLabel?: string
  value: string
  onChange: (key: string) => void
  global?: boolean
  label?: string
}) {
  useLiveLocale()

  const { data } = usePlane()
  const selectValue = global && value === '__global__' ? '' : value
  return (
    <label>
      {label}
      <select aria-label={label} value={selectValue} onChange={(e) => onChange(e.target.value)}>
        <option value="">{emptyLabel ?? (global ? tr('sessions.opcCoordinator') : tr('supervisor.chooseProject'))}</option>
        {data.fleet.map((p) => (
          <option disabled={!p.enabled || !p.available} key={p.project_id} value={p.project_id}>
            {projectLabel(p)}
          </option>
        ))}
      </select>
    </label>
  )
}
// Supported role tags from runtime defaults, drafts and approved routing examples. Server revalidates every submission.
const roles = [
  '@orchestrator',
  '@explorer',
  '@researcher',
  '@reviewer',
  '@backend-engineer',
  '@frontend-engineer',
  '@architect',
  '@harness-engineer',
  '@godot-engineer',
  '@game-qa-auditor',
  '@secretary',
  '@growth-marketer',
  '@knowledge-steward',
  '@game-publisher',
]
export function RoleSelect({
  value,
  onChange,
  label = tr('supervisor.role'),
  auto = true,
  exclude,
}: {
  exclude?: ReadonlySet<string>
  auto?: boolean
  value: string
  onChange: (role: string) => void
  label?: string
}) {
  useLiveLocale()

  const { data } = usePlane()
  const liveCatalog = useRoleCatalog()
  const catalogById = new Map<string, RoleCatalogEntry>()
  for (const entry of data.roles_catalog ?? []) {
    const id = entry.role_id?.trim().replace(/^@/, '')
    if (id) catalogById.set(id, entry)
  }
  for (const entry of liveCatalog ?? []) {
    const id = entry.role_id?.trim().replace(/^@/, '')
    if (!id) continue
    const prev = catalogById.get(id)
    catalogById.set(id, {
      ...prev,
      ...entry,
      display_name: entry.display_name?.trim() || prev?.display_name,
      icon: entry.icon || prev?.icon,
      tags: entry.tags ?? prev?.tags,
    })
  }
  const sourceCatalog = data.roles_catalog?.length ? data.roles_catalog : liveCatalog
  const experts = sourceCatalog?.length
    ? sourceCatalog
        .map((r) => '@' + r.role_id.replace(/^@/, ''))
        .filter((role) => !['@group-manager', '@review-chair'].includes(role))
    : roles
  const defaultEntry = catalogById.get('default')
  const options: IconSelectOption[] = [
    {
      value: '@default',
      label: defaultEntry?.display_name?.trim() || tr('supervisor.defaultProjectDefault'),
      icon: <RoleIcon role="@default" icon={defaultEntry?.icon} size={16} />,
    },
  ]
  if (auto || value === 'auto') {
    options.push({
      value: 'auto',
      label: tr('supervisor.automaticModelSelects'),
      icon: <RoleIcon icon="sparkles" size={16} />,
    })
  }
  for (const role of [...new Set([...experts, value])]) {
    const id = role.replace(/^@/, '')
    if (!role || role === '@default' || role === 'auto' || exclude?.has(id)) continue
    const entry = catalogById.get(id)
    options.push({
      value: role,
      label: entry?.display_name?.trim() || role,
      icon: <RoleIcon role={role} icon={entry?.icon} size={16} />,
    })
  }
  return <IconSelect label={label} value={value} options={options} onChange={onChange} required />
}
export function TreeSelect({
  project,
  value,
  onChange,
  all = false,
}: {
  project: SupervisorProject
  value: string
  onChange: (path: string) => void
  all?: boolean
}) {
  useLiveLocale()

  return (
    <label>
      {tr('supervisor.targetWorktree')}
      <select
        aria-label={tr('supervisor.targetWorktree')}
        required={!all}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {all && <option value="">{tr('supervisor.allWorktrees')}</option>}
        {!all && !project.checkouts.some((c) => c.path === value) && (
          <option value={value} disabled>
            {tr('supervisor.unauthorizedWorktree')}
          </option>
        )}
        {project.checkouts.map((c) => (
          <option key={c.path} value={c.path} disabled={!all && !c.available}>
            {meta(c.label, c.branch || c.path)}
          </option>
        ))}
      </select>
    </label>
  )
}
export function preferredTree(p: SupervisorProject) {
  return (
    p.checkouts.find((c) => c.available && c.is_primary) ??
    p.checkouts.find((c) => c.available) ??
    p.checkouts[0]
  )
}
export function useWideScreen() {
  const [wide, setWide] = useState(() => window.innerWidth >= 1024)
  useEffect(() => {
    const update = () => setWide(window.innerWidth >= 1024)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return wide
}
export function openHost(path: string = SCHEDULE_TAB_PATH) {
  const state = useStore.getState()
  const existing = findExistingTabLeaf(state.paneLayout, path, state.activePaneId)
  void state.openNoteInPane(existing?.id ?? state.activePaneId, path)
}
export function newThread(
  base: string,
  project_id: string | undefined,
  checkout: string | undefined,
  default_role: string,
  title?: string,
  options?: Pick<CreateThread, 'initial_message' | 'session_kind'>,
) {
  return api(base).createThread({
    scope: project_id ? 'project' : 'global',
    project_id,
    checkout,
    default_role,
    title: title?.trim() || undefined,
    ...options,
  })
}
export async function sendMessage(
  base: string,
  key: string,
  body: { text: string; project_id?: string; checkout?: string; role_id?: string; pipeline_slug?: string },
) {
  const result = await post<{ message: ChatMessage; mandate_id: string; status: string }>(
    `${base}/chat/threads/${enc(key)}/messages`,
    body,
  )
  rememberSentMessage(result.message?.id)
  return result
}
