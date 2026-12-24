// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { useStore } from '../store'
import { makeLeaf } from './pane-layout'
import { useKnowledgePanelLayout, closeKnowledgeForExternalNavigation } from './knowledge-panel'

function Layout() {
  useKnowledgePanelLayout()
  return null
}

it('starts collapsed on Schedule and collapses again on activity re-selection without losing the wide preference', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const key = 'zen:knowledge-panel-wide-open'
  const original = useStore.getState()
  const root = createRoot(document.createElement('div'))
  const activate = (path: string) => {
    const leaf = makeLeaf([path], path)
    useStore.setState({ activePaneId: leaf.id, paneLayout: leaf })
  }
  try {
    localStorage.setItem(key, 'true')
    useStore.setState({ workspaceRestored: true, sidebarOpen: true, zenMode: false, workspaceTransitioning: false })
    activate(SCHEDULE_TAB_PATH)
    act(() => root.render(createElement(Layout)))
    expect(useStore.getState().sidebarOpen).toBe(false)
    useStore.setState({ sidebarOpen: true })
    expect(useStore.getState().sidebarOpen).toBe(true)
    closeKnowledgeForExternalNavigation()
    expect(useStore.getState().sidebarOpen).toBe(false)
    useStore.setState({ sidebarOpen: true })
    activate('ext:project/dashboard')
    expect(useStore.getState().sidebarOpen).toBe(false)
    expect(localStorage.getItem(key)).toBe('true')
    activate('inbox/a.md')
    expect(useStore.getState().sidebarOpen).toBe(true)
  } finally {
    act(() => root.unmount())
    useStore.setState(original, true)
    localStorage.removeItem(key)
    vi.unstubAllGlobals()
  }
})
