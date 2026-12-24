import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { BundleInfo, BundleKind } from '@zennotes/bridge-contract/bundles'
import { ChevronLeftIcon, ChevronRightIcon, MaximizeIcon, MinimizeIcon } from '../components/icons'
import { usePreviewFullscreen } from './use-preview-fullscreen'
import { assetUrl } from './page-protocol'
import { useBundleInfo } from './use-bundle-info'
import { usePreview } from './use-preview'
import { BundleFrame } from './BundleFrame'
import { ReviewPanel } from './ReviewPanel'
import { ModelPreview } from './ModelPreview'

type PreviewState = ReturnType<typeof usePreview>

function previewProblem(state: PreviewState) {
  return state.error || (state.expired ? '预览已过期，点击重新载入' : null)
}

function PreviewStatus({ message, reload }: { message: string; reload: PreviewState['reload'] }) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-1 text-xs text-ink-600">
      <span role="status">{message}</span>
      <button
        type="button"
        className="rounded px-2 py-1 hover:bg-paper-200"
        onClick={() => void reload()}
      >
        重新载入
      </button>
    </div>
  )
}
export function SandboxHtmlView({ path }: { path: string }) {
  const state = usePreview(path, true, true, () => null)
  return (
    <>
      <PreviewStatus
        message={previewProblem(state) || (state.preview ? '沙箱预览' : '正在获取预览…')}
        reload={state.reload}
      />
      {state.preview?.url && (
        <iframe
          key={state.generation}
          title={path}
          src={state.preview.url}
          sandbox="allow-scripts allow-downloads"
          referrerPolicy="no-referrer"
          className="min-h-64 w-full flex-1 border-0"
        />
      )}
    </>
  )
}
function NativeAsset({
  src,
  root,
  kind,
  label,
  selected,
  select
}: {
  src: string
  root: string
  kind: BundleKind
  label: string
  selected: boolean
  select: () => void
}) {
  const media = useRef<HTMLMediaElement | null>(null)
  // Set src after recording the old position, before the browser can reset it.
  useLayoutEffect(() => {
    const node = media.current
    if (!node) return
    const time = node.currentTime,
      playing = !node.paused
    const restore = () => {
      if (time) node.currentTime = Math.min(time, node.duration || time)
      if (playing) void node.play().catch(() => {})
    }
    node.addEventListener('loadedmetadata', restore, { once: true })
    node.src = src
    return () => node.removeEventListener('loadedmetadata', restore)
  }, [src])
  const setRef = (el: HTMLMediaElement | null) => {
    media.current = el
  }
  if (kind === 'audio')
    return (
      <audio
        aria-label={label}
        ref={setRef}
        className="w-full"
        controls
        preload="metadata"
        onPlay={select}
      />
    )
  if (kind === 'video')
    return (
      <video
        aria-label={label}
        ref={setRef}
        className="max-h-96 max-w-full"
        controls
        preload="metadata"
        onPlay={select}
      />
    )
  if (kind === 'image' || kind === 'sprite')
    return <img className="max-h-96 max-w-full object-contain" src={src} alt={label} />
  const download = (
    <a href={src} download className="text-accent underline">
      下载 {label}
    </a>
  )
  if (kind !== 'model' || !/\.(glb|gltf)\?/i.test(src)) return download
  // Only the selected model holds a WebGL context, even for large collections.
  return (
    <div className="space-y-2 text-sm">
      {selected ? (
        <ModelPreview key={src} root={root} src={src} label={label} />
      ) : (
        <button type="button" className="mr-3 rounded bg-paper-200 px-2 py-1" onClick={select}>
          预览模型
        </button>
      )}
      {download}
    </div>
  )
}
export function BundleView({ manifest, vaultId }: { manifest: string; vaultId: string }) {
  const state = useBundleInfo(manifest)
  if (!state.info)
    return (
      <div role="status" className="p-4">
        {state.error || '正在加载预览包…'}{' '}
        {state.error && <button onClick={() => void state.refresh()}>重试</button>}
      </div>
    )
  return <BundleWorkspace info={state.info} data={state} vaultId={vaultId} />
}
function ReviewToggle({
  info,
  panelId,
  collapsed,
  toggle
}: {
  info: BundleInfo
  panelId: string
  collapsed: boolean
  toggle: () => void
}) {
  const pending = info.items.filter(
    (item) =>
      item.review === 'required' &&
      (!item.exists ||
        item.sha256 !== item.manifestSha256 ||
        info.review.items[item.id]?.sha256 !== item.sha256)
  ).length
  const marks = info.items.reduce(
    (sum, item) => sum + (info.review.drafts[item.id]?.marks.length ?? 0),
    0
  )
  const label = `${collapsed ? '展开' : '收起'}人工验收栏，待审 ${pending} 项，标注 ${marks} 条`
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-controls={panelId}
      aria-expanded={!collapsed}
      onClick={toggle}
      className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-bl-lg border-t border-paper-300 px-1 py-2 hover:bg-paper-200"
    >
      {collapsed ? <ChevronLeftIcon aria-hidden /> : <ChevronRightIcon aria-hidden />}
      {collapsed ? '验收' : '收起'}
      {collapsed && (
        <>
          <span className="rounded bg-accent/10 px-1 text-accent">待审 {pending}</span>
          <span className="rounded bg-paper-200 px-1">标注 {marks}</span>
        </>
      )}
    </button>
  )
}
function BundleWorkspace({
  info,
  data,
  vaultId
}: {
  info: BundleInfo
  data: ReturnType<typeof useBundleInfo>
  vaultId: string
}) {
  const [chosen, choose] = useState<string | null>(null),
    [offered, offer] = useState<string | null>(null),
    [dirty, setDirty] = useState(false)
  const selected = info.items.some((i) => i.id === chosen)
    ? chosen!
    : (info.items.find((i) => i.review === 'required')?.id ?? info.items[0].id)
  const [binding, bind] = useState({ generation: 0, version: '' })
  const panelId = useId()
  const [collapsed, setCollapsed] = useState(false)
  const { viewport, mode, toggle } = usePreviewFullscreen()
  const expanded = mode !== 'normal'
  const screenLabel = expanded ? '退出全屏预览 (Esc)' : '全屏预览'
  const custom = !!info.bundle.entry
  const state = usePreview(info.manifest, false, custom, (p) => {
    const live = info.items.find((i) => i.exists && i.sha256),
      asset = info.bundle.items.find((i) => i.id === live?.id)
    return asset && live?.sha256 ? assetUrl(p.root, asset.asset, live.sha256) : null
  })
  useLayoutEffect(() => {
    if (state.generation !== binding.generation)
      bind({ generation: state.generation, version: info.manifestVersion })
  }, [state.generation, binding.generation, info.manifestVersion])
  const select = (id: string) => {
    choose(id)
    offer(null)
  }
  const focus = (id: string) => {
    if (id === selected) return
    if (dirty) offer(id)
    else select(id)
  }
  const canWrite = window.zen.getCapabilities().supportsBundleReview === true && !data.error
  const notice =
    previewProblem(state) ||
    (custom &&
      state.preview &&
      (!state.preview.url
        ? '入口文件不存在'
        : binding.version !== info.manifestVersion
          ? '清单已更新，重新载入预览后可评审。'
          : null))
  const current =
    !!state.preview &&
    !state.expired &&
    !state.error &&
    (!custom || (!!state.preview.url && binding.version === info.manifestVersion))
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto md:flex-row">
      <section
        ref={viewport}
        className={`flex min-h-64 min-w-0 flex-1 flex-col ${
          mode === 'window' ? 'fixed inset-0 z-popover' : 'relative'
        } ${expanded ? 'bg-paper-50 [&_canvas]:h-[calc(100dvh-10rem)]' : ''}`}
      >
        {notice && <PreviewStatus message={notice} reload={state.reload} />}
        {data.error && (
          <p role="alert">
            {data.error} <button onClick={() => void data.refresh()}>重试</button>
          </p>
        )}
        {offered && (
          <p role="status" className="bg-paper-200 p-2 text-sm">
            有未保存输入。页面请求切换至 {offered}。{' '}
            <button className="text-accent" onClick={() => select(offered)}>
              切换并保留草稿
            </button>{' '}
            <button onClick={() => offer(null)}>忽略</button>
          </p>
        )}
        {custom && state.preview?.url && (
          <BundleFrame
            key={state.generation}
            preview={state.preview}
            info={info}
            vaultId={vaultId}
            selected={selected}
            canMark={canWrite && !!info.bundle.review && current}
            focus={focus}
            mark={data.mark}
          />
        )}
        {!custom && state.preview && (
          <div className="flex-1 space-y-3 overflow-auto p-3">
            {info.bundle.items.map((i) => {
              const live = info.items.find((l) => l.id === i.id)!,
                label = i.label ?? i.id
              return (
                <article key={i.id} className="space-y-2 rounded border border-paper-300 p-3">
                  <button className="font-medium" onClick={() => select(i.id)}>
                    {label}
                  </button>
                  {(!live.exists || live.sha256 !== i.sha256) && <p>清单过期，需 Agent 重新生成</p>}
                  {live.exists && live.sha256 && (
                    <NativeAsset
                      root={state.preview!.root}
                      selected={selected === i.id}
                      kind={live.kind}
                      label={label}
                      select={() => select(i.id)}
                      src={assetUrl(state.preview!.root, i.asset, live.sha256)}
                    />
                  )}
                </article>
              )
            })}
          </div>
        )}
        <div className="absolute right-0 top-1/2 z-10 flex -translate-y-1/2 flex-col rounded-l-lg border border-r-0 border-paper-300 bg-paper-50/95 text-xs text-ink-700 shadow-md">
          <button
            type="button"
            aria-label={screenLabel}
            title={screenLabel}
            aria-pressed={expanded}
            onClick={() => void toggle()}
            className="flex min-h-11 min-w-11 flex-col items-center justify-center gap-1 rounded-l-lg px-2 py-2 hover:bg-paper-200"
          >
            {expanded ? <MinimizeIcon aria-hidden /> : <MaximizeIcon aria-hidden />}
            {expanded ? '退出' : '全屏'}
          </button>
          {info.bundle.review && !expanded && (
            <ReviewToggle
              info={info}
              panelId={panelId}
              collapsed={collapsed}
              toggle={() => setCollapsed((value) => !value)}
            />
          )}
        </div>
      </section>
      {info.bundle.review && (
        <ReviewPanel
          id={panelId}
          hidden={collapsed || expanded}
          info={info}
          selected={selected}
          select={select}
          writable={canWrite}
          previewCurrent={current}
          mark={data.mark}
          review={data.review}
          dirty={setDirty}
        />
      )}
    </div>
  )
}
