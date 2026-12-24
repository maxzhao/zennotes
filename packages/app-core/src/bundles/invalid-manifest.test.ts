// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { AssetTabView } from '../components/EditorPane'
import { assetTabPath } from '../lib/asset-tabs'
import { assetTabTitle, indexBundles } from './index'

const manifest = 'notes/demo/zenbundle.json'
const vault = { root: '/vault' }
const invalid = indexBundles({ status: 'ready', bundles: [
  { manifest, title: 'Invalid title', entry: null, valid: false, error: 'bad_path' }
] })
let index = invalid
vi.mock('../store', () => ({
  useStore: (select: (state: object) => unknown) => select({
    vault, bundleVault: vault, assetFiles: [],
    bundleIndex: index
  })
}))

afterEach(() => { index = invalid; vi.unstubAllGlobals() })
function renderAsset() {
  const rawUrl = '/api/assets/raw?path=' + encodeURIComponent(manifest)
  vi.stubGlobal('zen', {
    resolveVaultAssetUrl: () => rawUrl,
    getCapabilities: () => ({ supportsBundles: true }),
    getAppInfo: () => ({ runtime: 'web' })
  })
  const view = document.createElement('div')
  view.innerHTML = renderToStaticMarkup(createElement(AssetTabView, {
    tabPath: assetTabPath(manifest), vaultRoot: vault.root
  }))
  return { view, rawUrl }
}
it('shows the recognition error above the ordinary JSON asset', () => {
  const {view, rawUrl} = renderAsset()
  expect(assetTabTitle(assetTabPath(manifest), index)).toBe('zenbundle.json')
  expect(view.querySelector('header span')?.textContent).toBe('zenbundle.json')
  const warning = view.querySelector('[role="alert"]')
  expect(warning?.textContent).toBe('包清单无效：bad_path')
  expect(view.querySelector('iframe')).toBeNull()
  expect(warning?.nextElementSibling?.getAttribute('role')).toBe('status')
  expect(view.querySelector('header a[download]')?.getAttribute('href')).toBe(rawUrl)
})

it.each(['ready', 'loading'] as const)('derives the tab and header titles from a %s index', status => {
  const title = 'FS-AUD-016 原型试听'
  index = indexBundles({ status, bundles: [{ manifest, title, entry: null, valid: true, error: null }] })
  const expected = status === 'ready' ? title : 'zenbundle.json'
  expect(assetTabTitle(assetTabPath(manifest), index)).toBe(expected)
  const header = renderAsset().view.querySelector('header')
  if (status === 'ready') expect(header).toBeNull() // Only ordinary assets have a filename header.
  else expect(header?.querySelector('span')?.textContent).toBe('zenbundle.json')
})
