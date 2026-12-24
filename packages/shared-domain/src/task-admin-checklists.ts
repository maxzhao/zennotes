import type { VaultTask } from '@zennotes/bridge-contract/tasks'
import type { ScheduleChecklistGroup, ScheduleChecklistItem } from '@zennotes/bridge-contract/schedule'

/** TaskAdmin child checklists live beside the task's `_meta.yaml`. Paths are
 *  Vault-relative, so the Vault root (`.maxa/`) owns `tasks/`. */
const TASK_ADMIN_CHECKLIST_RE = /^tasks\/([A-Za-z0-9_-]+)\/task_(\d+)\/(plan|todo)\.md$/

export interface TaskAdminChecklistRef {
  tag: string
  taskId: number
  /** `tasks/<tag>/task_NNN` */
  taskDir: string
  source: 'plan' | 'todo'
}

export function taskAdminChecklistRef(path: string): TaskAdminChecklistRef | null {
  const match = path.match(TASK_ADMIN_CHECKLIST_RE)
  if (!match) return null
  const taskId = Number.parseInt(match[2], 10)
  if (!Number.isSafeInteger(taskId) || taskId <= 0) return null
  return {
    tag: match[1],
    taskId,
    taskDir: `tasks/${match[1]}/task_${match[2]}`,
    source: match[3] as 'plan' | 'todo'
  }
}

/** A server-scanned checklist item in the shape the task toggles expect.
 *  Toggling it rewrites only that checkbox line in `plan.md`/`todo.md`. */
export function checklistItemTask(item: ScheduleChecklistItem, group: Pick<ScheduleChecklistGroup, 'source'>): VaultTask {
  return {
    id: item.id,
    sourcePath: item.sourcePath,
    noteTitle: group.source,
    noteFolder: 'inbox',
    lineNumber: item.lineNumber,
    taskIndex: item.taskIndex,
    rawText: item.rawText,
    content: item.content,
    checked: item.checked,
    forwarded: item.forwarded === true,
    cancelled: item.cancelled === true,
    inProgress: item.inProgress === true,
    waiting: false,
    tags: [],
    ...(item.due ? { due: item.due } : {}),
    ...(item.status ? { status: item.status } : {}),
    // TODOseq items toggle through their keyword, not a checkbox char.
    ...(item.syntax === 'todoseq' ? { syntax: 'todoseq' as const } : {}),
    ...(item.keyword ? { keyword: item.keyword } : {})
  }
}

export interface TaskAdminChecklistGroup {
  source: 'plan' | 'todo'
  path: string
  done: number
  total: number
  items: VaultTask[]
}

export interface TaskAdminChecklistFold {
  tag: string
  taskId: number
  taskDir: string
  groups: TaskAdminChecklistGroup[]
  done: number
  total: number
}

/** Cancelled and forwarded items leave the progress denominator, matching
 *  the server's `checklist_groups` counts. */
function counts(items: readonly VaultTask[]): { done: number; total: number } {
  let done = 0
  let total = 0
  for (const item of items) {
    if (item.cancelled || item.forwarded) continue
    total += 1
    if (item.checked) done += 1
  }
  return { done, total }
}

/**
 * Split TaskAdmin `task_NNN/{plan,todo}.md` checkboxes out of a flat task list
 * and fold them under their owning task directory. Display-only: the input is
 * not mutated, and search/health surfaces keep the unfolded list.
 */
export function foldTaskAdminChecklists(tasks: readonly VaultTask[]): {
  tasks: VaultTask[]
  folds: TaskAdminChecklistFold[]
} {
  const rest: VaultTask[] = []
  const byDir = new Map<string, { ref: TaskAdminChecklistRef; plan: VaultTask[]; todo: VaultTask[] }>()
  for (const task of tasks) {
    const ref = task.kind === 'file' ? null : taskAdminChecklistRef(task.sourcePath)
    if (!ref) {
      rest.push(task)
      continue
    }
    let entry = byDir.get(ref.taskDir)
    if (!entry) {
      entry = { ref, plan: [], todo: [] }
      byDir.set(ref.taskDir, entry)
    }
    entry[ref.source].push(task)
  }
  const folds = [...byDir.values()]
    .map(({ ref, plan, todo }) => {
      const groups: TaskAdminChecklistGroup[] = []
      for (const [source, items] of [['plan', plan], ['todo', todo]] as const) {
        if (items.length === 0) continue
        const sorted = [...items].sort((a, b) => a.lineNumber - b.lineNumber)
        groups.push({ source, path: `${ref.taskDir}/${source}.md`, items: sorted, ...counts(sorted) })
      }
      const done = groups.reduce((sum, group) => sum + group.done, 0)
      const total = groups.reduce((sum, group) => sum + group.total, 0)
      return { tag: ref.tag, taskId: ref.taskId, taskDir: ref.taskDir, groups, done, total }
    })
    .sort((a, b) => a.tag.localeCompare(b.tag) || a.taskId - b.taskId)
  return { tasks: rest, folds }
}
