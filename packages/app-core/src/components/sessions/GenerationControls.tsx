import { useEffect, useRef, useState } from 'react'
import { AnchoredPopover } from './AnchoredPopover'
import { create } from 'zustand'
import { getLocale } from '@shared/i18n'
import type { SessionGenerationItem, SessionGenerationsResponse } from '@zennotes/bridge-contract/web-chat'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { ContextMenu } from '../ContextMenu'
import { enc, request } from '../supervisor/feed'
import { Glyph } from '../supervisor/Glyph'
import { HoverCard, HoverCardContent } from '../ui/HoverCard'
import { copySessionIdText, sessionIdMenuItem } from './session-id'

export const useActiveGeneration = create<{
  bySession: Record<string, string | undefined>
}>(() => ({ bySession: {} }))

export function selectSessionGeneration(sessionKey: string, saveId?: string) {
  useActiveGeneration.setState((s) => {
    const next = { ...s.bySession }
    if (saveId) next[sessionKey] = saveId
    else delete next[sessionKey]
    return { bySession: next }
  })
}

export function clearSessionGeneration(sessionKey: string) {
  if (!useActiveGeneration.getState().bySession[sessionKey]) return
  selectSessionGeneration(sessionKey, undefined)
}

if (typeof window !== 'undefined') {
  window.addEventListener('zn:chat-tab-last-close', (event) => {
    const key = (event as CustomEvent<{ sessionKey?: string }>).detail?.sessionKey
    if (key) clearSessionGeneration(key)
  })
  window.addEventListener('zn:workspace-logout', () => {
    useActiveGeneration.setState({ bySession: {} })
  })
}

interface CacheEntry {
  items: SessionGenerationItem[]
  total: number
  loading: boolean
  error?: string
  fetchedAt: number
}

const useGenerationsCache = create<{
  entries: Record<string, CacheEntry>
}>(() => ({ entries: {} }))

function cacheKey(endpoint: string, leafSaveId?: string) {
  return `${endpoint}|${leafSaveId || ''}`
}

export async function loadSessionGenerations(
  endpoint: string,
  leafSaveId?: string,
  force = false,
): Promise<SessionGenerationItem[]> {
  const key = cacheKey(endpoint, leafSaveId)
  const existing = useGenerationsCache.getState().entries[key]
  if (!force && existing && (existing.loading || (existing.items.length > 0 && Date.now() - existing.fetchedAt < 15_000))) {
    return existing.items
  }
  useGenerationsCache.setState((s) => ({
    entries: {
      ...s.entries,
      [key]: {
        items: existing?.items ?? [],
        total: existing?.total ?? 0,
        loading: true,
        error: undefined,
        fetchedAt: existing?.fetchedAt ?? 0,
      },
    },
  }))
  try {
    const data = await request<SessionGenerationsResponse>(`${endpoint}/generations`)
    const items = Array.isArray(data.generations)
      ? [...data.generations].sort((a, b) => b.generation - a.generation)
      : []
    const total = typeof data.total === 'number' ? data.total : items.length
    useGenerationsCache.setState((s) => ({
      entries: {
        ...s.entries,
        [key]: { items, total, loading: false, error: undefined, fetchedAt: Date.now() },
      },
    }))
    return items
  } catch (err) {
    useGenerationsCache.setState((s) => ({
      entries: {
        ...s.entries,
        [key]: {
          items: existing?.items ?? [],
          total: existing?.total ?? 0,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
          fetchedAt: Date.now(),
        },
      },
    }))
    return existing?.items ?? []
  }
}

