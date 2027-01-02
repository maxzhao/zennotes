import { createContext, useCallback, useContext, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { create } from 'zustand'
import { extensionTabBasePath, isExtensionTabPath } from './extension-path'
import { webWorkspace } from './web-workspace'
import { sameSourceTabKey } from './workspace-tabs'

export type TabUiStorageKind = 'session' | 'local'

export interface TabInstanceValue {
  instanceId: string
  paneId: string
  path: string
  canonicalPath: string
  kind: 'pane' | 'side'
}

export const TabInstanceContext = createContext<TabInstanceValue | null>(null)

export function useTabInstance(): TabInstanceValue | null {
  return useContext(TabInstanceContext)
}

export interface TabUiStateOptions<T> {
  storage?: TabUiStorageKind
  instanceId?: string
  validate?: (raw: unknown) => raw is T
}

export interface ScopedTabState {
  get<T>(key: string, fallback: T): T
  set<T>(key: string, value: T): void
  remove(key: string): void
  clear(): void
}

interface TabInstanceBucket {
  slices: Record<string, unknown>
  updatedAt: number
}

type BucketMap = Record<string, TabInstanceBucket>

const SESSION_PREFIX = 'zen:tab-ui:v1:'
const LOCAL_PREFIX = 'zen:tab-ui:local:v1:'
const MAX_INSTANCES = 128
const MAX_SLICE_BYTES = 16 * 1024
const MAX_TTL_MS = 14 * 24 * 60 * 60 * 1000
const FLUSH_DEBOUNCE_MS = 150
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function isSafeKey(key: string): boolean {
  return key.length > 0 && !UNSAFE_KEYS.has(key)
}

function emptyMap(): BucketMap {
  return Object.create(null) as BucketMap
}

function emptySlices(): Record<string, unknown> {
  return Object.create(null) as Record<string, unknown>
}

export function tabUiWorkspaceScope(): string {
  return webWorkspace.key || webWorkspace.workspaceBase || 'default'
}

export function tabUiStorageKey(kind: TabUiStorageKind, scope = tabUiWorkspaceScope()): string {
  return `${kind === 'local' ? LOCAL_PREFIX : SESSION_PREFIX}${scope}`
}

export function canonicalTabPath(path: string): string {
  if (isExtensionTabPath(path)) return extensionTabBasePath(path) ?? path
  return sameSourceTabKey(path) ?? path
}

export function tabInstanceIdForPaneTab(paneId: string, path: string): string {
  return `pane:${paneId}::${canonicalTabPath(path)}`
}

export function tabInstanceIdForSide(sessionKey: string): string {
  return `side::${sessionKey}`
}

function getWebStorage(kind: TabUiStorageKind): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage
  } catch {
    return null
  }
}

function sanitizeBucketMap(raw: unknown, kind: TabUiStorageKind): BucketMap {
  const result = emptyMap()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result
  const now = Date.now()
  for (const [instanceId, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!isSafeKey(instanceId)) continue
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const record = entry as { slices?: unknown; updatedAt?: unknown }
    const updatedAt =
      typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt) ? record.updatedAt : now
    if (kind === 'local' && now - updatedAt > MAX_TTL_MS) continue
    if (!record.slices || typeof record.slices !== 'object' || Array.isArray(record.slices)) continue
    const slices = emptySlices()
    let hasSlice = false
    for (const [sliceKey, value] of Object.entries(record.slices as Record<string, unknown>)) {
      if (!isSafeKey(sliceKey) || value === undefined) continue
      slices[sliceKey] = value
      hasSlice = true
    }
    if (hasSlice) result[instanceId] = { slices, updatedAt }
  }
  return pruneBuckets(result, MAX_INSTANCES, kind)
}

