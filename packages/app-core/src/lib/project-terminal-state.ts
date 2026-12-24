import { create } from 'zustand'
import { webWorkspace } from './web-workspace'

// Only an explicit recipe on an older supervisor can select the legacy terminal.
interface TerminalTarget {
  id: string | null
  name: string
}

interface ProjectTerminalState {
  open: boolean
  target: TerminalTarget | null
  connected: boolean
  showList: boolean
  setOpen: (open: boolean) => void
  toggleOpen: () => void
  connect: (id: string | null, name: string) => void
  disconnect: () => void
}

export function isProjectTerminalSupported(): boolean {
  return typeof window !== 'undefined' && window.zen?.getAppInfo?.().runtime === 'web'
}

export function projectTerminalApiBase(): string {
  return `${webWorkspace.apiBase}/maxa/supervisor/v1`
}

const detached = { target: null, connected: false, showList: true }
export const useProjectTerminal = create<ProjectTerminalState>((set, get) => ({
  open: false,
  ...detached,
  setOpen: (open) =>
    set((s) => {
      // Hiding a live independent terminal preserves its socket and screen.
      if (s.connected && s.target?.id) return { open, showList: false }
      return { open, ...detached }
    }),
  toggleOpen: () => get().setOpen(!get().open),
  connect: (id, name) =>
    set((s) => ({
      open: true,
      showList: false,
      ...(id && s.target?.id === id && s.connected ? {} : { target: { id, name }, connected: false }),
    })),
  disconnect: () => set(detached),
}))
