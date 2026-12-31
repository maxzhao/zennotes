// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationItem, SupervisorOverview } from '@zennotes/bridge-contract/supervisor'

vi.mock('../../lib/web-workspace', async () => {
  const actual = await vi.importActual<typeof import('../../lib/web-workspace')>('../../lib/web-workspace')
  return {
    ...actual,
    navigateWorkspace: vi.fn(() => Promise.resolve()),
    listHostProjects: vi.fn(() => Promise.resolve({ projects: [] })),
    webWorkspace: {
      mode: 'multi-project',
      scope: 'global',
      projectId: null,
      deploymentBase: '/zen',
      workspaceBase: '/zen',
      apiBase: '/zen/api',
      hostApiBase: '/zen/api',
      globalURL: '/zen/',
      key: '/zen:global',
    },
  }
})

import { navigateWorkspace, webWorkspace } from '../../lib/web-workspace'
import { useExtensions } from '../ExtensionHost'
import { takePendingMaxaLinkJump, useApprovalSelection } from '../sessions/navigation'
import { notificationToTarget, openNoticeTarget } from './notice-target'

const mockOverview: SupervisorOverview = {
  fleet: [
    {
      project_id: 'p1',
      name: 'Alpha',
      zennotes_slug: 'alpha',
      project_root: '/alpha',
      enabled: true,
      available: true,
      checkouts: [],
    } as never,
  ],
  needs_you: [],
  active_mandates: [],
} as never

const baseNotice = (overrides: Partial<NotificationItem>): NotificationItem => ({
  notification_id: 'n1',
  dedup_key: 'dk1',
  kind: 'run_notice',
  project_id: 'p1',
  title: 'Notice',
  summary: 'Summary',
  status: 'unread',
  content_sha256: 'abc',
  created_at: '2026-12-31T00:00:00Z',
  updated_at: '2026-12-31T00:00:00Z',
  read_at: null,
  ...overrides,
})

describe('notice-target maxa:// unification and pipeline phase/tab passthrough', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    history.replaceState(null, '', '/zen/')
    Object.assign(webWorkspace, {
      mode: 'multi-project',
      scope: 'global',
      projectId: null,
      deploymentBase: '/zen',
      workspaceBase: '/zen',
      apiBase: '/zen/api',
      hostApiBase: '/zen/api',
      globalURL: '/zen/',
      key: '/zen:global',
    })
    useExtensions.setState({ loaded: true, extensions: [], globalExtensions: [], notice: '' })
    useApprovalSelection.setState({ id: '', all: false })
  })

  it('prefers valid maxa:// source_ref.url and ignores invalid URLs', () => {
    const valid = notificationToTarget(
      baseNotice({ source_ref: { url: 'maxa://task/T-042?view=gantt', target_kind: 'session', session_key: 's1' } }),
    )
    expect(valid).toEqual({ kind: 'maxa', ref: 'maxa://task/T-042?view=gantt' })

    const invalid = notificationToTarget(
      baseNotice({ source_ref: { url: 'maxa://file/../secret.ts', target_kind: 'session', session_key: 's1' } }),
    )
    expect(invalid).toEqual({ kind: 'session', ref: 's1' })
  })

  it('maps pipeline source_ref with phase and tab intact', () => {
    const target = notificationToTarget(
      baseNotice({ source_ref: { target_kind: 'pipeline', slug: 'combat-v2', phase: 'p2', tab: 'stages' } }),
    )
    expect(target).toEqual({
      kind: 'pipeline',
      ref: 'combat-v2',
      query: { slug: 'combat-v2', phase: 'p2', tab: 'stages' },
    })
  })

  it('forwards pipeline slug, phase, and tab across workspaces via PendingMaxaLinkJump', () => {
    openNoticeTarget(
      { kind: 'pipeline', ref: 'combat-v2', query: { slug: 'combat-v2', phase: 'p2', tab: 'stages' } },
      { projectId: 'p1', data: mockOverview },
    )
    expect(navigateWorkspace).toHaveBeenCalledWith('/zen/p/alpha/')
    history.replaceState(null, '', '/zen/p/alpha/')
    const pending = takePendingMaxaLinkJump()
    expect(pending?.target).toEqual({
      workspace: { kind: 'current' },
      payload: {
        kind: 'ext',
        global: false,
        name: 'pipeline-admin',
        view: 'workbench',
        search: '?slug=combat-v2&phase=p2&tab=stages',
      },
    })
  })

  it('routes maxa:// notice target cross-workspace and falls back to approvals when invalid', () => {
    openNoticeTarget(
      { kind: 'maxa', ref: 'maxa://task/T-042?view=board' },
      { projectId: 'p1', data: mockOverview },
    )
    expect(navigateWorkspace).toHaveBeenCalledWith('/zen/p/alpha/')
    history.replaceState(null, '', '/zen/p/alpha/')
    expect(takePendingMaxaLinkJump()?.target).toEqual({
      workspace: { kind: 'current' },
      payload: {
        kind: 'ext',
        global: false,
        name: 'task-admin',
        view: 'board',
        search: '?task=T-042&view=board',
      },
    })
  })
})
