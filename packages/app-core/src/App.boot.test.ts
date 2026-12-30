// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('./components/Sidebar', () => ({ Sidebar: () => null }))
vi.mock('./components/NoteList', () => ({ NoteList: () => null }))
vi.mock('./components/TitleBar', () => ({ TitleBar: () => null }))
vi.mock('./components/PromptHost', () => ({ PromptHost: () => null }))
vi.mock('./components/ConfirmHost', () => ({ ConfirmHost: () => null }))
vi.mock('./components/DatePickerHost', () => ({ DatePickerHost: () => null }))
vi.mock('./components/PublishNoteHost', () => ({ PublishNoteHost: () => null }))
vi.mock('./components/CloudConflictReviewHost', () => ({ CloudConflictReviewHost: () => null }))
vi.mock('./components/CloudSettingsConflictHost', () => ({ CloudSettingsConflictHost: () => null }))
vi.mock('./components/ServerDirectoryPickerHost', () => ({ ServerDirectoryPickerHost: () => null }))
vi.mock('./components/ExcalidrawEmbedMenuHost', () => ({ ExcalidrawEmbedMenuHost: () => null }))
vi.mock('./components/ExtensionHost', () => ({ ExtensionRuntime: () => null }))
vi.mock('./components/ProjectDirectory', () => ({
  ProjectDirectoryView: ({ children }: { children?: unknown }) => children ?? null,
}))
vi.mock('./components/WorkspaceIdentity', () => ({
  ProjectIdentity: () => null,
  useHostProject: () => undefined,
}))
vi.mock('./components/WorktreeSwitcher', () => ({ WorktreeSwitcher: () => null }))
vi.mock('./components/sessions/ChatSide', () => ({ ChatSide: () => null }))
vi.mock('./components/Editor', () => ({ Editor: () => null }))
vi.mock('./components/VimNav', () => ({ VimNav: () => null }))
vi.mock('./components/EmptyVault', () => ({ EmptyVault: () => null }))
vi.mock('./components/OnboardingWizard', () => ({ OnboardingWizard: () => null }))
vi.mock('./lib/harper-runtime', () => ({ installHarperRuntime: () => () => {} }))
vi.mock('./lib/cloud-auto-sync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./lib/cloud-auto-sync')>()
  return {
    ...actual,
    ensureCloudAutoSyncStarted: () => {},
    stopCloudAutoSync: () => {},
  }
})
vi.mock('./lib/tray-runtime', () => ({
  loadKeepRunningInTray: async () => false,
  startTraySyncStatusReporter: () => () => {},
}))
vi.mock('./lib/web-workspace', () => ({
  webWorkspace: {
    mode: 'multi-project',
    scope: 'project',
    projectId: 'demo',
    deploymentBase: '/host',
    workspaceBase: '/host/p/demo',
    apiBase: '/host/p/demo/api',
    hostApiBase: '/host/api',
  },
  navigateWorkspace: vi.fn(async () => {}),
  listHostProjects: async () => ({ projects: [] }),
}))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

it('transitions web App from vault null to loaded without changing hook order (React #310)', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const noopUnsub = () => () => {}
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }))
  vi.stubGlobal('zen', {
    getAppInfo: () => ({ runtime: 'web', version: '0.0.0', platform: 'linux' }),
    getCapabilities: () => ({
      supportsRemoteWorkspace: false,
      supportsCloudPublishing: false,
      supportsBundles: false,
    }),
    onVaultChange: noopUnsub,
    onOpenSettings: noopUnsub,
    onOpenNoteRequested: noopUnsub,
    onFrameEscape: noopUnsub,
    notifyRendererReady: () => {},
    resolveVaultAssetUrl: (_root: string, path: string) => path,
    onAppUpdateState: noopUnsub,
    getAppUpdateState: async () => null,
    onWindowFocusChanged: noopUnsub,
    onMenuAction: noopUnsub,
    onGlobalQuickNote: noopUnsub,
    onDeepLink: noopUnsub,
    getConfig: async () => ({}),
    setConfig: async () => {},
    listCustomThemes: async () => [],
    listCustomCodeLanguages: async () => [],
    listOverrides: async () => [],
    onOverridesChanged: noopUnsub,
    onCustomThemesChanged: noopUnsub,
    setWindowTitle: () => {},
  })

  const { useStore } = await import('./store')
  const { useActivityBarPrefs } = await import('./lib/activity-bar-prefs')
  const { default: App } = await import('./App')
  const prevState = useStore.getState()
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    act(() => {
      useActivityBarPrefs.setState({ style: 'icon-text', size: 'small', position: 'left', hidden: false })
      useStore.setState({
        vault: null,
        initialized: false,
        workspaceTransitioning: false,
        workspaceSetupError: null,
        workspaceLoginRequired: false,
        hasCompletedOnboarding: true,
        zenMode: false,
        init: async () => {},
      })
    })
    await act(async () => {
      root.render(createElement(App))
    })
    expect(host.textContent).toContain('Loading server vault')

    await act(async () => {
      useStore.setState({
        vault: { id: 'demo', name: 'Demo Vault', path: '/demo' } as never,
        initialized: true,
        workspaceRestored: true,
      })
    })

    const grid = host.querySelector<HTMLElement>('.zn-workspace-grid')
    expect(grid).not.toBeNull()
    expect(grid?.dataset.activityBarPosition).toBe('left')
    expect(grid?.style.getPropertyValue('--zn-activity-bar-offset')).toBe('60px')
    expect(grid?.style.getPropertyValue('--zn-activity-bar-bottom-offset')).toBe('0px')
    expect(
      errSpy.mock.calls.flat().join(' '),
    ).not.toMatch(/Rendered more hooks|error #310/i)
  } finally {
    act(() => root.unmount())
    useStore.setState(prevState, true)
    useActivityBarPrefs.setState({ style: 'icon-text', size: 'medium', position: 'left', hidden: false })
  }
})
