import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../lib/i18n'
import {SignOut} from './SignOut'
import { ServiceScope } from './supervisor/ServiceScope'
import { PlaneContext } from './supervisor/controls'
import { ProjectGovernance } from './supervisor/ProjectGovernance'
import { SettingsIcon } from './icons'
import { CopyButton } from './CopyButton'
import { useContext } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useStore } from '../store'
import { ProjectPreview, VaultBadge } from './VaultBadge'
import {
  PROJECT_CARD_MAX,
  PROJECT_CARD_MIN,
  recordProjectVisit,
  setProjectCardSize,
  sortProjectsByRecent,
  syncProjectListPrefsFromStorage,
  useProjectListPrefs,
} from '../lib/project-list-prefs'
import {
  webWorkspace,
  hostProjectLabel,
  listHostProjects,
  navigateWorkspace,
  type HostProjectDirectory,
} from '../lib/web-workspace'

// This is a temporary workspace view, never a document or a persisted tab.
export function ProjectDirectoryView({ children }: { children: ReactNode }) {
  const visible = useStore((state) => state.projectDirectoryOpen && !state.zenMode)
  return (
    <>
      {visible && (
        <ServiceScope host fallback={<ProjectDirectory />}>
          <ProjectDirectory />
        </ServiceScope>
      )}
      <div className={visible ? 'hidden' : 'contents'}>{children}</div>
    </>
  )
}

