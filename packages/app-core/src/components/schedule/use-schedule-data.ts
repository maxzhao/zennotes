import { useCallback, useEffect, useRef, useState } from 'react'
import {

  isScheduleVersionConflict,
  type GlobalAvailabilityResponse,
  type ScheduleMeetingItem,
  type ScheduleMeetingPatch,
  type ScheduleSnapshot,
  type ScheduleTaskItem,
  type ScheduleTaskPatch
} from '@shared/schedule'

export interface ScheduleNotice {
  tone: 'info' | 'warning' | 'danger'
  text: string
}

export interface ScheduleDataParams {
  project?: string
  tag: string
  /** Inclusive local days. */
  from: string
  to: string
  includeProjectNames: boolean
}

function localDayStart(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** Snapshot + availability for the visible range, with versioned writes that
 *  apply optimistically and roll back by reloading on conflict or failure. */
export function useScheduleData(params: ScheduleDataParams) {
  const [snapshot, setSnapshot] = useState<ScheduleSnapshot | null>(null)
  const [availability, setAvailability] = useState<GlobalAvailabilityResponse | null>(null)
  const [availabilityError, setAvailabilityError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<ScheduleNotice | null>(null)
  const generation = useRef(0)
  const supported = typeof window.zen?.getSchedule === 'function'

  const reload = useCallback(async () => {
    const zen = window.zen
    if (!zen.getSchedule) return
    const current = ++generation.current
    setLoading(true)
    const from = localDayStart(params.from)
    const to = localDayStart(params.to)
    to.setDate(to.getDate() + 1)
    const [snap, avail] = await Promise.allSettled([
      zen.getSchedule({ project: params.project || undefined, from: from.toISOString(), to: to.toISOString() }),
      zen.getScheduleAvailability
        ? zen.getScheduleAvailability({ from: from.toISOString(), to: to.toISOString(), includeProjectNames: params.includeProjectNames })
        : Promise.reject(new Error('availability API unavailable'))
    ])
    if (current !== generation.current) return
    if (snap.status === 'fulfilled') {
      setSnapshot({...snap.value,tasks:[],meetings:snap.value.meetings??[]})
      setError(null)
    } else {
      setSnapshot(null)
      setError(String(snap.reason instanceof Error ? snap.reason.message : snap.reason))
    }
    if (avail.status === 'fulfilled') {
      setAvailability(avail.value)
      setAvailabilityError(null)
    } else {
      setAvailabilityError(String(avail.reason instanceof Error ? avail.reason.message : avail.reason))
    }
    setLoading(false)
  }, [params.project, params.from, params.to, params.includeProjectNames])

  useEffect(() => {
    void reload()
  }, [reload])

  // Revalidate on booking and availability updates.
  useEffect(() => {
    if (!supported) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = window.zen.onVaultChange((event) => {
      if (event.scope!=='resync' && !/^schedule\//.test(event.path)) return
      clearTimeout(timer)
      timer = setTimeout(() => void reload(), 400)
    })
    return () => {
      clearTimeout(timer)
      off()
    }
  }, [reload, supported])

  const handleFailure = useCallback(
    async (err: unknown, what: string) => {
      setNotice(
        isScheduleVersionConflict(err)
          ? { tone: 'danger', text: `${what}已在磁盘上被修改，已撤销本次拖动并重新加载。` }
          : { tone: 'danger', text: `${what}保存失败：${err instanceof Error ? err.message : String(err)}` }
      )
      await reload()
    },
    [reload]
  )

  const patchTask = useCallback(
    async (task: ScheduleTaskItem, patch: Omit<ScheduleTaskPatch, 'baseVersion'>, success?: string) => {
      const zen = window.zen
      if (!zen.patchScheduleTask) return
      const optimistic: ScheduleTaskItem = { ...task }
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) delete (optimistic as unknown as Record<string, unknown>)[key]
        else (optimistic as unknown as Record<string, unknown>)[key] = value
      }
      setSnapshot((cur) => cur && { ...cur, tasks: cur.tasks.map((t) => (t.tag === task.tag && t.id === task.id ? optimistic : t)) })
      try {
        const updated = await zen.patchScheduleTask(task.tag, task.id, { ...patch, baseVersion: task.meta_version })
        setSnapshot((cur) => cur && { ...cur, tasks: cur.tasks.map((t) => (t.tag === task.tag && t.id === task.id ? updated : t)) })
        if (success) setNotice({ tone: 'info', text: success })
      } catch (err) {
        await handleFailure(err, `任务 #${task.id} `)
      }
    },
    [handleFailure]
  )

  const patchMeeting = useCallback(
    async (meeting: ScheduleMeetingItem, patch: Omit<ScheduleMeetingPatch, 'baseVersion'>, success?: ScheduleNotice) => {
      const zen = window.zen
      if (!zen.patchScheduleMeeting) return
      setSnapshot((cur) => cur && { ...cur, meetings: cur.meetings.map((m) => (m.meeting_id === meeting.meeting_id ? { ...m, ...patch } : m)) })
      try {
        const updated = await zen.patchScheduleMeeting(meeting.meeting_id, { ...patch, baseVersion: meeting.version })
        setSnapshot((cur) => cur && { ...cur, meetings: cur.meetings.map((m) => (m.meeting_id === meeting.meeting_id ? updated : m)) })
        if (success) setNotice(success)
      } catch (err) {
        await handleFailure(err, `会议「${meeting.displayTitle || meeting.title || meeting.meeting_id}」`)
      }
    },
    [handleFailure]
  )

  return {
    supported,
    snapshot,
    availability,
    setAvailability,
    availabilityError,
    loading,
    error,
    notice,
    setNotice,
    reload,
    patchTask,
    patchMeeting
  }
}

export type ScheduleData = ReturnType<typeof useScheduleData>
