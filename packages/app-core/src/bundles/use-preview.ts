import { useCallback, useEffect, useRef, useState } from 'react'
import { BundleError, type BundlePreview } from '@zennotes/bridge-contract/bundles'
import { captureNavigationContext } from '../lib/navigation-context'

const MARGIN = 10 * 60 * 1000
/** Keep capability URLs in component memory only. Never navigate a playing custom page on a timer. */
export function usePreview(
  path: string,
  standalone: boolean,
  custom: boolean,
  probeAsset: (p: BundlePreview) => string | null
) {
  const [preview, setPreview] = useState<BundlePreview | null>(null)
  const [expired, setExpired] = useState(false),
    [error, setError] = useState('')
  const [generation, setGeneration] = useState(0)
  const latest = useRef({ preview, probeAsset, custom })
  latest.current = { preview, probeAsset, custom }
  const busy = useRef(false),
    serial = useRef(0)
  const check = useCallback(
    async (manual: boolean) => {
      if (busy.current) return
      busy.current = true
      const n = ++serial.current,
        current = captureNavigationContext()
      const active = () => n === serial.current && current()
      try {
        const { preview: p, custom, probeAsset } = latest.current
        if (p && !manual) {
          const url = p.url || probeAsset(p)
          const bad =
            url &&
            !(
              await fetch(url, {
                method: 'HEAD',
                cache: 'no-store',
                credentials: 'omit',
                redirect: 'error'
              })
            ).ok
          if (!active()) return
          if (!bad && p.expiresAt - Date.now() > MARGIN) {
            setError('')
            return
          }
          // The iframe still owns this lease. Do not replace its document during
          // playback; give the user a reload action when it actually expires.
          if (custom) {
            if (bad || p.expiresAt <= Date.now()) setExpired(true)
            return
          }
        }
        const next = await window.zen.createBundlePreviewUrl!(
          standalone ? { html: path } : { manifest: path }
        )
        if (active()) {
          setPreview(next)
          setGeneration((x) => x + 1)
          setExpired(false)
          setError('')
        }
      } catch (e) {
        if (active())
          setError(
            e instanceof BundleError && e.code === 'scope_too_broad'
              ? '预览范围过大：请将 HTML 放在至少两层深的目录中。'
              : e instanceof Error
                ? e.message
                : '无法获取预览'
          )
      } finally {
        if (n === serial.current) busy.current = false
      }
    },
    [path, standalone]
  )
  useEffect(() => {
    void check(true)
    const visible = () => {
      if (document.visibilityState === 'visible') void check(false)
    }
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('online', visible)
    return () => {
      ++serial.current
      busy.current = false
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('online', visible)
    }
  }, [check])
  useEffect(() => {
    if (!preview) return
    const timer = setTimeout(
      () => {
        if (document.visibilityState === 'visible') void check(false)
      },
      Math.max(0, preview.expiresAt - Date.now() - MARGIN + 1)
    )
    const expiry = custom
      ? setTimeout(() => setExpired(true), Math.max(0, preview.expiresAt - Date.now()))
      : undefined
    return () => {
      clearTimeout(timer)
      clearTimeout(expiry)
    }
  }, [preview, check, custom])
  return { preview, expired, error, generation, reload: () => check(true) }
}
