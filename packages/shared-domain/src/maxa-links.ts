import { validateVaultRelativePath } from './vault-relocation'
import {
  isForbiddenGitPath,
  isForbiddenProjectPath,
  type ProjectDiffScope,
  type ProjectGitPlane,
} from './workbench'

export type MaxaWorkspaceScope =
  | { kind: 'current' }
  | { kind: 'global' }
  | { kind: 'project'; slug: string }

export type MaxaApprovalsTab = 'approvals' | 'unread' | 'all_notifications'
export type MaxaChatPane = 'side' | 'tab'

export type MaxaLinkPayload =
  | { kind: 'workspace' }
  | { kind: 'note'; path: string; anchor?: string }
  | { kind: 'file'; path: string; startLine?: number; endLine?: number; reveal?: boolean }
  | { kind: 'git_commit'; sha: string; plane?: ProjectGitPlane }
  | { kind: 'git_diff'; path: string; scope: ProjectDiffScope; ref?: string; plane: ProjectGitPlane }
  | { kind: 'chat'; sessionKey: string; msg?: string; req?: string; pane?: MaxaChatPane; draft?: string }
  | { kind: 'approvals'; tab?: MaxaApprovalsTab; id?: string }
  | { kind: 'schedule'; date?: string; booking?: string; create?: boolean; project?: string }
  | { kind: 'ext'; global: boolean; name: string; view: string; search: string }

export interface MaxaLinkTarget {
  workspace: MaxaWorkspaceScope
  payload: MaxaLinkPayload
}

const MAX_URI_LENGTH = 8192
const MAX_QUERY_LENGTH = 2048
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/
const WORKSPACE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const EXT_SEGMENT_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const PIPELINE_SLUG_RE = /^[a-z0-9-]+$/
const COMMIT_SHA_RE = /^[0-9a-f]{4,64}$/i
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const BOOKING_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i
const LINE_SPEC_RE = /^L?(\d+)(?:-L?(\d+))?$/i
const APPROVALS_TABS = new Set<MaxaApprovalsTab>(['approvals', 'unread', 'all_notifications'])
const VAULT_SENSITIVE_LINK_DIRS = new Set(['.git', 'history', 'tmp', 'upload', 'trash'])
const INTERNAL_HASH_ROUTE_RE =
  /^#(?:ext\/|chat\/|file\/|git\/(?:commit|diff)\/|approvals(?:[?#]|$)|schedule(?:[?#]|$))/

export function isMaxaLinkScheme(raw: string | null | undefined): boolean {
  if (!raw) return false
  return /^maxa:/i.test(raw.trim())
}

export function isInternalHashRoute(raw: string | null | undefined): boolean {
  if (!raw) return false
  return INTERNAL_HASH_ROUTE_RE.test(raw.trim())
}

function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE_RE.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const probe = new Date(Date.UTC(year, month - 1, day))
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  )
}

function decodeSegment(segment: string): string | null {
  try {
    const decoded = decodeURIComponent(segment)
    if (!decoded || decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\')) {
      return null
    }
    if (CONTROL_CHAR_RE.test(decoded)) return null
    return decoded
  } catch {
    return null
  }
}

function decodePathSegments(segments: string[]): string | null {
  if (!segments.length) return null
  const decoded: string[] = []
  for (const seg of segments) {
    const value = decodeSegment(seg)
    if (value === null) return null
    decoded.push(value)
  }
  return decoded.join('/')
}

function encodePathSegments(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
}

function canonicalExtView(name: string, view: string): { name: string; view: string } {
  if (name === 'zenbundle' && view === 'packages') return { name, view: 'apps' }
  return { name, view }
}

/** Reject Vault sensitive directories, .git/**, traversal, and malformed paths. */
export function isForbiddenVaultLinkPath(path: string): boolean {
  if (!path || CONTROL_CHAR_RE.test(path)) return true
  try {
    validateVaultRelativePath(path)
  } catch {
    return true
  }
  const normalized = path.startsWith('.maxa/') ? path.slice('.maxa/'.length) : path
  if (!normalized) return true
  const first = normalized.split('/')[0]
  return VAULT_SENSITIVE_LINK_DIRS.has(first)
}