function pruneBuckets(map: BucketMap, maxInstances: number, kind: TabUiStorageKind): BucketMap {
  const now = Date.now()
  const validEntries = Object.entries(map).filter(([, bucket]) => {
    if (kind === 'local' && now - bucket.updatedAt > MAX_TTL_MS) return false
    return Object.keys(bucket.slices).length > 0
  })
  if (validEntries.length <= maxInstances) {
    const out = emptyMap()
    for (const [id, bucket] of validEntries) out[id] = bucket
    return out
  }
  validEntries.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
  const out = emptyMap()
  for (const [id, bucket] of validEntries.slice(0, maxInstances)) out[id] = bucket
  return out
}

function readStorageMap(kind: TabUiStorageKind, scope: string): BucketMap {
  const storage = getWebStorage(kind)
  if (!storage) return emptyMap()
  try {
    const raw = storage.getItem(tabUiStorageKey(kind, scope))
    if (!raw) return emptyMap()
    return sanitizeBucketMap(JSON.parse(raw), kind)
  } catch {
    return emptyMap()
  }
}

function writeStorageMap(kind: TabUiStorageKind, scope: string, map: BucketMap): void {
  const storage = getWebStorage(kind)
  if (!storage) return
  const key = tabUiStorageKey(kind, scope)
  const pruned = pruneBuckets(map, MAX_INSTANCES, kind)
  const keys = Object.keys(pruned)
  try {
    if (keys.length === 0) {
      storage.removeItem(key)
      return
    }
    storage.setItem(key, JSON.stringify(pruned))
  } catch {
    try {
      const entries = Object.entries(pruned).sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      const keep = Math.max(1, Math.floor(entries.length / 2))
      if (entries.length === 0) {
        storage.removeItem(key)
        return
      }
      const trimmed = emptyMap()
      for (const [id, bucket] of entries.slice(0, keep)) trimmed[id] = bucket
      storage.setItem(key, JSON.stringify(trimmed))
    } catch {
      // Private browsing or exhausted quota: keep working in memory only.
    }
  }
}

interface TabUiStoreState {
  session: BucketMap
  local: BucketMap
}

let hydratedScope: string | null = null
let flushTimer: ReturnType<typeof setTimeout> | undefined
const dirtyKinds = new Set<TabUiStorageKind>()

function initialStoreState(): TabUiStoreState {
  const scope = tabUiWorkspaceScope()
  hydratedScope = scope
  return {
    session: readStorageMap('session', scope),
    local: readStorageMap('local', scope),
  }
}

export const useTabUiStore = create<TabUiStoreState>(() => initialStoreState())

function ensureScopeHydrated(): string {
  const scope = tabUiWorkspaceScope()
  if (hydratedScope !== scope) {
    if (flushTimer !== undefined) {
      clearTimeout(flushTimer)
      flushTimer = undefined
    }
    dirtyKinds.clear()
    hydratedScope = scope
    useTabUiStore.setState(
      {
        session: readStorageMap('session', scope),
        local: readStorageMap('local', scope),
      },
      true,
    )
  }
  return scope
}

export function flushTabUiState(): void {
  if (flushTimer !== undefined) {
    clearTimeout(flushTimer)
    flushTimer = undefined
  }
  if (dirtyKinds.size === 0) return
  const scope = ensureScopeHydrated()
  const state = useTabUiStore.getState()
  for (const kind of dirtyKinds) {
    writeFilteredMap(kind, scope, state[kind])
  }
  dirtyKinds.clear()
}

function scheduleFlush(kind: TabUiStorageKind, immediate = false): void {
  dirtyKinds.add(kind)
  if (immediate) {
    flushTabUiState()
    return
  }
  if (flushTimer !== undefined) clearTimeout(flushTimer)
  flushTimer = setTimeout(() => {
    flushTimer = undefined
    flushTabUiState()
  }, FLUSH_DEBOUNCE_MS)
}

function isOversizedSlice(value: unknown): boolean {
  try {
    const encoded = JSON.stringify(value)
    return typeof encoded === 'string' && encoded.length > MAX_SLICE_BYTES
  } catch {
    return true
  }
}

