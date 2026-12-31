// @vitest-environment jsdom
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AskForm, formatAskMessage } from './AskForm'
import { PublicSteps } from './TurnActivity'
import { RichText } from './RichContent'
import { projectEvent, SessionChannel } from './channel'
import { resetSummaries, useSummaries } from './summary'

let host: HTMLElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  resetSummaries()
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  resetSummaries()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('formats HTML parse_mode asks as fenced html blocks', () => {
  expect(formatAskMessage('**bold**', 'Markdown')).toBe('**bold**')
  expect(formatAskMessage('<b>hi</b>', 'HTML')).toBe('````html\n<b>hi</b>\n````')
  expect(formatAskMessage('````<x>````', 'HTML')).toBe('`````html\n````<x>````\n`````')
})

it('renders AskForm question with RichText, choices with InlineMarkdown, and no legend tag', async () => {
  await act(async () => {
    root.render(
      h(AskForm, {
        id: 'ask-md-1',
        question: {
          id: 'q1',
          mode: 'choice',
          message: '请选择 **方案** 并参考 `config.lua`',
          photo: 'https://example.com/remote.png',
          choices: [
            [
              { value: 'a', label: '**A.** 复用 `RichText`' },
              { value: 'b', label: '查看 [文档](https://example.com)' },
            ],
          ],
        },
        onAnswer: vi.fn(),
      }),
    )
  })

  expect(host.querySelector('legend')).toBeNull()
  expect(host.querySelector('fieldset')?.getAttribute('aria-labelledby')).toBeTruthy()
  expect(host.querySelector('.zn-ask-question strong')?.textContent).toBe('方案')
  expect(host.querySelector('.zn-ask-question code')?.textContent).toBe('config.lua')
  expect(host.querySelector('.zn-ask-choice strong')?.textContent).toBe('A.')
  expect(host.querySelector('.zn-ask-choice code')?.textContent).toBe('RichText')
  // Interactive links inside radio labels must not render nested <a>.
  expect(host.querySelector('.zn-ask-choice a')).toBeNull()
  // Remote photo URLs never auto-load <img>.
  expect(host.querySelector('img')).toBeNull()
  expect(host.querySelector('.zn-ask-photo-fallback')?.textContent).toContain('remote.png')
})

it('renders HTML ask message safely as code block and batch overview via RichText', async () => {
  await act(async () => {
    root.render(
      h(AskForm, {
        id: 'ask-batch-html',
        question: {
          id: 'root',
          mode: 'batch',
          parse_mode: 'HTML',
          message: '<b>总览</b>',
          questions: [{ id: 'q1', mode: 'input', message: '<i>子问题</i>' }],
        },
        onAnswer: vi.fn(),
      }),
    )
  })

  expect(host.querySelector('.zn-ask-overview b')).toBeNull()
  expect(host.querySelector('.zn-ask-overview pre code')?.textContent).toContain('<b>总览</b>')
  expect(host.querySelector('.zn-ask-question pre code')?.textContent).toContain('<i>子问题</i>')
})

it('renders RichText safely without a SessionChannel', async () => {
  await act(async () => {
    root.render(
      h(RichText, {
        text: 'Hello **world**\n\n![local](attachments/a.png)\n\n| A | B |\n| --- | --- |\n| 1 | 2 |',
      }),
    )
  })

  expect(host.querySelector('strong')?.textContent).toBe('world')
  expect(host.querySelector('table')?.textContent).toContain('A')
  expect(host.querySelector('img')).toBeNull()
})

it('renders settled ask steps as structured SettledAskCard instead of raw JSON', async () => {
  const channel = new SessionChannel('web:chat:settled-ask', '/sessions/settled-ask')
  await act(async () => {
    root.render(
      h(PublicSteps, {
        channel,
        steps: [
          {
            kind: 'tool_call',
            callId: 'c1',
            name: 'ask',
            summary: 'ask',
            status: 'done',
            args: {
              mode: 'batch',
              message: '**确认项**',
              questions: [
                {
                  id: 'q1',
                  mode: 'choice',
                  message: '选哪个？',
                  choices: [[{ label: '**方案一**', value: 'opt1' }]],
                },
              ],
            },
            result: JSON.stringify({ answers: [{ id: 'q1', selected: 'opt1' }] }),
          },
        ],
      }),
    )
  })

  const card = host.querySelector('[data-settled-ask="batch"]')
  expect(card).not.toBeNull()
  expect(card?.textContent).toContain('确认项')
  expect(card?.textContent).toContain('已选择：方案一')
  expect(card?.querySelector('details')?.open).toBe(false)
})

