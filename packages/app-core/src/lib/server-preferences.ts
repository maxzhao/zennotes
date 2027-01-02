import { create } from 'zustand'
import { localePreference, setLocale } from '@shared/i18n'
import { webWorkspace } from './web-workspace'

export type Values = Record<string, unknown>
export type Scope = 'global' | 'project'
export interface Layers {
  global: Values
  overrides: Values
  effective: Values
}
interface Snapshot extends Partial<Layers> {
  scope: Scope
  revision: number
  globalRevision?: number
  preferences?: Values
}
interface Change {
  scope: Scope
  patch?: Values
  resetKeys?: string[]
}
const baseGlobalOnly = ['pinnedActivityIds', 'activityMruTimestamps']
const globalOnly = new Set<string>(baseGlobalOnly)
const dynamicGlobalOnly = new Set<string>()
export function isGlobalOnlyPreference(key: string): boolean {
  return globalOnly.has(key)
}
export function registerGlobalOnlyPreferences(keys: Iterable<string>): void {
  let changed = false
  for (const key of keys) {
    if (!key) continue
    if (!globalOnly.has(key)) {
      globalOnly.add(key)
      changed = true
    }
    dynamicGlobalOnly.add(key)
  }
  if (changed) usePreferences.setState((cur) => layers(cur.global, cur.overrides))
}
export function replaceDynamicGlobalOnlyPreferences(keys: Iterable<string>): void {
  const nextDynamic = new Set<string>()
  for (const key of keys) if (key) nextDynamic.add(key)
  let changed = nextDynamic.size !== dynamicGlobalOnly.size
  if (!changed) {
    for (const key of nextDynamic) {
      if (!dynamicGlobalOnly.has(key)) {
        changed = true
        break
      }
    }
  }
  if (!changed) return
  dynamicGlobalOnly.clear()
  globalOnly.clear()
  for (const key of baseGlobalOnly) globalOnly.add(key)
  for (const key of nextDynamic) {
    dynamicGlobalOnly.add(key)
    globalOnly.add(key)
  }
  usePreferences.setState((cur) => layers(cur.global, cur.overrides))
}
export const workspaceScope: Scope =
  webWorkspace.mode === 'multi-project' && webWorkspace.scope === 'project' ? 'project' : 'global'
