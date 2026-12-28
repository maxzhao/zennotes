const NAME = '[a-z0-9]+(?:-[a-z0-9]+)*'
// Unqualified tabs belong to the current workspace. Project panes can also
// host a singleton with exactly the same extension name and view ID.
const PATH = new RegExp(`^ext:(global:)?(${NAME})/(${NAME})$`)
export interface ExtensionTabRef {
  global: boolean
  name: string
  view: string
}
export function globalExtensionTabPath(name: string, view: string): string {
  return `ext:global:${name}/${view}`
}
// Existing project tabs, shared URLs and per-project activity order use the old view ID.
export function projectViewId(id: string) {
  return id === 'zenbundle/packages' ? 'zenbundle/apps' : id
}
export function parseExtensionTab(path: string | null): (ExtensionTabRef & { search: string }) | null {
  if (!path) return null
  const query = path.indexOf('?')
  const bare = query < 0 ? path : path.slice(0, query)
  const match = (bare.startsWith('ext:') ? `ext:${projectViewId(bare.slice(4))}` : bare).match(PATH)
  return match && match[2].length <= 64 && match[3].length <= 64
    ? { global: !!match[1], name: match[2], view: match[3], search: query < 0 ? '' : path.slice(query) }
    : null
}

export function parseExtensionHash(hash: string) {
  return hash.startsWith('#ext/') ? parseExtensionTab(`ext:${hash.slice(5)}`) : null
}

// replaceState does not fire hashchange. Notify mounted views without asking
// the hash router to open/focus a tab again (or remounting the extension).
const SEARCH_CHANGED = 'zen:extension-search'
export function subscribeExtensionSearch(notify: () => void) {
  window.addEventListener('hashchange', notify)
  window.addEventListener(SEARCH_CHANGED, notify)
  return () => {
    window.removeEventListener('hashchange', notify)
    window.removeEventListener(SEARCH_CHANGED, notify)
  }
}

export function replaceExtensionHash(hash: string) {
  const url = new URL(location.href)
  url.searchParams.delete('open')
  url.hash = hash
  history.replaceState(history.state, '', url)
  window.dispatchEvent(new Event(SEARCH_CHANGED))
}

export function extensionTabBasePath(path: string | null | undefined): string | null {
  const parsed = parseExtensionTab(path ?? null)
  if (!parsed) return null
  return `ext:${parsed.global ? 'global:' : ''}${parsed.name}/${parsed.view}`
}

const workbenchExtensionViewIds = new Set<string>()

export function setWorkbenchExtensionViewIds(ids: Iterable<string>): void {
  workbenchExtensionViewIds.clear()
  for (const id of ids) workbenchExtensionViewIds.add(id)
}

export function isWorkbenchExtensionTabPath(path: string | null | undefined): boolean {
  const parsed = parseExtensionTab(path ?? null)
  if (!parsed || parsed.global) return false
  return workbenchExtensionViewIds.has(`ext:${parsed.name}/${parsed.view}`)
}

export function replaceExtensionTabInLeaf<
  T extends { tabs: string[]; pinnedTabs: string[]; activeTab: string | null; previewTab?: string | null },
>(leaf: T, nextPath: string, promotePreview = false): T | null {
  const base = extensionTabBasePath(nextPath)
  if (!base) return null
  const existing = leaf.tabs.find((t) => extensionTabBasePath(t) === base)
  if (!existing) return null
  const nextPreview =
    leaf.previewTab === existing ? (promotePreview ? null : nextPath) : leaf.previewTab
  if (existing === nextPath && leaf.activeTab === nextPath && leaf.previewTab === nextPreview) {
    return leaf
  }
  if (existing === nextPath) {
    return { ...leaf, activeTab: nextPath, previewTab: nextPreview }
  }
  return {
    ...leaf,
    tabs: leaf.tabs.map((t) => (t === existing ? nextPath : t)),
    pinnedTabs: leaf.pinnedTabs.map((t) => (t === existing ? nextPath : t)),
    previewTab: nextPreview,
    activeTab: nextPath,
  }
}

export function isExtensionTabPath(path: string | null): boolean {
  return parseExtensionTab(path) !== null
}
