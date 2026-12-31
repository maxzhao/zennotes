// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { resolveChatLinkTarget } from './file-links'
import { renderMarkdown } from '../../lib/markdown'

describe('resolveChatLinkTarget: maxa:// and internal hash routes', () => {
  const opts = {
    projectRoot: '/repo/maxa',
    notes: [{ path: 'specs/index.md' }],
  }

  it('accepts valid maxa:// links across domains', () => {
    expect(resolveChatLinkTarget('maxa://pipeline/combat-v2?phase=p2&tab=stages', 'href', opts)).toMatchObject({
      type: 'maxa',
      target: {
        workspace: { kind: 'current' },
        payload: { kind: 'ext', global: false, name: 'pipeline-admin', view: 'workbench', search: '?slug=combat-v2&phase=p2&tab=stages' },
      },
    })
    expect(resolveChatLinkTarget('maxa://task/T-042?view=gantt', 'href', opts)).toMatchObject({
      type: 'maxa',
      target: {
        payload: { kind: 'ext', name: 'task-admin', view: 'board', search: '?task=T-042&view=gantt' },
      },
    })
    expect(resolveChatLinkTarget('maxa://chat/sess_01?msg=m_42&pane=side', 'href', opts)).toMatchObject({
      type: 'maxa',
      target: {
        payload: { kind: 'chat', sessionKey: 'sess_01', msg: 'm_42', pane: 'side' },
      },
    })
    expect(resolveChatLinkTarget('maxa://file/lua/maxa/init.lua#L10-L25', 'href', opts)).toMatchObject({
      type: 'maxa',
      target: {
        payload: { kind: 'file', path: 'lua/maxa/init.lua', startLine: 10, endLine: 25 },
      },
    })
    expect(resolveChatLinkTarget('maxa://git/commit/6a274390', 'href', opts)).toMatchObject({
      type: 'maxa',
      target: {
        payload: { kind: 'git_commit', sha: '6a274390' },
      },
    })
    expect(resolveChatLinkTarget('maxa://git/diff/src/a.ts?scope=staged', 'href', opts)).toMatchObject({
      type: 'maxa',
      target: {
        payload: { kind: 'git_diff', path: 'src/a.ts', scope: 'staged', plane: 'code' },
      },
    })
  })

  it('accepts isomorphic internal #hash routes and rejects unknown schemes and unsafe maxa:// paths', () => {
    expect(resolveChatLinkTarget('#approvals?tab=unread', 'href', opts)).toMatchObject({
      type: 'maxa',
      target: { payload: { kind: 'approvals', tab: 'unread' } },
    })
    expect(resolveChatLinkTarget('#ext/supervisor-admin/cron?job=daily&run=r1', 'href', opts)).toMatchObject({
      type: 'maxa',
      target: { payload: { kind: 'ext', name: 'supervisor-admin', view: 'cron', search: '?job=daily&run=r1' } },
    })
    expect(resolveChatLinkTarget('maxa://file/../secret.ts', 'href', opts)).toBeNull()
    expect(resolveChatLinkTarget('maxa://note/history/old.md', 'href', opts)).toBeNull()
    expect(resolveChatLinkTarget('obsidian://open?vault=Work', 'href', opts)).toBeNull()
    expect(resolveChatLinkTarget('javascript:alert(1)', 'href', opts)).toBeNull()
  })

  it('preserves existing note and code link classification', () => {
    expect(resolveChatLinkTarget('specs/index.md#架构', 'href', opts)).toMatchObject({
      type: 'note',
      vaultPath: 'specs/index.md',
      anchor: '架构',
    })
    expect(resolveChatLinkTarget('lua/maxa/init.lua#L10-L20', 'href', opts)).toMatchObject({
      type: 'code',
      relPath: 'lua/maxa/init.lua',
      startLine: 10,
      endLine: 20,
    })
  })

  it('preserves maxa:// href on anchors while stripping it from resource src in markdown sanitization', () => {
    const html = renderMarkdown('[查看流水线](maxa://pipeline/combat-v2?phase=p2) ![bad](maxa://file/a.png)')
    expect(html).toContain('href="maxa://pipeline/combat-v2?phase=p2"')
    expect(html).not.toContain('src="maxa://')
  })
})
