export interface WebWorkspaceContext {
  readonly mode: 'legacy' | 'multi-project'
  readonly scope: 'project' | 'global'
  readonly projectId: string | null
  readonly deploymentBase: string
  readonly workspaceBase: string
  readonly apiBase: string
  readonly hostApiBase: string
  readonly globalURL: string
  readonly key: string
}
const meta = (name: string): string => typeof document === 'undefined' ? ''
  : document.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? ''
const base = (value: string): string => value.trim().replace(/\/+$/, '')
/** Immutable for this page. Workspace changes use full document navigation. */
export const webWorkspace: WebWorkspaceContext = (() => {
  const mode = meta('zn-mode') === 'multi-project' ? 'multi-project' : 'legacy'
  const workspaceBase = base(meta('zn-workspace-base') || meta('zn-base-path'))
  const deploymentBase = mode === 'multi-project' ? base(meta('zn-deployment-base')) : workspaceBase
  const projectId = meta('zn-project-id') || null
  const scope = mode === 'multi-project' && !projectId ? 'global' : 'project'
  return Object.freeze({ mode, scope, projectId, deploymentBase, workspaceBase,
    apiBase: `${workspaceBase}/api`, hostApiBase: `${deploymentBase}/api`, globalURL: `${deploymentBase}/`,
    key: mode === 'multi-project' ? `${deploymentBase}:${projectId ?? 'global'}` : `legacy:${workspaceBase}` })
})()
export interface HostProject {
  project_id: string
  slug: string
  name: string
  alias?: string | null
  icon_url?: string | null
  preview_url?: string | null
  enabled: boolean
  available: boolean
  url: string
  error?: string
}
export type ProjectBrand = Pick<HostProject, 'name' | 'alias' | 'icon_url' | 'preview_url'>
export function hostProjectLabel(project: Pick<HostProject, 'alias' | 'name'>): string {
  return project.alias?.trim() || project.name
}

/** Single-project Web hosts have no directory. Older hosts may omit the project summary. */
export async function legacyProjectBrand(): Promise<ProjectBrand | undefined> {
  if (webWorkspace.mode !== 'legacy') return
  const response = await fetch(`${webWorkspace.apiBase}/workspace`, { credentials: 'same-origin', cache: 'no-store' })
  if (!response.ok) return
  const { project } = await response.json() as { project?: ProjectBrand }
  return project?.name ? project : undefined
}

export interface HostProjectDirectory { projects: HostProject[]; registry_error?: string }
export async function listHostProjects(): Promise<HostProjectDirectory> {
  if (webWorkspace.mode !== 'multi-project') return { projects: [] }
  const response = await fetch(`${webWorkspace.hostApiBase}/projects`, { credentials: 'same-origin', cache: 'no-store' })
  if (!response.ok) throw new Error(`Projects: HTTP ${response.status}`)
  const result = await response.json()
  if (!Array.isArray(result.projects)) throw new Error('Invalid project directory')
  // The host's virtual global workspace has its own route, never a project slug.
  const directory = result as HostProjectDirectory
  return { ...directory, projects: directory.projects.filter(p => p.project_id !== '__global__' && p.slug !== '.maxa') }
}
export function globalExtensionURL(name: string, view: string): string {
  return `${webWorkspace.globalURL}#ext/${encodeURIComponent(name)}/${encodeURIComponent(view)}`
}
export class PopupBlockedError extends Error {
  constructor(message = '浏览器拦截了新标签页打开，请允许弹窗后重试') {
    super(message)
    this.name = 'PopupBlockedError'
  }
}

/** Open-new-tab preserves the editor; same-tab navigation waits for all saves. */
export async function navigateWorkspace(destination: string, options: { newTab?: boolean } = {}): Promise<void> {
  const url = new URL(destination, location.origin)
  const root = webWorkspace.deploymentBase
  const suffix = url.pathname.slice(root.length)
  if (url.origin !== location.origin || !url.pathname.startsWith(root + '/') ||
      !(suffix === '/' || /^\/p\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/.test(suffix)))
    throw new Error('Invalid workspace destination')
  if (options.newTab) {
    // HTML spec forces window.open(..., 'noopener,noreferrer') to return null even
    // on success, which breaks popup-block detection. The URL is validated same-origin
    // above; clear window.opener explicitly so reverse-tabnabbing stays blocked.
    const win = window.open(url.href, '_blank')
    if (win) {
      try {
        win.opener = null
      } catch {
        // Ignore cross-realm setter restrictions.
      }
      return
    }
    if (win === null) throw new PopupBlockedError()
    return
  }
  const { useStore, workspaceHasUnsavedChanges } = await import('../store')
  const state = useStore.getState()
  if (state.workspaceTransitioning) throw new Error('Workspace transition is in progress')
  await state.flushDirtyNotes()
  if (workspaceHasUnsavedChanges()) throw new Error('Save changes before leaving this workspace')
  useStore.getState().persistWorkspace(true)
  location.assign(url.href)
}
let leaveGuardInstalled = false
export function installWorkspaceLeaveGuard(): void {
  if (leaveGuardInstalled || webWorkspace.mode !== 'multi-project') return
  leaveGuardInstalled = true
  void import('../store').then(({ workspaceHasUnsavedChanges }) => {
    window.addEventListener('beforeunload', event => {
      if (!workspaceHasUnsavedChanges()) return
      event.preventDefault()
      event.returnValue = ''
    })
  })
}
