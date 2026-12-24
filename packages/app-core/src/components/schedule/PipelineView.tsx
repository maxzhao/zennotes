import { useState, useEffect } from 'react'
import { PipelineWorkbench } from './PipelineWorkbench'
import { focus } from '../sessions/navigation'
import { ServiceScope } from '../supervisor/ServiceScope'
import { webWorkspace } from '../../lib/web-workspace'

export default function PipelineView() {
  const [selected, select] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(
    () =>
      window.zen.onVaultChange((e) => {
        if (e.scope === 'resync' || /^(?:\.maxa\/)?pipelines\//.test(e.path)) setRevision((v) => v + 1)
      }),
    [],
  )
  const workspace = (
    <PipelineWorkbench
      selected={selected}
      select={select}
      snapshot={null}
      refresh={revision}
      openPath={focus}
    />
  )
  return (
    <section
      aria-label="流水线"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-paper-100 text-ink-900"
    >
      <div className="flex shrink-0 justify-between px-3 py-2">
        <h1 className="font-semibold">流水线</h1>
        <button className="text-xs text-accent" onClick={() => setRevision((v) => v + 1)}>
          刷新流水线
        </button>
      </div>
      <ServiceScope host={webWorkspace.scope === 'global'} fallback={workspace}>
        {workspace}
      </ServiceScope>
    </section>
  )
}
