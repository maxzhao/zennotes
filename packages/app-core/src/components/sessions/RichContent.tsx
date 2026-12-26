import { getLocale, t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useProjectAdminServiceReady } from '../../lib/project-files'
import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { LiveToolNode, WebAsset } from '@zennotes/bridge-contract/web-chat'
import { EditorView } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { MergeView } from '@codemirror/merge'
import { renderMarkdown } from '../../lib/markdown'
import { renderMermaidSvg } from '../../lib/mermaid-render'
import { attachInlineDiagramPanZoom } from '../../lib/inline-diagram-pan-zoom'
import { scanBlocks, type Block } from '../../lib/mdxcn/blocks'
import { decorate } from '../../lib/mdxcn/decorate'
import { mountMdxcnPreview } from '../../lib/mdxcn/preview'
import { currentBundleIndex } from '../../bundles'
import { bundleManifestFromHref } from '../../lib/bundle-links'
import { useStore } from '../../store'
import { MediaViewerModal, UnifiedMediaView, type UnifiedMediaKind } from '../media'
import { DiagramViewerModal, type ViewerDiagram, type ViewerDiagramKind } from '../DiagramViewerModal'
import { useChatDisplayPrefs } from './chat-display-prefs'
import {
  openChatFileInTab,
  openChatVaultNote,
  resolveChatFileTabTarget,
  resolveChatLinkTarget,
  type ChatLinkAction,
} from './file-links'
import { openBundle, assetFromPath, localPath } from './actions'
import type { SessionChannel } from './channel'

const Pdf = lazy(() => import('../asset-previews/PdfAssetView'))

export function chatMediaUrl(channel: SessionChannel, path: string, timestamp?: number) {
  return channel.url + '/media?path=' + encodeURIComponent(path) + (timestamp ? '#t=' + timestamp : '')
}

export function mediaKindFromAsset(asset: WebAsset): UnifiedMediaKind | null {
  const mime = asset.mimeType || assetFromPath(asset.path).mimeType
  if (/\.svgz?$/i.test(asset.path) || mime === 'image/svg+xml') return 'svg'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime === 'application/pdf') return 'pdf'
  return null
}

function mediaUrl(channel: SessionChannel, path: string) {
  return channel.url + '/media?path=' + encodeURIComponent(path)
}

function OpenInTabModalAction({
  channel,
  rawPath,
  checkout,
  mediaKind,
  onDone,
}: {
  channel: SessionChannel
  rawPath?: string | null
  checkout?: string | null
  mediaKind?: string
  onDone: () => void
}) {
  const projectAdminReady = useProjectAdminServiceReady()
  const session = channel.state.getState().session
  const tabPath = resolveChatFileTabTarget(rawPath, {
    projectId: session?.project_id,
    checkout: checkout ?? session?.checkout,
    projectAdminReady,
    mediaKind,
  })
  if (!tabPath) return null
  return (
    <button
      type="button"
      className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 hover:bg-paper-200"
      onClick={() => {
        void openChatFileInTab(channel.key, tabPath).catch(channel.report)
        onDone()
      }}
    >
      {getLocale() === 'en-US' ? 'Open in Tab' : '在 Tab 中打开'}
    </button>
  )
}

