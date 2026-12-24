import { getLocale, onLocaleChange } from '@shared/i18n'
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as ReactJSXRuntime from 'react/jsx-runtime'
import * as ReactJSXDevRuntime from 'react/jsx-dev-runtime'
import htm from 'htm'
import { create } from 'zustand'
import type { VaultChangeEvent } from '@shared/ipc'
import { useStore } from '../store'
import {
  globalExtensionTabPath, parseExtensionHash, parseExtensionTab, replaceExtensionHash,
  subscribeExtensionSearch, type ExtensionTabRef,
} from '../lib/extension-path'
import { focusEditorNormalMode } from '../lib/editor-focus'
import { webWorkspace } from '../lib/web-workspace'
import { openApprovals } from './sessions/navigation'

export interface Extension {
  name: string
  source: 'project' | 'global'
  scope?: 'project' | 'singleton'
  owner_project_id?: string
  /** Host-selected namespace, attached during discovery; never a visitor root. */
  apiBase?: string
  title?: string
  title_i18n?: Record<string, string>
  views?: { id: string; title: string; title_i18n?: Record<string,string>; order?: number }[]
  module?: string
  styles?: string[]
  service?: boolean
  version?: string
  order?: number
  error: string | null
}
export function resolveExtensionTab(ref: ExtensionTabRef, extensions: Extension[], globalExtensions: Extension[]) {
  return (ref.global ? globalExtensions : extensions).find(e => e.name === ref.name)
}
export const useExtensions = create<{
  extensions: Extension[]
  globalExtensions: Extension[]
  loaded: boolean
  notice: string



}>(() => ({
  extensions: [],
  globalExtensions: [],
  loaded: false,
  notice: '',



}))
export interface ExtensionViewProps {
  search: string
  query: URLSearchParams
  replaceSearch: (next: string | URLSearchParams) => void
}
type ExtensionViews = Record<string, React.ComponentType<ExtensionViewProps>>
const activations = new Map<string, Promise<ExtensionViews>>()
const activationAttempts = new Map<string, number>()
const styleVersions = new Map<
  string,
  { version: string; links: HTMLLinkElement[] }