const hostKey = `zen:global:${webWorkspace.hostApiBase}`
const projectKey = `zen:overrides:${webWorkspace.key}`
function local(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function read(key: string): Values {
  try {
    const value = JSON.parse(local(key) || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch {
    return {}
  }
}
export function legacyPreferences(): Values {
  const style = local('zen:activity-bar:style')
  const size = local('zen:activity-bar:size')
  const position = local('zen:activity-bar:position')
  const hidden = local('zen:activity-bar:hidden')
  return {
    ...read('zen:prefs'),
    ...read('zen:prefs:v2'),
    ...read('zen:chat:display-prefs'),
    ...(style ? { activityBarStyle: style } : {}),
    ...(size ? { activityBarSize: size } : {}),
    ...(position ? { activityBarPosition: position } : {}),
    ...(hidden !== null ? { activityBarHidden: hidden === 'true' } : {}),
  }
}
export function layers(global: Values, overrides: Values = {}): Layers {
  const sparse = { ...overrides }
  for (const key of globalOnly) delete sparse[key]
  return { global, overrides: sparse, effective: { ...global, ...sparse } }
}
export function applyChange(current: Layers, change: Change) {
  const next = { ...(change.scope === 'global' ? current.global : current.overrides), ...change.patch }
  for (const key of change.resetKeys ?? []) delete next[key]
  for (const key in change.patch) if (next[key] === null) delete next[key]
  return change.scope === 'global' ? layers(next, current.overrides) : layers(current.global, next)
}
const legacy = legacyPreferences()
const initial = layers(
  local(hostKey) ? read(hostKey) : legacy,
  workspaceScope === 'project' ? read(projectKey) : {},
)
export const usePreferences = create<Layers>(() => initial)
const endpoint = (scope: Scope) =>
  `${scope === 'global' ? webWorkspace.hostApiBase : webWorkspace.apiBase}/preferences`
async function request(scope: Scope, change?: Change): Promise<Snapshot | undefined> {
  const response = await fetch(
    endpoint(scope),
    change
      ? {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ patch: change.patch, resetKeys: change.resetKeys }),
        }
      : { credentials: 'same-origin', cache: 'no-store' },
  )
  if (!response.ok) throw new Error(`Preferences HTTP ${response.status}`)
  if (!change) return response.json()
}

// A read can overlap typing, a watch event or a slider gesture. Replay unsent
// edits over the server baseline; never send an effective project snapshot.
export function createPreferenceSync(scope: Scope, publish: (value: Layers) => void, seed = initial) {
  let base = seed
  let pending: Change[] = []
  let running: Promise<void> | undefined
  let reload = true
  let initialized = false
  const show = () => publish(pending.reduce(applyChange, base))
  async function load() {
    let data = (await request(scope))!
    if (!initialized && (scope === 'project' ? data.globalRevision : data.revision) === 0) {
      const patch = legacyPreferences()
      if (Object.keys(patch).length) {
        await request('global', { scope: 'global', patch })
        data = (await request(scope))!
      }
    }
    initialized = true
    base = layers(data.global ?? data.preferences ?? {}, scope === 'project' ? data.overrides : {})
    show()
  }
  async function drain() {
    while (reload || pending.length) {
      if (reload) {
        reload = false
        if (!initialized && typeof navigator !== 'undefined' && navigator.locks)
          await navigator.locks.request(hostKey, load)
        else await load()
      }
      while (pending.length) {
        const change = pending[0]
        await request(change.scope, change)
        base = applyChange(base, change)
        pending.shift()
      }
    }
  }
  function flush(): Promise<void> {
    if (!running)
      running = drain()
        .catch((error) => {
          reload = true
          throw error
        })
        .finally(() => {
          running = undefined
        })
    return running
  }
  return {
    refresh() {
      reload = true
      return flush()
    },
    edit(change: Change) {
      pending.push(change)
      show()
      return flush()
    },
  }
}
let sync: ReturnType<typeof createPreferenceSync> | undefined
export const serverPreferencesEnabled = () => !!sync
function publish(value: Layers) {
  try {
    localStorage.setItem(hostKey, JSON.stringify(value.global))
    if (workspaceScope === 'project') localStorage.setItem(projectKey, JSON.stringify(value.overrides))
  } catch {
    /* cache optional */
  }
  usePreferences.setState(value)
  setLocale(localePreference(value.effective.locale))
}
function failed(error: unknown) {
  console.warn('[zen] Preference sync deferred', error)
}
export function editPreferences(patch: Values, scope = workspaceScope) {
  const globalPatch: Values = {}
  const scopedPatch: Values = {}
  for (const [key, value] of Object.entries(patch)) {
    if (globalOnly.has(key) || scope === 'global') globalPatch[key] = value
    else scopedPatch[key] = value
  }
  const changes: Change[] = []
  if (Object.keys(globalPatch).length) changes.push({ patch: globalPatch, scope: 'global' })
  if (Object.keys(scopedPatch).length) changes.push({ patch: scopedPatch, scope: 'project' })
  for (const change of changes) {
    if (sync) void sync.edit(change).catch(failed)
    else publish(applyChange(usePreferences.getState(), change))
  }
}
export function resetPreference(keys: string | readonly string[], scope: Scope = 'project') {
  const list = Array.isArray(keys) ? keys.filter(Boolean) : keys ? [keys] : []
  if (!list.length) return
  const globalKeys = list.filter((k) => scope === 'global' || globalOnly.has(k))
  const projectKeys = list.filter((k) => scope === 'project' && !globalOnly.has(k))
  const changes: Change[] = []
  if (globalKeys.length) changes.push({ scope: 'global', resetKeys: globalKeys })
  if (projectKeys.length) changes.push({ scope: 'project', resetKeys: projectKeys })
  for (const change of changes) {
    if (sync) void sync.edit(change).catch(failed)
    else publish(applyChange(usePreferences.getState(), change))
  }
}
export function startPreferences() {
  if (sync) return
  sync = createPreferenceSync(workspaceScope, publish)
  const refresh = () => void sync!.refresh().catch(failed)
  // Let the smaller stores see the same synchronous scoped cache as the core.
  usePreferences.setState({ ...initial })
  refresh()
  window.addEventListener('focus', refresh)
  window.addEventListener('zn:preferences-refresh', refresh)
  // Directory-only pages do not have a vault listener. Also subscribe to the
  // host in project pages: global changes do not echo on the project feed.
  for (const base of new Set([webWorkspace.apiBase, webWorkspace.hostApiBase])) {
    function watch() {
      const url = new URL(`${base}/watch`, location.origin)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const ws = new WebSocket(url)
      ws.onopen = refresh
      ws.onmessage = (event) => {
        try {
          if (JSON.parse(event.data).type === 'preferences_updated') refresh()
        } catch {
          /* unrelated frame */
        }
      }
      ws.onclose = () => setTimeout(watch, 3000)
    }
    watch()
  }
}