export function Media({ channel, asset }: { channel: SessionChannel; asset: WebAsset }) {
  useLiveLocale()

  const [popout, setPopout] = useState(false)
  const { path, name } = asset,
    url = chatMediaUrl(channel, path, asset.timestamp),
    kind = mediaKindFromAsset(asset)
  const popoutAction = (
    <OpenInTabModalAction
      channel={channel}
      rawPath={path}
      mediaKind={kind ?? 'download'}
      onDone={() => setPopout(false)}
    />
  )
  if (bundleManifestFromHref(path))
    return (
      <button
        className="zn-session-card text-accent"
        onClick={() => void openBundle(channel.key, path).catch(channel.report)}
      >
        {tr('sessions.openAppInSplit')} {name}
      </button>
    )
  if (kind === 'image' || kind === 'svg')
    return (
      <>
        <button className="my-2 block overflow-hidden rounded-lg" onClick={() => setPopout(true)}>
          <img src={url} alt={name} loading="lazy" className="max-h-80 object-contain" />
        </button>
        {popout && (
          <MediaViewerModal
            title={name}
            subtitle={path !== name ? path : undefined}
            downloadUrl={url}
            downloadName={name}
            headerActions={popoutAction}
            onClose={() => setPopout(false)}
          >
            <UnifiedMediaView
              kind={kind}
              path={path}
              name={name}
              url={url}
              features={{ allowDownload: false, allowFullscreen: false }}
            />
          </MediaViewerModal>
        )}
      </>
    )
  if (kind === 'audio')
    return <audio controls preload="metadata" className="my-2 max-w-full" src={url} aria-label={name} />
  if (kind === 'video')
    return (
      <>
        <div className="zn-chat-media-wrap group relative my-2 inline-block max-w-full">
          <video
            playsInline
            controls
            preload="metadata"
            className="block max-h-96 max-w-full rounded-lg"
            src={url}
            aria-label={name}
          />
          <button
            type="button"
            className="zn-chat-media-popout-btn"
            onClick={() => setPopout(true)}
            title={tr('sessions.playInLargerWindow')}
          >
            {tr('sessions.enlarge')}
          </button>
        </div>
        {popout && (
          <MediaViewerModal
            title={name}
            subtitle={path !== name ? path : undefined}
            downloadUrl={url}
            downloadName={name}
            headerActions={popoutAction}
            onClose={() => setPopout(false)}
          >
            <UnifiedMediaView
              kind="video"
              path={path}
              name={name}
              url={url}
              features={{ showToolbar: false, allowDownload: false, allowFullscreen: false }}
              renderVideo={(videoUrl) => (
                <video
                  playsInline
                  controls
                  autoPlay
                  preload="metadata"
                  className="max-h-full max-w-full"
                  src={videoUrl}
                  aria-label={name}
                />
              )}
            />
          </MediaViewerModal>
        )}
      </>
    )
  if (kind === 'pdf')
    return (
      <>
        <div className="zn-chat-media-wrap group relative my-2 h-96 overflow-hidden rounded-lg border border-paper-300/80">
          <div className="h-full overflow-auto">
            <Suspense fallback={tr('sessions.loadingPdf')}>
              <Pdf
                page={asset.page ?? 1}
                path={path}
                url={url}
                onToggleFullscreen={() => setPopout(true)}
              />
            </Suspense>
          </div>
        </div>
        {popout && (
          <MediaViewerModal
            title={name}
            subtitle={path !== name ? path : undefined}
            downloadUrl={url}
            downloadName={name}
            defaultFullscreen
            headerActions={popoutAction}
            onClose={() => setPopout(false)}
          >
            <UnifiedMediaView
              kind="pdf"
              path={path}
              name={name}
              url={url}
              page={asset.page ?? 1}
              features={{ allowFullscreen: false }}
            />
          </MediaViewerModal>
        )}
      </>
    )
  return (
    <a className="block break-all py-1 text-accent" download={name} href={url}>
      {name}
    </a>
  )
}
export function Diff({ before, after }: { before: string; after: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const extensions = [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping]
    const view = new MergeView({
      a: { doc: before, extensions },
      b: { doc: after, extensions },
      parent: ref.current!,
    })
    return () => view.destroy()
  }, [before, after])
  return <div ref={ref} className="max-h-96 overflow-auto" />
}
export function closeStream(text: string) {
  let fence = '',
    depth = 0
  for (const line of text.split('\n')) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1]
    if (marker) {
      if (!fence) fence = marker
      else if (marker.startsWith(fence)) fence = ''
      continue
    }
    if (fence) continue
    if (/^::[\w-]/.test(line)) depth++
    else if (/^::\s*$/.test(line) && depth) depth--
  }
  return text + (fence ? '\n' + fence : '') + '\n::'.repeat(depth)
}
function sourceActions(text: string) {
  const index = scanBlocks(text)
  const actions: { tag: string; quote: string }[] = []
  if (index) {
    const scan = (blocks: Block[]) =>
      blocks.forEach((b) => {
        if (b.children.length) scan(b.children)
        else if (b.spec) {
          const layout = decorate(index, b)
          for (const item of layout.items)
            actions.push({
              tag: b.tag,
              quote: `> [${layout.caption || b.tag.toUpperCase()}] ${item.text.replace(/^\[[ xX]\]\s*/, '')}`,
            })
        }
      })
    scan(index.blocks)
  }
  return actions
}
const DIAGRAM_PLACEHOLDER_SELECTOR = '.zen-d2, .zen-tikz, .zen-jsxgraph, .zen-function-plot'
const DIAGRAM_SPECS: Array<{ selector: string; attr: string; kind: ViewerDiagramKind }> = [
  { selector: '.mermaid', attr: 'data-mermaid-source', kind: 'mermaid' },
  { selector: '.zen-d2', attr: 'data-d2-source', kind: 'd2' },
  { selector: '.zen-tikz', attr: 'data-tikz-source', kind: 'tikz' },
  { selector: '.zen-jsxgraph', attr: 'data-jsxgraph-source', kind: 'jsxgraph' },
  { selector: '.zen-function-plot', attr: 'data-function-plot-source', kind: 'function-plot' },
]

