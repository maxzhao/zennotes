import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { askKey, useSettled } from '../sessions/summary'
import { ServiceScope } from './ServiceScope'
import { useSupervisor } from './feed'
import { Detail } from './Approvals'
export default function QuickApprovals({ show }: { show: (id?: string, all?: boolean) => void }) {
  useLiveLocale()

  const { overview, global } = useSupervisor()
  const settled = useSettled()
  const cards = (overview?.needs_you ?? [])
    .filter((c) => c.status === 'pending' && !settled.has(askKey(c.request_id)))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 5)
  return (
    <section className="sv" style={{ height: 'auto', maxHeight: 'calc(100dvh - 80px)' }}>
      <div className="sv-row shrink-0 p-3">
        <h2 className="sv-grow">{tr('nav.pending')}</h2>
        {!global && !!overview?.other_pending_count && (
          <button onClick={() => show('', true)}>{tr('supervisor.otherProjects')} {overview.other_pending_count}</button>
        )}
      </div>
      <div className="sv-stack min-h-0 overflow-auto px-3">
        <ServiceScope>
          {cards.length === 0 && <p className="sv-empty">{tr('supervisor.noPendingApprovals')}</p>}
          {cards.map((c) => (
            <Detail key={c.request_id} card={c} review={() => show(c.request_id)} />
          ))}
        </ServiceScope>
      </div>
      <div className="shrink-0 p-3">
        <button className="sv-primary w-full" onClick={() => show()}>
          {tr('supervisor.openApprovalCenter')}
        </button>
      </div>
    </section>
  )
}
