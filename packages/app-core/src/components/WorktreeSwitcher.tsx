import { useEffect, useRef } from 'react'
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

export function WorktreeSwitcher() {
  const { project, tree, base } = useWorktree()
  const section = useWorkbench((s) => s.panel)
  const { visible, sides, collapsed } = useChatLayout()
  const ref = useRef<HTMLDivElement>(null)
  const open = section === 'trees'
  const close = () => panel()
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
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-paper-300 px-3 py-1 text-xs">
      {project && (
        <div ref={ref} className="relative min-w-0">
          <button
            aria-label="切换工作树"
            aria-expanded={open}
            className="max-w-full truncate rounded px-2 py-1.5 hover:bg-paper-200"
            onClick={() => panel(open ? undefined : 'trees')}
          >
            {project.name} / {tree?.branch || tree?.path || '暂无可用工作树'} ▾
          </button>
          {open && (
            <div className="absolute left-0 top-full z-40 max-h-[60vh] w-[min(28rem,90vw)] overflow-y-auto rounded-lg border border-paper-300 bg-paper-50 p-1 shadow-xl">
              {project.checkouts
                .filter((c) => c.available)
                .map((c) => (
                  <button
                    key={c.path}
                    aria-current={tree?.path === c.path}
                    className="block w-full rounded p-2 text-left hover:bg-paper-200 aria-current:bg-accent/10"
                    onClick={() => {
                      setTreeSelection(project.project_id, c.path)
                      close()
                    }}
                  >
                    <strong>{c.branch || c.path}</strong>
                    <span className="ml-2 text-ink-500">
                      {
                        { sleeping: '休眠', starting: '启动中', ready: '就绪', degraded: '异常' }[
                          c.host_state
                        ]
                      }
                    </span>
                    <span className="block truncate text-ink-600" title={c.path}>
                      {treeStatus(c)} · {c.path}
                    </span>
                  </button>
                ))}
            </div>
          )}
        </div>
      )}
      {tree && <span className="truncate text-ink-500">{treeStatus(tree)}</span>}
      {!visible && retained && (
        <button className="ml-auto flex shrink-0 items-center gap-2 text-accent" onClick={() => showSide(retained)}>
          <SessionIndicator sessionKey={retained} runningOnly />
          展开聊天
        </button>
      )}
      {section && !open && (
        <ServiceScope>
          {section === 'governance' ? (
            <ProjectGovernance p={project} close={close} refresh={refreshOverview} />
          ) : (
            <div className="sv zn-session-modal">
              {section === 'diff' ? (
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
      )}
    </div>
  )
}