function shallowCloneWithoutOversized(bucket: TabInstanceBucket): TabInstanceBucket | null {
  const slices = emptySlices()
  let count = 0
  for (const [k, v] of Object.entries(bucket.slices)) {
    if (isOversizedSlice(v)) continue
    slices[k] = v
    count += 1
  }
  return count > 0 ? { slices, updatedAt: bucket.updatedAt } : null
}

function writeFilteredMap(kind: TabUiStorageKind, scope: string, map: BucketMap): void {
  const persistable = emptyMap()
  for (const [id, bucket] of Object.entries(map)) {
    const cleaned = shallowCloneWithoutOversized(bucket)
    if (cleaned) persistable[id] = cleaned
  }
  writeStorageMap(kind, scope, persistable)
}

function flushSafe(kind?: TabUiStorageKind): void {
  if (flushTimer !== undefined) {
    clearTimeout(flushTimer)
    flushTimer = undefined
  }
  const scope = ensureScopeHydrated()
  const state = useTabUiStore.getState()
  if (kind) {
    dirtyKinds.delete(kind)
    writeFilteredMap(kind, scope, state[kind])
    return
  }
  if (dirtyKinds.size === 0) return
  for (const k of dirtyKinds) writeFilteredMap(k, scope, state[k])
  dirtyKinds.clear()
}

export function getTabUiStateSlice<T>(
  instanceId: string,
  sliceKey: string,
  fallback: T,
  storage: TabUiStorageKind = 'session',
  validate?: (raw: unknown) => raw is T,
): T {
  if (!isSafeKey(instanceId) || !isSafeKey(sliceKey)) return fallback
  ensureScopeHydrated()
  const bucket = useTabUiStore.getState()[storage][instanceId]
  if (!bucket || !Object.hasOwn(bucket.slices, sliceKey)) return fallback
  const value = bucket.slices[sliceKey]
  if (validate && !validate(value)) return fallback
  return value as T
}

export function hasTabUiStateSlice(
  instanceId: string,
  sliceKey: string,
  storage: TabUiStorageKind = 'session',
): boolean {
  if (!isSafeKey(instanceId) || !isSafeKey(sliceKey)) return false
  ensureScopeHydrated()
  const bucket = useTabUiStore.getState()[storage][instanceId]
  return !!bucket && Object.hasOwn(bucket.slices, sliceKey)
}

export function setTabUiStateSlice<T>(
  instanceId: string,
  sliceKey: string,
  next: T | ((prev: T | undefined) => T),
  storage: TabUiStorageKind = 'session',
): void {
  if (!isSafeKey(instanceId) || !isSafeKey(sliceKey)) return
  ensureScopeHydrated()
  let changed = false
  let oversized = false
  useTabUiStore.setState((state) => {
    const currentMap = state[storage]
    const prevBucket = currentMap[instanceId]
    const prevValue =
      prevBucket && Object.hasOwn(prevBucket.slices, sliceKey)
        ? (prevBucket.slices[sliceKey] as T)
        : undefined
    const resolved =
      typeof next === 'function' ? (next as (prev: T | undefined) => T)(prevValue) : next
    if (resolved === undefined) {
      if (!prevBucket || !Object.hasOwn(prevBucket.slices, sliceKey)) return state
      const nextSlices = emptySlices()
      for (const [k, v] of Object.entries(prevBucket.slices)) {
        if (k !== sliceKey) nextSlices[k] = v
      }
      const nextMap = emptyMap()
      for (const [id, b] of Object.entries(currentMap)) {
        if (id !== instanceId) nextMap[id] = b
      }
      if (Object.keys(nextSlices).length > 0) {
        nextMap[instanceId] = { slices: nextSlices, updatedAt: Date.now() }
      }
      changed = true
      return { ...state, [storage]: nextMap }
    }
    if (Object.is(prevValue, resolved)) return state
    if (isOversizedSlice(resolved)) {
      oversized = true
      console.warn(`[zen:tab-ui] skipping persistence for oversized slice "${sliceKey}"`)
    }
    const nextSlices = emptySlices()
    if (prevBucket) {
      for (const [k, v] of Object.entries(prevBucket.slices)) nextSlices[k] = v
    }
    nextSlices[sliceKey] = resolved
    const nextMap = emptyMap()
    for (const [id, b] of Object.entries(currentMap)) nextMap[id] = b
    nextMap[instanceId] = { slices: nextSlices, updatedAt: Date.now() }
    changed = true
    return { ...state, [storage]: pruneBuckets(nextMap, MAX_INSTANCES, storage) }
  })
  if (changed && !oversized) scheduleFlush(storage, false)
  else if (changed && oversized) dirtyKinds.add(storage)
}

