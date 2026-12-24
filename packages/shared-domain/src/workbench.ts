import type {
  Checkout,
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
export function quickQuery(value: string) {
  if (value.startsWith('>')) return { mode: 'command' as const, text: value.slice(1).trimStart() }
  const match = /^(.+):([1-9]\d*)$/.exec(value.trim())
  return {
    mode: 'file' as const,
    text: match?.[1] ?? value.trim(),
    line: match ? Number(match[2]) : undefined,
  }
}
const prefix = 'zen://project-file/'
export function projectTab({ project_id, checkout, path, line }: ProjectFileTarget) {
  return (
    prefix + [project_id, checkout, path].map(encodeURIComponent).join('/') + (line ? `?line=${line}` : '')
  )
}
export function parseProjectTab(value?: string | null): ProjectFileTarget | null {
  if (!value?.startsWith(prefix)) return null
  try {
    const [source, query] = value.slice(prefix.length).split('?')
    const [project_id, checkout, path] = source.split('/').map(decodeURIComponent)
    if (!project_id || !checkout || !path || path.startsWith('/') || path.split(/[\\/]/).includes('..'))
      return null
    const line = query ? Number(query.slice(5)) : undefined
    if (line !== undefined && (!Number.isSafeInteger(line) || line < 1)) return null
    const target = { project_id, checkout, path, line }
    return projectTab(target) === value ? target : null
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
