import { expect, it } from 'vitest'
import type { SessionRuntime } from '@zennotes/bridge-contract/web-chat'
import {
  blockingOccupant,
  blockingSession,
  isSameCallMeetingConversation,
  mergeOverviewOccupyingSessions,
  nextOccupancy,
  nextOccupyingSessions,
  resolveCallerParentKey,
  resolveNavigableCallerParentKey,
} from './web-chat'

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
  shouldDefaultCollapseComposer,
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

it('treats waiting parent chat and its call_meeting chain as one conversation while still blocking unrelated or stale meetings', () => {
  const child = {
    session_key: 'nvim:child-1',
    origin: {
      kind: 'derived' as const,
      direction: 'call_meeting',
      source_save_id: 'parent-1',
      source_title: '主控单聊',
    },
    external_ref: {
      derived_from_session_key: 'nvim:parent-1',
      caller_state: 'waiting' as const,
    },
  }
  const childFromOriginOnly = {
    session_key: 'nvim:child-1',
    origin: {
      kind: 'derived' as const,
      direction: 'call_meeting',
      source_save_id: 'parent-1',
    },
    external_ref: {
      caller_state: 'waiting' as const,
    },
  }
  const parentOcc = {
    session_key: 'nvim:parent-1',
    title: '主控单聊',
    origin_kind: 'manual' as const,
    execution_state: 'running' as const,
    waiting_for: 'child_meeting' as const,
    waiting_child_session_key: 'nvim:child-1',
  }
  const thirdOcc = {
    session_key: 'nvim:s3',
    title: '无关会话 S3',
    origin_kind: 'manual' as const,
    execution_state: 'running' as const,
  }

  // resolveCallerParentKey prefers derived_from_session_key, falls back to call_meeting source_save_id.
  expect(resolveCallerParentKey(child)).toBe('nvim:parent-1')
  expect(resolveCallerParentKey(childFromOriginOnly)).toBe('nvim:parent-1')
  expect(resolveNavigableCallerParentKey(child)).toBe('nvim:parent-1')

  // Pipeline mandate parent keeps mandate: for occupancy matching, while navigation prefers nvim:<source_save_id>.
  const pipelineChild = {
    session_key: 'nvim:pipe-child-1',
    origin: {
      kind: 'pipeline' as const,
      direction: 'call_meeting',
      source_save_id: '20270101_154922_995_000002_2qgxhv',
      external_ref: {
        derived_from_session_key: 'mandate:mnd_51d8b708896e4501b2336cd8c727cf88',
        caller_state: 'waiting' as const,
      },
    },
    external_ref: {
      derived_from_session_key: 'mandate:mnd_51d8b708896e4501b2336cd8c727cf88',
      caller_state: 'waiting' as const,
    },
  }
  const pipelineOcc = {
    session_key: 'mandate:mnd_51d8b708896e4501b2336cd8c727cf88',
    title: 'pipeline:demo',
    origin_kind: 'pipeline' as const,
    execution_state: 'running' as const,
    waiting_for: 'child_meeting' as const,
    waiting_child_session_key: 'nvim:pipe-child-1',
  }
  expect(resolveCallerParentKey(pipelineChild)).toBe('mandate:mnd_51d8b708896e4501b2336cd8c727cf88')
  expect(isSameCallMeetingConversation(pipelineChild, pipelineOcc)).toBe(true)
  expect(resolveNavigableCallerParentKey(pipelineChild)).toBe('nvim:20270101_154922_995_000002_2qgxhv')
  expect(
    resolveNavigableCallerParentKey({
      ...pipelineChild,
      external_ref: {},
    }),
  ).toBe('nvim:20270101_154922_995_000002_2qgxhv')

  // Waiting parent + matching child are exempt.
  expect(isSameCallMeetingConversation(child, parentOcc)).toBe(true)
  expect(blockingSession('nvim:child-1', parentOcc, child)).toBeNull()
  expect(blockingSession('nvim:child-1', parentOcc, childFromOriginOnly)).toBeNull()
  // Backward compatibility: omitting self still blocks.
  expect(blockingSession('nvim:child-1', parentOcc)).toEqual(parentOcc)

  // handoff_meeting descendant matched via member_session_keys is exempt.
  const handoffChild = {
    ...child,
    session_key: 'nvim:child-gen2',
  }
  const groupedParentOcc = {
    ...parentOcc,
    member_session_keys: ['nvim:parent-1', 'nvim:child-1', 'nvim:child-gen2'],
  }
  expect(isSameCallMeetingConversation(handoffChild, groupedParentOcc)).toBe(true)
  expect(blockingOccupant('nvim:child-gen2', [groupedParentOcc], handoffChild)).toBeNull()

  // Unrelated third session S3 is still blocked even when parent is exempt.
  expect(blockingOccupant('nvim:child-1', [parentOcc, thirdOcc], child)).toEqual(thirdOcc)

  // Parent waiting on a different child is blocked.
  expect(
    blockingSession(
      'nvim:child-1',
      { ...parentOcc, waiting_child_session_key: 'nvim:other-child' },
      child,
    ),
  ).toMatchObject({ session_key: 'nvim:parent-1' })

  // Parent no longer waiting on child_meeting (started independent turn) is blocked.
  expect(
    blockingSession(
      'nvim:child-1',
      { ...parentOcc, waiting_for: null, waiting_child_session_key: null },
      child,
    ),
  ).toMatchObject({ session_key: 'nvim:parent-1' })

  // cancelled_by_caller / delivered / failed meetings are blocked even with stale member_session_keys.
  for (const state of ['cancelled_by_caller', 'delivered', 'failed'] as const) {
    const staleChild = {
      ...child,
      external_ref: { ...child.external_ref, caller_state: state },
    }
    expect(isSameCallMeetingConversation(staleChild, groupedParentOcc)).toBe(false)
    expect(blockingOccupant('nvim:child-1', [groupedParentOcc], staleChild)).toMatchObject({
      session_key: 'nvim:parent-1',
    })
  }

  // nextOccupancy & nextOccupyingSessions preserve and clear call_meeting metadata.
  const occ1 = nextOccupancy(null, {
    project_id: 'alpha',
    checkout: '/alpha',
    session_key: 'nvim:parent-1',
    execution_state: 'running',
    title: '主控单聊',
    waiting_for: 'child_meeting',
    waitingChildSessionKey: 'nvim:child-1',
    member_session_keys: ['nvim:parent-1', 'nvim:child-1'],
  })
  expect(occ1).toMatchObject({
    waiting_for: 'child_meeting',
    waiting_child_session_key: 'nvim:child-1',
    member_session_keys: ['nvim:parent-1', 'nvim:child-1'],
  })
  const occ2 = nextOccupancy(occ1, {
    project_id: 'alpha',
    checkout: '/alpha',
    session_key: 'nvim:parent-1',
    execution_state: 'running',
    waiting_for: null,
  })
  expect(occ2?.waiting_for).toBeNull()
  expect(occ2?.waiting_child_session_key).toBeNull()
  expect(occ2?.member_session_keys).toBeUndefined()

  const merged = mergeOverviewOccupyingSessions(occ1, [
    { session_key: 'nvim:parent-1', title: '主控单聊', origin_kind: 'manual', execution_state: 'running' },
    thirdOcc,
  ])
  expect(merged).toHaveLength(2)
  expect(merged[0]).toMatchObject({
    waiting_for: 'child_meeting',
    waiting_child_session_key: 'nvim:child-1',
    member_session_keys: ['nvim:parent-1', 'nvim:child-1'],
  })

  const afterS3Idle = nextOccupyingSessions(merged, {
    project_id: 'alpha',
    checkout: '/alpha',
    session_key: 'nvim:s3',
    execution_state: 'idle',
  })
  expect(afterS3Idle).toHaveLength(1)
  expect(afterS3Idle[0].session_key).toBe('nvim:parent-1')
})

it('prefers normalized top-level user_present and auto_initiated over stale external_ref.attend_mode', () => {
  expect(
    shouldDefaultCollapseComposer({
      origin_kind: 'manual',
      user_present: true,
      auto_initiated: false,
      external_ref: { attend_mode: 'unattended' },
    }),
  ).toBe(false)
  expect(
    shouldDefaultCollapseComposer({
      origin_kind: 'manual',
      user_present: false,
      auto_initiated: false,
    }),
  ).toBe(true)
  expect(
    shouldDefaultCollapseComposer({
      origin_kind: 'pipeline',
      user_present: true,
      auto_initiated: true,
    }),
  ).toBe(true)
  expect(
    shouldDefaultCollapseComposer({
      origin_kind: 'channel',
      user_present: false,
      auto_initiated: true,
    }),
  ).toBe(false)
  expect(
    shouldDefaultCollapseComposer({
      origin_kind: 'manual',
      external_ref: { attend_mode: 'unattended' },
    }),
  ).toBe(true)
})