>()
function basePath(): string { return webWorkspace.workspaceBase }
function extensionAPIBase(extension: Extension): string {
  return extension.apiBase ?? (extension.scope === 'singleton' ? webWorkspace.hostApiBase : webWorkspace.apiBase)
}
export function extensionIdentity(extension: Extension, version = true): string {
  return JSON.stringify([extension.scope ?? 'project',
    extension.scope === 'singleton' ? webWorkspace.deploymentBase : (webWorkspace.projectId ?? useStore.getState().vault?.root ?? webWorkspace.key),
    extension.source, extension.owner_project_id ?? '', extensionAPIBase(extension), extension.name,
    extension.module ?? '', version ? extension.version : ''])
}
export async function discoverWebExtensions(): Promise<{ extensions: Extension[]; globalExtensions: Extension[] }> {
  const list = async (apiBase: string): Promise<Extension[]> => {
    const response = await fetch(`${apiBase}/ext`, { credentials: 'same-origin', cache: 'no-cache' })
    if (response.status === 404) return []
    if (!response.ok) throw new Error(`Extensions: HTTP ${response.status}`)
    const result = await response.json()
    return Array.isArray(result.extensions) ? result.extensions.map((e: Extension) => ({ ...e, apiBase })) : []
  }
  const extensions = await list(webWorkspace.apiBase)
  const globalExtensions = webWorkspace.mode !== 'multi-project' ? [] : webWorkspace.scope === 'global'
    ? extensions : (await list(webWorkspace.hostApiBase)).filter(e => e.scope === 'singleton')
  return { extensions, globalExtensions }
}
function versionURL(path: string, version: string): string {
  return `${webWorkspace.mode === 'multi-project' ? path : basePath() + path}${path.includes('?') ? '&' : '?'}v=${encodeURIComponent(version)}`
}
export function extensionServiceURL(extension: Extension, path: string): string {
  const relative = path.replace(/^\//, '')
  const prefix = `${extensionAPIBase(extension)}/ext/${encodeURIComponent(extension.name)}/svc/`
  const url = new URL(prefix + relative, location.origin)
  if (url.origin !== location.origin || !url.pathname.startsWith(prefix)) throw new Error('Invalid extension service path')
  return url.pathname + url.search
}
export function makeExtensionAPI(extension: Extension) {
  const name = extension.name
  const projectOnly = () => { if (extension.scope === 'singleton') throw new Error('No project context: singleton has no implicit Vault') }
  return {
    i18n: { get locale() { return getLocale() }, onChange: onLocaleChange },
    React,
    // Optional module bridge for extension libraries with React peer imports.
    modules: {
      react: React,
      'react-dom': ReactDOM,
      'react/jsx-runtime': ReactJSXRuntime,
      'react/jsx-dev-runtime': ReactJSXDevRuntime,
    },
    html: htm.bind(React.createElement),
    name,
    scope: extension.scope ?? 'project',
    vault: {
      async list(prefix: string) {
        projectOnly()
        const [notes, assets] = await Promise.all([
          window.zen.listNotes(),
          window.zen.listAssets(),
        ])
        return [
          ...notes.map((n) => ({ path: n.path, kind: 'note' as const })),
          ...assets.map((a) => ({ path: a.path, kind: 'asset' as const })),
        ].filter((f) => f.path.startsWith(prefix))
      },
      async read(path: string) {
        projectOnly()
        return (await window.zen.readNote(path)).body
      },
      open(path: string) {
        projectOnly()
        return useStore.getState().selectNote(path)
      },
      reveal(dirPath: string) {
        projectOnly()
        useStore.getState().revealVaultDirectory(dirPath)
        if (location.hash.startsWith('#ext/')) replaceExtensionHash('')
      },
      onChange(prefix: string, cb: (event: VaultChangeEvent) => void) {
        projectOnly()
        return window.zen.onVaultChange((event) => {
          if (!event.path || event.path.startsWith(prefix)) cb(event)
        })
      },
    },
    service: {
      url(path: string) {
        return extensionServiceURL(extension, path)
      },
      fetch(path: string, init?: RequestInit) {
        return fetch(extensionServiceURL(extension, path), {
          ...init,
          credentials: 'same-origin',
        })
      },
      events(path: string, onMessage: (event: MessageEvent) => void) {
        const source = new EventSource(extensionServiceURL(extension, path))
        source.onmessage = onMessage
        return () => source.close()
      },
    },
    theme: {
      get mode() {
        return useStore.getState().themeMode
      },
    },
  }
}
async function activate(
  extension: Extension,
): Promise<ExtensionViews> {
  const key = extensionIdentity(extension)
  let activation = activations.get(key)
  if (!activation) {
    activation = (async () => {
      const previous = styleVersions.get(extensionIdentity(extension, false))
      if (previous?.version !== extension.version) {
        previous?.links.forEach((link) => link.remove())
        const links = (extension.styles ?? []).map((path) => {
          const link = document.createElement('link')
          link.rel = 'stylesheet'
          link.href = versionURL(path, extension.version!)
          document.head.appendChild(link)
          return link
        })
        styleVersions.set(extensionIdentity(extension, false), {
          version: extension.version!,
          links,
        })
      }
      const attempt = activationAttempts.get(key) ?? 0
      const module = await import(
        /* @vite-ignore */ versionURL(extension.module!, extension.version!) +
          (attempt ? `&retry=${attempt}` : '')
      )
      if (typeof module.activate !== 'function')
        throw new Error('Extension must export activate(api)')
      const result = await module.activate(makeExtensionAPI(extension))
      // Schema 1 returns a view map directly; also accept an explicit wrapper.
      const views = result?.views ?? result
      if (!views || typeof views !== 'object')
        throw new Error('Extension activate(api) did not return views')
      return views
    })()
    activations.set(key, activation)
    // A failed import/activation can be retried; a successful activation is never repeated.
    void activation.catch(() => {
      if (activations.get(key) === activation) {
        activations.delete(key)
        activationAttempts.set(key, (activationAttempts.get(key) ?? 0) + 1)
      }
    })
  }
  return activation
}
function ExtensionError({
  error,
  retry,
}: {
  error: unknown
  retry: () => void
}): JSX.Element {
  return (
    <div role="alert" className="p-4 text-sm">
      <p>扩展加载失败</p>
      <details className="my-2">
        <summary>详情</summary>
        <pre className="whitespace-pre-wrap break-words text-xs">
          {error instanceof Error ? error.message : String(error)}
        </pre>
      </details>
      <button
        className="rounded border border-paper-300 px-3 py-1 hover:bg-paper-200"
        onClick={retry}
      >
        重试
      </button>
    </div>
  )
}
class ExtensionBoundary extends React.Component<
  { children: React.ReactNode; retry: () => void },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    return this.state.error ? (
      <ExtensionError error={this.state.error} retry={this.props.retry} />
    ) : (
      this.props.children
    )
  }
}
// Use the same registry precedence for routing and view props. A project
// and a singleton can have identical IDs in two visible panes.
function hashTabPath(ref: ExtensionTabRef, extensions: Extension[], globalExtensions: Extension[]) {
  const matches = (e: Extension) => e.name === ref.name && !e.error && e.views?.some(v => v.id === ref.view)
  const path = `ext:${ref.name}/${ref.view}`
  if (!ref.global && extensions.some(matches)) return path
  if (globalExtensions.some(matches)) return webWorkspace.scope === 'project'
    ? globalExtensionTabPath(ref.name, ref.view) : path
  return null
}

