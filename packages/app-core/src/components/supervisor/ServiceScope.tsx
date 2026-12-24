import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useState, useRef, type ReactNode } from 'react'
import type { SupervisorOverview } from '@zennotes/bridge-contract/supervisor'
import { webWorkspace } from '../../lib/web-workspace'
import { openApprovals, useCronSelection } from '../sessions/navigation'
import { PlaneContext, type Plane } from './controls'
import { useSupervisor, useRead, refreshOverview, RequestError } from './feed'
import './supervisor.css'
interface Props {
  children: ReactNode
  host?: boolean
  fallback?: ReactNode
  filter?: string
  id?: string
  projectId?: string
}
// Only fetch host data for explicit cross-project views. Never treat an unregistered
// project or a failed scoped lookup as permission to run global actions.
export function ServiceScope(props: Props) {
  useLiveLocale()

  const session = useSupervisor()
  const host = props.host && !session.global
  const base = host ? `${webWorkspace.hostApiBase}/maxa/supervisor/v1` : session.base
  const all = useRead<SupervisorOverview>(
    host && session.overview ? base + '/overview' : '',
    session.overview,
  )
  const data = host ? all.data : session.overview
  const error = all.error || session.error
  if (all.data) for (const p of all.data.fleet) p.registry_revision ??= all.data.registry_revision
  const projectId =
    props.projectId || (!props.host && !session.global ? session.overview?.fleet[0]?.project_id : undefined)
  if (
    !data ||
    (!props.host && !session.global && !projectId) ||
    (projectId && !data.fleet.some((p) => p.project_id === projectId))
  ) {
    return (
      <>
        {props.fallback ?? (
          <p role={error ? 'alert' : 'status'}>
            {error || (data ? tr('supervisor.projectNotRegistered') : tr('sessions.loading'))} <button onClick={refreshOverview}>{tr('nav.refresh')}</button>
          </p>
        )}
      </>
    )
  }
  return (
    <BoundScope {...props} key={base + (projectId ?? '')} base={base} data={data} projectId={projectId} />
  )
}
function BoundScope({
  children,
  base,
  data,
  id = '',
  filter = '',
  projectId,
}: Props & { base: string; data: SupervisorOverview }) {
  useLiveLocale()

  const project = data.fleet.find((p) => p.project_id === projectId)
  const [revision, bump] = useState(0)
  const [message, notify] = useState('')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const run: Plane['run'] = async (action) => {
    if (locked.current || data.store_quarantined) return
    locked.current = true
    setBusy(true)
    fail('')
    notify('')
    try {
      notify(await action())
      refreshOverview()
      bump((v) => v + 1)
    } catch (e) {
      fail(e instanceof Error ? e.message : tr('supervisor.operationFailed'))
      if (e instanceof RequestError && [404, 409, 503].includes(e.status)) refreshOverview()
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  const value: Plane = {
    data,
    project,
    base,
    filter,
    id,
    busy: busy || data.store_quarantined,
    error,
    run,
    revision,
    go: (action, key = '') => {
      if (action === 'approvals') openApprovals(key)
      if (action === 'cron' || action === 'newCron')
        useCronSelection.setState({ id: action === 'newCron' ? key : null })
    },
    switchTo: (_, action, key = '') => {
      if (action === 'approvals') openApprovals(key, true)
    },
  }
  return (
    <PlaneContext.Provider value={value}>
      {data.store_quarantined && <p role="alert">{tr('supervisor.storageIsolatedReadOnly')}</p>}
      {(busy || error || message) && (
        <div role={error ? 'alert' : 'status'} className="sv-notice">
          {busy ? tr('supervisor.submitting') : error || message}
        </div>
      )}
      {children}
    </PlaneContext.Provider>
  )
}