export function removeTabUiStateSlice(
  instanceId: string,
  sliceKey: string,
  storage: TabUiStorageKind = 'session',
  immediate = false,
): void {
  if (!isSafeKey(instanceId) || !isSafeKey(sliceKey)) return
  ensureScopeHydrated()
  let changed = false
  useTabUiStore.setState((state) => {
    const currentMap = state[storage]
    const prevBucket = currentMap[instanceId]
    if (!prevBucket || !Object.hasOwn(prevBucket.slices, sliceKey)) return state
    const nextSlices = emptySlices()
    for (const [k, v] of Object.entries(prevBucket.slices)) {
      if (k !== sliceKey) nextSlices[k] = v
    }
    const nextMap = emptyMap()
    for (const [id, b] of Object.entries(currentMap)) {
      if (id !== instanceId) nextMap[id] = b
    }
    if (Object.keys(nextSlices).length > 0) {
      nextMap[instanceId] = { slices: nextSlices, updatedAt: Date.now() }
    }
    changed = true
    return { ...state, [storage]: nextMap }
  })
  if (changed) {
    if (immediate) flushSafe(storage)
    else scheduleFlush(storage, false)
  }
}

export function clearTabUiStateSlicesByPrefix(
  instanceId: string,
  prefix: string,
  storage: TabUiStorageKind = 'session',
  immediate = true,
): void {
  if (!isSafeKey(instanceId) || !prefix) return
  ensureScopeHydrated()
  let changed = false
  useTabUiStore.setState((state) => {
    const currentMap = state[storage]
    const prevBucket = currentMap[instanceId]
    if (!prevBucket) return state
    const nextSlices = emptySlices()
    let removed = false
    for (const [k, v] of Object.entries(prevBucket.slices)) {
      if (k.startsWith(prefix)) removed = true
      else nextSlices[k] = v
    }
    if (!removed) return state
    const nextMap = emptyMap()
    for (const [id, b] of Object.entries(currentMap)) {
      if (id !== instanceId) nextMap[id] = b
    }
    if (Object.keys(nextSlices).length > 0) {
      nextMap[instanceId] = { slices: nextSlices, updatedAt: Date.now() }
    }
    changed = true
    return { ...state, [storage]: nextMap }
  })
  if (changed) {
    if (immediate) flushSafe(storage)
    else scheduleFlush(storage, false)
  }
}

export function clearTabUiState(instanceId: string): void {
  if (!isSafeKey(instanceId)) return
  ensureScopeHydrated()
  let changedSession = false
  let changedLocal = false
  useTabUiStore.setState((state) => {
    changedSession = Object.hasOwn(state.session, instanceId)
    changedLocal = Object.hasOwn(state.local, instanceId)
    if (!changedSession && !changedLocal) return state
    const nextSession = changedSession ? emptyMap() : state.session
    const nextLocal = changedLocal ? emptyMap() : state.local
    if (changedSession) {
      for (const [id, b] of Object.entries(state.session)) {
        if (id !== instanceId) nextSession[id] = b
      }
    }
    if (changedLocal) {
      for (const [id, b] of Object.entries(state.local)) {
        if (id !== instanceId) nextLocal[id] = b
      }
    }
    return { session: nextSession, local: nextLocal }
  })
  if (changedSession) flushSafe('session')
  if (changedLocal) flushSafe('local')
}

