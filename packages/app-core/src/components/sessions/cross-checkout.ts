import type { SessionCrossCheckoutDerived } from '@zennotes/bridge-contract/web-chat'
import { chatTabPath } from '@shared/web-chat'
import { allLeaves } from '../../lib/pane-layout'
import { closeKnowledgeDrawer } from '../../lib/knowledge-panel'
import { useStore } from '../../store'
import { currentChat, moveSide, showSide, useChatLayout } from './layout'
import { sessionMembershipChanged } from './session-list'
import { setSessionTitle } from './summary'

const handledDerivedRedirects = new Set<string>()

export function resetCrossCheckoutRedirects() {
  handledDerivedRedirects.clear()
}

export function handleCrossCheckoutDerived(
  event: SessionCrossCheckoutDerived,
  onRefreshOverview?: () => void,
): boolean {
  const { source_session_key: sourceKey, target_session_key: targetKey } = event
  if (!sourceKey || !targetKey || sourceKey === targetKey) return false
  const redirectKey = `${sourceKey}->${targetKey}`
  if (handledDerivedRedirects.has(redirectKey)) return false
  handledDerivedRedirects.add(redirectKey)
  if (handledDerivedRedirects.size > 256) {
    handledDerivedRedirects.delete(handledDerivedRedirects.values().next().value!)
  }
  if (event.title) setSessionTitle(targetKey, event.title)
  sessionMembershipChanged()
  onRefreshOverview?.()

  const sourcePath = chatTabPath(sourceKey)
  const targetPath = chatTabPath(targetKey)
  const state = useStore.getState()
  const layout = useChatLayout.getState()
  const visibleSide = layout.visible === sourceKey
  const sourcePane = allLeaves(state.paneLayout).find((pane) => pane.activeTab === sourcePath)
  const isCurrent = currentChat() === sourceKey

  if (visibleSide && (!sourcePane || layout.sideFocused)) {
    void moveSide(targetKey, layout.sides[sourceKey] ?? 'dock')
  } else if (sourcePane) {
    useChatLayout.setState({ sideFocused: false })
    useStore.setState({ projectDirectoryOpen: false })
    const existingTargetPane = allLeaves(state.paneLayout).find((pane) => pane.tabs.includes(targetPath))
    void state.openNoteInPane(existingTargetPane?.id ?? sourcePane.id, targetPath)
    closeKnowledgeDrawer()
  } else if (isCurrent) {
    if (layout.sides[targetKey]) {
      useStore.setState({ projectDirectoryOpen: false })
      showSide(targetKey)
    } else {
      useChatLayout.setState({ sideFocused: false })
      useStore.setState({ projectDirectoryOpen: false })
      void state.openNoteInPane(state.activePaneId, targetPath)
      closeKnowledgeDrawer()
    }
  }
  window.dispatchEvent(new CustomEvent('zn:session-refresh', { detail: sourceKey }))
  return true
}
