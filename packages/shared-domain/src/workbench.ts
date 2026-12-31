import type {
  Checkout,
  GlobalHostStatus,
  ProjectFileTarget,
  SupervisorProject,
  ProjectTerminalExec,
} from '@zennotes/bridge-contract/supervisor'

export function selectedTree(
  project?: SupervisorProject,
  selected?: { projectId?: string; checkout?: string },
) {
  if (!project) return undefined
  const available = project.checkouts.filter((tree) => tree.available)
  return (
    (selected?.projectId === project.project_id &&
      available.find((tree) => tree.path === selected.checkout)) ||
    available.find((tree) => tree.is_primary) ||
    available[0]
  )
}
export function treeStatus(tree: Checkout) {
  const active = tree.occupancy
  const status = active
    ? `${active.execution_state === 'waiting_ask' ? '等待拍板' : '正在运行'} · ${active.title || '未命名会话'}`
    : '空闲'
  return status + (tree.locked_by_local_nvim ? ' · 本地 Neovim 占用' : '')
}
export function globalHostStatus(host?: GlobalHostStatus | null): string {
  const active = host?.occupancy
  if (active) {
    const base = `${active.execution_state === 'waiting_ask' ? '等待拍板' : '正在运行'} · ${active.title || '未命名会话'}`
    const extra = (host?.occupying_sessions?.length ?? 0) > 1 ? host!.occupying_sessions!.length - 1 : 0
    return extra > 0 ? `${base} (+${extra})` : base
  }
  if (host?.host_state === 'degraded') return '宿主异常'
  if (host?.host_state === 'starting') return '启动中'
  return '空闲'
}
export function quickQuery(value: string) {
  if (value.startsWith('>')) return { mode: 'command' as const, text: value.slice(1).trimStart() }
  const match = /^(.+):([1-9]\d*)$/.exec(value.trim())
  return {
    mode: 'file' as const,
    text: match?.[1] ?? value.trim(),
    line: match ? Number(match[2]) : undefined,
  }
}
export function isForbiddenProjectPath(path: string): boolean {
  if (!path || path.startsWith('/') || path.includes('\\') || path.includes('\0')) return true
  const parts = path.split('/')
  if (parts.some((p) => !p || p === '.' || p === '..')) return true
  const first = parts[0]
  return first === '.maxa' || first === '.git'
}
export type ProjectGitPlane = 'code' | 'vault'
export type ProjectDiffScope = 'unstaged' | 'staged' | 'commit'
export interface ProjectDiffTarget {
  plane: ProjectGitPlane
  project_id: string
  target: string
  path: string
  scope: ProjectDiffScope
  ref?: string
}
const VAULT_FORBIDDEN_DIRS = new Set([
  '.git',
  'history',
  'tmp',
  'upload',
  'artifacts',
  'handoff',
  'e2e',
  'translate-cache',
  'trash',
])
const VAULT_FORBIDDEN_ROOT_FILES = new Set(['lastchat.md', 'lastworks.md'])
export function isForbiddenVaultGitPath(path: string): boolean {
  if (!path || path.startsWith('/') || path.includes('\\') || path.includes('\0')) return true
  const parts = path.split('/')
  if (parts.some((p) => !p || p === '.' || p === '..')) return true
  const first = parts[0]
  if (VAULT_FORBIDDEN_DIRS.has(first)) return true
  if (parts.length === 1 && VAULT_FORBIDDEN_ROOT_FILES.has(first)) return true
  if (parts.includes('.zenbundle')) return true
  if (first === '.zennotes') {
    if (parts.length === 1) return true
    if (parts[1] === 'vault.json' && parts.length === 2) return false
    if (parts[1] === 'comments' && parts.length >= 3) return false
    return true
  }
  return false
}
export function isForbiddenGitPath(plane: ProjectGitPlane, path: string): boolean {
  return plane === 'vault' ? isForbiddenVaultGitPath(path) : isForbiddenProjectPath(path)
}
const prefix = 'zen://project-file/'
export function projectTab({ project_id, checkout, path, line, endLine }: ProjectFileTarget) {
  if (isForbiddenProjectPath(path)) {
    throw new Error(`Forbidden project file path: ${path}`)
  }
  const hasRange = line !== undefined && line >= 1 && endLine !== undefined && endLine > line
  const query = line ? `?line=${line}${hasRange ? `-${endLine}` : ''}` : ''
  return prefix + [project_id, checkout, path].map(encodeURIComponent).join('/') + query
}
export function parseProjectTab(value?: string | null): ProjectFileTarget | null {
  if (!value?.startsWith(prefix)) return null
  try {
    const [source, query] = value.slice(prefix.length).split('?')
    const [project_id, checkout, path] = source.split('/').map(decodeURIComponent)
    if (!project_id || !checkout || isForbiddenProjectPath(path)) return null
    let line: number | undefined
    let endLine: number | undefined
    if (query) {
      const m = /^line=([1-9]\d*)(?:-([1-9]\d*))?$/.exec(query)
      if (!m) return null
      line = Number(m[1])
      if (!Number.isSafeInteger(line) || line < 1) return null
      if (m[2] !== undefined) {
        endLine = Number(m[2])
        if (!Number.isSafeInteger(endLine) || endLine <= line) return null
      }
    }
    const target: ProjectFileTarget = {
      project_id,
      checkout,
      path,
      ...(line !== undefined ? { line } : {}),
      ...(endLine !== undefined ? { endLine } : {}),
    }
    return projectTab(target) === value ? target : null
  } catch {
    return null
  }
}
const diffPrefix = 'zen://project-diff/'
const HEX_REF_RE = /^[0-9a-f]{4,64}$/i
export function projectDiffTab({
  plane,
  project_id,
  target,
  path,
  scope = 'unstaged',
  ref,
}: Omit<ProjectDiffTarget, 'scope'> & { scope?: ProjectDiffScope }): string {
  if (plane !== 'code' && plane !== 'vault') {
    throw new Error(`Invalid git plane: ${String(plane)}`)
  }
  if (!project_id || !target) {
    throw new Error('project_id and target are required')
  }
  if (isForbiddenGitPath(plane, path)) {
    throw new Error(`Forbidden ${plane} git path: ${path}`)
  }
  if (scope !== 'unstaged' && scope !== 'staged' && scope !== 'commit') {
    throw new Error(`Invalid git diff scope: ${String(scope)}`)
  }
  const normalizedRef = ref?.trim() || undefined
  if (scope === 'commit') {
    if (!normalizedRef || !HEX_REF_RE.test(normalizedRef)) {
      throw new Error('Valid commit SHA ref is required for commit scope')
    }
  } else if (normalizedRef) {
    throw new Error('ref is only allowed for commit scope')
  }
  const params = new URLSearchParams()
  if (scope !== 'unstaged') params.set('scope', scope)
  if (scope === 'commit' && normalizedRef) params.set('ref', normalizedRef)
  const qs = params.toString()
  return (
    diffPrefix +
    [plane, project_id, target, path].map(encodeURIComponent).join('/') +
    (qs ? `?${qs}` : '')
  )
}
export function parseProjectDiffTab(value?: string | null): ProjectDiffTarget | null {
  if (!value?.startsWith(diffPrefix)) return null
  try {
    const qIdx = value.indexOf('?')
    const source = qIdx >= 0 ? value.slice(diffPrefix.length, qIdx) : value.slice(diffPrefix.length)
    const rawQuery = qIdx >= 0 ? value.slice(qIdx + 1) : ''
    const parts = source.split('/')
    if (parts.length !== 4 || parts.some((p) => !p)) return null
    const [plane, project_id, target, path] = parts.map(decodeURIComponent)
    if (plane !== 'code' && plane !== 'vault') return null
    if (!project_id || !target || isForbiddenGitPath(plane, path)) return null
    const params = new URLSearchParams(rawQuery)
    for (const key of params.keys()) {
      if (key !== 'scope' && key !== 'ref') return null
    }
    if (params.getAll('scope').length > 1 || params.getAll('ref').length > 1) return null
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
      if (!ref || !HEX_REF_RE.test(ref)) return null
    } else if (ref !== undefined) {
      return null
    }
    const parsed: ProjectDiffTarget = { plane, project_id, target, path, scope, ...(ref ? { ref } : {}) }
    const canonical = projectDiffTab(parsed)
    if (canonical === value) return parsed
    if (scope === 'unstaged' && !ref && value === `${canonical}?scope=unstaged`) return parsed
    return null
  } catch {
    return null
  }
}
export function recipeExec(
  project_id: string,
  checkout: string,
  name: string,
  args: string[],
): ProjectTerminalExec {
  return { project_id, checkout, command: 'just', argv: [name, ...args], title: `just ${name}` }
}
