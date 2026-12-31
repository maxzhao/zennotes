import { describe, expect, it } from 'vitest'
import {
  formatMaxaLink,
  isInternalHashRoute,
  isMaxaLinkScheme,
  maxaLinkToHash,
  parseMaxaLink,
  type MaxaLinkTarget,
} from './maxa-links'

describe('maxa-links parsing, formatting, and hash isomorphism', () => {
  it('parses workspace switches', () => {
    expect(parseMaxaLink('maxa://global')).toEqual({
      workspace: { kind: 'global' },
      payload: { kind: 'workspace' },
    })
    expect(parseMaxaLink('maxa://p/xzgame')).toEqual({
      workspace: { kind: 'project', slug: 'xzgame' },
      payload: { kind: 'workspace' },
    })
    expect(parseMaxaLink('maxa://p/xzgame/')).toEqual({
      workspace: { kind: 'project', slug: 'xzgame' },
      payload: { kind: 'workspace' },
    })
    expect(formatMaxaLink({ workspace: { kind: 'global' }, payload: { kind: 'workspace' } })).toBe('maxa://global')
    expect(formatMaxaLink({ workspace: { kind: 'project', slug: 'xzgame' }, payload: { kind: 'workspace' } })).toBe('maxa://p/xzgame')
    expect(maxaLinkToHash({ workspace: { kind: 'global' }, payload: { kind: 'workspace' } })).toBeNull()
  })

  it('round-trips note, file, git commit, git diff, chat, approvals, and schedule', () => {
    const cases: Array<{ uri: string; expected: MaxaLinkTarget; hash: string | null }> = [
      {
        uri: 'maxa://note/specs/index.md#%E6%9E%B6%E6%9E%84',
        expected: { workspace: { kind: 'current' }, payload: { kind: 'note', path: 'specs/index.md', anchor: '架构' } },
        hash: null,
      },
      {
        uri: 'maxa://file/lua/maxa/init.lua?reveal=1#L10-L25',
        expected: { workspace: { kind: 'current' }, payload: { kind: 'file', path: 'lua/maxa/init.lua', startLine: 10, endLine: 25, reveal: true } },
        hash: '#file/lua/maxa/init.lua?line=10-25&reveal=1',
      },
      {
        uri: 'maxa://git/commit/6a274390',
        expected: { workspace: { kind: 'current' }, payload: { kind: 'git_commit', sha: '6a274390' } },
        hash: '#ext/project-admin/git?commit=6a274390',
      },
      {
        uri: 'maxa://git/commit/6a274390?plane=vault',
        expected: { workspace: { kind: 'current' }, payload: { kind: 'git_commit', sha: '6a274390', plane: 'vault' } },
        hash: '#ext/project-admin/git?commit=6a274390&plane=vault',
      },
      {
        uri: 'maxa://git/diff/src/app.ts?scope=commit&ref=6a274390',
        expected: { workspace: { kind: 'current' }, payload: { kind: 'git_diff', path: 'src/app.ts', scope: 'commit', ref: '6a274390', plane: 'code' } },
        hash: '#git/diff/src/app.ts?scope=commit&ref=6a274390',
      },
      {
        uri: 'maxa://git/diff/specs/a.md?scope=staged&plane=vault',
        expected: { workspace: { kind: 'current' }, payload: { kind: 'git_diff', path: 'specs/a.md', scope: 'staged', plane: 'vault' } },
        hash: '#git/diff/specs/a.md?scope=staged&plane=vault',
      },
      {
        uri: 'maxa://chat/web%3Aproject%3Aa%3Asess-1?msg=m_42&req=r_9&pane=side&draft=hello',
        expected: { workspace: { kind: 'current' }, payload: { kind: 'chat', sessionKey: 'web:project:a:sess-1', msg: 'm_42', req: 'r_9', pane: 'side', draft: 'hello' } },
        hash: '#chat/web%3Aproject%3Aa%3Asess-1?msg=m_42&req=r_9&pane=side&draft=hello',
      },
      {
        uri: 'maxa://approvals?tab=unread&id=ap_9',
        expected: { workspace: { kind: 'current' }, payload: { kind: 'approvals', tab: 'unread', id: 'ap_9' } },
        hash: '#approvals?tab=unread&id=ap_9',
      },
      {
        uri: 'maxa://global/schedule?date=2026-12-31&booking=weekly-sync',
        expected: { workspace: { kind: 'global' }, payload: { kind: 'schedule', date: '2026-12-31', booking: 'weekly-sync' } },
        hash: '#schedule?date=2026-12-31&booking=weekly-sync',
      },
    ]

    for (const c of cases) {
      const parsed = parseMaxaLink(c.uri)
      expect(parsed).toEqual(c.expected)
      expect(formatMaxaLink(parsed!)).toBe(c.uri)
      const hash = maxaLinkToHash(parsed!)
      expect(hash).toBe(c.hash)
      if (hash && c.expected.payload.kind !== 'git_commit') {
        expect(parseMaxaLink(hash)).toEqual({
          workspace: c.expected.payload.kind === 'schedule' ? { kind: 'global' } : { kind: 'current' },
          payload: c.expected.payload,
        })
      }
    }
  })

  it('compiles syntax sugar links to extension views and formats them back cleanly', () => {
    const app = parseMaxaLink('maxa://p/alpha/app/.maxa/drafts/board-01')
    expect(app).toEqual({
      workspace: { kind: 'project', slug: 'alpha' },
      payload: { kind: 'ext', global: false, name: 'zenbundle', view: 'apps', search: '?app=.maxa%2Fdrafts%2Fboard-01' },
    })
    expect(maxaLinkToHash(app!)).toBe('#ext/zenbundle/apps?app=.maxa%2Fdrafts%2Fboard-01')
    expect(formatMaxaLink(app!)).toBe('maxa://p/alpha/app/.maxa/drafts/board-01')

    const repoApp = parseMaxaLink('maxa://app/apps/demo')
    expect(maxaLinkToHash(repoApp!)).toBe('#ext/zenbundle/apps?app=apps%2Fdemo')
    expect(formatMaxaLink(repoApp!)).toBe('maxa://app/apps/demo')

    const codeCommit = parseMaxaLink('maxa://git/commit/6a274390?plane=code')
    expect(codeCommit?.payload).toEqual({ kind: 'git_commit', sha: '6a274390' })
    expect(formatMaxaLink(codeCommit!)).toBe('maxa://git/commit/6a274390')

    const pipe = parseMaxaLink('maxa://pipeline/combat-v2?phase=p2&tab=stages')
    expect(maxaLinkToHash(pipe!)).toBe('#ext/pipeline-admin/workbench?slug=combat-v2&phase=p2&tab=stages')
    expect(formatMaxaLink(pipe!)).toBe('maxa://pipeline/combat-v2?phase=p2&tab=stages')

    const task = parseMaxaLink('maxa://task/T-042?view=gantt&tag=combat')
    expect(maxaLinkToHash(task!)).toBe('#ext/task-admin/board?task=T-042&view=gantt&tag=combat')
    expect(formatMaxaLink(task!)).toBe('maxa://task/T-042?view=gantt&tag=combat')

    const cron = parseMaxaLink('maxa://cron/daily-radar?run=run_88')
    expect(maxaLinkToHash(cron!)).toBe('#ext/supervisor-admin/cron?job=daily-radar&run=run_88')
    expect(formatMaxaLink(cron!)).toBe('maxa://cron/daily-radar?run=run_88')
  })

  it('supports generic and global singleton extensions including legacy zenbundle/packages alias', () => {
    const ext = parseMaxaLink('maxa://ext/global:mdxcn/catalog?item=card&q=btn')
    expect(ext).toEqual({
      workspace: { kind: 'current' },
      payload: { kind: 'ext', global: true, name: 'mdxcn', view: 'catalog', search: '?item=card&q=btn' },
    })
    expect(maxaLinkToHash(ext!)).toBe('#ext/global:mdxcn/catalog?item=card&q=btn')
    expect(formatMaxaLink(ext!)).toBe('maxa://ext/global:mdxcn/catalog?item=card&q=btn')

    expect(parseMaxaLink('#ext/zenbundle/packages?pkg=drafts%2Fdemo')?.payload).toEqual({
      kind: 'ext',
      global: false,
      name: 'zenbundle',
      view: 'apps',
      search: '?pkg=drafts%2Fdemo',
    })
  })

  it('accepts #L10-20 shorthand and preserves ordinary note anchors outside internal routes', () => {
    expect(parseMaxaLink('maxa://file/src/a.ts#L10-20')?.payload).toEqual({
      kind: 'file',
      path: 'src/a.ts',
      startLine: 10,
      endLine: 20,
    })
    expect(isMaxaLinkScheme('maxa://approvals')).toBe(true)
    expect(isMaxaLinkScheme('https://example.com')).toBe(false)
    expect(isInternalHashRoute('#approvals')).toBe(true)
    expect(isInternalHashRoute('#approvals?tab=unread')).toBe(true)
    expect(isInternalHashRoute('#schedule?date=2026-12-31')).toBe(true)
    expect(isInternalHashRoute('#approvals-notes')).toBe(false)
    expect(isInternalHashRoute('#heading')).toBe(false)
    expect(isInternalHashRoute('#^block-1')).toBe(false)
    expect(parseMaxaLink('#heading')).toBeNull()
  })

  it.each([
    'maxa:',
    'maxa://',
    'maxa:///file/a.ts',
    'maxa://p/InvalidSlug/note/a.md',
    'maxa://p/alpha/schedule?date=2026-12-31',
    'maxa://note/../secret.md',
    'maxa://note/.git/config',
    'maxa://note/history/old.md',
    'maxa://note/tmp/scratch.md',
    'maxa://note/upload/file.md',
    'maxa://note/trash/deleted.md',
    'maxa://note/.maxa/history/old.md',
    'maxa://file/../etc/passwd',
    'maxa://file/.git/HEAD',
    'maxa://file/.maxa/specs/a.md',
    'maxa://file/src/a.ts?line=0',
    'maxa://file/src/a.ts?line=20-10',
    'maxa://file/src/a.ts?reveal=maybe',
    'maxa://git/commit/not-a-sha',
    'maxa://git/commit/6a274390?plane=bad',
    'maxa://git/commit/6a274390?foo=bar',
    'maxa://git/diff/.git/config?scope=unstaged',
    'maxa://git/diff/src/a.ts?scope=commit',
    'maxa://git/diff/src/a.ts?scope=staged&ref=deadbeef',
    'maxa://git/diff/history/a.md?plane=vault',
    'maxa://chat/sess/with/slash',
    'maxa://chat/sess%2Fslash',
    'maxa://chat/sess?pane=popup',
    'maxa://approvals?tab=invalid',
    'maxa://global/schedule?date=2026-02-30',
    'maxa://global/schedule?booking=../bad',
    'maxa://app/.maxa',
    'maxa://app/.maxa/history/x',
    'maxa://app/.maxa/tmp/x',
    'maxa://app/apps/.git/x',
    'maxa://ext/zenbundle/apps?app=..%2Fescape',
    'maxa://ext/Bad/view',
    'maxa://pipeline/Bad_Slug',
    'maxa://chat/sess?msg=a\nb',
  ])('rejects invalid or forbidden link: %s', (uri) => {
    expect(parseMaxaLink(uri)).toBeNull()
  })

  it('allows app links inside .maxa/drafts, .maxa/artifacts, and non-.maxa repo dirs including upload/history', () => {
    expect(parseMaxaLink('maxa://app/.maxa/drafts/demo')).not.toBeNull()
    expect(parseMaxaLink('maxa://app/.maxa/artifacts/report')).not.toBeNull()
    expect(parseMaxaLink('maxa://app/upload/demo')).not.toBeNull()
    expect(parseMaxaLink('maxa://app/history/demo')).not.toBeNull()
  })
})
