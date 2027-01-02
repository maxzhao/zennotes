import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { t as tr } from '@shared/i18n'
import {
  mergeOverviewOccupyingSessions,
  resolveOccupancyTargetSessionKey,
} from '@shared/web-chat'
import { globalHostStatus, treeStatus } from '@shared/workbench'
import type { CheckoutOccupancy, SessionHistory } from '@zennotes/bridge-contract/web-chat'
import { summarize, useSummaries } from './sessions/summary'
import { useWorkbench, useWorktree, panel } from './sessions/workbench'
import { locateSessionInSidebar, setTreeSelection, useSessionTitles } from './sessions/navigation'
import { showSide, useChatLayout } from './sessions/layout'
import { AnchoredPopover } from './sessions/AnchoredPopover'
import { SessionIndicator } from './sessions/SessionIndicator'
import { ThreadForm } from './sessions/ThreadForm'
import { ServiceScope } from './supervisor/ServiceScope'
import { ProjectGovernance } from './supervisor/ProjectGovernance'
import { WorktreeDiff } from './supervisor/WorktreeDiff'
import { Modal } from './supervisor/controls'
import { enc, refreshOverview, request } from './supervisor/feed'
import { useProjectAdminServiceReady } from '../lib/project-files'
import { useProjectTerminal } from '../lib/project-terminal-state'
import { useToastStore } from '../lib/toast'
import { webWorkspace } from '../lib/web-workspace'
import { useStore } from '../store'
import { CopyButton } from './CopyButton'
import { GlobalCreateMenu } from './create/GlobalCreateMenu'
import {
  dispatchToChatFromWorkspace,
  formatGitSummaryTooltip,
  openProjectGitSidebar,
  PROJECT_ADMIN_GIT_PANEL,
  refreshGitSummary,
  toggleProjectGitSidebar,
  useGitSummaryStore,
  useGitSummarySync,
  useProjectAdminGitViewReady,
  type GitOperation,
  type GitPlaneSummarySlice,
} from '../lib/project-git'

export const WORKTREE_BAR_COLLAPSED_KEY = 'zen:worktree-bar-collapsed'
// Matches abilities/project-admin/web/index.js ("创建新 Worktree").
export const CREATE_WORKTREE_PROMPT = '请基于当前仓库状态协助创建一个新的 Git Worktree 分支用于并行开发。'
// Matches abilities/project-admin/web/index.js (global vault non-git init prompt).
export const GLOBAL_VAULT_INIT_GIT_PROMPT =
  '请在全局 `~/.maxa/` 目录内初始化独立 Git 仓库，并按常规项目 `.maxa/` 相同的忽略规格配置 `.gitignore`（对齐 `abilities/project-admin/assets/gitignore`）。'

const HOST_STATE_LABELS = {
  sleeping: '休眠',
  starting: '启动中',
  ready: '就绪',
  degraded: '异常',
} as const

function occupancyStateLabel(state?: CheckoutOccupancy['execution_state']): string {
  if (state === 'waiting_ask') return '等待拍板'
  if (state === 'queued') return '排队中'
  return '运行中'
}

