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

import {
  isCheckoutUnavailable,
  readOnlyReason,
  resolveSessionWorktreeBadge,
  sessionDot,
  sessionGroup,
} from './web-chat'
it('models seven tab states separately from worktree occupancy and transport', () => {
  expect(sessionDot({})).toBe('idle')
  expect(sessionDot({ execution_state: 'running' })).toBe('running')
  expect(sessionDot({ execution_state: 'waiting_ask', waiting_input: true })).toBe('waiting_input')
  expect(sessionDot({ waiting_for: 'meeting_verdict' })).toBe('waiting_ask')
  expect(sessionDot({ completed_unread: true })).toBe('completed_unread')
  expect(sessionDot({ execution_state: 'failed' })).toBe('failed')
  expect(sessionDot({ locked_by_local_nvim: true })).toBe('read_only')
  expect(sessionDot({ checkout_available: false, execution_state: 'idle' })).toBe('read_only')
  expect(sessionGroup({ execution_state: 'waiting_ask' })).toBe('awaiting_approval')
  expect(sessionGroup({ execution_state: 'running' })).toBe('running')
  expect(sessionGroup({ execution_state: 'idle' })).toBe('recent')
  expect(sessionDot({ execution_state: 'running', waiting_for: 'child_meeting' })).toBe('running')
  expect(sessionGroup({ execution_state: 'running', waiting_for: 'child_meeting' })).toBe('running')
})

it('resolves worktree badges and checkout_unavailable readonly state', () => {
  const singleProject = {
    project_id: 'alpha',
    checkouts: [
      {
        path: '/alpha',
        label: 'alpha',
        is_primary: true,
        available: true,
        error: null,
        branch: 'master',
        ahead: 0,
        behind: 0,
        dirty: false,
        responsibility: '',
        host_state: 'ready' as const,
        occupancy: null,
      },
    ],
  }
  const multiProject = {
    project_id: 'alpha',
    checkouts: [
      ...singleProject.checkouts,
      {
        path: '/alpha-wt',
        label: 'alpha-wt',
        is_primary: false,
        available: true,
        error: null,
        branch: 'feat/wt',
        ahead: 0,
        behind: 0,
        dirty: false,
        responsibility: '',
        host_state: 'ready' as const,
        occupancy: null,
      },
    ],
  }
  const baseSession = {
    session_key: 's1',
    title: '会话',
    project_id: 'alpha',
    checkout: '/alpha',
    checkout_branch: 'master',
    is_primary_checkout: true,
    execution_state: 'idle' as const,
    locked_by_local_nvim: false,
    action_permissions: {
      can_send: true,
      can_cancel: true,
      can_answer_ask: true,
      read_only_reason: null,
      external_reply_target: null,
    },
    archived: false,
    session_mode: 'chat' as const,
    origin_kind: 'manual' as const,
    channel: 'web' as const,
  }

  expect(resolveSessionWorktreeBadge({ ...baseSession, project_id: '__global__' }, multiProject)).toBeNull()
  expect(resolveSessionWorktreeBadge(baseSession, singleProject, '/alpha')).toBeNull()
  expect(resolveSessionWorktreeBadge(baseSession, multiProject, '/alpha')).toMatchObject({
    label: 'master',
    removed: false,
    isPrimary: true,
    isDifferentFromActive: false,
  })
  expect(
    resolveSessionWorktreeBadge(
      { ...baseSession, checkout: '/alpha-wt', checkout_branch: 'feat/wt', is_primary_checkout: false },
      multiProject,
      '/alpha',
    ),
  ).toMatchObject({
    label: 'feat/wt',
    removed: false,
    isPrimary: false,
    isDifferentFromActive: true,
  })
  expect(
    resolveSessionWorktreeBadge(
      {
        ...baseSession,
        checkout: '/alpha-old',
        checkout_branch: null,
        checkout_label: 'feat/pipeline',
        checkout_available: false,
        is_primary_checkout: false,
      },
      singleProject,
      '/alpha',
    ),
  ).toMatchObject({
    label: 'feat/pipeline · 已移除',
    removed: true,
    isDifferentFromActive: false,
  })
  expect(isCheckoutUnavailable({ checkout_available: false })).toBe(true)
  expect(
    isCheckoutUnavailable({
      action_permissions: { ...baseSession.action_permissions, read_only_reason: 'checkout_unavailable' },
    }),
  ).toBe(true)
  expect(readOnlyReason({ ...baseSession, checkout_available: false })).toContain('可分叉到主工作树继续')
  expect(
    readOnlyReason({
      ...baseSession,
      session_key: 'web:meeting:m1',
      session_mode: 'meeting',
      checkout_available: false,
    }),
  ).toBe('原工作树已移除或不可用，当前会议已转为只读历史')
  expect(
    readOnlyReason({
      ...baseSession,
      execution_state: 'running',
      waiting_for: 'child_meeting',
      action_permissions: {
        ...baseSession.action_permissions,
        can_send: false,
        can_cancel: true,
        read_only_reason: null,
      },
    }),
  ).toBeUndefined()
  expect(
    readOnlyReason({
      ...baseSession,
      archived: true,
      waiting_for: 'child_meeting',
      action_permissions: {
        ...baseSession.action_permissions,
        can_send: false,
        can_cancel: false,
        read_only_reason: null,
      },
    }),
  ).toBe('已归档，仅供查阅')
  expect(
    readOnlyReason({
      ...baseSession,
      waiting_for: 'child_meeting',
      action_permissions: {
        ...baseSession.action_permissions,
        can_send: false,
        can_cancel: false,
        read_only_reason: '外部锁定',
      },
    }),
  ).toBe('外部锁定')
})