export function moveTabUiState(fromInstanceId: string, toInstanceId: string): void {
  if (!isSafeKey(fromInstanceId) || !isSafeKey(toInstanceId) || fromInstanceId === toInstanceId) {
    return
  }
  ensureScopeHydrated()
  let movedSession = false
  let movedLocal = false
  useTabUiStore.setState((state) => {
    const moveMap = (map: BucketMap): [BucketMap, boolean] => {
      if (!Object.hasOwn(map, fromInstanceId)) return [map, false]
      const source = map[fromInstanceId]
      const existingTarget = map[toInstanceId]
      const mergedSlices = emptySlices()
      if (existingTarget) {
        for (const [k, v] of Object.entries(existingTarget.slices)) mergedSlices[k] = v
      }
      for (const [k, v] of Object.entries(source.slices)) mergedSlices[k] = v
      const next = emptyMap()
      for (const [id, b] of Object.entries(map)) {
        if (id !== fromInstanceId && id !== toInstanceId) next[id] = b
      }
      next[toInstanceId] = { slices: mergedSlices, updatedAt: Date.now() }
      return [next, true]
    }
    const [nextSession, sMoved] = moveMap(state.session)
    const [nextLocal, lMoved] = moveMap(state.local)
    movedSession = sMoved
    movedLocal = lMoved
    if (!sMoved && !lMoved) return state
    return { session: nextSession, local: nextLocal }
  })
  if (movedSession) flushSafe('session')
  if (movedLocal) flushSafe('local')
}

export function reconcileTabUiStates(liveInstanceIds: Iterable<string>): number {
  ensureScopeHydrated()
  const live = new Set(liveInstanceIds)
  let removedCount = 0
  let changedSession = false
  let changedLocal = false
  const now = Date.now()
  useTabUiStore.setState((state) => {
    const prune = (map: BucketMap, kind: TabUiStorageKind): [BucketMap, boolean] => {
      const next = emptyMap()
      let changed = false
      for (const [id, bucket] of Object.entries(map)) {
        const expired = kind === 'local' && now - bucket.updatedAt > MAX_TTL_MS
        if (!live.has(id) || expired) {
          changed = true
          removedCount += 1
          continue
        }
        next[id] = bucket
      }
      return [next, changed]
    }
    const [nextSession, sChanged] = prune(state.session, 'session')
    const [nextLocal, lChanged] = prune(state.local, 'local')
    changedSession = sChanged
    changedLocal = lChanged
    if (!sChanged && !lChanged) return state
    return { session: nextSession, local: nextLocal }
  })
  if (changedSession) flushSafe('session')
  if (changedLocal) flushSafe('local')
  return removedCount
}

export function clearAllTabUiState(): void {
  if (flushTimer !== undefined) {
    clearTimeout(flushTimer)
    flushTimer = undefined
  }
  dirtyKinds.clear()
  const scope = tabUiWorkspaceScope()
  hydratedScope = scope
  useTabUiStore.setState({ session: emptyMap(), local: emptyMap() }, true)
  for (const kind of ['session', 'local'] as const) {
    const storage = getWebStorage(kind)
    try {
      storage?.removeItem(tabUiStorageKey(kind, scope))
    } catch {
      /* Storage may be unavailable. */
    }
  }
}

export function resetTabUiStateForTest(): void {
  clearAllTabUiState()
  hydratedScope = null
}

export function createScopedTabState(instanceId: string, namespace: string): ScopedTabState {
  const prefix = `ext:${namespace}:`
  return {
    get<T>(key: string, fallback: T): T {
      if (!isSafeKey(key)) return fallback
      return getTabUiStateSlice(instanceId, `${prefix}${key}`, fallback, 'session')
    },
    set<T>(key: string, value: T): void {
      if (!isSafeKey(key)) return
      setTabUiStateSlice(instanceId, `${prefix}${key}`, value, 'session')
    },
    remove(key: string): void {
      if (!isSafeKey(key)) return
      removeTabUiStateSlice(instanceId, `${prefix}${key}`, 'session')
    },
    clear(): void {
      clearTabUiStateSlicesByPrefix(instanceId, prefix, 'session', true)
    },
  }
}

