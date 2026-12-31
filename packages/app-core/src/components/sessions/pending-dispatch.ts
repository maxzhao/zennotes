import { create } from 'zustand'

export interface PendingChatDispatch {
  projectId: string | null
  checkout?: string
  prompt: string
  preferRole?: string
  requirePrimaryCheckout?: boolean
  dockSide?: boolean
}

export const usePendingChatDispatch = create<{
  pending: PendingChatDispatch | null
}>(() => ({ pending: null }))

export function setPendingChatDispatch(pending: PendingChatDispatch | null): void {
  usePendingChatDispatch.setState({ pending })
}

if (typeof window !== 'undefined') {
  window.addEventListener('zn:workspace-logout', () => {
    usePendingChatDispatch.setState({ pending: null })
  })
}
