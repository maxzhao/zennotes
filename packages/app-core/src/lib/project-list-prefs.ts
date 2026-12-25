import { create } from 'zustand'

export const PROJECT_RECENT_KEY = 'zen:project-recent:v1'
export const PROJECT_CARD_SIZE_KEY = 'zen:project-card-size:v1'
export const TERMINAL_CARD_SIZE_KEY = 'zen:terminal-card-size:v1'
export const PROJECT_CARD_MIN = 200
export const PROJECT_CARD_MAX = 480
export const PROJECT_CARD_DEFAULT = 280
export const TERMINAL_CARD_DEFAULT = 300

function isSafeProjectId(projectId: string) {
  return !!projectId && projectId !== '__proto__' && projectId !== 'constructor' && projectId !== 'prototype'
}

export function clampProjectCardSize(value: number) {
  if (!Number.isFinite(value)) return PROJECT_CARD_DEFAULT
  return Math.max(PROJECT_CARD_MIN, Math.min(PROJECT_CARD_MAX, Math.round(value / 10) * 10))
}

export function readRecentProjects(): Record<string, number> {
  const result: Record<string, number> = Object.create(null)
  try {
    const raw = JSON.parse(localStorage.getItem(PROJECT_RECENT_KEY) ?? 'null')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result
    for (const [id, ts] of Object.entries(raw)) {
      if (isSafeProjectId(id) && typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
        result[id] = ts
      }
    }
  } catch {
    // Storage may be disabled or contain invalid JSON.
  }
  return result
}

export function readProjectCardSize(): number {
  try {
    const raw = Number(localStorage.getItem(PROJECT_CARD_SIZE_KEY))
    return Number.isFinite(raw) && raw > 0 ? clampProjectCardSize(raw) : PROJECT_CARD_DEFAULT
  } catch {
    return PROJECT_CARD_DEFAULT
  }
}

export function readTerminalCardSize(): number {
  try {
    const raw = Number(localStorage.getItem(TERMINAL_CARD_SIZE_KEY))
    return Number.isFinite(raw) && raw > 0 ? clampProjectCardSize(raw) : TERMINAL_CARD_DEFAULT
  } catch {
    return TERMINAL_CARD_DEFAULT
  }
}

export const useProjectListPrefs = create<{
  recent: Record<string, number>
  cardSize: number
  terminalCardSize: number
}>(() => ({
  recent: readRecentProjects(),
  cardSize: readProjectCardSize(),
  terminalCardSize: readTerminalCardSize(),
}))

export function syncProjectListPrefsFromStorage() {
  useProjectListPrefs.setState({
    recent: readRecentProjects(),
    cardSize: readProjectCardSize(),
    terminalCardSize: readTerminalCardSize(),
  })
}

export function recordProjectVisit(projectId?: string | null, timestamp = Date.now()) {
  if (!projectId || !isSafeProjectId(projectId) || !Number.isFinite(timestamp) || timestamp <= 0) return
  const next = readRecentProjects()
  next[projectId] = timestamp
  try {
    localStorage.setItem(PROJECT_RECENT_KEY, JSON.stringify(next))
  } catch {
    // Storage may be disabled or full. Keep in-memory state updated.
  }
  useProjectListPrefs.setState({ recent: next })
}

export function setProjectCardSize(size: number) {
  const clamped = clampProjectCardSize(size)
  try {
    localStorage.setItem(PROJECT_CARD_SIZE_KEY, String(clamped))
  } catch {
    // Storage may be disabled or full. Keep in-memory state updated.
  }
  useProjectListPrefs.setState({ cardSize: clamped })
}

export function setTerminalCardSize(size: number) {
  const clamped = clampProjectCardSize(size)
  try {
    localStorage.setItem(TERMINAL_CARD_SIZE_KEY, String(clamped))
  } catch {
    // Storage may be disabled or full. Keep in-memory state updated.
  }
  useProjectListPrefs.setState({ terminalCardSize: clamped })
}

export function sortProjectsByRecent<T extends { project_id: string }>(
  items: readonly T[],
  recent: Record<string, number>,
): T[] {
  return items
    .map((item, index) => ({
      item,
      index,
      visitedAt: Object.hasOwn(recent, item.project_id) ? recent[item.project_id] : 0,
    }))
    .sort((a, b) => (b.visitedAt !== a.visitedAt ? b.visitedAt - a.visitedAt : a.index - b.index))
    .map((entry) => entry.item)
}
