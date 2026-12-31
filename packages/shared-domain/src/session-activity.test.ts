import { it, expect } from 'vitest'
import { mergeChildren, mergeSeats, normalizeChild, seatStatus } from './session-activity'

it('merges partial waves by canonical role and preserves seat identity', () => {
  const seats = mergeSeats(
    [{ role: '@chair', seatKind: 'manager', displayName: '主持人' }],
    [{ role: 'chair', status: 'tool_call', tool: 'read' }],
  )
  expect(seats).toEqual([
    { role: 'chair', seatKind: 'manager', displayName: '主持人', status: 'tool_call', tool: 'read' },
  ])
  expect(seatStatus(seats[0])).toBe('调用工具: read')
  expect(mergeSeats(seats, [{ role: 'chair', seatKind: 'departed' }])[0].seatKind).toBe('departed')
})
it('normalizes offline seat fields and matches subsequent live waves by role', () => {
  const seats = mergeSeats([], [
    { role_id: '@chair', display_name: '主持人', seat_kind: 'manager', save_id: 'save-1' },
    { role_id: 'qa', display_name: '测试' },
  ])
  expect(seats).toEqual([
    { role: 'chair', displayName: '主持人', seatKind: 'manager', childSaveId: 'save-1' },
    { role: 'qa', displayName: '测试', seatKind: 'member' },
  ])
  const updated = mergeSeats(seats, [
    { role: 'chair', status: 'speaking' },
    { role_id: '@qa', seat_kind: 'departed' },
  ])
  expect(updated).toEqual([
    { ...seats[0], status: 'speaking' },
    { ...seats[1], seatKind: 'departed' },
  ])
})

it('prefers canonical seat fields when a snapshot contains both naming conventions', () => {
  expect(mergeSeats([], [{
    role: '@live', role_id: 'old', displayName: 'Live', display_name: 'Old',
    seatKind: 'manager', seat_kind: 'member', childSaveId: 'current', save_id: 'previous',
  }])).toEqual([{ role: 'live', displayName: 'Live', seatKind: 'manager', childSaveId: 'current' }])
})

it('updates a tool by call ID without storing private reasoning', () => {
  const tool = { kind: 'tool_call' as const, callId: 'c', name: 'list', summary: '文件', status: 'running' }
  const active = mergeChildren(
    [],
    [{ id: 'job', title: '标题', steps: [tool, { kind: 'reasoning', content: 'private' }] }],
  )
  const [done] = mergeChildren(active, [{ id: 'job', steps: [{ ...tool, status: 'done' }] }])
  expect(done.title).toBe('标题')
  expect(done.steps).toEqual([{ ...tool, status: 'done' }])
})

it('merges multi-instance same-role meeting seats by nodeId and memberId without overwriting siblings', () => {
  const initial = mergeSeats([], [
    { nodeId: 'seat:dev-1', member_id: 'dev-1', role: 'dev', alias: '前端', seatKind: 'member' },
    { nodeId: 'seat:dev-2', member_id: 'dev-2', role: 'dev', alias: '后端', seatKind: 'member' },
  ])
  expect(initial).toHaveLength(2)
  expect(initial[0]).toMatchObject({ nodeId: 'seat:dev-1', memberId: 'dev-1', alias: '前端', role: 'dev' })
  expect(initial[1]).toMatchObject({ nodeId: 'seat:dev-2', memberId: 'dev-2', alias: '后端', role: 'dev' })
  const updated = mergeSeats(initial, [
    { nodeId: 'seat:dev-2', memberId: 'dev-2', role: 'dev', status: 'speaking' },
  ])
  expect(updated[0].status).toBeUndefined()
  expect(updated[1]).toMatchObject({ nodeId: 'seat:dev-2', alias: '后端', status: 'speaking' })
})

it('preserves persisted contextPercent (including 0) when subsequent updates omit it or send null', () => {
  const initial = mergeSeats([], [
    { nodeId: 'seat:mgr', role: 'group_manager', seatKind: 'manager', contextPercent: 42 },
    { nodeId: 'seat:qa', role: 'qa', seatKind: 'member', contextPercent: 0 },
  ])
  const afterNull = mergeSeats(initial, [
    { nodeId: 'seat:mgr', role: 'group_manager', status: 'idle', contextPercent: null },
    { nodeId: 'seat:qa', role: 'qa', status: 'thinking' },
  ])
  expect(afterNull[0].contextPercent).toBe(42)
  expect(afterNull[1].contextPercent).toBe(0)
  const afterUpdate = mergeSeats(afterNull, [
    { nodeId: 'seat:mgr', role: 'group_manager', contextPercent: 68 },
  ])
  expect(afterUpdate[0].contextPercent).toBe(68)
})

it('preserves call_meeting child metadata including zero sharedContextPercent, false userPresent, and empty activeSeats', () => {
  const first = normalizeChild({
    id: 'm1',
    kind: 'meeting',
    childSaveId: 'm1',
    childSessionKey: 'nvim:m1',
    meetingType: 'solution-design',
    sharedContextPercent: 35,
    activeSeats: ['architect', 'qa'],
    userPresent: false,
    status: 'running',
  })
  expect(first).toMatchObject({
    id: 'm1',
    kind: 'meeting',
    childSessionKey: 'nvim:m1',
    sharedContextPercent: 35,
    activeSeats: ['architect', 'qa'],
    userPresent: false,
  })
  const merged = mergeChildren([first!], [
    {
      id: 'm1',
      sharedContextPercent: 0,
      activeSeats: [],
      status: 'completed',
    },
  ])
  expect(merged[0]).toMatchObject({
    childSessionKey: 'nvim:m1',
    sharedContextPercent: 0,
    activeSeats: [],
    userPresent: false,
    status: 'completed',
  })
})
