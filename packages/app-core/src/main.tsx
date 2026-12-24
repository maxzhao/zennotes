import { subscribeToPreferences, useStore } from './store'
import { localePreference, setLocale } from '@shared/i18n'
import { usePreferences, startPreferences } from './lib/server-preferences'
import { workspaceUi } from './lib/workspace-ui-state'
import { findTheme, resolveAuto } from './lib/themes'
import React, { lazy, Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { webWorkspace } from './lib/web-workspace'
const GlobalWorkspace = lazy(() => import('./components/GlobalWorkspace').then(module => ({ default: module.GlobalWorkspace })))
import './styles/index.css'

export { requestCloudAutoSync } from './lib/cloud-auto-sync'

const FloatingNoteApp = lazy(async () => {
  const module = await import('./components/FloatingNoteApp')
  return { default: module.FloatingNoteApp }
})

const QuickCaptureApp = lazy(async () => {
  const module = await import('./components/QuickCaptureApp')
  return { default: module.QuickCaptureApp }
})

const ExternalFileApp = lazy(async () => {
  const module = await import('./components/ExternalFileApp')
  return { default: module.ExternalFileApp }
})

export function renderZenNotesApp(root: HTMLElement): void {
  setLocale(localePreference(usePreferences.getState().effective.locale))
  if (window.zen.getAppInfo().runtime === 'web') {
    subscribeToPreferences()
    const { themeMode, themeId, themeFamily } = useStore.getState()
    const id = themeMode === 'auto' ? resolveAuto(themeFamily, matchMedia('(prefers-color-scheme: dark)').matches, themeId) : themeId
    document.documentElement.dataset.theme = id
    document.documentElement.dataset.themeMode = findTheme(id).mode
    startPreferences()
    const restore = () => void workspaceUi.load().catch(() => {})
    restore()
    window.addEventListener('zn:preferences-refresh', restore)
    window.addEventListener('pagehide', () => { void workspaceUi.flush() })
  }
  const params = new URLSearchParams(window.location.search)
  const isFloating = params.get('floating') === '1'
  const isQuickCapture = params.get('quickCapture') === '1'
  const isExternalFile = params.get('externalFile') !== null
  const floatingNotePath = params.get('note')

  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <Suspense fallback={null}>
        {webWorkspace.mode === 'multi-project' && webWorkspace.scope === 'global' ? (
          <GlobalWorkspace />
        ) : isQuickCapture ? (
          <QuickCaptureApp />
        ) : isExternalFile ? (
          <ExternalFileApp />
        ) : isFloating && floatingNotePath ? (
          <FloatingNoteApp notePath={floatingNotePath} />
        ) : (
          <App />
        )}
      </Suspense>
    </React.StrictMode>
  )
}