/**
 * Validate zenbundle app directories across both `.maxa/` Vault paths and
 * code-repo paths. Vault sensitive dirs apply only inside `.maxa/`; repo paths
 * still reject traversal, control characters, and `.git` segments.
 */
export function isForbiddenAppDirPath(path: string): boolean {
  if (!path || CONTROL_CHAR_RE.test(path)) return true
  try {
    validateVaultRelativePath(path)
  } catch {
    return true
  }
  const parts = path.split('/')
  if (parts.includes('.git')) return true
  if (path === '.maxa') return true
  if (path.startsWith('.maxa/')) {
    const sub = path.slice('.maxa/'.length)
    if (!sub) return true
    return VAULT_SENSITIVE_LINK_DIRS.has(sub.split('/')[0])
  }
  return false
}

export function parseLineRangeFragment(fragment: string): { startLine?: number; endLine?: number } {
  const m = fragment.match(/^L(\d+)(?:-L?(\d+))?$/i)
  if (!m) return {}
  const start = Number.parseInt(m[1], 10)
  const end = m[2] ? Number.parseInt(m[2], 10) : start
  if (!Number.isSafeInteger(start) || start < 1) return {}
  const safeEnd = Number.isSafeInteger(end) && end >= start ? end : start
  return { startLine: start, endLine: safeEnd }
}

function parseLineSpec(raw: string): { startLine: number; endLine: number } | null {
  const m = LINE_SPEC_RE.exec(raw.trim())
  if (!m) return null
  const start = Number.parseInt(m[1], 10)
  const end = m[2] ? Number.parseInt(m[2], 10) : start
  if (!Number.isSafeInteger(start) || start < 1) return null
  if (!Number.isSafeInteger(end) || end < start) return null
  return { startLine: start, endLine: end }
}

function formatLineRangeSuffix(startLine?: number, endLine?: number): string {
  if (!startLine || startLine < 1) return ''
  return endLine && endLine > startLine ? `L${startLine}-L${endLine}` : `L${startLine}`
}

function formatLineQueryValue(startLine?: number, endLine?: number): string {
  if (!startLine || startLine < 1) return ''
  return endLine && endLine > startLine ? `${startLine}-${endLine}` : `${startLine}`
}

function checkAllowedParams(
  params: URLSearchParams,
  allowed: ReadonlySet<string>,
): boolean {
  for (const key of params.keys()) {
    if (!allowed.has(key) || params.getAll(key).length > 1) return false
  }
  return true
}

function safeDecodeRaw(value: string): string | null {
  try {
    const decoded = decodeURIComponent(value)
    return CONTROL_CHAR_RE.test(decoded) ? null : decoded
  } catch {
    return null
  }
}