function resolveInitial<T>(initial: T | (() => T)): T {
  return typeof initial === 'function' ? (initial as () => T)() : initial
}

export function useTabUiState<T>(
  sliceKey: string,
  initial: T | (() => T),
  options?: TabUiStateOptions<T>,
): [T, Dispatch<SetStateAction<T>>, () => void] {
  const ctx = useContext(TabInstanceContext)
  const instanceId = options?.instanceId ?? ctx?.instanceId ?? ''
  const storage: TabUiStorageKind = options?.storage ?? 'session'
  const validate = options?.validate
  const [fallbackState, setFallbackState] = useState<T>(() => resolveInitial(initial))
  const initialCacheKey = `${instanceId}\0${sliceKey}`
  const initialRef = useRef<{ key: string | null; value: T }>({ key: null, value: undefined as T })
  if (initialRef.current.key !== initialCacheKey) {
    initialRef.current = { key: initialCacheKey, value: resolveInitial(initial) }
  }
  const hasKey = !!instanceId && isSafeKey(instanceId) && isSafeKey(sliceKey)
  const rawStored = useTabUiStore((state) => {
    if (!hasKey) return undefined
    const bucket = state[storage][instanceId]
    return bucket && Object.hasOwn(bucket.slices, sliceKey) ? bucket.slices[sliceKey] : undefined
  })
  const hasStored = useTabUiStore((state) => {
    if (!hasKey) return false
    const bucket = state[storage][instanceId]
    return !!bucket && Object.hasOwn(bucket.slices, sliceKey)
  })

  const value = useMemo<T>(() => {
    if (!hasKey) return fallbackState
    if (!hasStored) return initialRef.current.value
    if (validate && !validate(rawStored)) return initialRef.current.value
    return rawStored as T
  }, [hasKey, hasStored, rawStored, validate, fallbackState, initialCacheKey])

  const initialValueRef = useRef(initialRef.current.value)
  initialValueRef.current = initialRef.current.value

  const setValue = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      if (!hasKey) {
        setFallbackState(next)
        return
      }
      setTabUiStateSlice<T>(
        instanceId,
        sliceKey,
        (prev) => {
          const base =
            prev === undefined || (validate && !validate(prev)) ? initialValueRef.current : prev
          return typeof next === 'function' ? (next as (p: T) => T)(base) : next
        },
        storage,
      )
    },
    [hasKey, instanceId, sliceKey, storage, validate],
  )

  const reset = useCallback(() => {
    if (!hasKey) {
      setFallbackState(initialValueRef.current)
      return
    }
    removeTabUiStateSlice(instanceId, sliceKey, storage)
  }, [hasKey, instanceId, sliceKey, storage])

  return [value, setValue, reset]
}

const COMPOSER_PREF_PREFIX = 'zen:chat:composer:'
const CODE_BLOCK_FOLDS_PREFIX = 'zen:code-block-folds:v1:'
const CHAT_LAYOUT_PREFIX = 'zen:chat:layout:'

let liveSidesProvider: (() => string[]) | null = null

export function registerLiveSidesProvider(provider: () => string[]): void {
  liveSidesProvider = provider
}

export function getLiveSideSessionKeys(): string[] {
  if (liveSidesProvider) {
    try {
      return liveSidesProvider()
    } catch {
      return []
    }
  }
  const storage = getWebStorage('local')
  if (!storage) return []
  try {
    const raw = JSON.parse(storage.getItem(`${CHAT_LAYOUT_PREFIX}${tabUiWorkspaceScope()}`) ?? 'null')
    if (!raw || typeof raw !== 'object' || !raw.sides || typeof raw.sides !== 'object') return []
    return Object.keys(raw.sides as Record<string, unknown>).filter(isSafeKey)
  } catch {
    return []
  }
}

export function hasLiveSideSession(sessionKey: string): boolean {
  return getLiveSideSessionKeys().includes(sessionKey)
}

