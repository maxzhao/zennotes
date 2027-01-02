import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useEffect, useRef } from 'react'
import { useTabUiState } from '../../lib/tab-ui-state'
import { useApprovalSelection, useApprovalSelectionNonce, type ApprovalsCenterTab } from '../sessions/navigation'
import { askKey, useSettled } from '../sessions/summary'
import { ServiceScope } from './ServiceScope'
import { Approvals } from './Approvals'
import { NotificationsPanel } from './NotificationsPanel'
import { useSupervisor, refreshOverview } from './feed'
import { Choices } from './controls'

export default function ApprovalsView() {
  useLiveLocale()

  const { global, overview } = useSupervisor()
  const { all, id, tab: requestedTab } = useApprovalSelection()
  const nonce = useApprovalSelectionNonce((s) => s.value)
  const settled = useSettled()
  const [filter, setFilter] = useTabUiState<string>('approvals.filter', '')
  const [userTab, setUserTab] = useTabUiState<ApprovalsCenterTab | null>(
    'approvals.userTab',
    () => requestedTab ?? (id ? 'approvals' : null),
  )
  const [handledNonce, setHandledNonce] = useTabUiState<number>('approvals.handledNonce', nonce)
  const lastNonceRef = useRef(handledNonce)

  useEffect(() => {
    if (nonce === lastNonceRef.current) return
    lastNonceRef.current = nonce
    setHandledNonce(nonce)
    setUserTab(requestedTab ?? (id ? 'approvals' : null))
  }, [nonce, requestedTab, id, setHandledNonce, setUserTab])

  const showGlobal = global || all
  const settledCount = (overview?.needs_you ?? []).filter((c) => settled.has(askKey(c.request_id))).length
  const pendingItems = (overview?.needs_you ?? []).filter(
    (c) => c.status === 'pending' && !settled.has(askKey(c.request_id)),
  )
  const pendingCount = showGlobal
    ? overview?.global_needs_you_count != null
      ? Math.max(pendingItems.length, overview.global_needs_you_count - settledCount)
      : pendingItems.length
    : Math.max(0, (overview?.needs_you_count ?? pendingItems.length) - settledCount)
  const unreadCount = showGlobal
    ? overview?.global_unread_notifications_count ??
      (overview?.unread_notifications_count ?? 0) + (overview?.other_unread_notifications_count ?? 0)
    : overview?.unread_notifications_count ?? 0
  const centerTab: ApprovalsCenterTab =
    userTab ?? (pendingCount === 0 && unreadCount > 0 ? 'unread' : 'approvals')

  return (
    <section className="sv sv-themed" aria-label={tr('supervisor.approvals')}>
      <div className="sv-row border-b border-paper-300 bg-paper-50 p-3">
        {!global && (
          <Choices
            labels={{ project: tr('nav.currentProject'), all: tr('nav.global2') }}
            value={all ? 'all' : 'project'}
            onChange={(v) => {
              setUserTab(null)
              useApprovalSelection.setState({ all: v === 'all', id: '', tab: undefined })
            }}
          />
        )}
        <div
          role="tablist"
          aria-label="审批与通知视图"
          className="inline-flex rounded-lg border border-paper-400 bg-paper-200 p-0.5 text-xs"
        >
          {(
            [
              { id: 'approvals', label: '待处理审批' },
              { id: 'unread', label: `未读通知 (${unreadCount})` },
              { id: 'all_notifications', label: '全部通知' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={centerTab === item.id}
              onClick={() => setUserTab(item.id)}
              style={
                centerTab === item.id
                  ? { background: 'rgb(var(--z-accent))', color: 'rgb(var(--z-bg))', borderColor: 'transparent' }
                  : { background: 'transparent', color: 'rgb(var(--z-grey-2))', borderColor: 'transparent' }
              }
            >
              {item.label}
            </button>
          ))}
        </div>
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
          {centerTab === 'approvals' ? (
            <Approvals key={id} />
          ) : (
            <NotificationsPanel statusMode={centerTab === 'unread' ? 'unread' : 'all'} />
          )}
        </ServiceScope>
      </main>
    </section>
  )
}