function buildSearch(params: URLSearchParams): string {
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

function parseExtQuery(rawQuery: string): URLSearchParams | null {
  if (!rawQuery) return new URLSearchParams()
  if (rawQuery.length > MAX_QUERY_LENGTH || CONTROL_CHAR_RE.test(rawQuery)) return null
  const params = new URLSearchParams(rawQuery)
  for (const [k, v] of params.entries()) {
    if (CONTROL_CHAR_RE.test(k) || CONTROL_CHAR_RE.test(v)) return null
  }
  return params
}

function validateExtParams(name: string, view: string, params: URLSearchParams): boolean {
  if (name === 'zenbundle' && view === 'apps') {
    const appDir = params.get('app') ?? params.get('pkg')
    if (appDir !== null && isForbiddenAppDirPath(appDir.replace(/\/+$/, ''))) return false
  }
  if (name === 'pipeline-admin' && view === 'workbench') {
    const slug = params.get('slug')
    if (slug !== null && !PIPELINE_SLUG_RE.test(slug)) return false
  }
  return true
}

const FILE_QUERY_KEYS = new Set(['line', 'reveal'])
const GIT_COMMIT_QUERY_KEYS = new Set(['plane'])
const GIT_DIFF_QUERY_KEYS = new Set(['scope', 'ref', 'plane'])
const CHAT_QUERY_KEYS = new Set(['msg', 'req', 'pane', 'draft'])
const APPROVALS_QUERY_KEYS = new Set(['tab', 'id'])
const SCHEDULE_QUERY_KEYS = new Set(['date', 'booking', 'create', 'project'])
const PIPELINE_QUERY_KEYS = new Set(['phase', 'tab'])
const TASK_QUERY_KEYS = new Set(['view', 'tag'])
const CRON_QUERY_KEYS = new Set(['run'])

function parseRouteSegments(
  workspace: MaxaWorkspaceScope,
  segments: string[],
  rawQuery: string,
  rawFragment: string,
): MaxaLinkTarget | null {
  if (segments.length === 0) {
    if (workspace.kind === 'current' || rawQuery || rawFragment) return null
    return { workspace, payload: { kind: 'workspace' } }
  }

  const kind = segments[0]

  if (kind === 'note') {
    if (segments.length < 2 || rawQuery) return null
    const path = decodePathSegments(segments.slice(1))
    if (!path || isForbiddenVaultLinkPath(path)) return null
    const anchor = rawFragment ? safeDecodeRaw(rawFragment)?.trim() || undefined : undefined
    if (rawFragment && anchor === undefined) return null
    return { workspace, payload: { kind: 'note', path, ...(anchor ? { anchor } : {}) } }
  }

  if (kind === 'file') {
    if (segments.length < 2) return null
    const path = decodePathSegments(segments.slice(1))
    if (!path || isForbiddenProjectPath(path)) return null
    const params = parseExtQuery(rawQuery)
    if (!params || !checkAllowedParams(params, FILE_QUERY_KEYS)) return null
    let startLine: number | undefined
    let endLine: number | undefined
    const rawLine = params.get('line')
    if (rawLine !== null) {
      const parsed = parseLineSpec(rawLine)
      if (!parsed) return null
      startLine = parsed.startLine
      endLine = parsed.endLine
    }
    if (rawFragment) {
      const parsedFrag = parseLineSpec(rawFragment)
      if (!parsedFrag) return null
      startLine = parsedFrag.startLine
      endLine = parsedFrag.endLine
    }
    const rawReveal = params.get('reveal')
    if (rawReveal !== null && rawReveal !== '1' && rawReveal !== '0' && rawReveal !== 'true' && rawReveal !== 'false') {
      return null
    }
    const reveal = rawReveal === '1' || rawReveal === 'true'
    return {
      workspace,
      payload: {
        kind: 'file',
        path,
        ...(startLine !== undefined ? { startLine, endLine: endLine ?? startLine } : {}),
        ...(reveal ? { reveal: true } : {}),
      },
    }
  }

  if (kind === 'git') {
    if (segments[1] === 'commit') {
      if (segments.length !== 3 || rawFragment) return null
      const sha = decodeSegment(segments[2])
      if (!sha || !COMMIT_SHA_RE.test(sha)) return null
      const params = parseExtQuery(rawQuery)
      if (!params || !checkAllowedParams(params, GIT_COMMIT_QUERY_KEYS)) return null
      const rawPlane = params.get('plane')
      if (rawPlane !== null && rawPlane !== 'code' && rawPlane !== 'vault') return null
      return {
        workspace,
        payload: {
          kind: 'git_commit',
          sha,
          ...(rawPlane === 'vault' ? { plane: 'vault' as const } : {}),
        },
      }
    }
    if (segments[1] === 'diff') {
      if (segments.length < 3 || rawFragment) return null
      const path = decodePathSegments(segments.slice(2))
      if (!path) return null
      const params = parseExtQuery(rawQuery)
      if (!params || !checkAllowedParams(params, GIT_DIFF_QUERY_KEYS)) return null
      const rawPlane = params.get('plane')
      const plane: ProjectGitPlane =
        rawPlane === null ? 'code' : rawPlane === 'code' || rawPlane === 'vault' ? rawPlane : ('' as ProjectGitPlane)
      if (!plane || isForbiddenGitPath(plane, path)) return null
      const rawScope = params.get('scope')
      const scope: ProjectDiffScope =
        rawScope === null
          ? 'unstaged'
          : rawScope === 'unstaged' || rawScope === 'staged' || rawScope === 'commit'
            ? rawScope
            : ('' as ProjectDiffScope)
      if (!scope) return null
      const ref = params.get('ref')?.trim() || undefined
      if (scope === 'commit') {
        if (!ref || !COMMIT_SHA_RE.test(ref)) return null
      } else if (params.has('ref')) {
        return null
      }
      return {
        workspace,
        payload: {
          kind: 'git_diff',
          path,
          scope,
          plane,
          ...(ref ? { ref } : {}),
        },
      }
    }
    return null
  }

  if (kind === 'chat') {
    if (segments.length !== 2 || rawFragment) return null
    const sessionKey = decodeSegment(segments[1])
    if (!sessionKey) return null
    const params = parseExtQuery(rawQuery)
    if (!params || !checkAllowedParams(params, CHAT_QUERY_KEYS)) return null
    const msg = params.get('msg')?.trim() || undefined
    const req = params.get('req')?.trim() || undefined
    const rawPane = params.get('pane')
    if (rawPane !== null && rawPane !== 'side' && rawPane !== 'tab') return null
    const pane: MaxaChatPane | undefined = rawPane ?? undefined
    const draft = params.get('draft') ?? undefined
    return {
      workspace,
      payload: {
        kind: 'chat',
        sessionKey,
        ...(msg ? { msg } : {}),
        ...(req ? { req } : {}),
        ...(pane ? { pane } : {}),
        ...(draft !== undefined && draft !== '' ? { draft } : {}),
      },
    }
  }

  if (kind === 'approvals') {
    if (segments.length !== 1 || rawFragment) return null
    const params = parseExtQuery(rawQuery)
    if (!params || !checkAllowedParams(params, APPROVALS_QUERY_KEYS)) return null
    const rawTab = params.get('tab')
    if (rawTab !== null && !APPROVALS_TABS.has(rawTab as MaxaApprovalsTab)) return null
    const tab = (rawTab as MaxaApprovalsTab | null) ?? undefined
    const id = params.get('id')?.trim() || undefined
    return {
      workspace,
      payload: {
        kind: 'approvals',
        ...(tab ? { tab } : {}),
        ...(id ? { id } : {}),
      },
    }
  }

  if (kind === 'schedule') {
    if (segments.length !== 1 || rawFragment) return null
    if (workspace.kind === 'project') return null
    const params = parseExtQuery(rawQuery)
    if (!params || !checkAllowedParams(params, SCHEDULE_QUERY_KEYS)) return null
    const date = params.get('date')?.trim() || undefined
    if (date && !isValidIsoDate(date)) return null
    const booking = params.get('booking')?.trim() || undefined
    if (booking && !BOOKING_SLUG_RE.test(booking)) return null
    const rawCreate = params.get('create')?.trim()
    if (rawCreate && rawCreate !== '1' && rawCreate !== 'true') return null
    const create = rawCreate === '1' || rawCreate === 'true'
    const project = params.get('project')?.trim() || undefined
    if (project && project !== 'global' && !WORKSPACE_SLUG_RE.test(project)) return null
    return {
      workspace: { kind: 'global' },
      payload: {
        kind: 'schedule',
        ...(date ? { date } : {}),
        ...(booking ? { booking } : {}),
        ...(create ? { create: true } : {}),
        ...(project ? { project } : {}),
      },
    }
  }

  if (kind === 'app') {
    if (segments.length < 2 || rawFragment) return null
    const rawDir = decodePathSegments(segments.slice(1))
    if (!rawDir) return null
    const cleanDir = rawDir.replace(/\/+$/, '')
    if (isForbiddenAppDirPath(cleanDir)) return null
    const params = parseExtQuery(rawQuery)
    if (!params) return null
    params.set('app', cleanDir)
    return {
      workspace,
      payload: { kind: 'ext', global: false, name: 'zenbundle', view: 'apps', search: buildSearch(params) },
    }
  }

  if (kind === 'pipeline') {
    if (segments.length !== 2 || rawFragment) return null
    const slug = decodeSegment(segments[1])
    if (!slug || !PIPELINE_SLUG_RE.test(slug)) return null
    const params = parseExtQuery(rawQuery)
    if (!params || !checkAllowedParams(params, PIPELINE_QUERY_KEYS)) return null
    const next = new URLSearchParams()
    next.set('slug', slug)
    const phase = params.get('phase')?.trim()
    const tab = params.get('tab')?.trim()
    if (phase) next.set('phase', phase)
    if (tab) next.set('tab', tab)
    return {
      workspace,
      payload: { kind: 'ext', global: false, name: 'pipeline-admin', view: 'workbench', search: buildSearch(next) },
    }
  }

  if (kind === 'task') {
    if (segments.length !== 2 || rawFragment) return null
    const taskId = decodeSegment(segments[1])
    if (!taskId) return null
    const params = parseExtQuery(rawQuery)
    if (!params || !checkAllowedParams(params, TASK_QUERY_KEYS)) return null
    const next = new URLSearchParams()
    next.set('task', taskId)
    const view = params.get('view')?.trim()
    const tag = params.get('tag')?.trim()
    if (view) next.set('view', view)
    if (tag) next.set('tag', tag)
    return {
      workspace,
      payload: { kind: 'ext', global: false, name: 'task-admin', view: 'board', search: buildSearch(next) },
    }
  }

  if (kind === 'cron') {
    if (segments.length !== 2 || rawFragment) return null
    const job = decodeSegment(segments[1])
    if (!job) return null
    const params = parseExtQuery(rawQuery)
    if (!params || !checkAllowedParams(params, CRON_QUERY_KEYS)) return null
    const next = new URLSearchParams()
    next.set('job', job)
    const run = params.get('run')?.trim()
    if (run) next.set('run', run)
    return {
      workspace,
      payload: { kind: 'ext', global: false, name: 'supervisor-admin', view: 'cron', search: buildSearch(next) },
    }
  }

  if (kind === 'ext') {
    if (segments.length !== 3 || rawFragment) return null
    const rawExt = segments[1]
    const global = rawExt.startsWith('global:')
    const rawName = global ? rawExt.slice('global:'.length) : rawExt
    const rawView = segments[2]
    if (!rawName || !rawView || rawName.length > 64 || rawView.length > 64) return null
    if (!EXT_SEGMENT_RE.test(rawName) || !EXT_SEGMENT_RE.test(rawView)) return null
    const canonical = canonicalExtView(rawName, rawView)
    const params = parseExtQuery(rawQuery)
    if (!params || !validateExtParams(canonical.name, canonical.view, params)) return null
    return {
      workspace,
      payload: {
        kind: 'ext',
        global,
        name: canonical.name,
        view: canonical.view,
        search: rawQuery ? `?${rawQuery}` : '',
      },
    }
  }

  return null
}

function splitPathSegments(body: string, allowTrailingSlash = false): string[] | null {
  if (!body || body.includes('\\')) return null
  const normalized = allowTrailingSlash && body.endsWith('/') ? body.slice(0, -1) : body
  if (!normalized) return null
  const segments = normalized.split('/')
  if (segments.some((s) => !s)) return null
  return segments
}

export function parseMaxaLink(input: string | null | undefined): MaxaLinkTarget | null {
  if (typeof input !== 'string') return null
  const raw = input.trim()
  if (!raw || raw.length > MAX_URI_LENGTH || CONTROL_CHAR_RE.test(raw)) return null

  if (/^maxa:\/\//i.test(raw)) {
    const rest = raw.slice('maxa://'.length)
    const hashIdx = rest.indexOf('#')
    const beforeHash = hashIdx >= 0 ? rest.slice(0, hashIdx) : rest
    const rawFragment = hashIdx >= 0 ? rest.slice(hashIdx + 1) : ''
    const qIdx = beforeHash.indexOf('?')
    const body = qIdx >= 0 ? beforeHash.slice(0, qIdx) : beforeHash
    const rawQuery = qIdx >= 0 ? beforeHash.slice(qIdx + 1) : ''
    if (rawQuery.length > MAX_QUERY_LENGTH) return null

    const segments = splitPathSegments(body, true)
    if (!segments) return null

    if (segments[0] === 'p') {
      if (segments.length < 2 || !WORKSPACE_SLUG_RE.test(segments[1])) return null
      return parseRouteSegments(
        { kind: 'project', slug: segments[1] },
        segments.slice(2),
        rawQuery,
        rawFragment,
      )
    }
    if (segments[0] === 'global') {
      return parseRouteSegments({ kind: 'global' }, segments.slice(1), rawQuery, rawFragment)
    }
    return parseRouteSegments({ kind: 'current' }, segments, rawQuery, rawFragment)
  }

  if (isInternalHashRoute(raw)) {
    const rest = raw.slice(1)
    const hashIdx = rest.indexOf('#')
    const beforeHash = hashIdx >= 0 ? rest.slice(0, hashIdx) : rest
    const rawFragment = hashIdx >= 0 ? rest.slice(hashIdx + 1) : ''
    const qIdx = beforeHash.indexOf('?')
    const body = qIdx >= 0 ? beforeHash.slice(0, qIdx) : beforeHash
    const rawQuery = qIdx >= 0 ? beforeHash.slice(qIdx + 1) : ''
    if (rawQuery.length > MAX_QUERY_LENGTH) return null
    const segments = splitPathSegments(body, false)
    if (!segments) return null
    return parseRouteSegments({ kind: 'current' }, segments, rawQuery, rawFragment)
  }

  return null
}

function workspacePrefix(workspace: MaxaWorkspaceScope): string {
  if (workspace.kind === 'global') return 'global/'
  if (workspace.kind === 'project') return `p/${encodeURIComponent(workspace.slug)}/`
  return ''
}

function formatExtSugar(payload: Extract<MaxaLinkPayload, { kind: 'ext' }>): string | null {
  if (payload.global) return null
  const rawQuery = payload.search.replace(/^\?/, '')
  const params = new URLSearchParams(rawQuery)

  if (payload.name === 'zenbundle' && payload.view === 'apps') {
    const appDir = params.get('app') ?? params.get('pkg')
    if (!appDir) return null
    const clean = appDir.replace(/\/+$/, '')
    if (isForbiddenAppDirPath(clean)) return null
    params.delete('app')
    params.delete('pkg')
    return `app/${encodePathSegments(clean)}${buildSearch(params)}`
  }
  if (payload.name === 'pipeline-admin' && payload.view === 'workbench') {
    const slug = params.get('slug')
    if (!slug || !PIPELINE_SLUG_RE.test(slug)) return null
    params.delete('slug')
    return `pipeline/${encodeURIComponent(slug)}${buildSearch(params)}`
  }
  if (payload.name === 'task-admin' && payload.view === 'board') {
    const task = params.get('task')
    if (!task) return null
    params.delete('task')
    return `task/${encodeURIComponent(task)}${buildSearch(params)}`
  }
  if (payload.name === 'supervisor-admin' && payload.view === 'cron') {
    const job = params.get('job') ?? params.get('job_id')
    if (!job) return null
    params.delete('job')
    params.delete('job_id')
    return `cron/${encodeURIComponent(job)}${buildSearch(params)}`
  }
  return null
}

export function formatMaxaLink(target: MaxaLinkTarget): string {
  const { workspace, payload } = target
  if (payload.kind === 'schedule') {
    const params = new URLSearchParams()
    if (payload.date) params.set('date', payload.date)
    if (payload.booking) params.set('booking', payload.booking)
    if (payload.create) params.set('create', '1')
    if (payload.project) params.set('project', payload.project)
    return `maxa://global/schedule${buildSearch(params)}`
  }

  const prefix = workspacePrefix(workspace)
  switch (payload.kind) {
    case 'workspace':
      if (workspace.kind === 'global') return 'maxa://global'
      if (workspace.kind === 'project') return `maxa://p/${encodeURIComponent(workspace.slug)}`
      throw new Error('Cannot format a current-workspace link without a target payload')
    case 'note': {
      const anchor = payload.anchor ? `#${encodeURIComponent(payload.anchor)}` : ''
      return `maxa://${prefix}note/${encodePathSegments(payload.path)}${anchor}`
    }
    case 'file': {
      const params = new URLSearchParams()
      if (payload.reveal) params.set('reveal', '1')
      const lineSuffix = formatLineRangeSuffix(payload.startLine, payload.endLine)
      return `maxa://${prefix}file/${encodePathSegments(payload.path)}${buildSearch(params)}${lineSuffix ? `#${lineSuffix}` : ''}`
    }
    case 'git_commit':
      return `maxa://${prefix}git/commit/${encodeURIComponent(payload.sha)}${payload.plane === 'vault' ? '?plane=vault' : ''}`
    case 'git_diff': {
      const params = new URLSearchParams()
      params.set('scope', payload.scope)
      if (payload.scope === 'commit' && payload.ref) params.set('ref', payload.ref)
      if (payload.plane === 'vault') params.set('plane', 'vault')
      return `maxa://${prefix}git/diff/${encodePathSegments(payload.path)}${buildSearch(params)}`
    }
    case 'chat': {
      const params = new URLSearchParams()
      if (payload.msg) params.set('msg', payload.msg)
      if (payload.req) params.set('req', payload.req)
      if (payload.pane) params.set('pane', payload.pane)
      if (payload.draft) params.set('draft', payload.draft)
      return `maxa://${prefix}chat/${encodeURIComponent(payload.sessionKey)}${buildSearch(params)}`
    }
    case 'approvals': {
      const params = new URLSearchParams()
      if (payload.tab) params.set('tab', payload.tab)
      if (payload.id) params.set('id', payload.id)
      return `maxa://${prefix}approvals${buildSearch(params)}`
    }
    case 'ext': {
      const sugar = formatExtSugar(payload)
      if (sugar) return `maxa://${prefix}${sugar}`
      const rawQuery = payload.search.replace(/^\?/, '')
      return `maxa://${prefix}ext/${payload.global ? 'global:' : ''}${payload.name}/${payload.view}${rawQuery ? `?${rawQuery}` : ''}`
    }
  }
}

/**
 * Compile a MaxaLinkTarget into its isomorphic Web `#hash` route.
 * Returns null for full-document workspace switches and `?open=` note links.
 */
export function maxaLinkToHash(target: MaxaLinkTarget): string | null {
  const { payload } = target
  switch (payload.kind) {
    case 'workspace':
    case 'note':
      return null
    case 'file': {
      const params = new URLSearchParams()
      const lineValue = formatLineQueryValue(payload.startLine, payload.endLine)
      if (lineValue) params.set('line', lineValue)
      if (payload.reveal) params.set('reveal', '1')
      return `#file/${encodePathSegments(payload.path)}${buildSearch(params)}`
    }
    case 'git_commit':
      return `#ext/project-admin/git?commit=${encodeURIComponent(payload.sha)}${payload.plane === 'vault' ? '&plane=vault' : ''}`
    case 'git_diff': {
      const params = new URLSearchParams()
      params.set('scope', payload.scope)
      if (payload.scope === 'commit' && payload.ref) params.set('ref', payload.ref)
      if (payload.plane === 'vault') params.set('plane', 'vault')
      return `#git/diff/${encodePathSegments(payload.path)}${buildSearch(params)}`
    }
    case 'chat': {
      const params = new URLSearchParams()
      if (payload.msg) params.set('msg', payload.msg)
      if (payload.req) params.set('req', payload.req)
      if (payload.pane) params.set('pane', payload.pane)
      if (payload.draft) params.set('draft', payload.draft)
      return `#chat/${encodeURIComponent(payload.sessionKey)}${buildSearch(params)}`
    }
    case 'approvals': {
      const params = new URLSearchParams()
      if (payload.tab) params.set('tab', payload.tab)
      if (payload.id) params.set('id', payload.id)
      return `#approvals${buildSearch(params)}`
    }
    case 'schedule': {
      const params = new URLSearchParams()
      if (payload.date) params.set('date', payload.date)
      if (payload.booking) params.set('booking', payload.booking)
      if (payload.create) params.set('create', '1')
      if (payload.project) params.set('project', payload.project)
      return `#schedule${buildSearch(params)}`
    }
    case 'ext': {
      const rawQuery = payload.search.replace(/^\?/, '')
      return `#ext/${payload.global ? 'global:' : ''}${payload.name}/${payload.view}${rawQuery ? `?${rawQuery}` : ''}`
    }
  }
}