function OccupancyStatusControl({
  primary,
  list,
  label,
  title,
  projectId,
  checkout,
  className = '',
  onNavigate,
  badgeStyle,
  dataAttr,
  showDot = false,
}: {
  primary?: CheckoutOccupancy | null
  list?: readonly CheckoutOccupancy[] | null
  label: string
  title?: string
  projectId?: string
  checkout?: string
  className?: string
  onNavigate?: () => void
  badgeStyle?: React.CSSProperties
  dataAttr: 'global-host-status' | 'global-host-busy' | 'worktree-busy' | 'tree-status'
  showDot?: boolean
}) {
  const [popoverOpen, setPopoverOpen] = useState(false)
  const moreRef = useRef<HTMLButtonElement>(null)
  const activeItems = mergeOverviewOccupyingSessions(primary, list).filter(
    (item) => item.execution_state !== 'idle' && !!resolveOccupancyTargetSessionKey(item),
  )
  const head = primary && resolveOccupancyTargetSessionKey(primary) ? primary : activeItems[0]
  const headTarget = resolveOccupancyTargetSessionKey(head)
  const dataProps =
    dataAttr === 'global-host-status'
      ? { 'data-global-host-status': '' }
      : dataAttr === 'global-host-busy'
        ? { 'data-global-host-busy': '' }
        : dataAttr === 'worktree-busy'
          ? { 'data-worktree-busy': '' }
          : { 'data-tree-status': '' }

  if (!head || !headTarget) {
    return (
      <span {...dataProps} className={className} style={badgeStyle} title={title}>
        {showDot && (
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: 'rgb(var(--z-green))' }}
          />
        )}
        {label}
      </span>
    )
  }

  const extraCount = activeItems.length > 1 ? activeItems.length - 1 : 0
  const baseLabel = extraCount > 0 ? label.replace(/\s*\(\+\d+\)$/, '') : label
  const openTarget = (item: CheckoutOccupancy) => {
    const key = resolveOccupancyTargetSessionKey(item)
    if (!key) return
    setPopoverOpen(false)
    const resolvedTitle =
      key === item.session_key
        ? (item.title ?? undefined)
        : (useSessionTitles.getState()[key] || undefined)
    locateSessionInSidebar(key, {
      title: resolvedTitle,
      projectId,
      checkout,
      openTab: true,
    })
    onNavigate?.()
  }

  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <button
        type="button"
        {...dataProps}
        style={badgeStyle}
        title={title ? `${title} · 点击定位会话` : '点击定位会话'}
        onClick={(e) => {
          e.stopPropagation()
          openTarget(head)
        }}
        className={`${className} cursor-pointer transition hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`}
      >
        {showDot && (
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: 'rgb(var(--z-green))' }}
          />
        )}
        <span className="truncate">{baseLabel}</span>
      </button>
      {extraCount > 0 && (
        <>
          <button
            ref={moreRef}
            type="button"
            data-occupancy-more=""
            aria-label={`查看其余 ${extraCount} 个运行会话`}
            aria-expanded={popoverOpen}
            onClick={(e) => {
              e.stopPropagation()
              setPopoverOpen((prev) => !prev)
            }}
            className="shrink-0 rounded px-1 py-px text-[10px] font-medium tabular-nums text-ink-600 hover:bg-paper-200 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            +{extraCount}
          </button>
          <AnchoredPopover
            anchorRef={moreRef}
            open={popoverOpen}
            onClose={() => setPopoverOpen(false)}
            ariaLabel="运行中的会话列表"
            width={280}
            maxHeight={320}
            className="p-1.5"
          >
            <div className="px-2 py-1 text-[11px] font-medium text-ink-500">
              当前运行会话（{activeItems.length}）
            </div>
            <div className="space-y-0.5">
              {activeItems.map((item) => {
                const targetKey = resolveOccupancyTargetSessionKey(item)!
                return (
                  <button
                    key={targetKey}
                    type="button"
                    data-occupancy-item={targetKey}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-ink-800 hover:bg-paper-200"
                    onClick={() => openTarget(item)}
                  >
                    <span className="min-w-0 truncate">
                      {targetKey !== item.session_key
                        ? (useSessionTitles.getState()[targetKey] || item.title || targetKey)
                        : (item.title || targetKey)}
                    </span>
                    <span className="shrink-0 text-[11px] text-ink-500">
                      {occupancyStateLabel(item.execution_state)}
                    </span>
                  </button>
                )
              })}
            </div>
          </AnchoredPopover>
        </>
      )}
    </span>
  )
}

function BranchIcon() {
  return (
    <svg
      aria-hidden="true"
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0 text-ink-500"
    >
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="5.5" r="1.5" />
      <path d="M4.5 5v6M11.5 7c0 2.5-3 2.5-7 3.5" />
    </svg>
  )
}

function gitSummaryButtonClass(hasConflicts: boolean, hasChanges: boolean, active: boolean): string {
  const tone = hasConflicts
    ? 'font-medium text-red-600'
    : hasChanges
      ? 'text-ink-700'
      : 'text-ink-500'
  return [
    'inline-flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 tabular-nums transition hover:bg-paper-200',
    active ? 'bg-paper-200/70' : '',
    tone,
  ]
    .filter(Boolean)
    .join(' ')
}

function GitStatusDot({ tone }: { tone: 'dirty' | 'conflict' }) {
  if (tone === 'conflict') {
    return <span data-git-conflict-dot="" aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-600" />
  }
  return (
    <span
      data-git-dirty-dot=""
      aria-hidden="true"
      className="h-1.5 w-1.5 shrink-0 rounded-full"
      style={{ backgroundColor: 'rgb(var(--z-yellow))' }}
    />
  )
}

function GitOperationPill({ op }: { op: GitOperation }) {
  return (
    <span
      data-git-operation=""
      className="rounded px-1 py-px text-[10px] font-medium"
      style={{
        backgroundColor: 'rgb(var(--z-yellow) / 0.16)',
        color: 'rgb(var(--z-yellow))',
      }}
    >
      {op} 中
    </span>
  )
}

function GitPlaneSummaryLabel({
  plane,
  label,
  slice,
}: {
  plane: 'code' | 'vault'
  label: string
  slice: GitPlaneSummarySlice
}) {
  const count = slice.available ? slice.changed_count : 0
  const conflicts = slice.available ? slice.conflict_count : 0
  const state = conflicts > 0 ? 'conflict' : count > 0 ? 'dirty' : 'clean'
  const tone =
    state === 'conflict'
      ? 'font-medium text-red-600'
      : state === 'dirty'
        ? 'text-ink-700'
        : 'text-ink-500'
  return (
    <span data-git-plane={plane} data-git-state={state} className={`inline-flex items-center gap-1 ${tone}`}>
      {state === 'conflict' ? (
        <GitStatusDot tone="conflict" />
      ) : state === 'dirty' ? (
        <GitStatusDot tone="dirty" />
      ) : null}
      <span>
        {label} {count}
      </span>
    </span>
  )
}

