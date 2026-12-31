import { useEffect, useMemo, useRef, useState } from 'react'
import { getLocale } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useProjectAdminServiceReady } from '../../lib/project-files'
import { useGitSummaryStore } from '../../lib/project-git'
import { useStore } from '../../store'
import { useExtensions } from '../ExtensionHost'
import { useWorktree } from '../sessions/workbench'
import { Glyph } from '../supervisor/Glyph'
import {
  CREATE_GROUP_ORDER,
  createGroupLabel,
  currentWorkspaceScope,
  executeCreateItem,
  resolveCreatableItems,
  type CreatableItem,
  type CreateRegistryContext,
} from './create-registry'

export const CREATE_WORKTREE_PROMPT_TEXT =
  '请基于当前仓库状态协助创建一个新的 Git Worktree 分支用于并行开发。'
export const GLOBAL_VAULT_INIT_GIT_PROMPT_TEXT =
  '请在全局 `~/.maxa/` 目录内初始化独立 Git 仓库，并按常规项目 `.maxa/` 相同的忽略规格配置 `.gitignore`（对齐 `abilities/project-admin/assets/gitignore`）。'

export const OPEN_CREATE_MENU_EVENT = 'zen:open-create-menu'

export function GlobalCreateMenu({
  compact = false,
  createWorktreePrompt = CREATE_WORKTREE_PROMPT_TEXT,
  globalInitGitPrompt = GLOBAL_VAULT_INIT_GIT_PROMPT_TEXT,
}: {
  compact?: boolean
  createWorktreePrompt?: string
  globalInitGitPrompt?: string
}): JSX.Element {
  useLiveLocale()
  const locale = getLocale()
  const isEn = locale === 'en-US'
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  const { project, tree } = useWorktree()
  const gitSummary = useGitSummaryStore((s) => s.summary)
  const projectAdminReady = useProjectAdminServiceReady()
  const extensions = useExtensions((s) => s.extensions)
  const globalExtensions = useExtensions((s) => s.globalExtensions)
  const hasVault = useStore((s) => !!s.vault)
  const workflowsEnabled = useStore((s) => !!s.workflowsEnabled)

  const ctx = useMemo<CreateRegistryContext>(
    () => ({
      workspace: currentWorkspaceScope(),
      locale,
      project,
      tree,
      gitSummary,
      projectAdminReady,
      extensions,
      globalExtensions,
      hasVault,
      workflowsEnabled,
      createWorktreePrompt,
      globalInitGitPrompt,
    }),
    [
      locale,
      project,
      tree,
      gitSummary,
      projectAdminReady,
      extensions,
      globalExtensions,
      hasVault,
      workflowsEnabled,
      createWorktreePrompt,
      globalInitGitPrompt,
    ],
  )

  const allItems = useMemo(() => resolveCreatableItems(ctx), [ctx])
  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allItems
    return allItems.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        (item.description?.toLowerCase().includes(q) ?? false) ||
        (item.badge?.toLowerCase().includes(q) ?? false) ||
        item.keywords.includes(q),
    )
  }, [allItems, query])

  const grouped = useMemo(() => {
    return CREATE_GROUP_ORDER.map((group) => ({
      group,
      label: createGroupLabel(group, locale),
      items: filteredItems.filter((item) => item.group === group),
    })).filter((g) => g.items.length > 0)
  }, [filteredItems, locale])

  const flatItems = useMemo(() => grouped.flatMap((g) => g.items), [grouped])

  useEffect(() => {
    setActiveIndex((idx) => {
      if (!flatItems.length) return 0
      return Math.min(idx, flatItems.length - 1)
    })
  }, [flatItems.length])

  useEffect(() => {
    const onExternalOpen = () => {
      setOpen(true)
      setQuery('')
      setActiveIndex(0)
    }
    window.addEventListener(OPEN_CREATE_MENU_EVENT, onExternalOpen)
    return () => window.removeEventListener(OPEN_CREATE_MENU_EVENT, onExternalOpen)
  }, [])

  useEffect(() => {
    if (!open) return
    const raf = window.requestAnimationFrame(() => inputRef.current?.focus())
    const onPointerDown = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.cancelAnimationFrame(raf)
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const handleSelect = (item: CreatableItem) => {
    if (item.disabled) return
    setOpen(false)
    setQuery('')
    void executeCreateItem(item, ctx)
  }

  const label = isEn ? 'New' : '新建'
  let runningIdx = 0

  return (
    <div ref={containerRef} className="relative shrink-0" data-global-create-menu="">
      <button
        ref={buttonRef}
        type="button"
        data-global-create-trigger=""
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={isEn ? 'Create new item' : '新建条目'}
        title={isEn ? 'Create new item' : '新建条目'}
        className={
          compact
            ? 'flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-600 transition hover:bg-paper-200 hover:text-ink-900'
            : 'inline-flex h-6 shrink-0 items-center gap-1 rounded px-2 text-xs font-medium text-ink-800 transition hover:bg-paper-200 hover:text-ink-900'
        }
        onClick={() => {
          setOpen((prev) => {
            if (!prev) {
              setQuery('')
              setActiveIndex(0)
            }
            return !prev
          })
        }}
      >
        <svg
          aria-hidden="true"
          width={compact ? 14 : 13}
          height={compact ? 14 : 13}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <path d="M8 3.2v9.6M3.2 8h9.6" />
        </svg>
        {!compact && <span className="max-sm:hidden">{label}</span>}
      </button>
      {open && (
        <div
          role="menu"
          aria-label={isEn ? 'Create new item' : '新建条目'}
          data-global-create-popover=""
          className="fixed right-2 top-11 z-50 flex max-h-[min(72vh,34rem)] w-[min(22rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl border border-paper-300 bg-paper-50 text-xs text-ink-900 shadow-xl sm:absolute sm:right-0 sm:top-full sm:mt-1"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              if (flatItems.length) setActiveIndex((i) => (i + 1) % flatItems.length)
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              if (flatItems.length) setActiveIndex((i) => (i - 1 + flatItems.length) % flatItems.length)
            } else if (e.key === 'Enter') {
              const target = flatItems[activeIndex]
              if (target && !target.disabled) {
                e.preventDefault()
                handleSelect(target)
              }
            }
          }}
        >
          <div className="border-b border-paper-300/70 p-2">
            <input
              ref={inputRef}
              type="search"
              data-global-create-filter=""
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setActiveIndex(0)
              }}
              placeholder={isEn ? 'Filter creatable items…' : '筛选可新建条目…'}
              aria-label={isEn ? 'Filter creatable items' : '筛选可新建条目'}
              className="w-full rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-xs text-ink-900 outline-none placeholder:text-ink-400 focus:border-accent"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
            {grouped.length === 0 ? (
              <p className="px-2 py-4 text-center text-ink-500">
                {isEn ? 'No matching items' : '无匹配的可新建条目'}
              </p>
            ) : (
              grouped.map((section) => (
                <div key={section.group} role="group" aria-label={section.label} className="mb-1.5 last:mb-0">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-ink-500">
                    {section.label}
                  </div>
                  {section.items.map((item) => {
                    const idx = runningIdx++
                    const isActive = idx === activeIndex
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        disabled={item.disabled}
                        data-create-item={item.id}
                        title={item.disabled ? item.disabledReason : item.description}
                        className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                          item.disabled
                            ? 'cursor-not-allowed text-ink-400'
                            : isActive
                              ? 'bg-accent/12 text-ink-900'
                              : 'text-ink-800 hover:bg-paper-200'
                        }`}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => handleSelect(item)}
                      >
                        <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center text-ink-600">
                          {item.iconUrl ? (
                            <img
                              src={item.iconUrl}
                              alt=""
                              aria-hidden="true"
                              className="h-4 w-4 object-contain opacity-80"
                            />
                          ) : item.glyph ? (
                            <Glyph name={item.glyph} size={14} />
                          ) : (
                            <span className="text-[11px] font-semibold">
                              {item.title.slice(0, 1)}
                            </span>
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="truncate font-medium">{item.title}</span>
                            {item.badge && (
                              <span className="ml-auto shrink-0 rounded bg-paper-200 px-1 py-px text-[10px] text-ink-600">
                                {item.badge}
                              </span>
                            )}
                          </span>
                          {(item.disabled ? item.disabledReason : item.description) && (
                            <span className="mt-0.5 block truncate text-[11px] text-ink-500">
                              {item.disabled ? item.disabledReason : item.description}
                            </span>
                          )}
                        </span>
                      </button>
                    )
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
