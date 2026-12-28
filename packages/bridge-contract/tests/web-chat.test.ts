import { expect, it } from 'vitest'
import { isSessionCrossCheckoutDerived, isSessionRuntimeChanged } from '../src/web-chat'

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
