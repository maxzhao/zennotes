import { useEffect, useRef, useState } from 'react'
import { isScheduleVersionConflict } from '@zennotes/bridge-contract/schedule'
import { CopyButton } from '../CopyButton'
import { MEETING_STATUS_LABELS } from './schedule-ui'
import type {
  ScheduleMeetingItem,
  ScheduleEventInput,
  ScheduleSnapshot,
} from '@zennotes/bridge-contract/schedule'
export function EventForm({
  project,
  options,
  event,
  close,
  saved,
  anchor,
}: {
  project: string
  options: NonNullable<ScheduleSnapshot['project_options']>
  event?: ScheduleMeetingItem
  close: () => void
  saved: (message: string) => void
  anchor: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, working] = useState(false)
  const [error, fail] = useState('')
  const [kind, select] = useState<ScheduleEventInput['kind']>('personal')
  const [confirming, confirmDelete] = useState(false)
  async function update(action: 'cancel' | 'delete') {
    if (!event || busy || event.status === 'completed') return
    working(true)
    fail('')
    try {
      if (action === 'delete') {
        if (!confirming || !window.zen.deleteScheduleEvent) return
        await window.zen.deleteScheduleEvent(event.meeting_id, event.version)
      } else {
        if (event.status === 'cancelled' || !window.zen.patchScheduleMeeting) return
        await window.zen.patchScheduleMeeting(event.meeting_id, {
          baseVersion: event.version,
          status: 'cancelled',
        })
      }
      saved(action === 'delete' ? '日程已删除' : '日程已取消')
      close()
    } catch (err) {
      confirmDelete(false)
      fail(isScheduleVersionConflict(err) ? '日程已变更。请关闭详情，刷新日程后重试。' : String(err))
    } finally {
      working(false)
    }
  }
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const field = 'w-full rounded border border-paper-300 bg-paper-100 px-2 py-1.5'
  return (
    <dialog
      ref={ref}
      aria-label={event ? '日程详情' : '新建日程'}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      className="m-auto w-[460px] rounded-xl bg-paper-50 p-5 text-sm text-ink-900 shadow-xl backdrop:bg-black/30"
    >
      <header className="mb-4 flex justify-between">
        <strong>{event?.title || '新建日程'}</strong>
        <button aria-label="关闭" disabled={busy} onClick={close}>
          ×
        </button>
      </header>
      {event ? (
        <div className="space-y-3">
          <p className="flex flex-wrap items-center gap-1.5">
            <span>
              {event.project_name || '个人 / 全局'} · {MEETING_STATUS_LABELS[event.status] ?? event.status}
            </span>
            <CopyButton value={event.meeting_id} label="会议 ID" text="ID" />
            <CopyButton value={event.minutes_ref} label="纪要路径" text="纪要" />
          </p>
          <p>
            {new Date(event.start_at).toLocaleString()} – {new Date(event.end_at).toLocaleString()}
          </p>
          {event.participants?.length > 0 && <p>参与：{event.participants.join('、')}</p>}
          {event.agenda && <p className="whitespace-pre-wrap break-words">议程：{event.agenda}</p>}
          {error && <p role="alert">{error}</p>}
          {event.status !== 'completed' &&
            (confirming ? (
              <div
                role="group"
                aria-label="确认删除日程"
                className="space-y-3 border-t border-paper-300 pt-3"
              >
                <p>确定永久删除「{event.title}」？删除后无法恢复。</p>
                <div className="flex justify-end gap-2">
                  <button
                    autoFocus
                    disabled={busy}
                    className="rounded px-3 py-2 hover:bg-paper-200"
                    onClick={() => confirmDelete(false)}
                  >
                    保留日程
                  </button>
                  <button
                    disabled={busy}
                    className="rounded bg-danger px-3 py-2 text-white"
                    onClick={() => void update('delete')}
                  >
                    确认删除
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex justify-end gap-2 border-t border-paper-300 pt-3">
                {event.status !== 'cancelled' && window.zen.patchScheduleMeeting && (
                  <button
                    disabled={busy}
                    className="rounded border border-paper-300 px-3 py-2 hover:bg-paper-200"
                    onClick={() => void update('cancel')}
                  >
                    取消日程
                  </button>
                )}
                {window.zen.deleteScheduleEvent && (
                  <button
                    disabled={busy}
                    className="rounded px-3 py-2 text-danger hover:bg-danger/10"
                    onClick={() => confirmDelete(true)}
                  >
                    删除日程
                  </button>
                )}
              </div>
            ))}
        </div>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault()
            if (busy || !window.zen.createScheduleEvent) return
            const form = new FormData(e.currentTarget)
            const get = (k: string) => String(form.get(k) ?? '').trim()
            const from = new Date(get('start')),
              to = new Date(get('end'))
            if (!(to > from)) return fail('结束时间须晚于开始时间')
            working(true)
            fail('')
            try {
              await window.zen.createScheduleEvent({
                kind,
                title: get('title'),
                project_slug: get('project'),
                start_at: from.toISOString(),
                end_at: to.toISOString(),
                agenda: get('agenda'),
                ...(kind === 'meeting'
                  ? {
                      meeting_type: get('type'),
                      manager_role: get('manager'),
                      participants: get('participants')
                        .split(/[\s,，]+/)
                        .filter(Boolean),
                    }
                  : {}),
              })
              saved('日程已保存')
              close()
            } catch (e) {
              fail(String(e))
              working(false)
            }
          }}
        >
          <label>
            标题
            <input required name="title" className={field} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label>
              类型
              <select className={field} value={kind} onChange={(e) => select(e.target.value as typeof kind)}>
                <option value="personal">个人日程</option>
                <option value="meeting">人工会议</option>
                <option value="review">人工评审</option>
              </select>
            </label>
            <label>
              关联项目
              <select className={field} name="project" defaultValue={project || 'global'}>
                <option value="global">个人 / 全局</option>
                {options
                  .filter((p) => p.slug && p.slug !== 'global')
                  .map((p) => (
                    <option key={p.slug} value={p.slug}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <label>
            开始（本地时间）
            <input
              className={field}
              type="datetime-local"
              step={900}
              name="start"
              required
              defaultValue={anchor + 'T09:00'}
            />
          </label>
          <label>
            结束（本地时间）
            <input
              className={field}
              type="datetime-local"
              step={900}
              name="end"
              required
              defaultValue={anchor + 'T10:00'}
            />
          </label>
          {kind === 'meeting' && (
            <>
              <label>
                会议类型
                <input required className={field} name="type" defaultValue="default" />
              </label>
              <label>
                主持角色
                <input className={field} name="manager" defaultValue="group-manager" />
              </label>
              <label>
                参会角色（空格分隔）
                <input className={field} name="participants" />
              </label>
            </>
          )}
          <label>
            议程
            <textarea name="agenda" className={field} />
          </label>
          {error && <p role="alert">{error}</p>}
          <button disabled={busy} className="rounded bg-accent p-2 text-white">
            保存日程
          </button>
        </form>
      )}
    </dialog>
  )
}
