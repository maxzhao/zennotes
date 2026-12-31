import { expect, it } from 'vitest'
import {
  isSessionCrossCheckoutDerived,
  isSessionRuntimeChanged,
  type ChatEvent,
  type ChildActivity,
  type ChildActivityUpdate,
  type SessionMetaUpdated,
  type SessionTreeNode,
  type SessionWait,
  type WebSession,
} from '../src/web-chat'

const runtime = {
  type: 'session_runtime_changed',
  project_id: 'a',
  checkout: '/a',
  session_key: 'one',
  host_state: 'sleeping',
  occupancy: null,
  execution_state: 'idle',
}

it.each(['idle', 'queued', 'running', 'waiting_ask', 'failed'])(
  'accepts scoped %s updates',
  (execution_state) => {
    expect(isSessionRuntimeChanged({ ...runtime, execution_state })).toBe(true)
  },
)

it('rejects unscoped updates and host or network states used as execution states', () => {
  for (const invalid of [
    null,
    {},
    { ...runtime, checkout: undefined },
    { ...runtime, session_key: '' },
    { ...runtime, execution_state: 'sleeping' },
    { ...runtime, execution_state: 'disconnected' },
  ])
    expect(isSessionRuntimeChanged(invalid)).toBe(false)
})

it('validates session.cross_checkout_derived payloads', () => {
  const valid = {
    type: 'session.cross_checkout_derived',
    project_id: 'alpha',
    source_session_key: 'web:chat:a',
    target_session_key: 'web:chat:b',
    source_checkout: '/alpha-wt',
    target_checkout: '/alpha',
    auto_started: true,
    worktree_busy: false,
    title: '续接会话',
  }
  expect(isSessionCrossCheckoutDerived(valid)).toBe(true)
  expect(isSessionCrossCheckoutDerived({ ...valid, source_session_key: '' })).toBe(false)
  expect(isSessionCrossCheckoutDerived({ ...valid, target_session_key: undefined })).toBe(false)
  expect(isSessionCrossCheckoutDerived({ ...valid, auto_started: 'yes' })).toBe(false)
  expect(isSessionCrossCheckoutDerived(null)).toBe(false)
})

it('accepts child_meeting wait state and call_meeting contract fields', () => {
  const wait: SessionWait = 'child_meeting'
  expect(
    isSessionRuntimeChanged({
      ...runtime,
      execution_state: 'running',
      waiting_for: wait,
      action_permissions: {
        can_send: false,
        can_cancel: true,
        can_answer_ask: false,
        read_only_reason: null,
        external_reply_target: null,
      },
    }),
  ).toBe(true)

  const node: SessionTreeNode = {
    nodeId: 'mtg:1',
    kind: 'meeting',
    role: 'group-manager',
    childSaveId: 'm1',
    childSessionKey: 'nvim:m1',
    meetingType: 'solution-design',
    sharedContextPercent: 42,
    activeSeats: ['architect', 'qa'],
    userPresent: true,
    status: 'running',
  }
  const activity: ChildActivity = {
    id: 'm1',
    kind: 'meeting',
    childSaveId: 'm1',
    childSessionKey: 'nvim:m1',
    meetingType: 'solution-design',
    sharedContextPercent: 42,
    activeSeats: ['architect', 'qa'],
    userPresent: false,
    verdict: 'APPROVE',
    minutesPath: '.maxa/meetings/2026-12-31-design.md',
  }
  const update: ChildActivityUpdate = { ...activity, meetingSaveId: 'm1' }
  const childSession: Partial<WebSession> = {
    waiting_for: null,
    origin: {
      kind: 'derived',
      direction: 'call_meeting',
      source_save_id: 'parent1',
      source_title: '主控单聊',
    },
    external_ref: {
      derived_from_session_key: 'nvim:parent1',
      caller_state: 'waiting',
    },
  }
  const metaUpdated: SessionMetaUpdated = {
    type: 'session_meta_updated',
    session_key: 'nvim:m1',
    callerState: 'delivered',
    externalRef: { derived_from_session_key: 'nvim:parent1', caller_state: 'delivered' },
  }
  const wsMetaEvent: ChatEvent = {
    type: 'session.meta_updated',
    sessionKey: 'nvim:m1',
    seq: 9,
    meta: { caller_state: 'cancelled_by_caller' },
    caller_state: 'cancelled_by_caller',
  }
  expect(node.kind).toBe('meeting')
  expect(update.childSessionKey).toBe('nvim:m1')
  expect(childSession.origin?.direction).toBe('call_meeting')
  expect(metaUpdated.callerState).toBe('delivered')
  expect(wsMetaEvent.caller_state).toBe('cancelled_by_caller')
})