function ensureDiagramExpandButton(el: HTMLElement, kind: ViewerDiagramKind, source: string) {
  let toolbar = el.querySelector<HTMLElement>(':scope > .zen-diagram-toolbar')
  if (!toolbar) {
    toolbar = document.createElement('div')
    toolbar.className = 'zen-diagram-toolbar'
    el.insertBefore(toolbar, el.firstChild)
  }
  if (toolbar.querySelector('[data-chat-diagram-expand]')) return
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'zn-chat-diagram-expand-btn'
  btn.textContent = tr('sessions.enlarge')
  btn.title = tr('sessions.openFullScreenZoomAndPan')
  btn.setAttribute('aria-label', tr('sessions.enlargeChart'))
  btn.setAttribute('data-chat-diagram-expand', 'true')
  btn.setAttribute('data-diagram-kind', kind)
  btn.setAttribute('data-diagram-source', source)
  toolbar.appendChild(btn)
}

const AUTO_BUNDLE_RE = /(?:^|[\s(`])([^\s`<>()[\]*?]+\/zenbundle\.json)(?=$|[\s)`])/g
const EXCLUDED_VAULT_BUNDLE_RE = /^(?:drafts|artifacts|upload)\//

function normalizeVaultBundlePath(manifest: string): string | null {
  const clean = manifest.replace(/^\.\//, '').replace(/^\/+/, '')
  const vaultRel = clean.startsWith('.maxa/') ? clean.slice('.maxa/'.length) : clean
  if (!vaultRel || !vaultRel.includes('/')) return null
  if (vaultRel.split('/').some((seg) => !seg || seg === '.' || seg === '..' || seg === '...')) {
    return null
  }
  return vaultRel
}

export function extractBundleCandidates(text: string): string[] {
  if (!text.includes('zenbundle.json')) return []
  const byVaultRel = new Map<string, string>()
  for (const m of text.matchAll(AUTO_BUNDLE_RE)) {
    const manifest = bundleManifestFromHref(m[1])
    if (!manifest || !manifest.includes('/')) continue
    const vaultRel = normalizeVaultBundlePath(manifest)
    if (!vaultRel || byVaultRel.has(vaultRel)) continue
    byVaultRel.set(vaultRel, manifest)
  }
  return Array.from(byVaultRel.values())
}

export type SelectItem = (quote: string, send: boolean) => void
export const RichText = memo(function RichText({
  text,
  channel,
  onSelect,
  onOpenFileLink,
  projectRoot,
  streaming = false,
}: {
  text: string
  channel: SessionChannel
  onSelect?: SelectItem
  onOpenFileLink?: (action: ChatLinkAction) => void
  projectRoot?: string | null
  streaming?: boolean
}) {
  useLiveLocale()

  const root = useRef<HTMLDivElement>(null)
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string; relPath?: string } | null>(null)
  const [expandedDiagram, setExpandedDiagram] = useState<ViewerDiagram | null>(null)
  const themeId = useStore((s) => s.themeId)
  const themeMode = useStore((s) => s.themeMode)
  const mathRenderer = useStore((s) => s.mathRenderer)
  const assetFiles = useStore((s) => s.assetFiles)
  const bundleIndex = useStore(currentBundleIndex)
  const [probedBundles, setProbedBundles] = useState<string[]>([])
  const renderDiagramsEnabled = useChatDisplayPrefs((s) => s.renderMermaid)
  const deferDiagrams = streaming || !renderDiagramsEnabled
  const themeKey = `${themeId}:${themeMode}`
  const render = useMemo(() => {
    // Sanitize before insertion. The note renderer already sanitizes HTML; in a chat,
    // additionally never load remote media or permit note-specific active embeds.
    const template = document.createElement('template')
    template.innerHTML = renderMarkdown(text, streaming ? { streaming: true } : undefined)
    template.content
      .querySelectorAll('iframe,object,embed,style,script,source,form')
      .forEach((el) => el.remove())
    template.content.querySelectorAll('[src],[srcset],[poster]').forEach((el) => {
      const path = el.getAttribute('src') ?? ''
      el.removeAttribute('srcset')
      el.removeAttribute('poster')
      el.removeAttribute('src')
      try {
        const resolvedLocal = localPath(path)
        el.setAttribute('src', mediaUrl(channel, resolvedLocal))
        if (el.tagName === 'IMG') {
          el.setAttribute('loading', 'lazy')
          el.setAttribute('data-chat-media-path', resolvedLocal)
          el.classList.add('zn-chat-inline-img')
        }
      } catch {
        el.replaceWith(el.getAttribute('alt') || path)
      }
    })
    template.content.querySelectorAll('a').forEach((a) => {
      const href = (a.getAttribute('href') || '').trim()
      const wikilink = (a.getAttribute('data-wikilink') || '').trim()
      if (/^https?:\/\//i.test(href)) {
        a.rel = 'noopener noreferrer'
        a.target = '_blank'
        return
      }
      a.removeAttribute('href')
      if (wikilink) {
        a.setAttribute('data-chat-link-kind', 'wikilink')
        a.setAttribute('data-chat-link-raw', wikilink)
        a.setAttribute('role', 'button')
        a.setAttribute('tabindex', '0')
        a.classList.add('zn-chat-file-link')
        a.title = tr('sessions.openNoteOrFile0', {0: wikilink})
      } else if (href && !/^(?:javascript|vbscript|data|blob|mailto|tel):/i.test(href)) {
        a.setAttribute('data-chat-link-kind', 'href')
        a.setAttribute('data-chat-link-raw', href)
        a.setAttribute('role', 'button')
        a.setAttribute('tabindex', '0')
        a.classList.add('zn-chat-file-link')
        a.title = tr('sessions.openFile0', {0: href})
      }
    })
    if (deferDiagrams) {
      // Avoid flashing syntax errors on half-streamed diagram fences, or show raw source when disabled.
      for (const spec of DIAGRAM_SPECS) {
        template.content.querySelectorAll<HTMLElement>(spec.selector).forEach((el) => {
          const pre = document.createElement('pre')
          pre.className = 'zn-chat-diagram-pending'
          const code = document.createElement('code')
          code.textContent = el.getAttribute(spec.attr) ?? el.textContent ?? ''
          pre.appendChild(code)
          el.replaceWith(pre)
        })
      }
    }
    const actions = onSelect && text.includes('::') ? sourceActions(text) : []
    template.content.querySelectorAll('.zen-mdxcn-item').forEach((item, i) => {
      if (!actions[i]) return
      item.setAttribute('data-selection', String(i))
      item.setAttribute('role', 'button')
      item.setAttribute('tabindex', '0')
    })
    const bundleCandidates = extractBundleCandidates(text)
    return { html: template.innerHTML, actions, bundleCandidates }
  }, [text, channel, !!onSelect, deferDiagrams, streaming, mathRenderer])

  const indexedBundles = useMemo(() => {
    if (!render.bundleCandidates.length) return { found: [] as string[], toProbe: [] as string[] }
    const assetSet = new Set(assetFiles.map((a) => a.path))
    const found: string[] = []
    const toProbe: string[] = []
    for (const candidate of render.bundleCandidates) {
      const vaultRel = normalizeVaultBundlePath(candidate)
      if (!vaultRel) continue
      const indexed =
        assetSet.has(vaultRel) ||
        (bundleIndex.status === 'ready' && bundleIndex.paths.has(vaultRel))
      if (indexed) {
        found.push(candidate)
      } else if (!streaming && EXCLUDED_VAULT_BUNDLE_RE.test(vaultRel)) {
        toProbe.push(candidate)
      }
    }
    return { found, toProbe }
  }, [render.bundleCandidates, assetFiles, bundleIndex, streaming])

  const probeKey = indexedBundles.toProbe.join('\0')
  useEffect(() => {
    if (!probeKey || typeof fetch !== 'function') {
      setProbedBundles((prev) => (prev.length ? [] : prev))
      return
    }
    let cancelled = false
    const controller = new AbortController()
    const candidates = probeKey.split('\0')
    void Promise.all(
      candidates.map(async (candidate) => {
        const vaultRel = normalizeVaultBundlePath(candidate)
        if (!vaultRel) return null
        try {
          const res = await fetch(chatMediaUrl(channel, `.maxa/${vaultRel}`), {
            method: 'GET',
            headers: { Range: 'bytes=0-0' },
            credentials: 'same-origin',
            signal: controller.signal,
          })
          if (res.body && typeof res.body.cancel === 'function') {
            void res.body.cancel().catch(() => {})
          }
          return res.ok ? candidate : null
        } catch {
          return null
        }
      }),
    ).then((results) => {
      if (cancelled) return
      setProbedBundles(results.filter((p): p is string => !!p))
    })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [channel, probeKey])

  const visibleBundles = useMemo(() => {
    if (!probedBundles.length) return indexedBundles.found
    const allowed = new Set(indexedBundles.toProbe)
    const verified = probedBundles.filter((p) => allowed.has(p))
    return verified.length ? Array.from(new Set([...indexedBundles.found, ...verified])) : indexedBundles.found
  }, [indexedBundles.found, indexedBundles.toProbe, probedBundles])

  useEffect(() => {
    const host = root.current
    if (!host) return
    let cancelled = false
    const unmountMdxcn = mountMdxcnPreview(host)

    if (!deferDiagrams) {
      const mermaidBlocks = Array.from(host.querySelectorAll<HTMLElement>('.mermaid'))
      if (mermaidBlocks.length) {
        void (async () => {
          for (const el of mermaidBlocks) {
            if (cancelled) return
            const source = el.getAttribute('data-mermaid-source') ?? el.textContent ?? ''
            if (!source.trim()) continue
            el.setAttribute('data-mermaid-source', source)
            const result = await renderMermaidSvg(source, 'zen-mermaid-chat')
            if (cancelled || !el.isConnected) return
            el.innerHTML = ''
            const toolbar = document.createElement('div')
            toolbar.className = 'zen-diagram-toolbar'
            const surface = document.createElement('div')
            surface.className = 'zen-diagram-surface'
            el.appendChild(toolbar)
            el.appendChild(surface)
            if (result.ok) {
              surface.innerHTML = result.svg
              attachInlineDiagramPanZoom(surface)
              ensureDiagramExpandButton(el, 'mermaid', source)
            } else {
              const err = document.createElement('pre')
              err.className = 'zen-diagram-error'
              err.textContent = tr('sessions.mermaidError0', {0: result.error})
              surface.replaceChildren(err)
            }
          }
        })()
      }

      if (host.querySelector(DIAGRAM_PLACEHOLDER_SELECTOR)) {
        void import('../../lib/diagram-renderers')
          .then(async ({ renderDiagrams }) => {
            if (cancelled || !host.isConnected) return
            await renderDiagrams(host, { themeKey, expanded: false })
            if (cancelled || !host.isConnected) return
            for (const spec of DIAGRAM_SPECS) {
              if (spec.kind === 'mermaid') continue
              host.querySelectorAll<HTMLElement>(spec.selector).forEach((el) => {
                const src = el.getAttribute(spec.attr) ?? el.dataset.zenDiagramSource ?? ''
                if (src.trim()) ensureDiagramExpandButton(el, spec.kind, src)
              })
            }
          })
          .catch(() => {})
      }

      if (host.querySelector('.zen-typst-math')) {
        void import('../../lib/typst-math-render')
          .then(({ renderTypstMath }) => {
            if (!cancelled && host.isConnected) return renderTypstMath(host)
          })
          .catch(() => {})
      }
    }

    return () => {
      cancelled = true
      unmountMdxcn()
    }
  }, [render.html, deferDiagrams, themeKey])

  function handleClick(target: EventTarget, event?: { preventDefault(): void }) {
    if (!(target instanceof Element)) return
    const expandBtn = target.closest<HTMLElement>('[data-chat-diagram-expand]')
    if (expandBtn) {
      event?.preventDefault()
      const kind = expandBtn.getAttribute('data-diagram-kind') as ViewerDiagramKind | null
      const source = expandBtn.getAttribute('data-diagram-source') || ''
      if (kind && source.trim()) setExpandedDiagram({ kind, source })
      return
    }
    if (target instanceof HTMLImageElement && target.classList.contains('zn-chat-inline-img') && target.src) {
      event?.preventDefault()
      setLightboxImage({
        src: target.src,
        alt: target.alt || '',
        relPath: target.getAttribute('data-chat-media-path') || undefined,
      })
      return
    }
    const fileLink = target.closest<HTMLElement>('[data-chat-link-kind]')
    if (fileLink) {
      event?.preventDefault()
      const kind = fileLink.getAttribute('data-chat-link-kind') === 'wikilink' ? 'wikilink' : 'href'
      const raw = fileLink.getAttribute('data-chat-link-raw') || ''
      const action = resolveChatLinkTarget(raw, kind, {
        projectRoot: projectRoot || channel.state.getState().session?.checkout,
        notes: useStore.getState().notes,
      })
      if (!action) return
      if (action.type === 'note') {
        void openChatVaultNote(channel.key, action.vaultPath, action.anchor).catch(channel.report)
        return
      }
      if (action.type === 'bundle') {
        void openBundle(channel.key, action.relPath).catch(channel.report)
        return
      }
      if (action.type === 'media' && action.mediaKind === 'image') {
        setLightboxImage({
          src: mediaUrl(channel, action.relPath),
          alt: action.label,
          relPath: action.relPath,
        })
        return
      }
      if (action.type === 'media' && action.mediaKind === 'download') {
        const a = document.createElement('a')
        a.href = mediaUrl(channel, action.relPath)
        a.download = action.label
        a.rel = 'noopener noreferrer'
        a.click()
        return
      }
      onOpenFileLink?.(action)
      return
    }
    const item = target.closest<HTMLElement>('.zen-mdxcn-item[data-selection]')
    if (item && onSelect) {
      const action = render.actions[Number(item.dataset.selection)]
      if (action) onSelect(action.quote, ['decision', 'graph-check', 'steps'].includes(action.tag))
    }
  }
  return (
    <>
      <div
        className="zn-chat-markdown markdown-preview"
        ref={root}
        dangerouslySetInnerHTML={{ __html: render.html }}
        onClick={(e) => handleClick(e.target, e)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            if (e.target instanceof Element && e.target.closest('[data-chat-link-kind], .zen-mdxcn-item[data-selection]')) {
              e.preventDefault()
              handleClick(e.target, e)
            }
          }
        }}
      />
      {visibleBundles.map((path) => (
        <Media key={path} asset={assetFromPath(path)} channel={channel} />
      ))}
      {lightboxImage && (
        <MediaViewerModal
          title={lightboxImage.alt || tr('sessions.imagePreview')}
          downloadUrl={lightboxImage.src}
          downloadName={lightboxImage.alt || 'image'}
          headerActions={
            <OpenInTabModalAction
              channel={channel}
              rawPath={lightboxImage.relPath}
              checkout={projectRoot}
              mediaKind="image"
              onDone={() => setLightboxImage(null)}
            />
          }
          onClose={() => setLightboxImage(null)}
        >
          <UnifiedMediaView
            kind={/\.svgz?(?:\?|$)/i.test(lightboxImage.src) ? 'svg' : 'image'}
            path={lightboxImage.alt || 'image'}
            name={lightboxImage.alt || tr('sessions.imagePreview')}
            url={lightboxImage.src}
            features={{ allowDownload: false, allowFullscreen: false }}
          />
        </MediaViewerModal>
      )}
      {expandedDiagram && (
        <DiagramViewerModal
          diagram={expandedDiagram}
          themeKey={themeKey}
          onClose={() => setExpandedDiagram(null)}
        />
      )}
    </>
  )
})
export function Activity({ node, channel }: { node: LiveToolNode; channel: SessionChannel }) {
  useLiveLocale()

  const v = node.view
  return (
    <section className="zn-session-card text-xs" data-status={node.status}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 break-words font-medium">
          {v?.summary || node.summary || node.name}
        </span>
        <small>{v?.right || node.keepalive || node.status}</small>
      </div>
      {node.detail && <p className="text-ink-500">{node.detail}</p>}
      {Array.isArray(v?.blocks) &&
        v.blocks.map((b, i) =>
          b.kind === 'fold' ? (
            <details key={i} open={b.collapsed === false}>
              <summary>{b.title || tr('sessions.details')}</summary>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap">{b.content}</pre>
            </details>
          ) : (
            <RichText key={i} text={b.content} channel={channel} />
          ),
        )}
      {Array.isArray(node.members) &&
        node.members.map((n, i) => <Activity key={n.callId || i} channel={channel} node={n} />)}
      {v?.footer && <small>{v.footer}</small>}
    </section>
  )
}