export function chatComposerPrefPrefix(sessionKey: string, scope = tabUiWorkspaceScope()): string {
  return `${COMPOSER_PREF_PREFIX}${encodeURIComponent(scope)}:${sessionKey}`
}

export function clearChatComposerPrefs(sessionKey: string): void {
  const storage = getWebStorage('local')
  if (!storage || !sessionKey) return
  const scoped = chatComposerPrefPrefix(sessionKey)
  const legacy = `${COMPOSER_PREF_PREFIX}${sessionKey}`
  for (const key of [
    `${scoped}:collapsed`,
    `${scoped}:height`,
    `${legacy}:collapsed`,
    `${legacy}:height`,
  ]) {
    try {
      storage.removeItem(key)
    } catch {
      /* Storage may be unavailable. */
    }
  }
}

export function clearAllChatComposerPrefs(): void {
  const storage = getWebStorage('local')
  if (!storage) return
  try {
    const toRemove: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (k && k.startsWith(COMPOSER_PREF_PREFIX)) toRemove.push(k)
    }
    for (const k of toRemove) storage.removeItem(k)
  } catch {
    /* Storage may be unavailable. */
  }
}

export function clearNoteCodeBlockFolds(notePath: string): void {
  const storage = getWebStorage('local')
  if (!storage || !notePath) return
  try {
    storage.removeItem(`${CODE_BLOCK_FOLDS_PREFIX}${encodeURIComponent(notePath)}`)
  } catch {
    /* Storage may be unavailable. */
  }
}

export function moveNoteCodeBlockFolds(fromPath: string, toPath: string): void {
  const storage = getWebStorage('local')
  if (!storage || !fromPath || !toPath || fromPath === toPath) return
  const fromKey = `${CODE_BLOCK_FOLDS_PREFIX}${encodeURIComponent(fromPath)}`
  const toKey = `${CODE_BLOCK_FOLDS_PREFIX}${encodeURIComponent(toPath)}`
  try {
    const raw = storage.getItem(fromKey)
    if (raw !== null) {
      storage.setItem(toKey, raw)
      storage.removeItem(fromKey)
    }
  } catch {
    /* Storage may be unavailable. */
  }
}

export function clearNoteCodeBlockFoldsByPrefix(prefix: string): void {
  const storage = getWebStorage('local')
  if (!storage || !prefix) return
  try {
    const toRemove: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (!k || !k.startsWith(CODE_BLOCK_FOLDS_PREFIX)) continue
      const decoded = decodeURIComponent(k.slice(CODE_BLOCK_FOLDS_PREFIX.length))
      if (decoded === prefix || decoded.startsWith(prefix)) toRemove.push(k)
    }
    for (const k of toRemove) storage.removeItem(k)
  } catch {
    /* Storage may be unavailable. */
  }
}

export function clearAllNoteCodeBlockFolds(): void {
  const storage = getWebStorage('local')
  if (!storage) return
  try {
    const toRemove: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (k && k.startsWith(CODE_BLOCK_FOLDS_PREFIX)) toRemove.push(k)
    }
    for (const k of toRemove) storage.removeItem(k)
  } catch {
    /* Storage may be unavailable. */
  }
}

/** Notify chat listeners that the very last tab/side reference for a session closed.
 *  Intentionally preserves unsent drafts in `zen:chat-drafts:v1`. */
export function notifyChatLastClose(sessionKey: string): void {
  clearChatComposerPrefs(sessionKey)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zn:chat-tab-last-close', { detail: { sessionKey } }))
  }
}

if (typeof window !== 'undefined') {
  const onFlush = () => flushSafe()
  const onLogout = () => {
    clearAllTabUiState()
    clearAllChatComposerPrefs()
    clearAllNoteCodeBlockFolds()
  }
  window.addEventListener('pagehide', onFlush)
  window.addEventListener('beforeunload', onFlush)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSafe()
  })
  window.addEventListener('zn:workspace-logout', onLogout)
}
