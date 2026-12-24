import { describe, expect, it } from 'vitest'
import { bundleHash, bundleManifestFromHref } from './bundle-links'
import { parseExtensionHash, parseExtensionTab } from './extension-path'

describe('extension deep links', () => {
  it('separates the first ? only and keeps the original search string', () => {
    const search = '?app=.maxa/drafts/one%20two&tag=a&tag=b?c'
    expect(parseExtensionHash(`#ext/zenbundle/apps${search}`)).toEqual({
      global: false, name: 'zenbundle', view: 'apps', search,
    })
    expect(parseExtensionTab(`ext:global:board/main${search}`)).toEqual({
      global: true, name: 'board', view: 'main', search,
    })
    expect(parseExtensionHash('#ext/board/main')?.search).toBe('')
  })

  it('resolves old project app links without rewriting unrelated extension IDs', () => {
    expect(parseExtensionHash('#ext/zenbundle/packages?pkg=old%20dir')).toEqual({
      global: false, name: 'zenbundle', view: 'apps', search: '?pkg=old%20dir',
    })
    expect(parseExtensionTab('ext:other/packages')?.view).toBe('packages')
  })

  it.each(['#board/main', '#ext/Bad/main?x', '#ext/a/b/c?x', '#ext/a/?view=b', `#ext/a/${'b'.repeat(65)}?x`])(
    'rejects invalid view %s', hash => expect(parseExtensionHash(hash)).toBeNull(),
  )
})

describe('package destinations', () => {
  it.each(['drafts/foo', '.maxa/drafts/foo'])('normalizes ?open=%s/zenbundle.json exactly once', dir => {
    const manifest = bundleManifestFromHref(`?open=${encodeURIComponent(`${dir}/zenbundle.json`)}`)
    expect(bundleHash(manifest!)).toBe('#ext/zenbundle/apps?app=.maxa%2Fdrafts%2Ffoo')
  })

  it('resolves note-relative links without guessing by basename', () => {
    const source = 'specs/a.md'
    expect(bundleManifestFromHref('../drafts/a%20b/zenbundle.json', source)).toBe('drafts/a b/zenbundle.json')
    expect(bundleManifestFromHref('drafts/demo/zenbundle.json', source, [{ path: 'other/zenbundle.json' }]))
      .toBe('drafts/demo/zenbundle.json')
    expect(bundleManifestFromHref('demo/zenbundle.json', source, [{ path: 'specs/demo/zenbundle.json' }]))
      .toBe('specs/demo/zenbundle.json')
    expect(bundleManifestFromHref('../../escape/zenbundle.json', source)).toBeNull()
    expect(bundleManifestFromHref('https://other.example/drafts/zenbundle.json', source)).toBeNull()
  })

  it.each(['x/notzenbundle.json', 'x/zenbundle.json.bak', '../zenbundle.json', '/zenbundle.json',
    'C:/zenbundle.json', 'foo//zenbundle.json', '.maxa/../zenbundle.json', 'foo\\bar/zenbundle.json'])(
    'does not redirect %s', path => expect(bundleHash(path)).toBeNull(),
  )
})
