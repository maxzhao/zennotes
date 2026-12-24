import { expect, it } from 'vitest'
import { isSessionRuntimeChanged } from '../src/web-chat'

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