export function formatGenerationTime(value?: number | string | null): string {
  if (value == null || value === '') return ''
  let ms: number
  if (typeof value === 'number') {
    ms = value > 1e12 ? value : value * 1000
  } else {
    const parsed = Date.parse(value)
    if (Number.isNaN(parsed)) {
      const asNum = Number(value)
      if (!Number.isFinite(asNum)) return ''
      ms = asNum > 1e12 ? asNum : asNum * 1000
    } else {
      ms = parsed
    }
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  const isEn = getLocale() === 'en-US'
  if (diffSec < 60) return isEn ? 'just now' : '刚刚'
  if (diffSec < 3600) return isEn ? `${Math.floor(diffSec / 60)}m ago` : `${Math.floor(diffSec / 60)} 分钟前`
  if (diffSec < 86400) return isEn ? `${Math.floor(diffSec / 3600)}h ago` : `${Math.floor(diffSec / 3600)} 小时前`
  const d = new Date(ms)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

export function useCachedGenerationTotal(endpoint: string, leafSaveId?: string): number {
  const key = cacheKey(endpoint, leafSaveId)
  return useGenerationsCache((s) => s.entries[key]?.total ?? 0)
}

export function GenerationListToggle({
  generation,
  fallbackTotal,
  expanded,
  onToggle,
}: {
  generation?: number
  fallbackTotal?: number
  expanded: boolean
  onToggle: () => void
}) {
  useLiveLocale()
  const displayGen = Math.max(
    generation && Number.isSafeInteger(generation) ? generation : 0,
    fallbackTotal && Number.isSafeInteger(fallbackTotal) ? fallbackTotal : 0,
    expanded ? 2 : 0,
  )
  if (displayGen < 2) return null
  const isEn = getLocale() === 'en-US'
  const label = isEn
    ? `${expanded ? 'Collapse' : 'Expand'} ${displayGen - 1} earlier generations`
    : `${expanded ? '收起' : '展开'} ${displayGen - 1} 个早期代级`
  return (
    <button
      type="button"
      data-generation-toggle=""
      aria-expanded={expanded}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
      className="ml-1 inline-flex min-h-[20px] shrink-0 items-center gap-0.5 rounded-full bg-paper-300/75 px-1.5 font-mono text-[11px] leading-4 text-ink-700 hover:bg-paper-300 hover:text-ink-900"
    >
      <Glyph name={expanded ? 'chevron-down' : 'chevron-right'} size={11} />
      <Glyph name="history" size={11} />
      <span>G{displayGen}</span>
    </button>
  )
}

export function GenerationChildrenRows({
  sessionKey,
  endpoint,
  leafSaveId,
  activeSaveId,
  onOpenGeneration,
}: {
  sessionKey: string
  endpoint: string
  leafSaveId?: string
  activeSaveId?: string
  onOpenGeneration: (item: SessionGenerationItem) => void
}) {
  useLiveLocale()
  const isEn = getLocale() === 'en-US'
  const key = cacheKey(endpoint, leafSaveId)
  const entry = useGenerationsCache((s) => s.entries[key])
  const [ctxMenu, setCtxMenu] = useState<{ item: SessionGenerationItem; x: number; y: number }>()

  useEffect(() => {
    void loadSessionGenerations(endpoint, leafSaveId)
  }, [endpoint, leafSaveId])

  const earlier = (entry?.items ?? []).filter((g) => !g.is_latest)
  return (
    <div
      className="mb-1 ml-3 border-l border-paper-300/80 pl-2"
      data-generation-children={sessionKey}
      role="group"
      aria-label={isEn ? 'Earlier generations' : '早期代级会话'}
    >
      {entry?.loading && !earlier.length && (
        <p className="px-2 py-1.5 text-xs text-ink-500">{isEn ? 'Loading generations…' : '正在加载早期代级…'}</p>
      )}
      {entry?.error && !earlier.length && (
        <p role="alert" className="px-2 py-1.5 text-xs text-red-500">
          {entry.error}
        </p>
      )}
      {!entry?.loading && !entry?.error && !earlier.length && (
        <p className="px-2 py-1.5 text-xs text-ink-500">{isEn ? 'No earlier generations' : '暂无早期代级记录'}</p>
      )}
      {earlier.map((g) => {
        const selected = activeSaveId === g.save_id
        const timeText = formatGenerationTime(g.updated_at)
        const metaParts = [
          typeof g.turn_count === 'number' && g.turn_count > 0
            ? isEn
              ? `${g.turn_count} turns`
              : `${g.turn_count} 轮`
            : '',
          timeText,
        ].filter(Boolean)
        return (
          <div
            key={g.save_id}
            data-generation-row={g.save_id}
            data-selected={selected ? 'true' : undefined}
            className="flex min-h-[38px] items-center rounded-md px-1.5 py-1 text-xs hover:bg-paper-200/70 data-[selected=true]:bg-paper-300/70"
            onContextMenu={(e) => {
              e.preventDefault()
              setCtxMenu({ item: g, x: e.clientX, y: e.clientY })
            }}
          >
            <button
              type="button"
              className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
              aria-current={selected ? 'page' : undefined}
              onClick={() => onOpenGeneration(g)}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="zn-session-dot" data-state="read_only" aria-hidden="true" />
                <span className="shrink-0 rounded bg-paper-300/70 px-1 font-mono text-[10px] leading-4 text-ink-600">
                  G{g.generation}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium text-ink-800" title={g.title}>
                  {g.title}
                </span>
                <span className="shrink-0 rounded border border-paper-300/90 px-1 text-[10px] leading-4 text-ink-500">
                  {isEn ? 'RO' : '只读'}
                </span>
              </span>
              {metaParts.length > 0 && (
                <span className="truncate pl-3.5 text-[11px] text-ink-500">{metaParts.join(' · ')}</span>
              )}
            </button>
          </div>
        )
      })}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={[
            {
              label: isEn ? 'Open in current tab (read-only)' : '在当前标签查看（只读）',
              onSelect: () => onOpenGeneration(ctxMenu.item),
            },
            sessionIdMenuItem(`save_id:${ctxMenu.item.save_id}`),
            {
              label: isEn ? 'Copy save_id' : '复制 save_id',
              onSelect: () => void copySessionIdText(ctxMenu.item.save_id),
            },
          ]}
          onClose={() => setCtxMenu(undefined)}
        />
      )}
    </div>
  )
}

