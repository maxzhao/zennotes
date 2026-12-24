import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BundleError,
  type BundleInfo,
  type MarkMutation,
  type ReviewMutation
} from '@zennotes/bridge-contract/bundles'
import { captureNavigationContext } from '../lib/navigation-context'

export function useBundleInfo(manifest: string) {
  const [info, setInfo] = useState<BundleInfo | null>(null)
  const [error, setError] = useState('')
  const epoch = useRef(0)
  const alive = useRef(false)
  const refresh = useCallback(async () => {
    const id = ++epoch.current,
      current = captureNavigationContext()
    try {
      const next = await window.zen.getBundleInfo!(manifest)
      if (alive.current && current() && id === epoch.current) {
        setInfo(next)
        setError('')
      }
    } catch (e) {
      if (alive.current && current() && id === epoch.current)
        setError(e instanceof Error ? e.message : '无法加载包信息')
    }
  }, [manifest])
  useEffect(() => {
    alive.current = true
    void refresh()
    const visible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const dir = manifest.slice(0, manifest.lastIndexOf('/') + 1)
    let timer: ReturnType<typeof setTimeout>
    const off = window.zen.onVaultChange((e) => {
      if (e.scope === 'resync' || e.scope === 'vault-settings' || e.path.startsWith(dir)) {
        clearTimeout(timer)
        timer = setTimeout(refresh, 100)
      }
    })
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('online', refresh)
    return () => {
      alive.current = false
      epoch.current++
      clearTimeout(timer)
      off()
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('online', refresh)
    }
  }, [manifest, refresh])
  // Serialize both user and page mutations. A request queued by a detached frame or a former
  // workspace must not be dispatched later. Background reads never supersede a newer receipt.
  const tail = useRef<Promise<unknown>>(Promise.resolve())
  const enqueue = <T>(fn: () => Promise<T>, session?: () => boolean) => {
    const current = captureNavigationContext()
    const run = tail.current.then(() => {
      if (!alive.current || !current() || (session && !session()))
        throw new BundleError('unavailable', '会话已结束')
      return fn()
    })
    tail.current = run.catch(() => {})
    return run
  }
  const review = (input: ReviewMutation) =>
    enqueue(async () => {
      const current = captureNavigationContext()
      try {
        const receipt = await window.zen.mutateBundleReview!(input)
        if (alive.current && current()) {
          ++epoch.current
          setInfo(
            (s) =>
              s && {
                ...s,
                review: receipt.review,
                scopeOk: receipt.review.scope === null || s.scopeHash === receipt.review.scope.hash
              }
          )
          void refresh()
        }
      } catch (e) {
        if (alive.current && current()) void refresh()
        throw e
      }
    })
  const mark = (input: MarkMutation, session?: () => boolean) =>
    enqueue(async () => {
      const current = captureNavigationContext()
      const receipt = await window.zen.mutateBundleMarks!(input)
      if (alive.current && current()) {
        ++epoch.current
        setInfo(
          (s) =>
            s && {
              ...s,
              review: {
                ...s.review,
                drafts: {
                  ...s.review.drafts,
                  [receipt.item]: { marksRev: receipt.marksRev, marks: receipt.marks }
                }
              }
            }
        )
        void refresh()
      }
      return receipt
    }, session)
  return { info, error, refresh, review, mark }
}