function readInitialWorktreeBarCollapsed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(WORKTREE_BAR_COLLAPSED_KEY) === 'true'
  } catch {
    return false
  }
}

export const useWorktreeBarCollapsed = create<{ collapsed: boolean }>(() => ({
  collapsed: readInitialWorktreeBarCollapsed(),
}))

export function setWorktreeBarCollapsed(collapsed: boolean): void {
  useWorktreeBarCollapsed.setState({ collapsed })
  try {
    localStorage.setItem(WORKTREE_BAR_COLLAPSED_KEY, String(collapsed))
  } catch {
    /* storage disabled */
  }
}

export function toggleWorktreeBar(): void {
  setWorktreeBarCollapsed(!useWorktreeBarCollapsed.getState().collapsed)
}

export function WorktreeSwitcher() {
  const { project, tree, base, overview } = useWorktree()
  const isGlobalWorkspace = webWorkspace.scope === 'global'
  const barLabel = isGlobalWorkspace ? '全局状态栏' : '工作树栏'
  const section = useWorkbench((s) => s.panel)
  const { visible, sides, collapsed } = useChatLayout()
  const barCollapsed = useWorktreeBarCollapsed((s) => s.collapsed)
  const projectAdminReady = useProjectAdminServiceReady()
  const gitViewReady = useProjectAdminGitViewReady()
  const gitSidebarOpen = useStore((s) => s.sidebarOpen && s.sidebarPanel === PROJECT_ADMIN_GIT_PANEL)
  const gitSummary = useGitSummarySync(isGlobalWorkspace ? undefined : project ? tree?.path : undefined)
  const gitLoading = useGitSummaryStore((s) => s.loading)
  const gitError = useGitSummaryStore((s) => s.error)
  const ref = useRef<HTMLDivElement>(null)
  const open = section === 'trees'
  const close = () => panel()
  useEffect(() => {
    if (section === 'diff' && gitViewReady) {
      useProjectTerminal.getState().setOpen(false)
      openProjectGitSidebar()
      panel(undefined)
    }
  }, [section, gitViewReady])
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      const target = e.target as Element | null
      if (target?.closest?.('[data-anchored-popover]')) return
      if (!ref.current?.contains(target)) panel()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[data-anchored-popover]')) panel()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    ref.current?.querySelector<HTMLButtonElement>('button[aria-current="true"]')?.focus()
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  const retained = collapsed && sides[collapsed] ? collapsed : Object.keys(sides)[0]
  // A collapsed session has no mounted channel after reload. Read its current
  // state without opening a ticket or persisting a potentially stale running dot.
  useEffect(() => {
    if (visible || !retained || useSummaries.getState()[retained]?.execution_state) return
    const controller = new AbortController()
    const { signal } = controller
    void request<SessionHistory>(`${base}/sessions/${enc(retained)}`, { signal }).then(({ session }) => {
      if (!signal.aborted && session?.session_key === retained && !useSummaries.getState()[retained]?.execution_state)
        summarize(retained, session)
    }).catch(() => { /* Later runtime events can still update the indicator. */ })
    return () => controller.abort()
  }, [base, visible, retained])
  if (!isGlobalWorkspace && !project && !retained && !section) return null
  const availableCheckouts = project?.checkouts.filter((c) => c.available) ?? []
  const otherCheckouts = availableCheckouts.filter((c) => c.path !== tree?.path)
  const otherDirtyCount = otherCheckouts.filter((c) => c.dirty).length
  const otherBusyCount = otherCheckouts.filter(
    (c) => !!c.occupancy && c.occupancy.execution_state !== 'idle',
  ).length
  const otherAlertTitle = [
    otherDirtyCount ? `${otherDirtyCount} 个其他工作树有未提交改动` : '',
    otherBusyCount ? `${otherBusyCount} 个其他工作树 Agent 运行中` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const modalContent = section && !open && (
    <ServiceScope>
      {section === 'governance' ? (
        <ProjectGovernance p={project} close={close} refresh={refreshOverview} />
      ) : (
        <div className="sv zn-session-modal">
          {section === 'diff' ? (
            !gitViewReady &&
            project &&
            tree && (
              <Modal title="工作树 Git Diff" close={close}>
                <WorktreeDiff projectId={project.project_id} checkout={tree.path} />
              </Modal>
            )
          ) : (
            <ThreadForm
              key={section}
              initialMode={section}
              close={close}
              initial={project}
              checkout={tree?.path}
            />
          )}
        </div>
      )}
    </ServiceScope>
  )
  const isNonGit = !!gitSummary && gitSummary.checkout === tree?.path && !gitSummary.code.is_git
  const isReadOnlyProject = project?.automation_tier === 'observe'
  const createWorktreeDisabled = !tree?.path || isNonGit || isReadOnlyProject
  const createWorktreeReason = !tree?.path
    ? '当前没有可用工作树'
    : isNonGit
      ? '当前目录不是 Git 仓库，无法创建工作树'
      : isReadOnlyProject
        ? '只读观察项目，升级授权后可创建工作树'
        : '委托 Agent 创建新的 Git Worktree 分支（与版本控制一致）'
  const handleCreateWorktree = () => {
    if (!project || !tree?.path || createWorktreeDisabled) return
    close()
    try {
      const res = dispatchToChatFromWorkspace(
        {
          targetCheckout: tree.path,
          prompt: CREATE_WORKTREE_PROMPT,
        },
        project.project_id,
      )
      if (res.mode === 'existing') {
        useToastStore.getState().addToast('已填入会话草稿，请确认后发送', 'info')
      }
    } catch (err) {
      useToastStore
        .getState()
        .addToast(err instanceof Error ? err.message : String(err), 'error')
    }
  }
  const handleInitGlobalGit = () => {
    close()
    try {
      const res = dispatchToChatFromWorkspace(
        {
          prompt: GLOBAL_VAULT_INIT_GIT_PROMPT,
        },
        '__global__',
      )
      if (res.mode === 'existing') {
        useToastStore.getState().addToast('已填入会话草稿，请确认后发送', 'info')
      }
    } catch (err) {
      useToastStore
        .getState()
        .addToast(err instanceof Error ? err.message : String(err), 'error')
    }
  }
  const openGlobalGit = () => {
    close()
    if (gitViewReady) {
      useProjectTerminal.getState().setOpen(false)
      openProjectGitSidebar()
    } else {
      panel('trees')
    }
  }
  const handleToggleGitSidebar = (fallbackPanel: 'trees' | 'diff') => {
    if (gitViewReady) {
      if (isGlobalWorkspace) close()
      const { sidebarOpen, sidebarPanel } = useStore.getState()
      if (!sidebarOpen || sidebarPanel !== PROJECT_ADMIN_GIT_PANEL) {
        useProjectTerminal.getState().setOpen(false)
      }
      toggleProjectGitSidebar()
    } else {
      panel(fallbackPanel)
    }
  }
  const globalVault = isGlobalWorkspace && gitSummary ? gitSummary.vault : null
  const globalBranchLabel = globalVault?.is_git
    ? globalVault.detached
      ? `HEAD@${globalVault.head_sha?.slice(0, 7) || 'detached'}`
      : globalVault.branch || 'HEAD'
    : null
  const globalCanInitGit =
    !!globalVault && !globalVault.is_git && (!globalVault.reason || globalVault.reason === 'vault_not_git')
  const globalHost = isGlobalWorkspace ? (overview?.global_host ?? null) : null
  const globalHostBusy = !!globalHost?.occupancy && globalHost.occupancy.execution_state !== 'idle'
  const globalHostDegraded = !globalHost?.occupancy && globalHost?.host_state === 'degraded'
  const globalHostText = overview !== undefined ? globalHostStatus(globalHost) : null
  const globalHostStateLabel =
    overview !== undefined ? HOST_STATE_LABELS[globalHost?.host_state ?? 'sleeping'] : null
  const globalUnavailableLabel =
    globalVault?.reason === 'vault_missing'
      ? '目录缺失'
      : globalVault?.reason === 'vault_unmounted'
        ? '未挂载'
        : '不可用'
  const globalUnavailableHint =
    globalVault?.reason === 'vault_missing'
      ? '未检测到 ~/.maxa 全局知识库物理目录。'
      : globalVault?.reason === 'vault_unmounted'
        ? '全局知识库尚未挂载。'
        : '当前全局知识库 Git 状态不可用。'
  // Option 2: when collapsed, render no fixed floating button at the top edge.
  // The inline restore control lives in the top-left EditorPane tab strip.
  if (barCollapsed) {
    return modalContent ? <>{modalContent}</> : null
  }
  return (
    <div
      data-global-status-bar={isGlobalWorkspace ? '' : undefined}
      className="flex shrink-0 items-center gap-2 border-b border-paper-300 px-3 py-1 text-xs"
    >
      {isGlobalWorkspace && (
        <div ref={ref} className="relative min-w-0">
          <button
            type="button"
            aria-label="查看全局工作区与 Git 状态"
            aria-expanded={open}
            className="flex max-w-full items-center gap-1.5 rounded px-2 py-1.5 hover:bg-paper-200"
            onClick={() => panel(open ? undefined : 'trees')}
          >
            <span className="shrink-0 rounded bg-paper-200 px-1.5 py-px text-[10px] font-medium text-ink-700">
              {tr('nav.global2')}
            </span>
            {globalVault?.is_git ? (
              <span className="inline-flex min-w-0 items-center gap-1">
                <BranchIcon />
                <span className="max-w-[14rem] truncate" title={globalBranchLabel ?? undefined}>
                  {globalBranchLabel}
                </span>
              </span>
            ) : globalVault && !globalVault.is_git ? (
              <span className="truncate text-ink-500">未启用 Git</span>
            ) : null}
            <span aria-hidden="true" className="shrink-0">▾</span>
          </button>
          {open && (
            <div className="absolute left-0 top-full z-40 max-h-[60vh] w-[min(28rem,90vw)] overflow-y-auto rounded-lg border border-paper-300 bg-paper-50 p-1 shadow-xl">
              <div className="rounded p-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <strong className="truncate text-ink-900">全局配置与知识库</strong>
                  {globalHostBusy && (
                    <OccupancyStatusControl
                      dataAttr="global-host-busy"
                      primary={globalHost?.occupancy}
                      list={globalHost?.occupying_sessions}
                      projectId="__global__"
                      label={globalHost?.occupancy?.execution_state === 'waiting_ask' ? '等待拍板' : 'Agent 运行中'}
                      showDot
                      onNavigate={close}
                      className="inline-flex items-center gap-0.5 rounded px-1 py-px text-[10px] font-medium"
                      badgeStyle={{
                        backgroundColor: 'rgb(var(--z-green) / 0.16)',
                        color: 'rgb(var(--z-green))',
                      }}
                    />
                  )}
                  {globalHostStateLabel && (
                    <span
                      className={`ml-auto text-[11px] ${
                        globalHostDegraded ? 'font-medium text-red-600' : 'text-ink-500'
                      }`}
                    >
                      {globalHostStateLabel}
                    </span>
                  )}
                </div>
                <div
                  className="mt-0.5 truncate text-ink-600"
                  title={gitSummary?.primary_root || '~/.maxa'}
                >
                  {gitSummary?.primary_root || '~/.maxa'}
                </div>
                {globalHostText && (
                  <div
                    className={`mt-0.5 truncate ${
                      globalHostDegraded ? 'text-red-600' : 'text-ink-500'
                    }`}
                  >
                    {globalHostText}
                  </div>
                )}
                {(gitSummary?.primary_root || globalVault?.branch || globalVault?.head_sha) && (
                  <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1">
                    {gitSummary?.primary_root && (
                      <CopyButton value={gitSummary.primary_root} label="路径" text="路径" />
                    )}
                    {globalVault?.branch && (
                      <CopyButton value={globalVault.branch} label="分支" text="分支" />
                    )}
                    {globalVault?.head_sha && (
                      <CopyButton value={globalVault.head_sha} label="SHA" text="SHA" />
                    )}
                  </div>
                )}
              </div>

              <div className="border-t border-paper-300/70 px-2 py-1.5 text-ink-600" data-global-git-details="">
                {!projectAdminReady ? (
                  <p className="text-[11px] text-ink-500">全局知识库服务未启用</p>
                ) : !globalVault && gitLoading ? (
                  <p className="text-[11px] text-ink-500">正在读取 Git 状态…</p>
                ) : !globalVault && gitError ? (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-red-600">
                    <span className="min-w-0 truncate" title={gitError}>
                      Git 状态暂不可用：{gitError}
                    </span>
                    <button
                      type="button"
                      className="shrink-0 rounded px-1.5 py-0.5 font-medium text-ink-800 hover:bg-paper-200"
                      onClick={() => void refreshGitSummary(undefined, { force: true })}
                    >
                      重试
                    </button>
                  </div>
                ) : globalVault ? (
                  <div className="space-y-1 text-[11px]">
                    {gitError && (
                      <div className="flex items-center justify-between gap-2 text-amber-600">
                        <span className="min-w-0 truncate" title={gitError}>
                          刷新失败：{gitError}
                        </span>
                        <button
                          type="button"
                          className="shrink-0 rounded px-1.5 py-0.5 font-medium text-ink-800 hover:bg-paper-200"
                          onClick={() => void refreshGitSummary(undefined, { force: true })}
                        >
                          重试
                        </button>
                      </div>
                    )}
                    {!globalVault.is_git ? (
                      <p className="text-ink-500">
                        {globalCanInitGit
                          ? '全局 ~/.maxa 尚未初始化独立 Git 仓库，初始化时将沿用常规项目 .maxa/ 相同的忽略规则。'
                          : globalUnavailableHint}
                      </p>
                    ) : (
                      <>
                        {globalVault.detached ? (
                          <p className="text-amber-600">
                            分离头指针
                            {globalVault.head_sha ? ` · ${globalVault.head_sha.slice(0, 7)}` : ''}
                          </p>
                        ) : (
                          globalVault.head_sha === null && (
                            <p className="text-ink-500">
                              {globalVault.branch || 'HEAD'} · 尚无初始提交
                            </p>
                          )
                        )}
                        <p className="text-ink-500 tabular-nums">
                          {globalVault.upstream
                            ? `上游：${globalVault.upstream}（↑${globalVault.ahead} ↓${globalVault.behind}）`
                            : '未配置远端上游'}
                        </p>
                        {globalVault.operation && (
                          <p
                            data-global-git-operation=""
                            className="rounded px-1.5 py-0.5 font-medium"
                            style={{
                              backgroundColor: 'rgb(var(--z-yellow) / 0.16)',
                              color: 'rgb(var(--z-yellow))',
                            }}
                          >
                            正在进行 {globalVault.operation} 操作
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums text-ink-600">
                          {globalVault.conflict_count > 0 && (
                            <span className="font-medium text-red-600">
                              冲突 {globalVault.conflict_count}
                            </span>
                          )}
                          <span>
                            已暂存 {globalVault.staged_count} · 未暂存 {globalVault.unstaged_count} · 未追踪{' '}
                            {globalVault.untracked_count}
                          </span>
                          {globalVault.plane_a_changed_count > 0 && (
                            <span className="text-ink-500">
                              治理面 {globalVault.plane_a_changed_count}
                            </span>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                ) : null}
              </div>

              {projectAdminReady && (
                <div className="mt-1 border-t border-paper-300/70 pt-1">
                  {globalCanInitGit ? (
                    <button
                      type="button"
                      data-global-git-init=""
                      className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left font-medium text-ink-800 transition hover:bg-paper-200"
                      onClick={handleInitGlobalGit}
                    >
                      <span>委托初始化 Git</span>
                    </button>
                  ) : (
                    globalVault?.is_git && (
                      <button
                        type="button"
                        data-global-open-git=""
                        disabled={!gitViewReady}
                        title={gitViewReady ? '打开版本控制侧栏' : '版本控制视图未启用'}
                        className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left font-medium text-ink-800 transition hover:bg-paper-200 disabled:cursor-not-allowed disabled:text-ink-400 disabled:hover:bg-transparent"
                        onClick={openGlobalGit}
                      >
                        <span>打开版本控制</span>
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    data-global-refresh-git=""
                    className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-ink-700 transition hover:bg-paper-200"
                    onClick={() => void refreshGitSummary(undefined, { force: true })}
                  >
                    <span>刷新 Git 状态</span>
                  </button>
                </div>
              )}

              <div
                className="mt-1 border-t border-paper-300/70 px-2 py-1.5 text-[11px] text-ink-500"
                data-worktree-vault-footer=""
              >
                作用域：个人全局配置与知识库（独立于各项目工作树）
              </div>
            </div>
          )}
        </div>
      )}
      {isGlobalWorkspace && globalHostText && (
        <span className="hidden min-w-0 sm:inline-flex">
          <OccupancyStatusControl
            dataAttr="global-host-status"
            primary={globalHost?.occupancy}
            list={globalHost?.occupying_sessions}
            projectId="__global__"
            label={globalHostText}
            title={globalHostText}
            className={`min-w-0 truncate ${globalHostDegraded ? 'text-red-600' : 'text-ink-500'}`}
          />
        </span>
      )}
      {isGlobalWorkspace && projectAdminReady && (
        !globalVault && gitLoading ? (
          <span
            data-worktree-git-summary=""
            className="shrink-0 px-1.5 py-0.5 text-ink-400"
          >
            …
          </span>
        ) : !globalVault && gitError ? (
          <button
            type="button"
            data-worktree-git-summary=""
            title={gitError}
            className="shrink-0 rounded px-1.5 py-0.5 text-ink-500 transition hover:bg-paper-200 hover:text-ink-900"
            onClick={() => void refreshGitSummary(undefined, { force: true })}
          >
            Git 状态暂不可用
          </button>
        ) : globalVault && !globalVault.is_git ? (
          globalCanInitGit ? (
            <button
              type="button"
              data-worktree-git-summary=""
              title="委托 Agent 初始化全局 ~/.maxa Git 仓库"
              className="shrink-0 rounded px-1.5 py-0.5 text-ink-500 transition hover:bg-paper-200 hover:text-ink-900"
              onClick={handleInitGlobalGit}
            >
              初始化 Git
            </button>
          ) : (
            <span
              data-worktree-git-summary=""
              title={globalUnavailableHint}
              className="shrink-0 px-1.5 py-0.5 text-ink-500"
            >
              {globalUnavailableLabel}
            </span>
          )
        ) : globalVault && gitSummary ? (
          <button
            type="button"
            data-worktree-git-summary=""
            aria-pressed={gitViewReady ? gitSidebarOpen : undefined}
            className={gitSummaryButtonClass(
              globalVault.conflict_count > 0,
              globalVault.changed_count > 0,
              gitViewReady && gitSidebarOpen,
            )}
            title={`${formatGitSummaryTooltip(gitSummary)} · 点击${gitViewReady && gitSidebarOpen ? '收起' : '打开'}版本控制`}
            onClick={() => handleToggleGitSidebar('trees')}
          >
            {globalVault.operation && <GitOperationPill op={globalVault.operation} />}
            {globalVault.conflict_count > 0 ? (
              <span className="inline-flex items-center gap-1">
                <GitStatusDot tone="conflict" />
                <span>{globalVault.conflict_count} 项冲突</span>
              </span>
            ) : globalVault.changed_count > 0 ? (
              <span className="inline-flex items-center gap-1">
                <GitStatusDot tone="dirty" />
                <span>{globalVault.changed_count} 项改动</span>
              </span>
            ) : globalVault.head_sha === null ? (
              <span>尚无提交</span>
            ) : (
              <span>干净</span>
            )}
            {(globalVault.ahead > 0 || globalVault.behind > 0) && (
              <span data-worktree-ab="" className="text-ink-500">
                ↑{globalVault.ahead} ↓{globalVault.behind}
              </span>
            )}
          </button>
        ) : null
      )}
      {!isGlobalWorkspace && project && (
        <div ref={ref} className="relative min-w-0">
          <button
            aria-label="切换工作树"
            aria-expanded={open}
            className="flex max-w-full items-center gap-1.5 rounded px-2 py-1.5 hover:bg-paper-200"
            onClick={() => panel(open ? undefined : 'trees')}
          >
            <span className="truncate">
              {project.name} / {tree?.branch || tree?.path || '暂无可用工作树'}
            </span>
            {otherCheckouts.length > 0 && (otherDirtyCount > 0 || otherBusyCount > 0) && (
              <span
                data-other-worktrees-indicator=""
                title={otherAlertTitle}
                className="inline-flex shrink-0 items-center gap-1"
              >
                {otherDirtyCount > 0 && (
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                )}
                {otherBusyCount > 0 && (
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                )}
              </span>
            )}
            <span aria-hidden="true" className="shrink-0">▾</span>
          </button>
          {open && (
            <div className="absolute left-0 top-full z-40 max-h-[60vh] w-[min(28rem,90vw)] overflow-y-auto rounded-lg border border-paper-300 bg-paper-50 p-1 shadow-xl">
              {availableCheckouts.map((c) => {
                const isBusy = !!c.occupancy && c.occupancy.execution_state !== 'idle'
                return (
                  <div
                    key={c.path}
                    className={`rounded p-2 hover:bg-paper-200 ${tree?.path === c.path ? 'bg-accent/10' : ''}`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        aria-current={tree?.path === c.path}
                        className="inline-flex min-w-0 items-center gap-1.5 text-left"
                        onClick={() => {
                          setTreeSelection(project.project_id, c.path)
                          close()
                        }}
                      >
                        <strong className="truncate">{c.branch || c.path}</strong>
                        {c.is_primary && (
                          <span className="rounded bg-paper-200 px-1 py-px text-[10px] font-medium text-ink-600">
                            主
                          </span>
                        )}
                        {c.dirty && (
                          <span
                            data-worktree-dirty=""
                            title="有未提交改动"
                            className="inline-flex items-center gap-0.5 rounded px-1 py-px text-[10px] font-medium"
                            style={{
                              backgroundColor: 'rgb(var(--z-yellow) / 0.16)',
                              color: 'rgb(var(--z-yellow))',
                            }}
                          >
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: 'rgb(var(--z-yellow))' }}
                            />
                            未提交
                          </span>
                        )}
                      </button>
                      {isBusy && (
                        <OccupancyStatusControl
                          dataAttr="worktree-busy"
                          primary={c.occupancy}
                          list={c.occupying_sessions}
                          projectId={project.project_id}
                          checkout={c.path}
                          label={c.occupancy?.execution_state === 'waiting_ask' ? '等待拍板' : 'Agent 运行中'}
                          showDot
                          onNavigate={close}
                          className="inline-flex items-center gap-0.5 rounded px-1 py-px text-[10px] font-medium"
                          badgeStyle={{
                            backgroundColor: 'rgb(var(--z-green) / 0.16)',
                            color: 'rgb(var(--z-green))',
                          }}
                        />
                      )}
                      {(c.ahead > 0 || c.behind > 0) && (
                        <span
                          data-worktree-ab=""
                          className="ml-auto rounded bg-paper-200/70 px-1 py-px text-[10px] tabular-nums text-ink-600"
                        >
                          ↑{c.ahead} ↓{c.behind}
                        </span>
                      )}
                      <span className={c.ahead > 0 || c.behind > 0 ? 'text-ink-500' : 'ml-auto text-ink-500'}>
                        {HOST_STATE_LABELS[c.host_state]}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="mt-0.5 block w-full truncate text-left text-ink-600"
                      title={c.path}
                      onClick={() => {
                        setTreeSelection(project.project_id, c.path)
                        close()
                      }}
                    >
                      {treeStatus(c)} · {c.path}
                    </button>
                    <div className="mt-1 flex flex-wrap items-center justify-end gap-1">
                      <CopyButton value={c.path} label="路径" text="路径" />
                      {c.branch && <CopyButton value={c.branch} label="分支" text="分支" />}
                      <CopyButton value={project.project_id} label="项目 ID" text="ID" />
                    </div>
                  </div>
                )
              })}
              <div className="mt-1 border-t border-paper-300/70 pt-1">
                <button
                  type="button"
                  data-worktree-create=""
                  disabled={createWorktreeDisabled}
                  title={createWorktreeReason}
                  className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left font-medium text-ink-800 transition hover:bg-paper-200 disabled:cursor-not-allowed disabled:text-ink-400 disabled:hover:bg-transparent"
                  onClick={handleCreateWorktree}
                >
                  <svg
                    aria-hidden="true"
                    width="13"
                    height="13"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  >
                    <path d="M8 3.2v9.6M3.2 8h9.6" />
                  </svg>
                  <span>创建新 Worktree</span>
                </button>
              </div>
              <div className="mt-1 border-t border-paper-300/70 px-2 py-1.5 text-[11px] text-ink-500" data-worktree-vault-footer="">
                {gitSummary?.vault_mode === 'legacy_inline'
                  ? '共享知识库：旧版同分支模式（.maxa/ 随当前代码分支）'
                  : gitSummary?.vault_mode === 'unmounted_branch'
                    ? '共享知识库：maxa-vault 分支尚未挂载'
                    : gitSummary?.vault_mode === 'none'
                      ? '知识库：尚未初始化版本控制'
                      : '共享知识库：maxa-vault（所有工作树共享）'}
              </div>
            </div>
          )}
        </div>
      )}
      {!isGlobalWorkspace && tree && (
        <OccupancyStatusControl
          dataAttr="tree-status"
          primary={tree.occupancy}
          list={tree.occupying_sessions}
          projectId={project?.project_id}
          checkout={tree.path}
          label={treeStatus(tree)}
          title={treeStatus(tree)}
          className="min-w-0 truncate text-ink-500"
        />
      )}
      {!isGlobalWorkspace && project && gitSummary && gitSummary.checkout === tree?.path && (() => {
        const codeHasChanges = gitSummary.code.available && gitSummary.code.changed_count > 0
        const vaultHasChanges = gitSummary.vault.available && gitSummary.vault.changed_count > 0
        const activeOps = [
          ...new Set(
            [
              gitSummary.code.available ? gitSummary.code.operation : null,
              gitSummary.vault.available ? gitSummary.vault.operation : null,
            ].filter((op): op is GitOperation => !!op),
          ),
        ]
        return (
          <button
            type="button"
            data-worktree-git-summary=""
            aria-pressed={gitViewReady ? gitSidebarOpen : undefined}
            className={gitSummaryButtonClass(
              gitSummary.badge.has_conflicts,
              codeHasChanges || vaultHasChanges,
              gitViewReady && gitSidebarOpen,
            )}
            title={`${formatGitSummaryTooltip(gitSummary)} · 点击${gitViewReady && gitSidebarOpen ? '收起' : '打开'}版本控制`}
            onClick={() => handleToggleGitSidebar('diff')}
          >
            {activeOps.map((op) => (
              <GitOperationPill key={op} op={op} />
            ))}
            <span className="inline-flex items-center gap-1">
              <GitPlaneSummaryLabel plane="code" label="项目" slice={gitSummary.code} />
              <span aria-hidden="true" className="text-ink-400">{' · '}</span>
              <GitPlaneSummaryLabel plane="vault" label="知识库" slice={gitSummary.vault} />
              {gitSummary.badge.has_conflicts && (
                <span className="font-medium text-red-600">{' · 冲突'}</span>
              )}
            </span>
          </button>
        )
      })()}
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <GlobalCreateMenu
          createWorktreePrompt={CREATE_WORKTREE_PROMPT}
          globalInitGitPrompt={GLOBAL_VAULT_INIT_GIT_PROMPT}
        />
        {!visible && retained && (
          <button className="flex shrink-0 items-center gap-2 text-accent" onClick={() => showSide(retained)}>
            <SessionIndicator sessionKey={retained} runningOnly />
            展开聊天
          </button>
        )}
        <button
          type="button"
          data-worktree-bar-collapse=""
          aria-label={`隐藏${barLabel}`}
          title={`隐藏${barLabel}`}
          aria-expanded={true}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-500 hover:bg-paper-200 hover:text-ink-900"
          onClick={() => setWorktreeBarCollapsed(true)}
        >
          <svg
            aria-hidden="true"
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m18 15-6-6-6 6" />
          </svg>
        </button>
      </div>
      {modalContent}
    </div>
  )
}
