import { useEffect, useLayoutEffect, useRef } from 'react'
import {
  BundleError,
  type BundleInfo,
  type BundlePreview,
  type MarkMutation,
  type MarkReceipt
} from '@zennotes/bridge-contract/bundles'
import { assetUrl, markBudget, pageMark, pagePrefs, readPrefs } from './page-protocol'

type Props = {
  info: BundleInfo
  preview: BundlePreview
  vaultId: string
  selected: string | null
  canMark: boolean
  focus: (id: string) => void
  mark: (request: MarkMutation, active: () => boolean) => Promise<MarkReceipt>
}
export function BundleFrame(props: Props) {
  const frame = useRef<HTMLIFrameElement>(null),
    port = useRef<MessagePort | null>(null)
  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
  })
  const previous = useRef(props.info.review.drafts)
  useEffect(() => {
    port.current?.postMessage({ t: 'focus', id: props.selected })
  }, [props.selected])
  useEffect(() => {
    const drafts = props.info.review.drafts
    for (const [item, draft] of Object.entries(drafts)) {
      if (previous.current[item]?.marksRev !== draft.marksRev)
        port.current?.postMessage({ t: 'marks', item, ...draft })
    }
    previous.current = drafts
  }, [props.info.review.drafts])
  useLayoutEffect(() => {
    const node = frame.current!
    const prefsPath = `zb:prefs:${props.vaultId}:${props.info.manifest.slice(0, props.info.manifest.lastIndexOf('/'))}`
    const close = () => {
      port.current?.close()
      port.current = null
    }
    // The v1 page retries hello until init and closes its port on pagehide.
    // Do not settle a new document's ready promise before its load boundary.
    let awaitingLoad = true
    let budget = markBudget()
    const hello = (e: MessageEvent) => {
      const peer = node.contentWindow
      if (
        awaitingLoad ||
        !peer ||
        e.source !== peer ||
        e.origin !== 'null' ||
        e.data?.zb !== 'hello' ||
        e.data.v !== 1
      )
        return
      close()
      const { port1, port2 } = new MessageChannel()
      port.current = port1
      const active = () => port.current === port1
      port1.addEventListener('close', () => {
        // Ignore close notifications from a replaced port, or from a frame
        // whose load already revoked it. Only the current peer can disarm us.
        if (active()) {
          port.current = null
          awaitingLoad = true
        }
      })
      port1.onmessage = async ({ data: msg }) => {
        if (!active() || !msg || typeof msg !== 'object') return
        const { info, focus, canMark, mark } = latest.current
        if (msg.t === 'focus') {
          if (info.items.some((i) => i.id === msg.id)) focus(msg.id)
          return
        }
        const isMark = ['mark.add', 'mark.update', 'mark.delete'].includes(msg.t)
        if (!isMark && !['prefs.get', 'prefs.set', 'prefs.delete'].includes(msg.t)) return
        const result = {
          t: isMark ? 'mark.result' : 'prefs.result',
          reqId: typeof msg.reqId === 'string' ? msg.reqId.slice(0, 64) : null
        }
        try {
          if (isMark) {
            if (!canMark) throw new BundleError('unavailable', '只读')
            if (!budget()) throw new BundleError('rate_limited', 'rate_limited')
            const { marksRev, marks } = await mark(pageMark(info, msg), active)
            if (active()) port1.postMessage({ ...result, ok: true, marksRev, marks })
          } else
            port1.postMessage({
              ...result,
              ok: true,
              value: pagePrefs(localStorage, prefsPath, msg)
            })
        } catch (e) {
          if (active())
            port1.postMessage({
              ...result,
              ok: false,
              code: e instanceof BundleError ? e.code : 'unavailable'
            })
        }
      }
      const { info, preview, selected, canMark } = latest.current
      let prefs: Record<string, unknown> = {}
      try {
        prefs = readPrefs(localStorage, prefsPath)
      } catch {
        /* storage may be unavailable */
      }
      peer.postMessage({ zb: 'port', v: 1 }, '*', [port2])
      port1.postMessage({
        t: 'init',
        v: 1,
        focus: selected,
        caps: { mark: canMark, prefs: true },
        prefs,
        bundle: {
          manifest: info.manifest,
          title: info.bundle.title,
          items: info.bundle.items.map((item) => {
            const live = info.items.find((i) => i.id === item.id)!,
              sha = live.sha256 ?? item.sha256
            return {
              id: item.id,
              label: item.label ?? item.id,
              kind: live.kind,
              review: live.review,
              sha16: sha.slice(0, 16),
              url: assetUrl(preview.root, item.asset, sha)
            }
          })
        }
      })
    }
    const onLoad = () => {
      close()
      awaitingLoad = false
      budget = markBudget()
    }
    node.addEventListener('load', onLoad)
    window.addEventListener('message', hello)
    return () => {
      close()
      node.removeEventListener('load', onLoad)
      window.removeEventListener('message', hello)
    }
  }, [props.info.manifest, props.vaultId])
  return (
    <iframe
      ref={frame}
      src={props.preview.url!}
      title={props.info.bundle.title}
      sandbox="allow-scripts allow-downloads"
      allow="fullscreen"
      referrerPolicy="no-referrer"
      className="min-h-0 w-full flex-1 border-0 bg-paper-50"
    />
  )
}
