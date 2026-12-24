// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ScheduleVersionConflictError, type ScheduleMeetingItem } from '@zennotes/bridge-contract/schedule'
import { EventForm } from './EventForm'

const item: ScheduleMeetingItem = {
  meeting_id: '2026-12-22-call',
  kind: 'personal',
  title: '预约通话',
  status: 'scheduled',
  start_at: '2026-12-22T09:00:00+08:00',
  end_at: '2026-12-22T10:00:00+08:00',
  version: 'v1',
  project_name: '',
  agenda: '确认时间\n说明需求',
  path: 'schedule/bookings/2026-12-22-call.md',
  meeting_type: '',
  manager_role: '',
  participants: [],
  related_tasks: [],
  displayTitle: '预约通话',
}
const patch = vi.fn(),
  remove = vi.fn(),
  close = vi.fn(),
  saved = vi.fn()
let host: HTMLDivElement
let root: Root
const button = (label: string) =>
  Array.from(host.querySelectorAll('button')).find((b) => b.textContent === label)
const click = async (label: string) => act(async () => button(label)!.click())
const show = (status = 'scheduled') =>
  act(async () =>
    root.render(
      createElement(EventForm, {
        event: { ...item, status },
        close,
        saved,
        anchor: '2026-12-22',
        options: [],
        project: '',
      }),
    ),
  )
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('zen', { patchScheduleMeeting: patch, deleteScheduleEvent: remove })
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true
    },
    close(this: HTMLDialogElement) {
      this.open = false
    },
  })
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})
it('shows personal ownership and agenda and cancels a versioned booking without deleting it', async () => {
  await show()
  expect(host.textContent).toContain('个人 / 全局')
  expect(host.textContent).toContain(item.agenda)
  await click('取消日程')
  expect(patch).toHaveBeenCalledWith(item.meeting_id, { baseVersion: item.version, status: 'cancelled' })
  expect(remove).not.toHaveBeenCalled()
  expect(saved).toHaveBeenCalledWith('日程已取消')
  expect(close).toHaveBeenCalledOnce()
})
it('allows backing out of deletion and sends the displayed version only on confirmation', async () => {
  await show('cancelled')
  expect(button('取消日程')).toBeUndefined()
  await click('删除日程')
  await click('保留日程')
  await click('删除日程')
  expect(remove).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  await click('确认删除')
  expect(remove).toHaveBeenCalledExactlyOnceWith(item.meeting_id, item.version)
  expect(saved).toHaveBeenCalledWith('日程已删除')
  expect(close).toHaveBeenCalledOnce()
})
it('keeps a conflicting deletion visible without any automatic retry', async () => {
  remove.mockRejectedValueOnce(new ScheduleVersionConflictError(item.path, 'v2'))
  await show('in_progress')
  await click('删除日程')
  await click('确认删除')
  expect(host.querySelector('[role=alert]')?.textContent).toContain('刷新日程')
  expect(remove).toHaveBeenCalledOnce()
  expect(saved).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  expect(button('确认删除')).toBeUndefined()
})
it('keeps completed meetings read-only', async () => {
  await show('completed')
  expect(button('取消日程')).toBeUndefined()
  expect(button('删除日程')).toBeUndefined()
})