it('keeps meeting running when members enter thinking across wave, tree, reasoning, clear, and idle events', () => {
  const channel = new SessionChannel('web:meeting:think-1', '/sessions/think-1')
  channel.state.setState({
    session: {
      session_key: 'web:meeting:think-1',
      title: 'Think Meeting',
      project_id: 'alpha',
      checkout: '/alpha',
      checkout_branch: 'main',
      is_primary_checkout: true,
      execution_state: 'idle',
      locked_by_local_nvim: false,
      action_permissions: {
        can_send: true,
        can_cancel: true,
        can_answer_ask: true,
        read_only_reason: null,
        external_reply_target: null,
      },
      archived: false,
      session_mode: 'meeting',
      is_group: true,
      origin_kind: 'manual',
      channel: 'web',
    },
  })

  // 1. group.wave_status sets a member to thinking -> running becomes true and summary updates.
  channel.receive({
    sessionKey: 'web:meeting:think-1',
    seq: 1,
    type: 'group.wave_status',
    members: [{ role: 'architect', status: 'thinking' }],
  })
  expect(channel.state.getState().running).toBe(true)
  expect(useSummaries.getState()['web:meeting:think-1']?.execution_state).toBe('running')

  // 2. activity.cleared arrives during handoff while architect is still thinking -> must stay running.
  channel.receive({
    sessionKey: 'web:meeting:think-1',
    seq: 2,
    type: 'activity.cleared',
  })
  expect(channel.state.getState().running).toBe(true)
  expect(useSummaries.getState()['web:meeting:think-1']?.execution_state).toBe('running')

  // 3. Top-level runtime_changed(idle) while member is thinking -> must stay running.
  channel.receive({
    type: 'session.runtime_changed',
    project_id: 'alpha',
    checkout: '/alpha',
    session_key: 'web:meeting:think-1',
    sessionKey: 'web:meeting:think-1',
    execution_state: 'idle',
  } as Parameters<SessionChannel['receive']>[0])
  expect(channel.state.getState().running).toBe(true)
  expect(useSummaries.getState()['web:meeting:think-1']?.execution_state).toBe('running')

  // 4. Member finishes, tree_delta brings a thinking node -> running flips back to true.
  channel.receive({
    sessionKey: 'web:meeting:think-1',
    seq: 3,
    type: 'group.wave_status',
    running: false,
    members: [{ role: 'architect', status: 'idle' }],
  })
  expect(channel.state.getState().running).toBe(false)

  channel.receive({
    sessionKey: 'web:meeting:think-1',
    type: 'session.tree_delta',
    nodes: [{ nodeId: 'seat:qa', kind: 'member', role: 'qa', status: 'thinking' }],
  })
  expect(channel.state.getState().running).toBe(true)
  expect(useSummaries.getState()['web:meeting:think-1']?.execution_state).toBe('running')

  // 5. Reasoning stream delta marks running = true even when tree/seats are idle.
  const idleView = {
    ...channel.state.getState(),
    running: false,
    tree: [],
    seats: [],
  }
  expect(
    projectEvent(idleView, {
      sessionKey: 'web:meeting:think-1',
      seq: 5,
      type: 'stream.delta',
      kind: 'reasoning',
      delta: 'thinking...',
    }).running,
  ).toBe(true)

  // 6. Hydrated idle with active thinking member keeps running = true.
  expect(
    projectEvent(idleView, {
      sessionKey: 'web:meeting:think-1',
      seq: 6,
      type: 'session.hydrated',
      messages: [],
      executionState: 'idle',
      tree: [{ nodeId: 'seat:qa', kind: 'member', role: 'qa', status: 'thinking' }],
    }).running,
  ).toBe(true)
})
