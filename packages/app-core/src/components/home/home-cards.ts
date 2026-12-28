import type {
  ExtensionHomeCardManifest,
  HomeCardRegistration,
} from '@zennotes/bridge-contract/supervisor'
import type { Extension } from '../ExtensionHost'

export const HOME_CARD_MAX_CONCURRENCY = 3
export const HOME_CARD_TIMEOUT_MS = 8000

export interface HomeCardsPreference {
  order: string[]
  hidden: string[]
}

export interface ResolvedHomeCard {
  key: string
  extension: Extension
  manifest: ExtensionHomeCardManifest
  isGlobalSingleton: boolean
}

export function homeCardKey(extensionName: string, cardId: string): string {
  return `${extensionName}:${cardId}`
}

export function homeCardsPrefKey(workspace: 'global' | 'project'): string {
  return workspace === 'global' ? 'zennotes.home_cards.global' : 'zennotes.home_cards.project'
}

export function parseHomeCardsPreference(raw: unknown): HomeCardsPreference | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  const order = Array.isArray(rec.order)
    ? rec.order.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : []
  const hidden = Array.isArray(rec.hidden)
    ? rec.hidden.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : []
  return { order: [...new Set(order)], hidden: [...new Set(hidden)] }
}

export function resolveRegisteredHomeCards(
  extensions: Extension[],
  globalExtensions: Extension[],
  workspace: 'global' | 'project',
): ResolvedHomeCard[] {
  const seen = new Set<string>()
  const out: ResolvedHomeCard[] = []
  const sources: Array<{ list: Extension[]; isSingletonSource: boolean }> =
    workspace === 'global'
      ? [{ list: extensions, isSingletonSource: false }]
      : [
          { list: extensions, isSingletonSource: false },
          { list: globalExtensions, isSingletonSource: true },
        ]
  for (const { list, isSingletonSource } of sources) {
    for (const ext of list) {
      if (!ext || ext.error || !Array.isArray(ext.home_cards) || ext.home_cards.length === 0) continue
      const isGlobalSingleton = isSingletonSource || ext.scope === 'singleton'
      for (const manifest of ext.home_cards) {
        if (!manifest || !manifest.id || !Array.isArray(manifest.workspaces)) continue
        if (!manifest.workspaces.includes(workspace)) continue
        const key = homeCardKey(ext.name, manifest.id)
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ key, extension: ext, manifest, isGlobalSingleton })
      }
    }
  }
  out.sort((a, b) => {
    const orderA = a.manifest.order ?? a.extension.order ?? 1000
    const orderB = b.manifest.order ?? b.extension.order ?? 1000
    if (orderA !== orderB) return orderA - orderB
    if (a.extension.name !== b.extension.name) return a.extension.name.localeCompare(b.extension.name)
    return a.manifest.id.localeCompare(b.manifest.id)
  })
  return out
}

export function applyHomeCardsPreference(
  cards: ResolvedHomeCard[],
  pref: HomeCardsPreference | null,
): {
  ordered: ResolvedHomeCard[]
  hiddenSet: Set<string>
  visible: ResolvedHomeCard[]
} {
  const rank = new Map<string, number>()
  if (pref) {
    pref.order.forEach((key, index) => rank.set(key, index))
  }
  const ordered = cards.slice().sort((a, b) => {
    const ra = rank.has(a.key) ? rank.get(a.key)! : Number.MAX_SAFE_INTEGER
    const rb = rank.has(b.key) ? rank.get(b.key)! : Number.MAX_SAFE_INTEGER
    if (ra !== rb) return ra - rb
    return cards.indexOf(a) - cards.indexOf(b)
  })
  const hiddenSet = new Set<string>()
  if (pref) {
    for (const key of pref.hidden) hiddenSet.add(key)
  } else {
    for (const card of ordered) {
      if (card.manifest.default_visible === false) hiddenSet.add(card.key)
    }
  }
  const visible = ordered.filter((card) => !hiddenSet.has(card.key))
  return { ordered, hiddenSet, visible }
}

export function createSemaphore(limit = HOME_CARD_MAX_CONCURRENCY) {
  let active = 0
  const waiters: Array<() => void> = []
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= limit) {
      await new Promise<void>((resolve) => waiters.push(resolve))
    }
    active += 1
    try {
      return await task()
    } finally {
      active -= 1
      const next = waiters.shift()
      if (next) next()
    }
  }
}

export async function runWithTimeout<T>(
  task: (signal: AbortSignal) => Promise<T>,
  timeoutMs = HOME_CARD_TIMEOUT_MS,
  outerSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController()
  let timedOut = false
  const onOuterAbort = () => controller.abort(outerSignal?.reason)
  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort(outerSignal.reason)
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true })
    }
  }
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new Error(`Timeout after ${timeoutMs}ms`))
  }, timeoutMs)

  try {
    return await new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        reject(
          timedOut
            ? new Error(`加载超时（>${Math.round(timeoutMs / 1000)}s）`)
            : outerSignal?.reason instanceof Error
              ? outerSignal.reason
              : new Error('Aborted'),
        )
      }
      if (controller.signal.aborted) {
        onAbort()
        return
      }
      controller.signal.addEventListener('abort', onAbort, { once: true })
      Promise.resolve()
        .then(() => task(controller.signal))
        .then(
          (value) => {
            controller.signal.removeEventListener('abort', onAbort)
            resolve(value)
          },
          (err) => {
            controller.signal.removeEventListener('abort', onAbort)
            reject(err)
          },
        )
    })
  } finally {
    clearTimeout(timer)
    outerSignal?.removeEventListener('abort', onOuterAbort)
  }
}

export function isSummaryRegistration(
  reg: HomeCardRegistration,
): reg is Extract<HomeCardRegistration, { mode?: 'summary'; load: unknown }> {
  return reg.mode !== 'component' && typeof (reg as { load?: unknown }).load === 'function'
}
