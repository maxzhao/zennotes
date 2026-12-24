import type { BundleIndex, BundleListing } from '@zennotes/bridge-contract/bundles'
import { assetPathFromTab, assetTabPath, assetTitleFromPath } from '../lib/asset-tabs'

export function indexBundles(index: BundleIndex) {
  const paths = new Map<string, BundleListing>()
  for (const row of index.bundles) {
    paths.set(row.manifest, row)
    if (row.valid && row.entry)
      paths.set(row.manifest.slice(0, -'zenbundle.json'.length) + row.entry, row)
  }
  return { status: index.status, paths }
}
export const loadingBundles = indexBundles({ status: 'loading', bundles: [] })
export function currentBundleIndex(state: { vault: unknown; bundleVault: unknown; bundleIndex: typeof loadingBundles }) {
  return state.vault && state.bundleVault === state.vault ? state.bundleIndex : loadingBundles
}

/** Resolve a display label, never a workspace key. Entry aliases are not manifest tabs. */
export function assetTabTitle(tabPath: string, index: typeof loadingBundles): string {
  const path = assetPathFromTab(tabPath)
  const row = path && index.status === 'ready' ? index.paths.get(path) : undefined
  return row?.valid && row.manifest === path && row.title ? row.title : assetTitleFromPath(path)
}

export function canonicalBundleTab(path: string, index: ReturnType<typeof indexBundles>) {
  const row = index.paths.get(assetPathFromTab(path) ?? path)
  return row?.valid ? assetTabPath(row.manifest) : path
}
export const isPreviewCandidate = (path: string) =>
  /(?:^|\/)zenbundle\.json$/.test(path) || /\.html?$/i.test(path)
