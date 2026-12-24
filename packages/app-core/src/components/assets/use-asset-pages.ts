import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { AssetsQueryParams, AssetsQueryResult } from '@shared/ipc'

export const emptyPage: AssetsQueryResult = { items: [], total: 0, countsByKind: {}, nextCursor: null }

export function appendPage(previous: AssetsQueryResult, page: AssetsQueryResult): AssetsQueryResult {
  const seen = new Set(previous.items.map(asset => asset.path))
  return { ...page, items: previous.items.concat(page.items.filter(asset => !seen.has(asset.path))) }
}

export function useAssetPages(params: AssetsQueryParams, scroller: RefObject<HTMLDivElement>, revision: unknown) {
  const [page, setPage] = useState(emptyPage)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const sentinel = useRef<HTMLDivElement>(null)
  const generation = useRef(0)
  const busy = useRef(false)
  const load = useCallback(async (cursor?: string) => {
    if (busy.current) return
    const id = generation.current
    busy.current = true
    setLoading(true)
    setError('')
    try {
      const next = await window.zen.queryAssets({ ...params, limit: 80, cursor })
      if (generation.current !== id) return
      if (cursor && next.nextCursor === cursor) throw new Error('分页游标未前进')
      setPage(prev => cursor ? appendPage(prev, next) : next)
    } catch (err) {
      if (id === generation.current) setError(String(err))
    } finally {
      if (id === generation.current) { busy.current = false; setLoading(false) }
    }
  }, [params])
  useEffect(() => {
    busy.current = false
    setPage(emptyPage)
    void load()
    return () => { generation.current++ }
  }, [load, revision])
  const more = useCallback(() => { if (page.nextCursor) void load(page.nextCursor) }, [load, page.nextCursor])
  useEffect(() => {
    if (loading || error || !sentinel.current || !page.nextCursor || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) more()
    }, { root: scroller.current, rootMargin: '500px 0px' })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [scroller, page.nextCursor, loading, error, more])
  return { page, loading, error, more, sentinel, retry: () => void load(page.nextCursor ?? undefined) }
}

/** Window by complete rows so grid column changes don't fragment the list. */
export function useAssetWindow(ref: RefObject<HTMLDivElement>, grid: boolean, count: number) {
  const [frame, setFrame] = useState({ width: 640, height: 640, top: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let raf = 0
    const measure = () => {
      if (!raf) raf = requestAnimationFrame(() => {
        raf = 0
        setFrame({ width: el.clientWidth, height: el.clientHeight, top: el.scrollTop })
      })
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(el)
    el.addEventListener('scroll', measure, { passive: true })
    return () => { observer?.disconnect(); el.removeEventListener('scroll', measure); if (raf) cancelAnimationFrame(raf) }
  }, [ref])
  const columns = grid ? Math.max(1, Math.floor(frame.width / 200)) : 1
  const height = grid ? 184 : 40
  const rows = Math.ceil(count / columns)
  const start = Math.max(0, Math.min(rows - 1, Math.floor(frame.top / height)) - 4)
  const end = Math.min(rows, start + Math.ceil(frame.height / height) + 10)
  return { start: start * columns, end: end * columns, style: {
    display: 'grid', gridTemplateColumns: `repeat(${columns},minmax(0,1fr))`, gridAutoRows: height,
    paddingTop: start * height, paddingBottom: (rows - end) * height
  } }
}
