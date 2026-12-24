import { useEffect, useRef, useState } from 'react'
import type { AssetMeta } from '@shared/ipc'
import { AssetPreview } from '../asset-previews/AssetPreview'

interface Props {
  asset: AssetMeta
  root: string
  index: number
  total: number
  move: (to: number) => void
  close: () => void
  open: () => void
}

export function AssetLightbox({ asset, root, index, total, move, close, open }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!dialog.current?.open || e.metaKey || e.ctrlKey || e.altKey || (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable=true], video, audio'))) return
      const inCanvas = e.target instanceof HTMLElement && Boolean(e.target.closest('[role="region"]'))
      const delta =
        e.key === 'j' || (!inCanvas && e.key === 'ArrowRight')
          ? 1
          : e.key === 'k' || (!inCanvas && e.key === 'ArrowLeft')
            ? -1
            : 0
      if (delta || e.key === 'Escape') {
        e.preventDefault(); e.stopImmediatePropagation()
        if (delta) move(index + delta)
        else close()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [index, move, close])
  const url = window.zen.resolveVaultAssetUrl(root, asset.path)
  return <dialog data-asset-lightbox ref={dialog} aria-modal="true" aria-label={`快速预览 ${asset.name}`} onCancel={close}
    onClick={e => { if (e.target === e.currentTarget) close() }}
    className={`m-auto overflow-hidden bg-paper-50 p-0 text-ink-900 shadow-xl backdrop:bg-black/60 ${
      fullscreen
        ? 'inset-0 h-[100dvh] max-h-none w-screen max-w-none rounded-none border-0'
        : 'h-[85vh] w-[92vw] max-w-6xl rounded-xl border border-paper-300'
    }`}>
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-2.5 border-b border-paper-300 px-4 py-2.5 text-xs">
        <button disabled={index === 0} aria-label="上一项" className="rounded px-1.5 py-0.5 hover:bg-paper-200 disabled:opacity-40" onClick={() => move(index - 1)}>←</button>
        <span className="shrink-0 tabular-nums">{index + 1} / {total}</span>
        <button disabled={index + 1 >= total} aria-label="下一项" className="rounded px-1.5 py-0.5 hover:bg-paper-200 disabled:opacity-40" onClick={() => move(index + 1)}>→</button>
        <strong className="min-w-0 flex-1 truncate" title={asset.path}>{asset.name}</strong>
        {url && <a className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 text-accent hover:bg-paper-200" href={url} download={asset.name}>下载</a>}
        <button
          type="button"
          aria-pressed={fullscreen}
          className="shrink-0 rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 hover:bg-paper-200"
          onClick={() => setFullscreen((v) => !v)}
        >
          {fullscreen ? '还原' : '全屏'}
        </button>
        <button className="shrink-0 rounded-md bg-accent/15 px-2.5 py-1 text-accent hover:bg-accent/25" onClick={open}>在标签页打开</button>
        <button aria-label="关闭预览" className="rounded px-1.5 py-0.5 text-base hover:bg-paper-200" onClick={close}>×</button>
      </header>
      {url ? (
        <AssetPreview
          key={asset.path}
          path={asset.path}
          asset={asset}
          url={url}
          isFullscreen={fullscreen}
          onToggleFullscreen={() => setFullscreen((v) => !v)}
          features={{ allowDownload: false, allowFullscreen: false }}
        />
      ) : (
        <p className="p-4 text-xs text-ink-500">无法解析路径</p>
      )}
    </div>
  </dialog>
}