function currentHash() { return location.hash }

export function ExtensionTab({ path }: { path: string }): JSX.Element {
  const parsed = parseExtensionTab(path)!
  const hash = React.useSyncExternalStore(subscribeExtensionSearch, currentHash)
  const route = parseExtensionHash(hash)
  const { extensions, globalExtensions } = useExtensions.getState()
  const base = `ext:${parsed.global ? 'global:' : ''}${parsed.name}/${parsed.view}`
  const search = route && hashTabPath(route, extensions, globalExtensions) === base ? route.search : parsed.search
  const query = React.useMemo(() => new URLSearchParams(search), [search])
  const replaceSearch = React.useCallback((next: string | URLSearchParams) => {
    const raw = next.toString().replace(/^\?/, '')
    replaceExtensionHash(`#ext/${base.slice(4)}${raw ? `?${raw}` : ''}`)
  }, [base])
  const extension = useExtensions(s => resolveExtensionTab(parsed, s.extensions, s.globalExtensions))
  const loaded = useExtensions((s) => s.loaded)
  const themeMode = useStore((s) => s.themeMode)
  const [attempt, setAttempt] = React.useState(0)
  const [View, setView] = React.useState<React.ComponentType<ExtensionViewProps> | null>(null)
  const [error, setError] = React.useState<unknown>(null)
  React.useEffect(() => {
    let current = true
    setView(null)
    setError(null)
    if (!loaded) return
    if (
      !extension ||
      extension.error ||
      !extension.views?.some((v) => v.id === parsed.view)
    ) {
      setError(new Error(extension?.error || 'Unknown extension or view'))
      return
    }
    void activate(extension)
      .then((views) => {
        if (!views[parsed.view]) throw new Error('Extension view not exported')
        if (current) setView(() => views[parsed.view])
      })
      .catch((err) => {
        if (current) setError(err)
      })
    return () => {
      current = false
    }
  }, [extension, loaded, parsed.view, attempt])
  const retry = async () => {
    try {
      const result = await discoverWebExtensions()
      useExtensions.setState({ ...result, loaded: true })
    } catch {
      /* Retry the current version when discovery is temporarily unavailable. */
    } finally {
      setAttempt((n) => n + 1)
    }
  }
  return (
    <div
      data-extension={parsed.name}
      data-theme-mode={themeMode}
      className="min-h-0 min-w-0 flex-1 overflow-auto"
      style={{ background: 'var(--ext-bg)', color: 'var(--ext-fg)' }}
    >
      <ExtensionBoundary key={`${extension?.version}:${attempt}`} retry={retry}>
        {error ? (
          <ExtensionError error={error} retry={retry} />
        ) : View ? (
          <View search={search} query={query} replaceSearch={replaceSearch} />
        ) : (
          <p className="p-4 text-sm text-ink-400">Loading…</p>
        )}
      </ExtensionBoundary>
    </div>
  )
}
export function openExtensionView(path: string): void {
  const state = useStore.getState()
  void state
    .openNoteInPane(state.activePaneId, path)
    .then(() => focusEditorNormalMode())
}
export function extensionIconURL(extension: Extension, view: string): string {
  const path = webWorkspace.mode === 'multi-project'
    ? `${extensionAPIBase(extension)}/ext/${encodeURIComponent(extension.name)}/web/icons/${encodeURIComponent(view)}.svg`
    : `/api/ext/${encodeURIComponent(extension.name)}/web/icons/${encodeURIComponent(view)}.svg`
  return versionURL(path, extension.version || '')
}
export function ExtensionRuntime(): JSX.Element | null {
  const vault = useStore((s) => s.vault)
  const restored = useStore((s) => s.workspaceRestored)
  const transitioning = useStore((s) => s.workspaceTransitioning)
  const extensions = useExtensions((s) => s.extensions)
  const globalExtensions = useExtensions((s) => s.globalExtensions)
  const loaded = useExtensions((s) => s.loaded)
  const notice = useExtensions((s) => s.notice)
  // The initial hash is a launch request, not a second persisted selection.
  // Watch committed navigation only, never the initial workspace hydration.
  React.useLayoutEffect(() => {
    if (window.zen.getAppInfo().runtime !== 'web' || !restored || transitioning) return
    return useStore.subscribe((next, previous) => {
      if (!next.workspaceRestored || next.workspaceTransitioning || next.selectedPath === previous.selectedPath) return
      const route = parseExtensionHash(location.hash)
      if (!route) return
      const registry = useExtensions.getState()
      const target = hashTabPath(route, registry.extensions, registry.globalExtensions)
        ?? `ext:${route.global ? 'global:' : ''}${route.name}/${route.view}`
      if (target !== next.selectedPath) replaceExtensionHash('')
    })
  }, [restored, transitioning])
  React.useEffect(() => {
    if (window.zen.getAppInfo().runtime !== 'web' || (!vault && !(webWorkspace.mode === 'multi-project' && webWorkspace.scope === 'global'))) return
    let current = true
    useExtensions.setState({
      loaded: false,
      extensions: [],
      globalExtensions: [],
      notice: '',



    })
    void discoverWebExtensions()
      .then((result) => {
        if (current) useExtensions.setState({ ...result, loaded: true })
      })
      .catch((error) => {
        if (current)
          useExtensions.setState({ loaded: true, notice: String(error) })
      })
    return () => {
      current = false
    }
  }, [vault?.root])
  React.useEffect(() => {
    if (
      window.zen.getAppInfo().runtime !== 'web' ||
      !loaded ||
      !restored ||
      transitioning
    )
      return
    const openHash = () => {
      if (!location.hash.startsWith('#ext/')) return
      const parsed = parseExtensionHash(location.hash)
      const path = parsed && hashTabPath(parsed, extensions, globalExtensions)
      if (path) openExtensionView(path)
      else useExtensions.setState({ notice: '未知扩展或视图' })
    }
    const showApprovals = () => openApprovals('', webWorkspace.scope === 'global')
    openHash()
    window.addEventListener('hashchange', openHash)
    window.addEventListener('zennotes:open-approvals', showApprovals)
    return () => {
      window.removeEventListener('hashchange', openHash)
      window.removeEventListener('zennotes:open-approvals', showApprovals)
    }
  }, [loaded, restored, transitioning, extensions, globalExtensions])
  return notice ? (
    <div
      role="status"
      className="fixed bottom-4 right-4 z-toast max-w-sm rounded-lg border border-paper-300 bg-paper-50 p-3 text-sm shadow-panel"
    >
      {notice}
      <button
        type="button"
        className="ml-3 p-2"
        aria-label="Dismiss notice"
        onClick={() => useExtensions.setState({ notice: '' })}
      >
        ×
      </button>
    </div>
  ) : null
}
