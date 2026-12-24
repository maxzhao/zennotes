import { describe, expect, it } from 'vitest'
import { checklistItemTask, foldTaskAdminChecklists, taskAdminChecklistRef } from './task-admin-checklists'
import { parseTasksFromBody, withInlineDueTime } from './tasks'

const parse = (path: string, body: string) =>
  parseTasksFromBody(body, { path, title: path.split('/').pop()!.replace(/\.md$/, ''), folder: 'inbox' })

describe('TaskAdmin checklist folding', () => {
  it('recognizes only Vault-root task_NNN plan/todo files', () => {
    expect(taskAdminChecklistRef('tasks/master/task_007/plan.md')).toEqual({ tag: 'master', taskId: 7, taskDir: 'tasks/master/task_007', source: 'plan' })
    expect(taskAdminChecklistRef('notes/tasks/master/task_007/plan.md')).toBeNull()
    expect(taskAdminChecklistRef('tasks/master/task_007/notes.md')).toBeNull()
  })
  it('folds plan and todo checkboxes under their task and leaves others flat', () => {
    const tasks = [
      ...parse('tasks/master/task_002/todo.md', '- [x] a\n- [ ] b\n- [-] dropped\n'),
      ...parse('tasks/master/task_002/plan.md', '- [ ] design\n'),
      ...parse('inbox/Daily.md', '- [ ] unrelated\n')
    ]
    const { tasks: rest, folds } = foldTaskAdminChecklists(tasks)
    expect(rest.map(t => t.content)).toEqual(['unrelated'])
    expect(folds).toHaveLength(1)
    expect(folds[0].groups.map(g => [g.source, g.done, g.total])).toEqual([['plan', 0, 1], ['todo', 1, 2]])
    expect([folds[0].done, folds[0].total]).toEqual([1, 3])
  })
})

describe('checklistItemTask', () => {
  const base = {
    id: 'tasks/master/task_002/todo.md#todoseq:0', sourcePath: 'tasks/master/task_002/todo.md', lineNumber: 4,
    taskIndex: -2, rawText: 'TODO Verify drag', content: 'Verify drag', checked: false
  }
  it('keeps TODOseq syntax and keyword so toggles go through the keyword', () => {
    const task = checklistItemTask({ ...base, syntax: 'todoseq', keyword: 'TODO', status: 'todo' }, { source: 'todo' })
    expect(task).toMatchObject({ syntax: 'todoseq', keyword: 'TODO', status: 'todo', taskIndex: -2, noteTitle: 'todo' })
  })
  it('leaves plain checkboxes without TODOseq fields', () => {
    const task = checklistItemTask({ ...base, id: 'x#0', taskIndex: 0, rawText: '- [ ] Verify drag' }, { source: 'plan' })
    expect('syntax' in task).toBe(false)
    expect('keyword' in task).toBe(false)
  })
})

describe('timed task due dates', () => {
  it('keeps the day in due and the clock in dueTime', () => {
    const [timed, plain, bad] = parse('inbox/A.md', '- [ ] call due:2026-12-02T14:30\n- [ ] file due:2026-12-02\n- [ ] x due:2026-12-02T25:00\n')
    expect([timed.due, timed.dueTime, timed.content]).toEqual(['2026-12-02', '14:30', 'call'])
    expect([plain.due, plain.dueTime]).toEqual(['2026-12-02', undefined])
    expect(bad.due).toBeUndefined()
  })
  it('recovers a timed due dropped by a day-only scanner', () => {
    const [task] = parse('inbox/A.md', '- [ ] call due:2026-12-02T14:30\n')
    const legacy = { ...task, due: undefined, dueTime: undefined }
    expect(withInlineDueTime(legacy)).toMatchObject({ due: '2026-12-02', dueTime: '14:30' })
    expect(withInlineDueTime(task)).toBe(task)
  })
})
