import { createContext, useContext, type MouseEventHandler, type PointerEventHandler } from 'react'
import type { SessionWorktreeBadge } from '@shared/web-chat'
import type { ChatSide } from './layout'

export interface SideHeaderSessionItem {
  key: string
  title: string
  worktreeBadge?: SessionWorktreeBadge | null
}

export interface SideHeaderControls {
  sessionKey: string
  mode: ChatSide
  narrow: boolean
  floating: boolean
  sessions: SideHeaderSessionItem[]
  onSelectSession: (key: string) => void
  onToggleMode: () => void
  onMoveMain: () => void
  onCollapse: () => void
  onClose: () => void
  onResetOverlay?: () => void
  dragProps?: {
    onPointerDown: PointerEventHandler<HTMLElement>
    onDoubleClick: MouseEventHandler<HTMLElement>
  }
  dragging?: boolean
}

export const ChatSideHeaderContext = createContext<SideHeaderControls | null>(null)

export function useChatSideHeader(): SideHeaderControls | null {
  return useContext(ChatSideHeaderContext)
}
