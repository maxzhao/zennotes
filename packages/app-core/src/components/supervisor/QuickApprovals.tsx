import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { isGlobalApprovalProjectId } from '../sessions/scope'
import { askKey, useSettled } from '../sessions/summary'
import { ServiceScope } from './ServiceScope'
import { useSupervisor } from './feed'
import { Detail } from './Approvals'
export default function QuickApprovals({
  show,
  onOpenSession,
}: {
  show: (id?: string, all?: boolean) => void
  onOpenSession?: () => void
}) {
  useLiveLocale()

  const { overview, global } = useSupervisor()
  const settled = useSettled()
  const pending = (overview?.needs_you ?? []).filter(
    (c) => c.status === 'pending' && !settled.has(askKey(c.request_id)),
  )
  const cards = (global ? pending.filter((c) => isGlobalApprovalProjectId(c.project_id)) : pending)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 5)
  const otherCount = global
    ? pending.filter((c) => !isGlobalApprovalProjectId(c.project_id)).length
    : (overview?.other_pending_count ?? 0)
  return (
    <section className="sv" style={{ height: 'auto', maxHeight: 'calc(100dvh - 80px)' }}>
      <div className="sv-row shrink-0 p-3">
        <h2 className="sv-grow">{tr('nav.pending')}</h2>
        {otherCount > 0 && (
          <button onClick={() => show('', true)}>{tr('supervisor.otherProjects')} {otherCount}</button>
        )}
      </div>
      <div className="sv-stack min-h-0 overflow-auto px-3">
        <ServiceScope>
          {cards.length === 0 && <p className="sv-empty">{tr('supervisor.noPendingApprovals')}</p>}
          {cards.map((c) => (
            <Detail
              key={c.request_id}
              card={c}
              review={() => show(c.request_id)}
              onOpenSession={onOpenSession}
            />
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
