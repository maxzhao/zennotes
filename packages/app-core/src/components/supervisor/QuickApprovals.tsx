import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t as tr } from '@shared/i18n'
import type {
  ApprovalCard,
  NotificationItem,
  NotificationPage,
} from '@zennotes/bridge-contract/supervisor'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { webWorkspace } from '../../lib/web-workspace'
import { GLOBAL_PROJECT_ID, isGlobalApprovalProjectId } from '../sessions/scope'
import { askKey, useSettled } from '../sessions/summary'
import { post, query, request, useSupervisor, refreshOverview } from './feed'
import { Detail } from './Approvals'
import {
  ApprovalNoticeCard,
  NotificationDetailContent,
  NotificationNoticeCard,
} from './NoticeCard'
import { ServiceScope } from './ServiceScope'

type PopoverTab = 'pending' | 'unread'
type DetailTarget =
  | { kind: 'approval'; card: ApprovalCard }
  | { kind: 'notification'; item: NotificationItem }

import type { ApprovalsCenterTab } from '../sessions/navigation'

function NoticeDetailDialog({
  target,
  onClose,
  onOpenCenter,
  onOpenSession,
  onMarkedRead,
}: {
  target: DetailTarget
  onClose: () => void
  onOpenCenter: () => void
  onOpenSession?: () => void
  onMarkedRead: (id: string) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const title = target.kind === 'approval' ? '审批详情' : '通知详情'

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (typeof el.showModal === 'function') {
      if (!el.open) el.showModal()
    } else {
      el.setAttribute('open', '')
    }
    return () => {
      if (typeof el.close === 'function' && el.open) el.close()
      else el.removeAttribute('open')
    }
  }, [])

  return createPortal(
    <dialog
      ref={ref}
      data-notice-detail-modal=""
      aria-label={title}
      className="sv-notice-detail-dialog"
      onCancel={(e) => {
        if (e.target !== ref.current) return
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
          e.preventDefault()
          e.stopPropagation()
          onClose()
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-paper-300 px-4 py-3">
        <h2 className="text-sm font-semibold text-ink-900">{title}</h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenCenter}
            className="rounded-md border border-paper-400 bg-paper-200 px-2.5 py-1 text-xs font-medium text-ink-800 hover:bg-paper-300"
          >
            在通知中心打开
          </button>
          <button
            type="button"
            aria-label={tr('sessions.close')}
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md text-base leading-none text-ink-600 hover:bg-paper-200 hover:text-ink-900"
          >
            ×
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        <ServiceScope>
          <div className="sv sv-themed">
            {target.kind === 'approval' ? (
              <Detail
                key={target.card.request_id}
                card={target.card}
                onOpenSession={() => {
                  onClose()
                  onOpenSession?.()
                }}
              />
            ) : (
              <NotificationDetailContent
                key={target.item.notification_id}
                item={target.item}
                onMarkedRead={onMarkedRead}
                onOpenTarget={() => {
                  onClose()
                  onOpenSession?.()
                }}
              />
            )}
          </div>
        </ServiceScope>
      </div>
    </dialog>,
    document.body,
  )
}

