import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useEffect, useState, useRef } from 'react'
import type { Page } from '@zennotes/bridge-contract/supervisor'
import { Choices, usePlane } from './controls'
import { query, request } from './feed'

type Slice<T> = Omit<Page<T>, 'next_cursor'> & { next_cursor?: string | null; oldest_id?: number | null }
type Paging = { has_more: boolean; total_count: number; items: unknown[]; loading: boolean; more: () => void }

// Keep a loaded window across SSE invalidations. Rebuild the cursor chain from
// the head on refresh; never append a response from a previous filter/scope.
export function usePages<T, P extends Slice<T> = Page<T>>(
  path: string,
  params: Record<string, string | null | undefined> = {},
  reverse = false,
  refreshKey?: unknown,
) {
  const { base, data: revision } = usePlane()
  const url = path ? query(base + path, params) : ''
  const [window, setWindow] = useState<{
    url: string
    pages: P[]
    loading: boolean
    error?: string
    snapshot?: typeof revision
  }>()
  const last = useRef(window)
  const [step, advance] = useState(0)
  const append = useRef(false)
  useEffect(() => {
    if (!url) {
      last.current = undefined
      setWindow(undefined)
      return
    }
    let settled = false
    const controller = new AbortController()
    const { signal } = controller
    const previous = last.current?.url === url ? last.current.pages : []
    const adding = append.current && previous.length > 0 && last.current?.snapshot === revision
    append.current = false
    const target = adding ? previous.length + 1 : Math.max(previous.length, 1)
    setWindow({ url, pages: previous, loading: true, snapshot: adding ? revision : undefined })
    async function load() {
      const pages = adding ? [...previous] : ([] as P[])
      try {
        while (pages.length < target) {
          const tail = pages.at(-1)
          const cursor = reverse ? tail?.oldest_id : tail?.next_cursor
          if (tail && (!tail.has_more || !cursor)) break
          const next = cursor
            ? url +
              (url.includes('?') ? '&' : '?') +
              new URLSearchParams({ [reverse ? 'before_id' : 'cursor']: String(cursor) })
            : url
          const page = await request<P>(next, { signal })
          if (signal.aborted) return
          pages.push(page)
        }
        last.current = { url, pages, loading: false, snapshot: revision }
        setWindow(last.current)
      } catch (error) {
        if (!signal.aborted)
          setWindow({ url, pages: previous, loading: false, error: (error as Error).message })
      } finally {
        settled = true
      }
    }
    void Promise.resolve().then(() => {
      if (!signal.aborted) return load()
    })
    return () => {
      if (!settled) controller.abort()
    }
  }, [url, revision, step, reverse, refreshKey])
  const current = window?.url === url ? window : undefined
  const pages = current?.pages ?? []
  const items = (reverse ? [...pages].reverse() : pages).flatMap((page) => page.items)
  return {
    // Invalidate dependent reads during render, before the reload effect sets loading.
    fresh: current?.snapshot === revision,
    data: pages[0],
    items,
    has_more: pages.at(-1)?.has_more === true,
    total_count: pages[0]?.total_count ?? items.length,
    error: current?.error,
    loading: !!current?.loading,
    more() {
      if (!current?.loading) {
        append.current = true
        advance((n) => n + 1)
      }
    },
  }
}
export function LoadMoreBar({ page }: { page: Paging }) {
  useLiveLocale()

  return page.has_more ? (
    <button type="button" disabled={page.loading} onClick={page.more}>
      {tr('supervisor.loadMoreShowing')} {page.items.length} {tr('supervisor.item')} {page.total_count} {tr('supervisor.items2')}
    </button>
  ) : null
}
export function Search({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (q: string) => void
}) {
  return (
    <input
      type="search"
      aria-label={label}
      placeholder={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}
export function useHistoryFilters(label: string, useToolbar = true) {
  const { filter } = usePlane()
  const [q, search] = useState(''),
    [days, setDays] = useState('')
  return {
    params: { q: q.trim() || (useToolbar ? filter : ''), days },
    controls: (
      <div className="sv-row">
        <Search label={label} value={q} onChange={search} />
        <Choices labels={{ '7': tr('supervisor.7Days'), '30': tr('supervisor.30Days'), '': tr('sessions.all') }} value={days} onChange={setDays} />
      </div>
    ),
  }
}