function ProjectDirectory() {
  useLiveLocale()

  const scope = useContext(PlaneContext)
  const [drawer, setDrawer] = useState<string>()
  const fleet = scope?.data.fleet ?? []
  const selected = fleet.find((p) => p.project_id === drawer)
  const candidates = scope?.data.unmanaged_candidates?.length ?? 0
  const recent = useProjectListPrefs((s) => s.recent)
  const cardSize = useProjectListPrefs((s) => s.cardSize)
  const compact = cardSize <= 240
  const [directory, setDirectory] = useState<HostProjectDirectory>({ projects: [] })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const requestId = useRef(0)
  const close = () => useStore.setState({ projectDirectoryOpen: false })
  const refresh = useCallback(async () => {
    syncProjectListPrefsFromStorage()
    const id = ++requestId.current
    setLoading(true)
    try {
      const next = await listHostProjects()
      if (id === requestId.current) {
        setDirectory(next)
        setError('')
      }
    } catch (reason) {
      if (id === requestId.current) setError(String(reason))
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [])
  useEffect(() => {
    void refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('storage', syncProjectListPrefsFromStorage)
    return () => {
      requestId.current++
      window.removeEventListener('focus', refresh)
      window.removeEventListener('storage', syncProjectListPrefsFromStorage)
    }
  }, [refresh])
  const openProject = (url: string, newTab = false, projectIds: (string | undefined)[] = []) => {
    for (const id of projectIds) if (id) recordProjectVisit(id)
    void navigateWorkspace(url, { newTab }).catch((reason) => setError(String(reason)))
  }
  const orderedProjects = useMemo(
    () => sortProjectsByRecent(directory.projects, recent),
    [directory.projects, recent],
  )

  return (
    <section
      aria-label={tr('nav.projects')}
      className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain p-3 sm:p-6 lg:p-10"
    >
      <div className="w-full">
        <div className="mb-8 flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="font-serif text-3xl font-semibold">{tr('nav.projects2')}</h1>
            <p className="mt-2 text-sm text-ink-500">{tr('nav.eachProjectHasItsOwnVaultAnd')}</p>
          </div>
          {webWorkspace.scope === 'project' && (
            <button
              className="rounded-lg border border-paper-300 px-4 py-2 text-sm hover:bg-paper-200"
              onClick={() => openProject(webWorkspace.globalURL)}
            >
              {tr('nav.globalWorkspace')}
            </button>
          )}
          <label className="flex items-center gap-2 rounded-lg border border-paper-300 px-3 py-1.5 text-xs text-ink-600">
            <span className="shrink-0">卡片尺寸</span>
            <input
              type="range"
              aria-label="卡片尺寸"
              min={PROJECT_CARD_MIN}
              max={PROJECT_CARD_MAX}
              step={20}
              value={cardSize}
              onChange={(event) => setProjectCardSize(Number(event.target.value))}
              className="w-20 accent-accent"
            />
            <span className="w-10 text-right tabular-nums text-ink-500">{cardSize}px</span>
          </label>
          <button
            disabled={loading}
            onClick={() => void refresh()}
            className="rounded-lg border border-paper-300 px-4 py-2 text-sm hover:bg-paper-200"
          >
            {tr('nav.refresh')}
          </button>
          <SignOut/>
          <button className="rounded-lg px-3 py-2 text-sm text-accent hover:bg-paper-200" onClick={close}>
            {tr('nav.backToWorkspace')}
          </button>
        </div>
        {error && (
          <p role="alert" className="mb-3 text-red-500">
            {error}
          </p>
        )}
        {loading && (
          <p role="status" className="text-ink-500">
            {tr('nav.loadingProjects')}
          </p>
        )}
        {directory.registry_error && (
          <p role="alert" className="mb-4 rounded-lg border border-warning p-3 text-sm">
            {tr('nav.registryUpdateFailed')}{directory.registry_error}
          </p>
        )}
        {candidates > 0 && (
          <button
            className="mb-3 w-full rounded-lg bg-paper-200 px-3 py-2 text-left text-sm"
            onClick={() => setDrawer('')}
          >
            {tr('nav.found')} {candidates} {tr('nav.localRepositoriesNotManaged')}
          </button>
        )}
        {scope && (drawer === '' || selected) && (
          <ProjectGovernance
            key={drawer}
            p={selected}
            close={() => setDrawer(undefined)}
            refresh={() => void refresh()}
          />
        )}
        <div
          className="zn-project-grid"
          style={{ '--zn-card-min': `${cardSize}px` } as CSSProperties}
          data-card-size={cardSize}
        >
          {orderedProjects.map((project, index) => {
            const label = hostProjectLabel(project)
            const p =
              fleet.find((item) => item.project_id === project.project_id) ??
              fleet.find((item) => item.zennotes_slug === project.slug)
            const pending =
              p &&
              scope?.data.needs_you.filter((c) => c.project_id === p.project_id && c.status === 'pending')
                .length
            const active = p?.checkouts.find((c) => c.occupancy)?.occupancy
            const host = p?.checkouts.find((c) => c.host_state === 'degraded') ?? p?.checkouts.find((c) => c.host_state !== 'sleeping')
            const hostLabel = host ? { sleeping: tr('nav.sleeping'), starting: tr('nav.starting'), ready: tr('nav.ready'), degraded: tr('nav.error') }[host.host_state] : tr('nav.sleeping')
            const subtitle = `${label !== project.name ? `${project.name} · ` : ''}/p/${project.slug}/`
            const current = webWorkspace.scope === 'project' && project.project_id === webWorkspace.projectId
            const disabled = !project.enabled || !project.available
            return (
              <article
                key={project.project_id}
                className="relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-paper-300 bg-paper-50"
              >
                {p && (
                  <span className="absolute right-2 top-2 z-10 flex items-center gap-1 rounded-full bg-paper-100/95 px-2 py-1 text-xs text-ink-800 shadow-sm">
                    <span className={pending ? 'text-warning' : active ? 'text-green-600' : 'text-ink-400'}>
                      ●
                    </span>
                    {
                      { observe: tr('nav.observeOnly'), supervised: tr('nav.supervised'), autonomous: tr('nav.autonomous') }[
                        p.automation_tier
                      ]
                    }{' '}
                    · {pending ? (""+tr('nav.pending')+" ") + pending : active ? (active.execution_state === 'waiting_ask' ? tr('nav.awaitingApproval') : tr('nav.running')) : hostLabel}
                  </span>
                )}
                <ProjectPreview
                  src={project.preview_url}
                  seedName={project.name}
                  loading={index === 0 ? 'eager' : 'lazy'}
                />
                <div className={compact ? 'flex flex-1 flex-col gap-2.5 p-3' : 'flex flex-1 flex-col gap-4 p-4 sm:p-5'}>
                  <div className="flex items-center gap-3">
                    <VaultBadge name={label} seedName={project.name} iconUrl={project.icon_url} size={compact ? 32 : 40} />
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate font-medium" title={label}>
                        {label}
                      </h2>
                      <p className="mt-1 truncate text-xs text-ink-500" title={subtitle}>
                        {subtitle}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full bg-paper-200 px-2 py-1 text-xs ${disabled ? 'text-red-500' : 'text-ink-500'}`}
                    >
                      {current
                        ? tr('nav.currentProject')
                        : !project.enabled
                          ? tr('nav.disabled')
                          : project.available
                            ? tr('nav.available')
                            : tr('nav.unavailable')}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-500">
                    <CopyButton value={p?.project_id || project.project_id} label="项目 ID" text="ID" />
                    {p?.project_root && <CopyButton value={p.project_root} label="根目录" text="路径" />}
                  </div>
                  {project.error && <p className="break-words text-xs text-red-500">{project.error}</p>}
                  <div className="mt-auto flex flex-wrap items-center gap-2">
                    <button
                      disabled={disabled && !current}
                      onClick={() => {
                        if (current) {
                          recordProjectVisit(project.project_id)
                          if (p?.project_id) recordProjectVisit(p.project_id)
                          close()
                        } else {
                          openProject(project.url, false, [project.project_id, p?.project_id])
                        }
                      }}
                      aria-label={current ? tr('nav.returnTo0', {0: label}) : tr('nav.openProject0', {0: label})}
                      className="rounded-lg bg-accent px-4 py-2 text-sm text-paper-100 disabled:opacity-40"
                    >
                      {current ? tr('nav.backToProject') : tr('nav.openProject')}
                    </button>
                    <button
                      disabled={disabled}
                      onClick={() => openProject(project.url, true, [project.project_id, p?.project_id])}
                      aria-label={tr('nav.open0InANewTab', {0: label})}
                      className="rounded-lg px-3 py-2 text-sm text-ink-500 hover:bg-paper-200 disabled:opacity-40"
                    >
                      {tr('nav.newTab')}
                    </button>
                    {p && (
                      <div className="ml-auto flex items-center gap-2">
                        <button
                          aria-label={(""+tr('nav.projectGovernance')+" ") + label}
                          title={tr('nav.projectGovernance')}
                          className="rounded p-1.5 hover:bg-paper-200"
                          onClick={() => setDrawer(p.project_id)}
                        >
                          <SettingsIcon width={16} height={16} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
        {!loading && !error && !directory.projects.length && (
          <div className="rounded-xl border border-dashed border-paper-300 p-10 text-center">
            <p className="font-medium">{tr('nav.noRegisteredProjects')}</p>
            <p className="mt-2 text-sm text-ink-500">
              {tr('nav.registerProjectsViaProjectAdminOrTheCLI')}
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
