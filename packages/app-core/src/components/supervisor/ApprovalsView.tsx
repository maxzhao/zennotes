import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useState } from 'react'
import { useApprovalSelection } from '../sessions/navigation'
import { ServiceScope } from './ServiceScope'
import { Approvals } from './Approvals'
import { useSupervisor, refreshOverview } from './feed'
import { Choices } from './controls'

export default function ApprovalsView() {
  useLiveLocale()

  const { global } = useSupervisor()
  const { all, id } = useApprovalSelection()
  const [filter, setFilter] = useState('')
  return (
    <section className="sv" aria-label={tr('supervisor.approvals')}>
      <div className="sv-row p-3">
        {!global && (
          <Choices
            labels={{ project: tr('nav.currentProject'), all: tr('nav.global2') }}
            value={all ? 'all' : 'project'}
            onChange={(v) => useApprovalSelection.setState({ all: v === 'all', id: '' })}
          />
        )}
        <input
          type="search"
          className="sv-grow"
          aria-label={tr('supervisor.filterApprovals')}
          placeholder={tr('supervisor.searchApprovals')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button onClick={refreshOverview}>{tr('nav.refresh')}</button>
      </div>
      <main className="sv-content min-h-0 flex-1 overflow-auto">
        <ServiceScope host={global || all} id={id} filter={filter.trim()}>
          <Approvals key={id} />
        </ServiceScope>
      </main>
    </section>
  )
}