export default function QuickApprovals({
  show,
  onOpenSession,
  onDetailOpenChange,
}: {
  show: (id?: string, all?: boolean, tab?: ApprovalsCenterTab) => void
  onOpenSession?: () => void
  onDetailOpenChange?: (open: boolean) => void
}) {
  useLiveLocale()

  const { base, overview, global } = useSupervisor()
  const settled = useSettled()
  const [userTab, setUserTab] = useState<PopoverTab | null>(null)
  const [fetchedUnread, setFetchedUnread] = useState<NotificationItem[] | null>(null)
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [detailTarget, setDetailTarget] = useState<DetailTarget | null>(null)

  useEffect(() => {
    onDetailOpenChange?.(detailTarget !== null)
    return () => {
      if (detailTarget !== null) onDetailOpenChange?.(false)
    }
  }, [detailTarget, onDetailOpenChange])

  const pending = (overview?.needs_you ?? []).filter(
    (c) => c.status === 'pending' && !settled.has(askKey(c.request_id)),
  )
  const cards = (global ? pending.filter((c) => isGlobalApprovalProjectId(c.project_id)) : pending)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 5)
  const pendingCount = global
    ? pending.filter((c) => isGlobalApprovalProjectId(c.project_id)).length
    : Math.max(
        0,
        (overview?.needs_you_count ?? pending.length) -
          (overview?.needs_you.filter((c) => settled.has(askKey(c.request_id))).length ?? 0),
      )

  const rawSnapshotUnread = (overview?.unread_notifications ?? []).filter(
    (n) => n.status === 'unread' && (!global || isGlobalApprovalProjectId(n.project_id)),
  )
  const overviewUnread = rawSnapshotUnread.filter((n) => !dismissedIds.has(n.notification_id))
  const unreadItems = (fetchedUnread ?? overviewUnread)
    .filter(
      (n) =>
        n.status === 'unread' &&
        (!global || isGlobalApprovalProjectId(n.project_id)) &&
        !dismissedIds.has(n.notification_id),
    )
    .slice(0, 5)
  const dismissedInSnapshotCount = rawSnapshotUnread.filter((n) =>
    dismissedIds.has(n.notification_id),
  ).length
  const unreadCount = Math.max(
    unreadItems.length,
    Math.max(
      0,
      (overview?.unread_notifications_count ?? rawSnapshotUnread.length) - dismissedInSnapshotCount,
    ),
  )

  useEffect(() => {
    const snapshotIds = new Set(
      (overview?.unread_notifications ?? [])
        .filter((n) => n.status === 'unread' && (!global || isGlobalApprovalProjectId(n.project_id)))
        .map((n) => n.notification_id),
    )
    setDismissedIds((prev) => {
      if (prev.size === 0) return prev
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (snapshotIds.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [overview?.unread_notifications, global])

  const otherPending = global
    ? pending.filter((c) => !isGlobalApprovalProjectId(c.project_id)).length
    : (overview?.other_pending_count ?? 0)
  const otherUnread = overview?.other_unread_notifications_count ?? 0
  const otherCount = otherPending + otherUnread
  const tab: PopoverTab = userTab ?? (pendingCount === 0 && unreadCount > 0 ? 'unread' : 'pending')

  const unreadRefreshKey = (overview?.unread_notifications ?? [])
    .map((n) => `${n.notification_id}:${n.updated_at}`)
    .join(',')

  useEffect(() => {
    if (tab !== 'unread' || !overview) return
    let active = true
    const projectId = !global ? (overview.fleet[0]?.project_id ?? webWorkspace.projectId) : undefined
    void request<NotificationPage>(
      query(base + '/notifications', {
        ...(global ? { scope: 'global' } : { project_id: projectId }),
        status: 'unread',
        limit: '5',
      }),
    )
      .then((res) => {
        if (active && Array.isArray(res.items)) setFetchedUnread(res.items)
      })
      .catch(() => {
        /* Fallback to overview.unread_notifications snapshot. */
      })
    return () => {
      active = false
    }
  }, [tab, base, global, overview?.unread_notifications_count, unreadRefreshKey])

  const markAllRead = () => {
    const targetProjectId = global
      ? GLOBAL_PROJECT_ID
      : (overview?.fleet[0]?.project_id ?? webWorkspace.projectId)
    if (!targetProjectId) return
    void post(base + '/notifications/read', {
      mark_all: true,
      project_id: targetProjectId,
    })
      .then(() => {
        setDismissedIds(new Set(unreadItems.map((n) => n.notification_id)))
        setFetchedUnread([])
        refreshOverview()
      })
      .catch(() => {})
  }

  return (
    <section
      data-component="QuickApprovals"
      data-tab={tab}
      className="flex flex-col bg-paper-100 text-ink-900"
      style={{ maxHeight: 'calc(100dvh - 80px)' }}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 px-3.5 pb-2 pt-3">
        <h2 className="text-[15px] font-semibold tracking-tight text-ink-900">{tr('nav.notifications')}</h2>
        {otherCount > 0 && (
          <button
            type="button"
            onClick={() => show('', true, otherPending === 0 && otherUnread > 0 ? 'unread' : undefined)}
            title={`${otherPending} 待拍板 · ${otherUnread} 未读通知`}
            className="rounded-md border border-paper-400 bg-paper-200 px-2.5 py-1 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-300"
          >
            {tr('supervisor.otherProjects')} {otherCount}
          </button>
        )}
      </div>

      <div className="shrink-0 px-3 pb-2.5">
        <div
          role="tablist"
          aria-label="通知分类"
          className="grid grid-cols-2 gap-1 rounded-lg border border-paper-400 bg-paper-200 p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'pending'}
            onClick={() => setUserTab('pending')}
            className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
              tab === 'pending'
                ? 'bg-accent font-semibold text-paper-100'
                : 'text-ink-600 hover:text-ink-900'
            }`}
          >
            待处理 ({pendingCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'unread'}
            onClick={() => setUserTab('unread')}
            className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
              tab === 'unread'
                ? 'bg-accent font-semibold text-paper-100'
                : 'text-ink-600 hover:text-ink-900'
            }`}
          >
            未读通知 ({unreadCount})
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-3 pb-2">
        <ServiceScope>
          {tab === 'pending' ? (
            <div className="flex flex-col gap-2">
              {cards.length === 0 ? (
                <p className="py-8 text-center text-xs text-ink-500">
                  {tr('supervisor.noPendingApprovals')}
                </p>
              ) : (
                cards.map((c) => (
                  <ApprovalNoticeCard
                    key={c.request_id}
                    card={c}
                    onReview={() => setDetailTarget({ kind: 'approval', card: c })}
                    onOpenDetail={() => setDetailTarget({ kind: 'approval', card: c })}
                    onOpenSession={onOpenSession}
                  />
                ))
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {unreadItems.length > 0 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={markAllRead}
                    className="text-[11px] font-medium text-accent hover:underline"
                  >
                    全部标为已读
                  </button>
                </div>
              )}
              {unreadItems.length === 0 ? (
                <p className="py-8 text-center text-xs text-ink-500">暂无消息</p>
              ) : (
                unreadItems.map((item) => (
                  <NotificationNoticeCard
                    key={item.notification_id}
                    item={item}
                    onMarkedRead={(id) => {
                      setDismissedIds((prev) => {
                        const next = new Set(prev)
                        next.add(id)
                        return next
                      })
                      setFetchedUnread((prev) =>
                        prev ? prev.filter((row) => row.notification_id !== id) : prev,
                      )
                      refreshOverview()
                    }}
                    onOpenDetail={() => setDetailTarget({ kind: 'notification', item })}
                    onOpenTarget={onOpenSession}
                  />
                ))
              )}
            </div>
          )}
        </ServiceScope>
      </div>

      <div className="shrink-0 border-t border-paper-300 p-3">
        <button
          type="button"
          onClick={() => show()}
          className="w-full rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-paper-100 transition-opacity hover:opacity-90"
        >
          {tr('supervisor.openApprovalCenter')}
        </button>
      </div>
      {detailTarget && (
        <NoticeDetailDialog
          target={
            detailTarget.kind === 'approval'
              ? {
                  kind: 'approval',
                  card:
                    overview?.needs_you.find(
                      (c) => c.request_id === detailTarget.card.request_id,
                    ) ?? detailTarget.card,
                }
              : detailTarget
          }
          onClose={() => setDetailTarget(null)}
          onOpenCenter={() => {
            const target = detailTarget
            setDetailTarget(null)
            if (target.kind === 'approval') show(target.card.request_id)
            else show('', false, 'unread')
          }}
          onOpenSession={onOpenSession}
          onMarkedRead={(id) => {
            setDismissedIds((prev) => {
              const next = new Set(prev)
              next.add(id)
              return next
            })
            setFetchedUnread((prev) =>
              prev ? prev.filter((row) => row.notification_id !== id) : prev,
            )
            refreshOverview()
          }}
        />
      )}
    </section>
  )
}