export function GenerationHeaderMenu({
  endpoint,
  leafSaveId,
  currentGeneration,
  totalGenerations,
  viewingSaveId,
  onSelect,
}: {
  endpoint: string
  leafSaveId?: string
  currentGeneration?: number
  totalGenerations?: number
  viewingSaveId?: string
  onSelect: (saveId: string | undefined, item?: SessionGenerationItem) => void
}) {
  useLiveLocale()
  const isEn = getLocale() === 'en-US'
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const key = cacheKey(endpoint, leafSaveId)
  const entry = useGenerationsCache((s) => s.entries[key])

  const isHistorical = !!viewingSaveId
  const items = entry?.items ?? []
  const latest = items.find((g) => g.is_latest)
  const viewingItem = isHistorical ? items.find((g) => g.save_id === viewingSaveId) : undefined
  const effectiveGen = isHistorical
    ? (viewingItem?.generation ?? currentGeneration ?? 1)
    : Math.max(currentGeneration ?? 1, latest?.generation ?? 1)
  const effectiveTotal = Math.max(totalGenerations ?? 0, entry?.total ?? 0, effectiveGen)

  useEffect(() => {
    if (open) void loadSessionGenerations(endpoint, leafSaveId, true)
  }, [open, endpoint, leafSaveId])

  if (effectiveTotal < 2 && effectiveGen < 2 && !isHistorical) return null

  const label = isHistorical
    ? isEn
      ? `Gen ${effectiveGen} / ${effectiveTotal} · Read-only`
      : `第 ${effectiveGen} 代 / 共 ${effectiveTotal} 代 · 只读`
    : isEn
      ? `Gen ${effectiveGen}`
      : `第 ${effectiveGen} 代`

  return (
    <span className="relative inline-flex shrink-0">
      <button
        ref={triggerRef}
        type="button"
        data-generation-trigger=""
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={
          isHistorical
            ? 'inline-flex h-[22px] shrink-0 items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 font-mono text-[11px] font-medium text-amber-800 hover:bg-amber-500/20 dark:text-amber-300'
            : 'zn-chat-chip shrink-0 cursor-pointer gap-1 font-mono hover:bg-paper-300/70 hover:text-ink-900'
        }
        title={isEn ? 'Browse session generations' : '浏览会话代级列表'}
      >
        <Glyph name="history" size={11} />
        <span>{label}</span>
        <Glyph name="chevron-down" size={11} />
      </button>
      <AnchoredPopover
        anchorRef={triggerRef}
        open={open}
        onClose={() => setOpen(false)}
        ariaLabel={isEn ? 'Session generations' : '会话代级列表'}
        width={300}
        maxHeight={320}
        className="flex flex-col overflow-hidden"
      >
          <div className="flex shrink-0 items-center justify-between border-b border-paper-300/80 px-3 py-2 text-xs">
            <strong className="font-semibold">
              {isEn ? `Generations · ${effectiveTotal}` : `会话代级 · 共 ${effectiveTotal} 代`}
            </strong>
            <span className="text-[11px] text-ink-500">{isEn ? 'Newest first' : '按代级倒序'}</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
            {entry?.loading && !items.length && (
              <p className="p-3 text-center text-xs text-ink-500">{isEn ? 'Loading…' : '加载中…'}</p>
            )}
            {entry?.error && !items.length && (
              <p role="alert" className="p-3 text-xs text-red-500">
                {entry.error}
              </p>
            )}
            {items.map((g) => {
              const isViewing = isHistorical ? g.save_id === viewingSaveId : g.is_latest
              const tag = isViewing
                ? isEn
                  ? 'Viewing'
                  : '当前查看'
                : g.is_latest
                  ? isEn
                    ? 'Latest'
                    : '最新可写'
                  : isEn
                    ? 'Read-only'
                    : '历史只读'
              const meta = [
                typeof g.turn_count === 'number' && g.turn_count > 0
                  ? isEn
                    ? `${g.turn_count} turns`
                    : `${g.turn_count} 轮`
                  : '',
                formatGenerationTime(g.updated_at),
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <button
                  key={g.save_id}
                  type="button"
                  data-gen-option={g.save_id}
                  aria-current={isViewing ? 'true' : undefined}
                  onClick={() => {
                    setOpen(false)
                    onSelect(g.is_latest ? undefined : g.save_id, g)
                  }}
                  className={`flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                    isViewing
                      ? 'bg-accent/[0.12] text-ink-900'
                      : 'hover:bg-paper-200/80 text-ink-800'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0 rounded bg-paper-300/80 px-1.5 font-mono text-[10px] leading-4 text-ink-700">
                      G{g.generation}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium" title={g.title}>
                      {g.title}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                        isViewing
                          ? 'bg-accent text-paper-50'
                          : g.is_latest
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-paper-300/70 text-ink-600'
                      }`}
                    >
                      {tag}
                    </span>
                  </span>
                  {meta && <span className="truncate pl-7 text-[11px] text-ink-500">{meta}</span>}
                </button>
              )
            })}
          </div>
          {isHistorical && (
            <div className="shrink-0 border-t border-paper-300/80 p-2">
              <button
                type="button"
                className="w-full rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-paper-50 hover:opacity-90"
                onClick={() => {
                  setOpen(false)
                  onSelect(undefined, latest)
                }}
              >
                {isEn
                  ? `Return to latest (Gen ${latest?.generation ?? effectiveTotal})`
                  : `返回最新代（第 ${latest?.generation ?? effectiveTotal} 代）`}
              </button>
            </div>
          )}
      </AnchoredPopover>
    </span>
  )
}

