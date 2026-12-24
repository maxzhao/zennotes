// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { BundleError, type BundleInfo, type BundleKind } from '@zennotes/bridge-contract/bundles'
import { canonicalBundleTab, indexBundles } from './index'
import { assetTabPath } from '../lib/asset-tabs'
import { assetUrl, markBudget, pageMark, pagePrefs } from './page-protocol'
const id = '10000000-0000-0000-0000-000000000001',
  manifest = 'notes/demo/zenbundle.json'
function message(fields: Record<string, unknown>) {
  return { t: 'mark.add', reqId: id, item: 'a', mark: { id, note: 'sample', ...fields } }
}
const info = (kind: BundleKind) =>
  ({
    manifest,
    review: { drafts: {} },
    bundle: { items: [{ id: 'a', duration_ms: 1500 }, { id: 'b' }] },
    items: [
      { id: 'a', kind },
      { id: 'b', kind }
    ]
  }) as BundleInfo
describe('preview file identity', () => {
  it('converges listed entry and manifest only; never aliases nested or invalid entries', () => {
    const index = indexBundles({
      status: 'ready',
      bundles: [
        { manifest, title: 'Demo', entry: 'pages/index.html', valid: true, error: null },
        {
          manifest: 'notes/other/zenbundle.json',
          title: null,
          entry: 'pages/index.html',
          valid: false,
          error: 'bad_field'
        }
      ]
    })
    expect(canonicalBundleTab(assetTabPath('notes/demo/pages/index.html'), index)).toBe(
      assetTabPath(manifest)
    )
    expect(canonicalBundleTab(manifest, index)).toBe(assetTabPath(manifest))
    expect(canonicalBundleTab('notes/other/pages/index.html', index)).toBe(
      'notes/other/pages/index.html'
    )
    expect(assetUrl('/p/demo/preview/cap/', 'voices/a #.wav', '1234567890abcdef00')).toBe(
      '/p/demo/preview/cap/voices/a%20%23.wav?v=1234567890abcdef'
    )
  })
})
describe('untrusted page schema', () => {
  it('binds manifest, item, request ID and source on the host', () => {
    const msg = message({ start_ms: 5, end_ms: 1500, compareWith: 'b' })
    expect(pageMark(info('audio'), { ...msg, manifest: 'other' })).toEqual({
      manifest,
      item: 'a',
      op: 'add',
      markId: id,
      by: 'page',
      note: 'sample',
      start_ms: 5,
      end_ms: 1500,
      compareWith: 'b'
    })
    expect(() => pageMark(info('audio'), { ...msg, reqId: 'bad' })).toThrow('bad_request')
  })
  it.each<[BundleKind, Record<string, unknown>]>([
    ['audio', {}],
    ['audio', { start_ms: 1501 }],
    ['audio', { start_ms: 1, compareWith: 'a' }],
    ['video', { start_ms: -1 }],
    ['image', { x: 0, y: 0, w: 2, h: 1 }],
    ['sprite', { frame: -1 }],
    ['model', { x: 1, y: 2, z: Infinity }],
    ['file', { by: 'user' }]
  ])('rejects invalid %s positions', (kind, fields) =>
    expect(() => pageMark(info(kind), message(fields))).toThrow('bad_mark')
  )
  it('enforces the rolling protocol budget, independent of clock-second boundaries', () => {
    let t = 0
    const accept = markBudget(() => t)
    for (let i = 0; i < 10; i++) expect(accept()).toBe(true)
    t = 9999
    expect(accept()).toBe(false)
    t = 10000
    expect(accept()).toBe(true)
  })
})
it('isolates prefs per vault and dir; bounds key count and UTF-8 JSON bytes', () => {
  const key = 'zb:prefs:v:d',
    set = (k: string, value: unknown) =>
      pagePrefs(localStorage, key, { t: 'prefs.set', reqId: id, key: k, value })
  set('__proto__', { level: 2 })
  expect(pagePrefs(localStorage, key, { t: 'prefs.get', reqId: id, key: '__proto__' })).toEqual({
    level: 2
  })
  expect(
    pagePrefs(localStorage, 'zb:prefs:other:d', { t: 'prefs.get', reqId: id, key: '__proto__' })
  ).toBeUndefined()
  expect(() => set('x', '好'.repeat(1500))).toThrow('too_large')
  expect(() => set('', 'bad')).toThrow('bad_key')
  for (let i = 0; i < 31; i++) set(String(i), null)
  expect(() => set('extra', 0)).toThrow('quota_exceeded')
  pagePrefs(localStorage, key, { t: 'prefs.delete', reqId: id, key: '0' })
  set('extra', false)
  expect(() => set('extra', undefined)).toThrow(BundleError)
})
