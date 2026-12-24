import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { recordProjectVisit } from '../lib/project-list-prefs'
import { listHostProjects, webWorkspace, type ProjectBrand } from '../lib/web-workspace'
import { useExtensions } from './ExtensionHost'
import { useSupervisor } from './supervisor/feed'

export function WorkspaceIdentity({ title = 'Maxa', icon }: { title?: string; icon?: string | null }) {
  const loggedOut = useRef(false)
  const fallback = useRef('')
  // Only logout and leaving the workspace restore the shell identity. A new
  // overview or a title change must not reset an already loaded project icon.
  useLayoutEffect(() => {
    const link = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]')
    fallback.current = link?.href ?? ''
    const reset = () => {
      document.title = 'Maxa'
      if (link && fallback.current) link.href = fallback.current
    }
    const logout = () => {
      loggedOut.current = true
      reset()
    }
    window.addEventListener('zn:workspace-logout', logout)
    return () => {
      window.removeEventListener('zn:workspace-logout', logout)
      reset()
    }
  }, [])
  useLayoutEffect(() => {
    if (!loggedOut.current) document.title = title
  }, [title])
  useLayoutEffect(() => {
    const link = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (loggedOut.current || !link) return
    if (!icon) {
      if (fallback.current) link.href = fallback.current
      return
    }
    const url = new URL(icon, document.baseURI)
    if (url.origin !== location.origin || !url.pathname.endsWith('/brand/icon')) return
    let current = true
    const image = new Image()
    image.onload = () => {
      if (current && !loggedOut.current) link.href = url.href
    }
    image.src = url.href
    return () => { current = false }
  }, [icon])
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
  return <WorkspaceIdentity title={title} icon={icon} />
}
