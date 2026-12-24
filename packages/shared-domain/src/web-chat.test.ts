import { expect, it } from 'vitest'
import type { SessionRuntime } from '@zennotes/bridge-contract/web-chat'
import { blockingSession, nextOccupancy } from './web-chat'

const active: SessionRuntime = {
  session_key: 'a',
  project_id: 'project',
  checkout: '/tree',
  title: '编译',
  origin_kind: 'cron',
  execution_state: 'running',
}

it('blocks only other slots during execution, including a pending question', () => {
  const busy = nextOccupancy(null, active)
  expect(blockingSession('a', busy)).toBeNull()
  expect(blockingSession('b', busy)).toEqual(busy)
  const waiting = nextOccupancy(busy, { ...active, execution_state: 'waiting_ask', title: undefined })
  expect(blockingSession('b', waiting)?.title).toBe('编译')
  expect(nextOccupancy(waiting, { ...active, session_key: 'c', execution_state: 'idle' })).toBe(waiting)
  expect(nextOccupancy(waiting, { ...active, execution_state: 'idle' })).toBeNull()
  expect(nextOccupancy(waiting, { ...active, session_key: 'b', occupancy: null })).toBeNull()
})

it.each(['idle', 'failed', 'queued'] as const)('does not block on a %s slot', (execution_state) => {
  expect(nextOccupancy(null, { ...active, execution_state })).toBeNull()
})

import { sessionDot, sessionGroup } from './web-chat'
it('models seven tab states separately from worktree occupancy and transport', () => {
  expect(sessionDot({})).toBe('idle')
  expect(sessionDot({ execution_state: 'running' })).toBe('running')
  expect(sessionDot({ execution_state: 'waiting_ask', waiting_input: true })).toBe('waiting_input')
  expect(sessionDot({ waiting_for: 'meeting_verdict' })).toBe('waiting_ask')
  expect(sessionDot({ completed_unread: true })).toBe('completed_unread')
  expect(sessionDot({ execution_state: 'failed' })).toBe('failed')
  expect(sessionDot({ locked_by_local_nvim: true })).toBe('read_only')
  expect(sessionGroup({ execution_state: 'waiting_ask' })).toBe('等待拍板')
})
