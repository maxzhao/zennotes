import { useEffect, useMemo, useRef, useState } from 'react'
import { useAssetPages, useAssetWindow } from './assets/use-asset-pages'
import { AssetLightbox } from './assets/AssetLightbox'
import { referencingNotes } from './asset-previews/asset-data'
import { MediaPlayer } from './asset-previews/AssetPreview'
import { useTabUiState } from '../lib/tab-ui-state'
import { usePaneScroll } from '../lib/use-tab-scroll-memory'
import type { AssetMeta } from '@shared/ipc'
import { useStore, type AssetSortColumn, type AssetSortOrder } from '../store'
import { absoluteVaultPath, copyMenuItem } from '../lib/copy-item'
import { toProjectRelativePath } from '../lib/vault-layout'
import { assetTabPath } from '../lib/asset-tabs'
import { focusEditorNormalMode } from '../lib/editor-focus'
import { confirmMoveToTrash } from '../lib/confirm-trash'
import { promptApp } from '../lib/prompt-requests'
import { naturalCompare } from '../lib/natural-sort'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { DocumentIcon, ImageIcon, ListIcon, PaperclipIcon, SearchIcon, SortIcon, TrashIcon } from './icons'
import { HoverCard, HoverCardContent } from './ui/HoverCard'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`
}

function formatDate(ms: number): string {
  const d = new Date(ms)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: sameYear ? undefined : 'numeric'
  })
}

// Shared column template for the header + every row, so columns line up:
// name (flex) · used · type · size · modified · action.
const ASSET_ROW_GRID =
  'grid grid-cols-[minmax(0,1fr)_6rem_4rem_5rem_5rem_1.75rem] items-center gap-4'

// Which column the Assets list is sorted by. (#460)
export type AssetSortKey = AssetSortColumn
export interface AssetSort {
  key: AssetSortKey
  dir: 'asc' | 'desc'
}

/** Split the stored `<column>-<dir>` preference into the shape `sortAssets`
 *  takes. The value is validated in the store, so a bad split can't reach
 *  here; fall back to the default anyway rather than sorting by `undefined`. (#473) */
export function parseAssetSortOrder(order: AssetSortOrder): AssetSort {
  const at = order.lastIndexOf('-')
  const key = order.slice(0, at) as AssetSortKey
  const dir = order.slice(at + 1) as AssetSort['dir']
  if (!key || (dir !== 'asc' && dir !== 'desc')) return { key: 'name', dir: 'asc' }
  return { key, dir }
}

/** Inverse of `parseAssetSortOrder`, for writing the preference back. (#473) */
export function assetSortOrderOf(sort: AssetSort): AssetSortOrder {
  return `${sort.key}-${sort.dir}` as AssetSortOrder
}

/** Display label for a note path in the "used by" menu — its filename. */
function noteLabel(notePath: string): string {
  return notePath.split('/').pop()?.replace(/\.md$/i, '') ?? notePath
}

/**
 * Sort assets by the chosen column. `used` sorts on how many notes reference
 * the asset; name is the stable tiebreak for every column so equal rows keep a
 * predictable order. (#460)
 */
export function sortAssets(
  list: AssetMeta[],
  usage: Map<string, string[]>,
  sort: AssetSort
): AssetMeta[] {
  const usedCount = (a: AssetMeta): number => usage.get(a.path)?.length ?? 0
  const dir = sort.dir === 'asc' ? 1 : -1
  return [...list].sort((a, b) => {
    let cmp = 0
    switch (sort.key) {
      case 'used':
        cmp = usedCount(a) - usedCount(b)
        break
      case 'type':
        cmp = naturalCompare(a.kind, b.kind)
        break
      case 'size':
        cmp = a.size - b.size
        break
      case 'modified':
        cmp = a.updatedAt - b.updatedAt
        break
      default:
        cmp = 0
    }
    if (cmp === 0) cmp = naturalCompare(a.name, b.name)
    return cmp * dir
  })
}

function AssetGlyph({ kind }: { kind: AssetMeta['kind'] }): JSX.Element {
  if (kind === 'image') return <ImageIcon width={15} height={15} />
  if (kind === 'pdf') return <DocumentIcon width={15} height={15} />
  return <PaperclipIcon width={15} height={15} />
}

/**
 * The built-in Assets view: browse every asset in the vault in one place
 * (images, PDFs, attachments), independent of the notes tree.
 */
export function AssetsView(): JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  usePaneScroll(scrollRef)
  const assetFiles = useStore((s) => s.assetFiles)
  const openNoteInTab = useStore((s) => s.openNoteInTab)
  const deleteAsset = useStore((s) => s.deleteAsset)
  const renameAssetFile = useStore((s) => s.renameAsset)
  const vaultRoot = useStore((s) => s.vault?.root ?? null)
  const [filter, setFilter] = useTabUiState<string>('assets.filter', '')
  const [menu, setMenu] = useState<{ x: number; y: number; asset: AssetMeta } | null>(null)
  const [usageMenu, setUsageMenu] = useState<{ x: number; y: number; notes: string[] } | null>(null)
  // Sort lives in the store (and config.toml), not local state, so leaving the
  // view and coming back keeps the column you picked. (#473)
  const assetSortOrder = useStore((s) => s.assetSortOrder)
  const setAssetSortOrder = useStore((s) => s.setAssetSortOrder)
  const sort = useMemo(() => parseAssetSortOrder(assetSortOrder), [assetSortOrder])

  // A note found through the asset it uses opens for editing: hand it the
  // keyboard, since the click left focus on this view's button (#863).
  const openUsingNote = (path: string): void => {
    void openNoteInTab(path).then(() => focusEditorNormalMode())
  }

  const [kind, setKind] = useTabUiState<string>('assets.kind', '')
  const [grid, setGrid] = useTabUiState<boolean>('assets.grid', false)
  const [q, setQ] = useTabUiState<string>('assets.q', () => filter.trim())
  const [preview, setPreview] = useTabUiState<number | null>('assets.preview', null)
  const click = useRef<number>()
  useEffect(() => {
    const nextQ = filter.trim()
    if (nextQ === q) return
    const timer = window.setTimeout(() => setQ(nextQ), 220)
    return () => window.clearTimeout(timer)
  }, [filter, q, setQ])
  const params = useMemo(() => ({ q, kind, sort: sort.key === 'modified' ? 'updated' as const : sort.key, order: sort.dir }), [q, kind, sort])
  const { page, more, sentinel, loading, error, retry } = useAssetPages(params, scrollRef, assetFiles)
  const assets = page.items
  const range = useAssetWindow(scrollRef, grid, assets.length)
  const paramsKey = `${params.q}\0${params.kind}\0${params.sort}\0${params.order}\0${vaultRoot ?? ''}`
  const previousKey = useRef(paramsKey)
  useEffect(() => {
    if (paramsKey !== previousKey.current) {
      if (scrollRef.current) scrollRef.current.scrollTop = 0
      setPreview(null)
      previousKey.current = paramsKey
    }
    return () => window.clearTimeout(click.current)
  }, [paramsKey, setPreview])
  const move = (index: number) => {
    if (index < 0 || index >= page.total) return
    if (index + 2 >= assets.length && page.nextCursor) more()
    setPreview(index)
  }
  const count = page.countsByKind
  const all = ['image','audio','video','pdf','file'].reduce((sum, key) => sum + (count[key] ?? 0), 0)
  const svgCount = useMemo(() => count.svg ?? assetFiles.reduce((total, a) =>
    total + Number(/\.svgz?$/i.test(a.path) && a.path.toLowerCase().includes(q.toLowerCase())), 0), [count.svg, assetFiles, q])
  const openTab = (asset: AssetMeta) => {
    window.clearTimeout(click.current)
    setPreview(null)
    void openNoteInTab(assetTabPath(asset.path))
  }

  // Click a header: sort by it, or flip direction if it's already active. Text
  // columns start ascending; count/size/date start descending (biggest first).
  const toggleSort = (key: AssetSortKey): void => {
    const next: AssetSort =
      sort.key === key
        ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'name' || key === 'type' ? 'asc' : 'desc' }
    setAssetSortOrder(assetSortOrderOf(next))
  }

  const copyEmbed = (asset: AssetMeta): void => {
    void window.zen.clipboardWriteText(`![[${asset.name}]]`)
  }

  const renameAsset = async (asset: AssetMeta): Promise<void> => {
    if (typeof window.zen.renameAsset !== 'function') return
    const ext = asset.name.includes('.') ? asset.name.slice(asset.name.lastIndexOf('.')) : ''
    const base = ext ? asset.name.slice(0, -ext.length) : asset.name
    const next = await promptApp({
      title: 'Rename asset',
      initialValue: base,
      okLabel: 'Rename',
      validate: (v) => (v.includes('/') ? 'Use only a name' : null)
    })
    if (!next) return
    const clean = next.trim()
    if (!clean || `${clean}${ext}` === asset.name) return
    try {
      await renameAssetFile(asset.path, `${clean}${ext}`)
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err))
    }
  }

  const workspaceMode = useStore((s) => s.workspaceMode)
  const absolutePathLabel =
    workspaceMode === 'remote' ? 'Copy Server Path' : 'Copy Absolute Path'

  const menuItems = (asset: AssetMeta): ContextMenuItem[] => [
    { label: 'Open', onSelect: () => void openNoteInTab(assetTabPath(asset.path)) },
    { label: 'Copy embed', onSelect: () => copyEmbed(asset) },
    { label: 'Copy Path', onSelect: () => void window.zen.clipboardWriteText(
      toProjectRelativePath(asset.path, useStore.getState().vaultSettings)
    ) },
    copyMenuItem(
      absolutePathLabel,
      vaultRoot ? absoluteVaultPath(vaultRoot, asset.path) : '',
      absolutePathLabel
    ),
    { label: 'Reveal in file manager', onSelect: () => void window.zen.revealNote(asset.path) },
    { label: 'Rename…', onSelect: () => void renameAsset(asset) },
    {
      label: 'Move to Trash',
      danger: true,
      onSelect: async () => {
        if (await confirmMoveToTrash(asset.name)) await deleteAsset(asset.path)
      }
    }
  ]

  const sortHeader = (
    label: string,
    key: AssetSortKey,
    align: 'left' | 'right' = 'right'
  ): JSX.Element => {
    const active = sort.key === key
    return (
      <button
        type="button"
        onClick={() => toggleSort(key)}
        aria-label={active ? `Sort by ${label} (${sort.dir === 'asc' ? 'ascending' : 'descending'})` : `Sort by ${label}`}
        className={[
          'flex w-full items-center gap-1 uppercase tracking-wide outline-none transition-colors hover:text-ink-600 focus-visible:text-ink-600',
          align === 'right' ? 'justify-end' : 'justify-start',
          active ? 'text-ink-600' : ''
        ].join(' ')}
      >
        <span className="truncate">{label}</span>
        <span aria-hidden="true" className="text-[0.55rem] leading-none">
          {active ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
        </span>
      </button>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-paper-100 text-ink-900">
      <header className="glass-header flex h-12 shrink-0 items-center gap-2 px-4">
        <PaperclipIcon className="h-4 w-4 shrink-0 text-ink-500" />
        <h2 className="text-sm font-semibold text-ink-900">Assets</h2>
        <span className="shrink-0 text-xs text-ink-500">{page.total}</span>
        <HoverCard content={<HoverCardContent title={grid ? '切换列表视图' : '切换网格视图'} />}>
          <button
            type="button"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-paper-200 text-ink-700 hover:bg-paper-300"
            aria-label={grid ? '列表' : '网格'}
            aria-pressed={grid}
            onClick={() => setGrid(!grid)}
          >
            {grid ? <ListIcon width={14} height={14} /> : <ImageIcon width={14} height={14} />}
          </button>
        </HoverCard>
        <div className="ml-auto flex min-w-0 items-center gap-1.5 rounded-md bg-paper-200/60 px-2 py-1">
          <SearchIcon className="h-3.5 w-3.5 text-ink-400" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter assets"
            className="w-40 min-w-0 bg-transparent text-xs text-ink-900 outline-none placeholder:text-ink-400"
          />
        </div>
      </header>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-paper-300 px-3 py-2 text-xs">
        {[['','全部'],['image','图片'],['video','视频'],['audio','音频'],['pdf','PDF'],['svg','SVG'],['file','其他']].map(([key,label]) =>
          <button key={key} aria-pressed={kind === key} className={`rounded-full px-2 py-1 ${kind === key ? 'bg-accent/15 text-accent' : 'bg-paper-200 text-ink-600'}`}
            onClick={() => setKind(key)}>{label} {key === '' ? all : key === 'svg' ? svgCount : count[key] ?? 0}</button>)}
        <select aria-label="排序" value={sort.key} onChange={e => toggleSort(e.target.value as AssetSortKey)} className="ml-auto rounded bg-paper-200 px-1 py-1">
          <option value="modified">修改时间</option><option value="name">名称</option><option value="size">大小</option><option value="type">类型</option><option value="used">引用次数</option>
        </select>
        <HoverCard content={<HoverCardContent title={sort.dir === 'asc' ? '当前升序' : '当前降序'} />}>
          <button
            type="button"
            className="inline-flex h-6 w-6 items-center justify-center rounded bg-paper-200 text-ink-700 hover:bg-paper-300"
            aria-label="切换排序方向"
            onClick={() => toggleSort(sort.key)}
          >
            <SortIcon width={13} height={13} />
          </button>
        </HoverCard>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
        {assets.length === 0 ? (
          <div className="flex items-center justify-center py-8 text-sm text-ink-400">
            {loading || error ? null : !kind && !q ? 'No assets yet.' : 'No assets match your filter.'}
          </div>
        ) : (
          <>
            {!grid && <div className={`${ASSET_ROW_GRID} sticky top-0 z-10 min-w-[36rem] border-b border-paper-300/60 bg-paper-100 px-3 py-1.5 text-2xs font-medium text-ink-400`}>
              {sortHeader('Name', 'name', 'left')}
              {sortHeader('Used', 'used')}
              {sortHeader('Type', 'type')}
              {sortHeader('Size', 'size')}
              {sortHeader('Modified', 'modified')}
              <span />
            </div>}
            <ul style={range.style} className={grid ? 'px-2' : 'min-w-[36rem]'}>
              {assets.slice(range.start, range.end).map((asset, offset) => {
                const index = range.start + offset
                const usedIn = asset.usedCount ?? asset.usedIn?.length ?? 0
                const url = vaultRoot && (grid || asset.kind === 'video') ? window.zen.resolveVaultAssetUrl(vaultRoot, asset.path) : null
                const open = () => move(index)
                return (
                  <li key={asset.path} className="min-w-0">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={e => {
                        window.clearTimeout(click.current)
                        if (e.detail === 0) open()
                        else if (e.detail === 1) click.current = window.setTimeout(open, 220)
                      }}
                      onDoubleClick={() => openTab(asset)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          open()
                        }
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        setMenu({ x: e.clientX, y: e.clientY, asset })
                      }}
                      className={`${grid ? 'm-1 flex h-44 flex-col gap-1.5 rounded-lg border border-paper-300 bg-paper-50' : ASSET_ROW_GRID} group cursor-pointer px-3 py-1.5 outline-none hover:bg-paper-200/40 focus-visible:bg-paper-200/40`}
                      title={asset.path}
                    >
                      {grid && <div className="flex min-h-0 flex-1 items-center justify-center rounded-md bg-paper-200/50">
                        {url && asset.kind === 'image' ? <img loading="lazy" decoding="async" alt={asset.name} className="max-h-full max-w-full object-contain" src={url} />
                          : url && (asset.kind === 'audio' || asset.kind === 'video') ? <div className="flex max-h-full max-w-full" onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}><MediaPlayer url={url} video={asset.kind === 'video'} thumbnail /></div>
                          : <span className="text-xl uppercase text-ink-500">{asset.name.split('.').pop()?.slice(0,8)}</span>}
                      </div>}
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="shrink-0 text-ink-500">
                          {!grid && url && asset.kind === 'video'
                            ? <MediaPlayer url={url} video thumbnail compact />
                            : <AssetGlyph kind={asset.kind} />}
                        </span>
                        <span className="min-w-0 truncate text-sm text-ink-900">{asset.name}</span>
                      </div>
                      <button
                        type="button"
                        disabled={usedIn === 0}
                        onClick={async (e) => {
                          e.stopPropagation()
                          const notePaths = await referencingNotes(asset.path, asset.usedIn).catch(() => [])
                          if (notePaths.length === 1) openUsingNote(notePaths[0]!)
                          else if (notePaths.length > 1)
                            setUsageMenu({ x: e.clientX, y: e.clientY, notes: notePaths })
                        }}
                        className={[
                          'truncate text-right text-2xs outline-none',
                          usedIn === 0
                            ? 'cursor-default text-ink-400/70'
                            : 'text-ink-500 hover:text-accent hover:underline focus-visible:text-accent'
                        ].join(' ')}
                        title={usedIn === 0 ? 'Not referenced by any note' : '查看引用笔记'}
                      >
                        {usedIn === 0 ? 'unused' : `used in ${usedIn}`}
                      </button>
                      {!grid && <><span className="text-right text-2xs uppercase tracking-wide text-ink-400">
                        {asset.kind}
                      </span>
                      <span className="text-right text-xs tabular-nums text-ink-500">
                        {formatBytes(asset.size)}
                      </span>
                      <span className="text-right text-xs tabular-nums text-ink-500">
                        {formatDate(asset.updatedAt)}
                      </span>
                      <button
                        type="button"
                        aria-label={`Delete ${asset.name}`}
                        title="Move to Trash"
                        onClick={async (e) => {
                          e.stopPropagation()
                          if (await confirmMoveToTrash(asset.name)) await deleteAsset(asset.path)
                        }}
                        className="flex h-6 w-6 items-center justify-center justify-self-end rounded text-ink-400 opacity-0 transition hover:bg-paper-300/60 hover:text-danger group-hover:opacity-100"
                      >
                        <TrashIcon width={14} height={14} />
                      </button></>}
                    </div>
                  </li>
                )
              })}
            </ul>
          </>
        )}
        <div ref={sentinel} className="flex min-h-2 justify-center p-1 text-xs text-ink-500">
          {loading ? <span role="status">加载中…</span> : error ? <button onClick={retry}>加载失败：{error} · 重试</button>
            : page.nextCursor && <button onClick={more}>加载更多</button>}
        </div>
      </div>
      {preview !== null && assets[preview] && vaultRoot && <AssetLightbox asset={assets[preview]} root={vaultRoot} index={preview}
        total={page.total} move={move} close={() => setPreview(null)} open={() => openTab(assets[preview])} />}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems(menu.asset)}
          onClose={() => setMenu(null)}
        />
      )}
      {usageMenu && (
        <ContextMenu
          x={usageMenu.x}
          y={usageMenu.y}
          items={usageMenu.notes.map((notePath) => ({
            label: noteLabel(notePath),
            onSelect: () => openUsingNote(notePath)
          }))}
          onClose={() => setUsageMenu(null)}
        />
      )}
    </div>
  )
}
