import { create } from 'zustand'
import { webWorkspace } from './web-workspace'

export const TERMINAL_TAB_PREFIX = 'zen://terminal/'
export const LEGACY_TERMINAL_KEY = 'project'

export interface TerminalTarget {
  id: string | null
  name: string
}

export interface TerminalTabTarget {
  key: string
  id: string | null
}

export interface TerminalSessionMeta {
  key: string
  id: string | null
  name: string
  connected: boolean
  disconnected: boolean
  notice: string
  cwd?: string
  pid?: number | null
  attempt: number
}

export function terminalTabKey(id: string | null): string {
  return id && id.trim() ? id.trim() : LEGACY_TERMINAL_KEY
}

export function terminalTabPath(id: string | null): string {
  const key = terminalTabKey(id)
  return TERMINAL_TAB_PREFIX + encodeURIComponent(key)
}

export function parseTerminalTab(path?: string | null): TerminalTabTarget | null {
  if (!path || !path.startsWith(TERMINAL_TAB_PREFIX)) return null
  try {
    const raw = decodeURIComponent(path.slice(TERMINAL_TAB_PREFIX.length))
    if (!raw || raw === '.' || raw === '..' || /[\u0000-\u001f]/.test(raw)) return null
    if (TERMINAL_TAB_PREFIX + encodeURIComponent(raw) !== path) return null
    return { key: raw, id: raw === LEGACY_TERMINAL_KEY ? null : raw }
  } catch {
    return null
  }
}

export const isTerminalTabPath = (path?: string | null): boolean => parseTerminalTab(path) !== null

export function isProjectTerminalSupported(): boolean {
  return typeof window !== 'undefined' && window.zen?.getAppInfo?.().runtime === 'web'
}

export function projectTerminalApiBase(): string {
  return `${webWorkspace.apiBase}/maxa/supervisor/v1`
}

type TabOpener = (tabPath: string) => void
let registeredOpener: TabOpener | null = null
export function registerTerminalTabOpener(opener: TabOpener | null): void {
  registeredOpener = opener
}

function summarize(sessions: Record<string, TerminalSessionMeta>) {
  const values = Object.values(sessions)
  const anyConnected = values.find((s) => s.connected)
  const first = anyConnected ?? values[0]
  return {
    connected: Boolean(anyConnected),
    target: first ? { id: first.id, name: first.name } : null,
  }
}

interface ProjectTerminalState {
  /** Controls visibility of the ActivityBar terminal instance-list Popover. */
  open: boolean
  /** Multi-instance terminal session metadata keyed by terminalTabKey(id). */
  sessions: Record<string, TerminalSessionMeta>
  /** Derived convenience fields kept in sync for ActivityBar/tests. */
  target: TerminalTarget | null
  connected: boolean
  setOpen: (open: boolean) => void
  toggleOpen: () => void
  connect: (id: string | null, name: string) => string
  ensureSession: (key: string, id: string | null, name?: string) => TerminalSessionMeta
  patchSession: (key: string, patch: Partial<TerminalSessionMeta>) => void
  retrySession: (key: string) => void
  removeSession: (key: string) => void
  disconnect: (key?: string) => void
}

export const useProjectTerminal = create<ProjectTerminalState>((set, get) => ({
  open: false,
  sessions: {},
  target: null,
  connected: false,
  setOpen: (open) => set({ open }),
  toggleOpen: () => set((s) => ({ open: !s.open })),
  connect: (id, name) => {
    const key = terminalTabKey(id)
    const tabPath = terminalTabPath(id)
    set((s) => {
      const existing = s.sessions[key]
      const sessions = {
        ...s.sessions,
        [key]: existing
          ? { ...existing, id: id ?? existing.id, name: name || existing.name }
          : {
              key,
              id,
              name: name || 'Neovim',
              connected: false,
              disconnected: false,
              notice: '正在连接 Neovim 终端…',
              attempt: 0,
            },
      }
      return {
        open: false,
        sessions,
        ...summarize(sessions),
      }
    })
    registeredOpener?.(tabPath)
    return tabPath
  },
  ensureSession: (key, id, name) => {
    const existing = get().sessions[key]
    if (existing) {
      if (name && existing.name !== name) {
        get().patchSession(key, { name })
        return get().sessions[key]
      }
      return existing
    }
    const created: TerminalSessionMeta = {
      key,
      id,
      name: name || (id ? id : 'Neovim'),
      connected: false,
      disconnected: false,
      notice: '正在连接 Neovim 终端…',
      attempt: 0,
    }
    set((s) => {
      const sessions = { ...s.sessions, [key]: created }
      return { sessions, ...summarize(sessions) }
    })
    return created
  },
  patchSession: (key, patch) =>
    set((s) => {
      const existing = s.sessions[key]
      if (!existing) return s
      const sessions = { ...s.sessions, [key]: { ...existing, ...patch } }
      return { sessions, ...summarize(sessions) }
    }),
  retrySession: (key) =>
    set((s) => {
      const existing = s.sessions[key]
      if (!existing) return s
      const sessions = {
        ...s.sessions,
        [key]: {
          ...existing,
          disconnected: false,
          connected: false,
          notice: '正在连接 Neovim 终端…',
          attempt: existing.attempt + 1,
        },
      }
      return { sessions, ...summarize(sessions) }
    }),
  removeSession: (key) =>
    set((s) => {
      if (!(key in s.sessions)) return s
      const next = { ...s.sessions }
      delete next[key]
      return { sessions: next, ...summarize(next) }
    }),
  disconnect: (key) =>
    set((s) => {
      if (!key) {
        return { open: false, sessions: {}, target: null, connected: false }
      }
      const existing = s.sessions[key]
      if (!existing) return s
      const sessions = {
        ...s.sessions,
        [key]: {
          ...existing,
          connected: false,
          disconnected: true,
          notice: '终端连接已断开',
        },
      }
      return { sessions, ...summarize(sessions) }
    }),
}))
