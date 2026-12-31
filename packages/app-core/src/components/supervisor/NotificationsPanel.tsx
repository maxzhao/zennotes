import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  NotificationItem,
  NotificationKind,
  NotificationPage,
  NotificationsCleanupResult,
} from '@zennotes/bridge-contract/supervisor'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { projectLabel, usePlane } from './controls'
import { post, query, request } from './feed'
import { NotificationNoticeCard } from './NoticeCard'

const KIND_LABELS: Record<NotificationKind | '', string> = {
  '': '全部',
  daily_report: '昨日汇报',
  run_failed: '定时任务异常',
  minutes: '纪要归档',
  run_notice: '后台通知',
}

export function NotificationsPanel({
  statusMode,
}: {
  statusMode: 'unread' | 'all'
}): JSX.Element {
  useLiveLocale()
  const { base, project, filter, id: targetId, data, run, busy } = usePlane()
  const listRef = useRef<HTMLDivElement>(null)
  const [highlightedId, setHighlightedId] = useState<string>('')
  const [kind, setKind] = useState<NotificationKind | ''>('')
  const [search, setSearch] = useState('')
  const [items, setItems] = useState<NotificationItem[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [cleanupOpen, setCleanupOpen] = useState(false)
  const [cleanupScope, setCleanupScope] = useState<'read' | 'all'>('read')
  const [cleanupDays, setCleanupDays] = useState<string>('7')
  const [preview, setPreview] = useState<NotificationsCleanupResult | null>(null)
  const [previewError, setPreviewError] = useState('')

  const q = search.trim() || filter.trim()
  const loadPage = useCallback(
    async (cursor?: string | null, append = false) => {
      if (!append) setLoading(true)
      setError('')
      try {
        const res = await request<NotificationPage>(
          query(base + '/notifications', {
            project_id: project?.project_id,
            status: statusMode,
            kind: kind || undefined,
            q: q || undefined,
            limit: '20',
            cursor: cursor || undefined,
          }),
        )
        setItems((prev) => (append ? [...prev, ...res.items] : res.items))
        setNextCursor(res.next_cursor)
        setUnreadCount(res.unread_count)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
      }
    },
    [base, project?.project_id, statusMode, kind, q],
  )

  useEffect(() => {
    void loadPage(null, false)
  }, [loadPage, data.unread_notifications_count])

  useEffect(() => {
    if (!targetId || loading) {
      setHighlightedId('')
      return
    }
    const exists = items.some((item) => item.notification_id === targetId)
    if (!exists) return
    setHighlightedId(targetId)
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(targetId)
        : targetId.replace(/["\\]/g, '\\$&')
    const el = listRef.current?.querySelector<HTMLElement>(`[data-notification-id="${escaped}"]`)
    el?.scrollIntoView?.({ block: 'center' })
    const timer = window.setTimeout(() => {
      setHighlightedId((cur) => (cur === targetId ? '' : cur))
    }, 2400)
    return () => window.clearTimeout(timer)
  }, [targetId, loading, items])

  useEffect(() => {
    if (!cleanupOpen) {
      setPreview(null)
      setPreviewError('')
      return
    }
    let active = true
    setPreview(null)
    setPreviewError('')
    void post<NotificationsCleanupResult>(base + '/notifications/cleanup', {
      status_scope: cleanupScope,
      project_id: project?.project_id ?? null,
      older_than_days: cleanupDays ? Number(cleanupDays) : undefined,
      dry_run: true,
      confirm: false,
    })
      .then((res) => {
        if (active) setPreview(res)
      })
      .catch((err) => {
        if (active) setPreviewError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      active = false
    }
  }, [cleanupOpen, cleanupScope, cleanupDays, base, project?.project_id])

  const markAllRead = () => {
    run(async () => {
      await post(`${base}/notifications/read`, {
        mark_all: true,
        ...(project?.project_id ? { project_id: project.project_id } : {}),
      })
      await loadPage(null, false)
      return '已全部标为已读'
    })
  }

  const confirmCleanup = () => {
    if (!preview || preview.matched <= 0) return
    run(async () => {
      const res = await post<NotificationsCleanupResult>(base + '/notifications/cleanup', {
        status_scope: cleanupScope,
        project_id: project?.project_id ?? null,
        older_than_days: cleanupDays ? Number(cleanupDays) : undefined,
        dry_run: false,
        confirm: true,
      })
      setCleanupOpen(false)
      await loadPage(null, false)
      return `已清理 ${res.deleted} 条通知`
    })
  }

  return (
    <div className="flex flex-col gap-3 text-ink-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(Object.keys(KIND_LABELS) as (NotificationKind | '')[]).map((k) => {
            const active = kind === k
            return (
              <button
                key={k || 'all'}
                type="button"
                aria-pressed={active}
                onClick={() => setKind(k)}
                className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'border-accent bg-accent text-paper-100'
                    : 'border-paper-400 bg-paper-200 text-ink-700 hover:bg-paper-300'
                }`}
              >
                {KIND_LABELS[k]}
              </button>
            )
          })}
        </div>
        <div className="flex items-center gap-2">
          {unreadCount > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={markAllRead}
              className="rounded-md border border-paper-400 bg-paper-200 px-2.5 py-1 text-xs font-medium text-ink-800 hover:bg-paper-300 disabled:opacity-50"
            >
              全部标为已读
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => setCleanupOpen((v) => !v)}
            className="rounded-md border border-paper-400 bg-paper-200 px-2.5 py-1 text-xs font-medium text-ink-800 hover:bg-paper-300 disabled:opacity-50"
          >
            清理通知
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="search"
          aria-label="搜索通知"
          placeholder="搜索通知标题或摘要…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-w-0 flex-1 rounded-md border border-paper-400 bg-paper-50 px-2.5 py-1.5 text-xs text-ink-900 placeholder:text-ink-500 focus:border-accent focus:outline-none"
        />
      </div>

      {cleanupOpen && (
        <div
          role="region"
          aria-label="清理通知确认"
          className="flex flex-col gap-2 rounded-lg border border-paper-400 bg-paper-200/80 p-3 text-xs"
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-ink-900">
              范围：{project ? projectLabel(project) : '全部项目'}
            </span>
            <label className="inline-flex items-center gap-1">
              <span>状态</span>
              <select
                aria-label="清理状态范围"
                value={cleanupScope}
                onChange={(e) => setCleanupScope(e.target.value as 'read' | 'all')}
                className="rounded border border-paper-400 bg-paper-100 px-1.5 py-0.5 text-ink-900"
              >
                <option value="read">仅已读通知</option>
                <option value="all">全部通知</option>
              </select>
            </label>
            <label className="inline-flex items-center gap-1">
              <span>时间</span>
              <select
                aria-label="清理时间范围"
                value={cleanupDays}
                onChange={(e) => setCleanupDays(e.target.value)}
                className="rounded border border-paper-400 bg-paper-100 px-1.5 py-0.5 text-ink-900"
              >
                <option value="7">7 天前</option>
                <option value="30">30 天前</option>
                <option value="">全部时间</option>
              </select>
            </label>
          </div>
          <p role="status" className="text-ink-700">
            {previewError
              ? previewError
              : !preview
                ? '正在预览匹配数量…'
                : preview.matched > 0
                  ? `精确命中 ${preview.matched} 条通知，删除后无法恢复。`
                  : '当前筛选下没有可清理的通知。'}
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCleanupOpen(false)}
              className="rounded-md border border-paper-400 bg-paper-100 px-2.5 py-1 text-ink-800 hover:bg-paper-300"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy || !preview || preview.matched <= 0}
              onClick={confirmCleanup}
              className="rounded-md bg-danger px-2.5 py-1 font-medium text-paper-100 disabled:opacity-50"
            >
              确认清理
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}

      {loading && items.length === 0 ? (
        <p className="py-6 text-center text-xs text-ink-500">读取中…</p>
      ) : items.length === 0 ? (
        <p className="py-8 text-center text-xs text-ink-500">暂无消息</p>
      ) : (
        <div ref={listRef} className="flex flex-col gap-2">
          {items.map((item) => {
            const isTarget = highlightedId === item.notification_id
            return (
              <div
                key={item.notification_id}
                data-notification-highlighted={isTarget ? 'true' : undefined}
                className={isTarget ? 'rounded-[11px] ring-2 ring-accent ring-offset-1 ring-offset-paper-100' : undefined}
              >
                <NotificationNoticeCard
                  item={item}
                  onMarkedRead={(id) => {
                    if (statusMode === 'unread') {
                      setItems((prev) => prev.filter((row) => row.notification_id !== id))
                    } else {
                      setItems((prev) =>
                        prev.map((row) => (row.notification_id === id ? { ...row, status: 'read' } : row)),
                      )
                    }
                  }}
                />
              </div>
            )
          })}
        </div>
      )}

      {nextCursor && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadPage(nextCursor, true)}
          className="w-full rounded-md border border-paper-400 bg-paper-200 px-3 py-1.5 text-xs font-medium text-ink-800 hover:bg-paper-300 disabled:opacity-50"
        >
          加载更多
        </button>
      )}
    </div>
  )
}
