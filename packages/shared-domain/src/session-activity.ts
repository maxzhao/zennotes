import type {
  ChildActivity,
  ChildActivityUpdate,
  MeetingSeat,
  SeatUpdate,
  TurnTraceStep,
} from '@zennotes/bridge-contract/web-chat'

export const seatLabels = { manager: '主持', member: '参会成员', departed: '已离席' } as const
export function mergeSeats(current: MeetingSeat[], updates: SeatUpdate[]) {
  const seatKey = (s: { nodeId?: string; memberId?: string; role: string }) =>
    s.nodeId || s.memberId || s.role.replace(/^@/, '')
  const byKey = new Map(current.map((s) => [seatKey(s), s]))
  for (const update of updates) {
    if (!update) continue
    const { role_id, member_id, display_name, seat_kind, save_id, ...seat } = update
    const id = seat.role || role_id
    if (typeof id !== 'string') continue
    const role = id.trim().replace(/^@/, '')
    if (!role) continue
    const memberId = seat.memberId ?? member_id
    const explicitKey = seat.nodeId || memberId
    let matchKey = explicitKey ? (byKey.has(explicitKey) ? explicitKey : undefined) : undefined
    if (!matchKey && memberId) {
      for (const [k, existing] of byKey) {
        if (existing.memberId === memberId) {
          matchKey = k
          break
        }
      }
    }
    if (!matchKey && !explicitKey) {
      if (byKey.has(role)) matchKey = role
      else {
        const sameRole = [...byKey.entries()].filter(([, existing]) => existing.role.replace(/^@/, '') === role)
        if (sameRole.length === 1) matchKey = sameRole[0][0]
        else if (sameRole.length > 1) {
          const kind = seat.seatKind ?? seat_kind
          matchKey = sameRole.find(([, existing]) => existing.seatKind === (kind || 'manager'))?.[0]
        }
      }
    }
    const old = matchKey ? byKey.get(matchKey) : undefined
    const kind = seat.seatKind ?? seat_kind
    const next: MeetingSeat = {
      ...old,
      ...seat,
      role,
      seatKind: kind && Object.hasOwn(seatLabels, kind) ? kind : old?.seatKind ?? 'member',
    }
    if (seat.contextPercent == null && old?.contextPercent != null) {
      next.contextPercent = old.contextPercent
    }
    const nextStatus = next.status || 'idle'
    const seatActive = ['thinking', 'running', 'running_tool', 'speaking', 'tool', 'tool_call', 'calling_tool', 'waiting_ask', 'waiting_input'].includes(nextStatus)
    if (!seatActive && !Object.hasOwn(seat, 'taskTitle')) {
      delete next.taskTitle
    }
    if (memberId !== undefined) next.memberId = memberId
    if (display_name !== undefined) next.displayName = seat.displayName ?? display_name
    if (save_id !== undefined) next.childSaveId = seat.childSaveId ?? save_id
    const nextKey = seatKey(next)
    if (matchKey && matchKey !== nextKey) byKey.delete(matchKey)
    byKey.set(nextKey, next)
  }
  return [...byKey.values()]
}
export function seatStatus(seat: MeetingSeat) {
  if (['running_tool', 'tool', 'tool_call', 'calling_tool'].includes(seat.status || '')) {
    const tool = seat.currentTool || seat.tool
    return tool ? '调用工具: ' + tool : '调用工具'
  }
  const labels: Record<string, string> = {
    speaking: '发言中',
    thinking: '思考中',
    running: '思考中',
    waiting_ask: '等待拍板',
    waiting_input: '等待拍板',
    idle: '待命',
    completed: '完成',
    done: '完成',
    failed: '失败',
  }
  return labels[seat.status || 'idle'] || '待命'
}
export function publicSteps(steps?: TurnTraceStep[]) {
  return Array.isArray(steps)
    ? steps.filter((s) => s?.kind === 'tool_call' || s?.kind === 'assistant_intermediate')
    : []
}
export function activeChild(status?: string) {
  return (
    !status ||
    ['queued', 'thinking', 'running', 'running_tool', 'waiting_ask', 'waiting_input', 'started'].includes(
      status,
    )
  )
}
export function childActivityId(item: ChildActivityUpdate) {
  return item.meetingSaveId || item.childSaveId || item.childSessionKey || item.parentCallId || item.id || item.childId
}
export function normalizeChild(item: ChildActivityUpdate): ChildActivity | undefined {
  const id = childActivityId(item)
  if (!id) return
  const meeting = item.kind === 'meeting' || !!item.meetingSaveId || !!item.direction
  const steps = publicSteps(item.steps)
  for (const step of [...(item.recentSteps ?? []), ...(item.liveTools ?? [])]) {
    if ('kind' in step) {
      if (step.kind === 'tool_call' || step.kind === 'assistant_intermediate') steps.push(step)
    } else if (step.name) {
      steps.push({
        kind: 'tool_call',
        callId: step.callId || step.name,
        name: step.name,
        summary: step.summary || step.name,
        status: step.status || 'running',
      })
    }
  }
  const activeSeats = Array.isArray(item.activeSeats)
    ? item.activeSeats.filter((s): s is string => typeof s === 'string' && !!s.trim())
    : undefined
  return {
    id,
    parentCallId: item.parentCallId,
    role: item.role,
    title: item.title || item.meetingType,
    kind: meeting ? 'meeting' : item.kind,
    status:
      item.direction === 'return_chat'
        ? 'completed'
        : item.direction === 'enter_meeting'
          ? 'running'
          : item.status,
    cycle: item.cycle,
    startedAt: item.startedAt,
    elapsedMs: item.elapsedMs,
    summary: item.summary,
    steps,
    stageTail: item.streamTail ?? item.stageTail,
    ephemeral: item.ephemeral,
    childSaveId: item.meetingSaveId || item.childSaveId,
    ...(item.childSessionKey !== undefined ? { childSessionKey: item.childSessionKey } : {}),
    meetingType: item.meetingType,
    sourceSaveId: item.sourceSaveId,
    verdict: item.verdict,
    minutesPath: item.minutesPath,
    ...(item.sharedContextPercent !== undefined ? { sharedContextPercent: item.sharedContextPercent } : {}),
    ...(activeSeats !== undefined ? { activeSeats } : {}),
    ...(typeof item.userPresent === 'boolean' ? { userPresent: item.userPresent } : {}),
  }
}
// Allowlist fields at the wire boundary. Do not copy arbitrary child payloads
// into the parent timeline, even if a producer includes internal trace fields.
export function mergeChildren(existing: ChildActivity[], updates: ChildActivity[]) {
  const children = new Map(existing.map((child) => [child.id, child]))
  const findExistingKey = (item: ChildActivity): string => {
    if (children.has(item.id)) return item.id
    if (item.childSaveId) {
      for (const [k, v] of children) {
        if (v.childSaveId === item.childSaveId) return k
      }
    }
    const callId = item.parentCallId || item.id
    if (callId) {
      for (const [k, v] of children) {
        if (v.parentCallId === callId || k === callId) return k
      }
    }
    return item.id
  }
  for (const item of updates) {
    if (!item?.id) continue
    const key = findExistingKey(item)
    const old = children.get(key)
    const steps = publicSteps(old?.steps)
    for (const step of publicSteps(item.steps)) {
      const index = steps.findIndex((previous) =>
        previous.kind === 'tool_call' && step.kind === 'tool_call'
          ? previous.callId === step.callId
          : previous.kind === 'assistant_intermediate' &&
            step.kind === 'assistant_intermediate' &&
            previous.content === step.content,
      )
      if (index === -1) steps.push(step)
      else steps[index] = step
    }
    const status = item.status ?? old?.status ?? 'running'
    const startedAt = item.startedAt ?? old?.startedAt ?? Date.now()
    const elapsedMs =
      item.elapsedMs ?? (activeChild(status) ? old?.elapsedMs : Math.max(0, Date.now() - startedAt))
    children.set(key, {
      id: key,
      parentCallId: item.parentCallId ?? old?.parentCallId,
      startedAt,
      elapsedMs,
      status,
      steps,
      role: item.role ?? old?.role,
      title: item.title ?? old?.title,
      cycle: item.cycle ?? old?.cycle,
      kind: item.kind ?? old?.kind,
      summary: item.summary ?? old?.summary,
      stageTail: item.stageTail ?? old?.stageTail,
      ephemeral: item.ephemeral ?? old?.ephemeral,
      childSaveId: item.childSaveId ?? old?.childSaveId,
      childSessionKey: item.childSessionKey ?? old?.childSessionKey,
      meetingType: item.meetingType ?? old?.meetingType,
      sourceSaveId: item.sourceSaveId ?? old?.sourceSaveId,
      verdict: item.verdict ?? old?.verdict,
      minutesPath: item.minutesPath ?? old?.minutesPath,
      sharedContextPercent: item.sharedContextPercent ?? old?.sharedContextPercent,
      activeSeats: item.activeSeats !== undefined ? item.activeSeats : old?.activeSeats,
      userPresent: item.userPresent ?? old?.userPresent,
    })
  }
  return [...children.values()]
}