export function HistoricalGenerationBar({
  generation,
  totalGenerations,
  saveIdChain,
  currentSaveId,
  latestGeneration,
  onSelect,
}: {
  generation: number
  totalGenerations: number
  saveIdChain: string[]
  currentSaveId: string
  latestGeneration?: number
  onSelect: (saveId: string | undefined) => void
}) {
  useLiveLocale()
  const isEn = getLocale() === 'en-US'
  const idx = saveIdChain.indexOf(currentSaveId)
  const prevSaveId = idx > 0 ? saveIdChain[idx - 1] : undefined
  const nextSaveId = idx >= 0 && idx < saveIdChain.length - 1 ? saveIdChain[idx + 1] : undefined
  const nextIsLatest = idx >= 0 && idx === saveIdChain.length - 2
  const latestGenNum = latestGeneration ?? totalGenerations
  return (
    <div
      data-historical-generation-bar=""
      role="status"
      className="flex w-full shrink-0 flex-wrap items-center justify-between gap-2 border-t border-paper-300/70 px-3 py-2 text-xs text-ink-600"
    >
      <HoverCard
        content={
          <HoverCardContent
            title={isEn ? 'Historical Generation' : '历史只读代级'}
            icon={<Glyph name="history" size={12} />}
            rows={[[isEn ? 'Position' : '位置', `G${generation} / G${totalGenerations}`]]}
            readOnly
          />
        }
      >
        <span className="inline-flex items-center gap-1.5" tabIndex={0}>
          <Glyph name="history" size={13} />
          <span className="font-mono">{`G${generation} / G${totalGenerations}`}</span>
          <span className="rounded border border-amber-500/35 bg-amber-500/[0.12] px-1.5 py-0.5 text-[10px] leading-none text-amber-800 dark:text-amber-300">
            {isEn ? 'RO' : '只读'}
          </span>
        </span>
      </HoverCard>
      <span className="flex shrink-0 flex-wrap items-center gap-1.5">
        <HoverCard content={<HoverCardContent title={isEn ? 'Previous generation' : '上一代'} icon={<Glyph name="chevron-left" size={12} />} />}>
          <button
            type="button"
            className="zn-chat-header-btn zn-chat-header-icon-btn disabled:opacity-45"
            aria-label={isEn ? 'Previous' : '上一代'}
            disabled={!prevSaveId}
            onClick={() => prevSaveId && onSelect(prevSaveId)}
          >
            <Glyph name="chevron-left" size={13} />
          </button>
        </HoverCard>
        <HoverCard content={<HoverCardContent title={isEn ? 'Next generation' : '下一代'} icon={<Glyph name="chevron-right" size={12} />} />}>
          <button
            type="button"
            className="zn-chat-header-btn zn-chat-header-icon-btn disabled:opacity-45"
            aria-label={isEn ? 'Next' : '下一代'}
            disabled={!nextSaveId}
            onClick={() => onSelect(nextIsLatest ? undefined : nextSaveId)}
          >
            <Glyph name="chevron-right" size={13} />
          </button>
        </HoverCard>
        <HoverCard content={<HoverCardContent title={isEn ? `Return to latest (Gen ${latestGenNum})` : `返回最新代（第 ${latestGenNum} 代）`} icon={<Glyph name="arrow-right" size={12} />} />}>
          <button
            type="button"
            className="inline-flex h-7 items-center justify-center gap-1 rounded-lg bg-accent px-2.5 font-mono text-xs font-medium text-paper-50 hover:opacity-90"
            aria-label={isEn ? `Return to latest (Gen ${latestGenNum})` : `返回最新代（第 ${latestGenNum} 代）`}
            onClick={() => onSelect(undefined)}
          >
            <Glyph name="arrow-right" size={12} />
            <span>{`G${latestGenNum}`}</span>
          </button>
        </HoverCard>
      </span>
    </div>
  )
}

export function generationSnapshotUrl(endpoint: string, saveId: string, beforeCycle?: number | null) {
  const base = `${endpoint}/generations/${enc(saveId)}`
  return beforeCycle != null ? `${base}?before_cycle=${encodeURIComponent(String(beforeCycle))}` : base
}
