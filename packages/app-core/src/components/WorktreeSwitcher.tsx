import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { treeStatus } from '@shared/workbench'
import type { SessionHistory } from '@zennotes/bridge-contract/web-chat'
import { summarize, useSummaries } from './sessions/summary'
import { useWorkbench, useWorktree, panel } from './sessions/workbench'
import { setTreeSelection } from './sessions/navigation'
import { showSide, useChatLayout } from './sessions/layout'
import { SessionIndicator } from './sessions/SessionIndicator'
import { ThreadForm } from './sessions/ThreadForm'
import { ServiceScope } from './supervisor/ServiceScope'
import { ProjectGovernance } from './supervisor/ProjectGovernance'
import { WorktreeDiff } from './supervisor/WorktreeDiff'
import { Modal } from './supervisor/controls'
import { enc, refreshOverview, request } from './supervisor/feed'
import { useProjectTerminal } from '../lib/project-terminal-state'
import { useToastStore } from '../lib/toast'
import { CopyButton } from './CopyButton'
import {
  dispatchToChatFromWorkspace,
  formatGitSummaryTooltip,
  openProjectGitSidebar,
  useGitSummarySync,
  useProjectAdminGitViewReady,
} from '../lib/project-git'

export const WORKTREE_BAR_COLLAPSED_KEY = 'zen:worktree-bar-collapsed'
// Matches abilities/project-admin/web/index.js ("创建新 Worktree").
export const CREATE_WORKTREE_PROMPT = '请基于当前仓库状态协助创建一个新的 Git Worktree 分支用于并行开发。'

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
  const { project, tree, base } = useWorktree()
  const section = useWorkbench((s) => s.panel)
  const { visible, sides, collapsed } = useChatLayout()
  const barCollapsed = useWorktreeBarCollapsed((s) => s.collapsed)
  const gitViewReady = useProjectAdminGitViewReady()
  const gitSummary = useGitSummarySync(project ? tree?.path : undefined)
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
      if (!ref.current?.contains(e.target as Node)) panel()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') panel()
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
  if (!project && !retained && !section) return null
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
  // Option 2: when collapsed, render no fixed floating button at the top edge.
  // The inline restore control lives in the top-left EditorPane tab strip.
  if (barCollapsed) {
    return modalContent ? <>{modalContent}</> : null
  }
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-paper-300 px-3 py-1 text-xs">
      {project && (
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
                    <button
                      type="button"
                      aria-current={tree?.path === c.path}
                      className="block w-full text-left"
                      onClick={() => {
                        setTreeSelection(project.project_id, c.path)
                        close()
                      }}
                    >
                    <span className="flex flex-wrap items-center gap-1.5">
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
                      {isBusy && (
                        <span
                          data-worktree-busy=""
                          className="inline-flex items-center gap-0.5 rounded px-1 py-px text-[10px] font-medium"
                          style={{
                            backgroundColor: 'rgb(var(--z-green) / 0.16)',
                            color: 'rgb(var(--z-green))',
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: 'rgb(var(--z-green))' }}
                          />
                          {c.occupancy?.execution_state === 'waiting_ask' ? '等待拍板' : 'Agent 运行中'}
                        </span>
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
                        {
                          { sleeping: '休眠', starting: '启动中', ready: '就绪', degraded: '异常' }[
                            c.host_state
                          ]
                        }
                      </span>
                    </span>
                    <span className="mt-0.5 block truncate text-ink-600" title={c.path}>
                      {treeStatus(c)} · {c.path}
                    </span>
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
      {tree && <span className="truncate text-ink-500">{treeStatus(tree)}</span>}
      {project && gitSummary && gitSummary.checkout === tree?.path && (
        <button
          type="button"
          data-worktree-git-summary=""
          className={`shrink-0 rounded px-1.5 py-0.5 tabular-nums transition hover:bg-paper-200 ${
            gitSummary.badge.has_conflicts ? 'font-medium text-red-600' : 'text-ink-600'
          }`}
          title={`${formatGitSummaryTooltip(gitSummary)} · 点击打开版本控制`}
          onClick={() => {
            if (gitViewReady) {
              useProjectTerminal.getState().setOpen(false)
              openProjectGitSidebar()
            } else {
              panel('diff')
            }
          }}
        >
          项目 {gitSummary.code.available ? gitSummary.code.changed_count : 0} · 知识库{' '}
          {gitSummary.vault.available ? gitSummary.vault.changed_count : 0}
          {gitSummary.badge.has_conflicts ? ' · 冲突' : ''}
        </button>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {!visible && retained && (
          <button className="flex shrink-0 items-center gap-2 text-accent" onClick={() => showSide(retained)}>
            <SessionIndicator sessionKey={retained} runningOnly />
            展开聊天
          </button>
        )}
        <button
          type="button"
          data-worktree-bar-collapse=""
          aria-label="隐藏工作树栏"
          title="隐藏工作树栏"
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
