import { useState } from 'react'
import type { VaultTask } from '@shared/tasks'
import type { TaskAdminChecklistFold } from '@shared/task-admin-checklists'
import { TaskStateBox } from './TaskStateBox'
import { InlineMarkdown } from '../lib/inline-markdown'

export interface ChecklistGroupView {
  source: 'plan' | 'todo'
  path: string
  done: number
  total: number
  items: VaultTask[]
}

/** `plan.md` / `todo.md` sub-sections of one TaskAdmin task. */
export function ChecklistGroups({
  groups,
  onToggle,
  onOpen
}: {
  groups: readonly ChecklistGroupView[]
  onToggle: (task: VaultTask) => void
  onOpen?: (task: VaultTask) => void
}): JSX.Element {
  return (
    <div className="flex flex-col gap-1.5">
      {groups.map((group) => (
        <section key={group.path} aria-label={`${group.source}.md`} data-checklist-group={group.path}>
          <div className="flex items-center gap-2 text-2xs font-semibold uppercase tracking-wide text-ink-500">
            <span>{group.source}.md</span>
            <span className="tabular-nums text-ink-400">
              {group.done}/{group.total}
            </span>
          </div>
          <ul className="mt-0.5 flex flex-col">
            {group.items.map((item) => (
              <li key={item.id} data-checklist-item={item.id} className="flex items-start gap-2 py-0.5 text-xs">
                <TaskStateBox task={item} onToggle={() => onToggle(item)} />
                <button
                  type="button"
                  onClick={() => onOpen?.(item)}
                  className={`min-w-0 flex-1 text-left ${item.checked || item.cancelled ? 'text-ink-500 line-through' : 'text-ink-800'}`}
                >
                  <InlineMarkdown text={item.content} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** Tasks view section: TaskAdmin checklists folded under their `task_NNN`. */
export function TaskAdminChecklistFolds({
  folds,
  onToggle,
  onOpen
}: {
  folds: readonly TaskAdminChecklistFold[]
  onToggle: (task: VaultTask) => void
  onOpen: (task: VaultTask) => void
}): JSX.Element | null {
  const [open, setOpen] = useState<Record<string, boolean>>({})
  if (folds.length === 0) return null
  return (
    <div className="mt-3" aria-label="TaskAdmin 清单">
      <div className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-current/60">
        TaskAdmin <span className="text-current/40">{folds.length}</span>
      </div>
      {folds.map((fold) => {
        const expanded = open[fold.taskDir] === true
        return (
          <div key={fold.taskDir} data-taskadmin-fold={fold.taskDir} className="rounded-md px-2 py-1 hover:bg-paper-200/40">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setOpen((cur) => ({ ...cur, [fold.taskDir]: !expanded }))}
              className="flex w-full items-center gap-2 text-left text-sm text-ink-800"
            >
              <span className="w-3 text-ink-500">{expanded ? '▾' : '▸'}</span>
              <span className="font-medium">#{fold.taskId}</span>
              <span className="text-ink-500">{fold.tag}</span>
              <span className="ml-auto tabular-nums text-xs text-ink-500">
                {fold.done}/{fold.total}
              </span>
            </button>
            {expanded && (
              <div className="ml-5 mt-1">
                <ChecklistGroups groups={fold.groups} onToggle={onToggle} onOpen={onOpen} />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
