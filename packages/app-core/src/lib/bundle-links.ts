import { validateVaultRelativePath } from '@shared/vault-relocation'
import { decodeHrefPath, posixNormalize, resolveAssetReference, type AssetPathRef } from './asset-path-resolution'
import { assetPathFromTab } from './asset-tabs'
import { replaceExtensionHash } from './extension-path'

const MANIFEST = /(?:^|\/)zenbundle\.json$/
const APPS = 'zenbundle/apps'

/** Legacy open requests are vault-relative, even for unlisted/excluded files. */
export function bundleHash(path: string): string | null {
  if (!MANIFEST.test(path) || /^[a-z][\w+.-]*:/i.test(path)) return null
  try { validateVaultRelativePath(path) } catch { return null }
  const dir = path.replace(MANIFEST, '')
  const app = dir === '.maxa' || dir.startsWith('.maxa/') ? dir : dir ? `.maxa/${dir}` : '.maxa'
  return `#ext/${APPS}?app=${encodeURIComponent(app)}`
}

/** Explicit manifest opens go to the project hub. Keep HTML aliases and
 * direct preview tabs on their existing bundle/review path. */
export function redirectBundleTab(path: string): string | null {
  const hash = bundleHash(assetPathFromTab(path) ?? path)
  if (!hash || window.zen?.getAppInfo?.().runtime !== 'web') return null
  replaceExtensionHash(hash)
  return `ext:${APPS}`
}

/** Only local links. Resolve explicit note-relative paths even if the
 * manifest isn't indexed, but never guess by a shared manifest basename. */
export function bundleManifestFromHref(href: string, source?: string, assets: AssetPathRef[] = []): string | null {
  if (!href.includes('zenbundle.json')) return null
  if (href.startsWith('?')) {
    const path = new URLSearchParams(href.split('#')[0]).get('open')
    return path && bundleHash(path) ? path : null
  }
  if (href.startsWith('//') || /^[a-z][\w+.-]*:/i.test(href)) return null
  const path = decodeHrefPath(href)
  if (!MANIFEST.test(path)) return null
  if (source && !path.startsWith('.maxa/')) {
    const match = resolveAssetReference(assets, source, href)
    if (match && match.reading !== 'basename') return match.path
    if (/^(?:\.\.?\/|zenbundle\.json$)/.test(path)) {
      const relative = posixNormalize(source.slice(0, source.lastIndexOf('/') + 1) + path)
      return bundleHash(relative) ? relative : null
    }
  }
  const rooted = path.replace(/^\.\//, '').replace(/^\//, '')
  return bundleHash(rooted) ? rooted : null
}
