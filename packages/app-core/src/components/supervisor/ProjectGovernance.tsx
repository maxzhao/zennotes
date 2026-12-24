import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { BackgroundSettings } from '../sessions/ProjectBackground'
import { isProjectTerminalSupported, useProjectTerminal } from '../../lib/project-terminal-state'
import { useEffect, useState, useRef } from 'react'
import type { SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import { Access, ProjectRouting, Topics } from './Settings'
import { TreeStatus } from './Governance'
import { WorktreeDiff } from './WorktreeDiff'
import { projectLabel, usePlane, PlaneContext } from './controls'
import { enc, change, post, query } from './feed'
import { confirmApp } from '../../lib/confirm-requests'

export function ProjectGovernance({
  p,
  close,
  refresh,
}: {
  p?: SupervisorProject
  close: () => void
  refresh: () => void
}) {
  useLiveLocale()

  const scope = usePlane()
  const { data, run, busy, base, error } = scope
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const active = document.activeElement
    ref.current?.focus()
    return () => {
      if (active instanceof HTMLElement) active.focus()
    }
  }, [])
  return (
    <aside
      aria-label={tr('nav.projectGovernance')}
      tabIndex={-1}
      ref={ref}
      className="sv fixed inset-y-0 right-0 z-40 w-[min(620px,100vw)] shadow-xl"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy && !e.currentTarget.querySelector('dialog[open]')) close()
      }}
    >
      <header className="sv-row p-4">
        <h2 className="sv-grow">{p ? projectLabel(p) + (" "+tr('supervisor.projectGovernance')+"") : tr('supervisor.unmanagedRepositories')}</h2>
        <button onClick={close} disabled={busy} aria-label={tr('supervisor.closeGovernance')}>
          ×
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="sv-stack min-h-0 overflow-auto p-4">
        {p ? (
          <PlaneContext.Provider value={{ ...scope, project: p }}>
            <Access key={p.registry_revision} p={p} />
            <BackgroundSettings key={p.project_id} project={p} />
            <section className="sv-card">
              <div className="sv-row">
                <h2>{tr('supervisor.worktrees')}</h2>
                {isProjectTerminalSupported() && (
                  <button onClick={() => { close(); useProjectTerminal.getState().setOpen(true) }}>{tr('supervisor.manageNeovimInstances')}</button>
                )}
              </div>
              {p.checkouts.map((tree) => (
                <div key={tree.path} className="sv-stack">
                  <TreeStatus tree={tree} />
                  <DiffDisclosure project={p} checkout={tree.path} />
                </div>
              ))}
            </section>
            <ProjectRouting p={p} />
            <Topics />
            <Unregister
              p={p}
              done={() => {
                close()
                refresh()
              }}
            />
          </PlaneContext.Provider>
        ) : (
          data.unmanaged_candidates.map((c) => (
            <div key={c.path} className="sv-card">
              <code>{c.path}</code>
              <button
                disabled={!c.exists || busy}
                onClick={async () => {
                  if (
                    await confirmApp({
                      title: tr('supervisor.registerProject'),
                      description: c.path + (" "+tr('supervisor.defaultObserve')+""),
                      confirmLabel: tr('supervisor.register'),
                      cancelLabel: tr('sessions.cancel'),
                    })
                  )
                    run(async () => {
                      await post(base + '/projects/register', {
                        project_root: c.path,
                        name: c.name,
                        confirm: true,
                      })
                      refresh()
                      return tr('supervisor.projectRegistered')
                    })
                }}
              >
                {tr('supervisor.registerObserve')}
              </button>
            </div>
          ))
        )}
      </div>
    </aside>
  )
}
function DiffDisclosure({ project, checkout }: { project: SupervisorProject; checkout: string }) {
  useLiveLocale()

  const [open, setOpen] = useState(false)
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{tr('supervisor.readOnlyGitDiff')}</summary>
      {open && <WorktreeDiff projectId={project.project_id} checkout={checkout} />}
    </details>
  )
}
interface Preview {
  dry_run: boolean
  project_id: string
  revision: number
  schedule_mode: string
  deletes_project_files: boolean
  schedule: {
    upcoming_count: number
    history_count: number
    blocked_tasks: unknown[]
    items: unknown[]
    warnings?: string[]
  }
}
function Unregister({ p, done }: { p: SupervisorProject; done: () => void }) {
  useLiveLocale()

  const { base, busy, run } = usePlane()
  const [preview, setPreview] = useState<Preview>()
  const [approved, approve] = useState(false)
  const [mode, setMode] = useState('cancel-upcoming')
  const path = base + '/projects/' + enc(p.project_id)
  const valid = preview && preview.schedule_mode === mode && preview.revision === p.registry_revision
  return (
    <section className="sv-card">
      <h2>{tr('supervisor.unregisterProject')}</h2>
      <p>{tr('supervisor.removeRegistrationKeepCodeVaultAndArchived')}</p>
      <select
        aria-label={tr('supervisor.linkedSchedules')}
        value={mode}
        disabled={busy}
        onChange={(e) => {
          setMode(e.target.value)
          setPreview(undefined)
          approve(false)
        }}
      >
        <option value="cancel-upcoming">{tr('supervisor.cancelUpcomingAndOngoingEventsKeepHistory')}</option>
        <option value="purge-all">{tr('supervisor.clearAllLinkedEventsIncludingHistory')}</option>
      </select>
      <button
        disabled={busy}
        onClick={() =>
          run(async () => {
            approve(false)
            setPreview(undefined)
            const next = await post<Preview>(path + '/cleanup-preview', {
              dry_run: true,
              schedule_mode: mode,
            })
            if (
              !next.dry_run ||
              next.deletes_project_files !== false ||
              next.project_id !== p.project_id ||
              next.schedule_mode !== mode ||
              !Number.isInteger(next.revision) ||
              !Number.isInteger(next.schedule?.upcoming_count) ||
              !Number.isInteger(next.schedule.history_count)
            )
              throw Error(tr('supervisor.incompletePreviewRegistrationPreserved'))
            setPreview(next)
            return ''
          })
        }
      >
        {tr('supervisor.previewScheduleCleanup')}
      </button>
      {preview &&
        (valid ? (
          <>
            <p>
              {tr('supervisor.upcomingOrOngoing')} {preview.schedule.upcoming_count} {tr('supervisor.history')} {preview.schedule.history_count}
            </p>
            <details>
              <summary>{tr('supervisor.viewLinkedEventsAndBlockedTasks')}</summary>
              <pre>{JSON.stringify(preview.schedule, null, 2)}</pre>
            </details>
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={approved}
                onChange={(e) => approve(e.target.checked)}
              />
              {tr('supervisor.confirmRemoval')} {projectLabel(p)} {tr('supervisor.andHandleEventsAsSpecified')}
            </label>
            <button
              className="sv-warn"
              disabled={busy || !approved}
              onClick={() =>
                run(async () => {
                  approve(false)
                  setPreview(undefined)
                  await change(
                    query(path, {
                      revision: String(preview.revision),
                      confirm: 'true',
                      cleanup_schedule: 'true',
                      schedule_mode: mode,
                    }),
                    'DELETE',
                  )
                  done()
                  return tr('supervisor.projectUnregistered')
                })
              }
            >
              {tr('supervisor.confirmRemoval')}
            </button>
          </>
        ) : (
          <p role="alert">{tr('supervisor.registryChangedPreviewAgain')}</p>
        ))}
    </section>
  )
}
