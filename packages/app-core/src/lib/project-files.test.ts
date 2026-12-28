import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isForbiddenProjectPath, parseProjectTab, projectTab } from '@shared/workbench'
import {
  hasDirtyProjectFiles,
  loadProjectFile,
  projectFileKey,
  saveProjectFile,
  syncProjectPathMutation,
  useProjectFileStore,
} from './project-files'
import { useExtensions, makeExtensionAPI, isSidebarExtensionView } from '../components/ExtensionHost'
import { settleConfirmChoice, getConfirmRequest, subscribeConfirmRequests } from './confirm-requests'
import { useStore, workspaceHasUnsavedChanges } from '../store'
import { makeLeaf } from './pane-layout'

const target = {
  project_id: 'proj-1',
  checkout: '/repo/main',
  path: 'src/app.ts',
}

describe('projectTab & forbidden path guards', () => {
  it('rejects .maxa and .git paths plus traversal', () => {
    for (const bad of ['.maxa', '.maxa/AGENTS.md', '.git', '.git/HEAD', '../etc/passwd', '/abs/path', 'a\\b']) {
      expect(isForbiddenProjectPath(bad)).toBe(true)
      expect(() => projectTab({ ...target, path: bad })).toThrow()
      expect(parseProjectTab(`zen://project-file/proj-1/${encodeURIComponent('/repo/main')}/${encodeURIComponent(bad)}`)).toBeNull()
    }
    expect(isForbiddenProjectPath('.gitignore')).toBe(false)
    expect(isForbiddenProjectPath('.github/workflows/ci.yml')).toBe(false)
    const uri = projectTab({ ...target, line: 12 })
    expect(parseProjectTab(uri)).toEqual({ ...target, line: 12 })
  })
})

describe('useProjectFileStore, CAS conflict & Supervisor fallback', () => {
  beforeEach(() => {
    vi.stubGlobal('location', { origin: 'http://localhost', hash: '', pathname: '/p/demo/', search: '', href: 'http://localhost/p/demo/' })
    useProjectFileStore.setState({ files: {} })
    useExtensions.setState({
      loaded: true,
      globalExtensions: [],
      notice: '',
      extensions: [
        {
          name: 'project-admin',
          source: 'global',
          scope: 'project',
          apiBase: '/p/demo/api',
          service: true,
          error: null,
          views: [{ id: 'files', title: 'Files', slot: 'sidebar' }],
        },
      ],
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('loads editable text from extension service, tracks dirty state, and handles 409 VERSION_CONFLICT', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body))
        if (!body.force) {
          return new Response(
            JSON.stringify({
              code: 'VERSION_CONFLICT',
              version: 'v2',
              body: 'disk-v2',
              error: { code: 'VERSION_CONFLICT', message: 'conflict' },
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response(JSON.stringify({ version: 'v3', size: 7, mtime_ms: 123 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      expect(url).toContain('/p/demo/api/ext/project-admin/svc/file')
      return new Response(
        JSON.stringify({
          path: 'src/app.ts',
          kind: 'text',
          mime: 'text/typescript',
          language: 'typescript',
          size: 5,
          version: 'v1',
          content: 'hello',
          truncated: false,
          readonly: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    await loadProjectFile(target)
    const key = projectFileKey(target.project_id, target.checkout, target.path)
    expect(useProjectFileStore.getState().files[key]?.dirty).toBe(false)
    expect(hasDirtyProjectFiles()).toBe(false)

    useProjectFileStore.getState().updateContent(target, 'updated')
    expect(useProjectFileStore.getState().files[key]?.dirty).toBe(true)
    expect(workspaceHasUnsavedChanges()).toBe(true)

    const okFirst = await saveProjectFile(target)
    expect(okFirst).toBe(false)
    expect(useProjectFileStore.getState().files[key]?.conflict?.version).toBe('v2')

    const okForce = await saveProjectFile(target, { force: true })
    expect(okForce).toBe(true)
    expect(useProjectFileStore.getState().files[key]?.dirty).toBe(false)
    expect(useProjectFileStore.getState().files[key]?.baseVersion).toBe('v3')
    expect(useProjectFileStore.getState().files[key]?.conflict).toBeNull()
  })

  it('falls back to read-only supervisor endpoint when project-admin is disabled', async () => {
    useExtensions.setState({ extensions: [] })
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ path: 'src/app.ts', content: 'ro-content', truncated: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await loadProjectFile(target)
    const key = projectFileKey(target.project_id, target.checkout, target.path)
    expect(useProjectFileStore.getState().files[key]).toMatchObject({
      source: 'supervisor',
      readonly: true,
      readonlyReason: 'extension_disabled',
      content: 'ro-content',
    })
  })

  it('preserves 403 sensitive_file_protected error state', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'sensitive_file_protected', message: 'protected' } }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const envTarget = { ...target, path: '.env' }
    await loadProjectFile(envTarget)
    const key = projectFileKey(envTarget.project_id, envTarget.checkout, envTarget.path)
    expect(useProjectFileStore.getState().files[key]?.errorCode).toBe('sensitive_file_protected')
  })

  it('rewrites tabs/buffers on rename and keeps dirty buffer with diskDeleted on delete', async () => {
    const tabPath = projectTab(target)
    const leaf = makeLeaf([tabPath], tabPath)
    useStore.setState({
      paneLayout: leaf,
      activePaneId: leaf.id,
      selectedPath: tabPath,
      noteBackstack: [{ path: tabPath, cursorOffset: 0, scrollTop: 0 } as any],
      noteForwardstack: [{ path: tabPath, cursorOffset: 0, scrollTop: 0 } as any],
      closedTabStack: [{ paneId: leaf.id, path: tabPath, index: 0, pinned: false }],
    })
    const key = projectFileKey(target.project_id, target.checkout, target.path)
    useProjectFileStore.getState().setBuffer(key, {
      loading: false,
      content: 'edited',
      savedContent: 'orig',
      dirty: true,
    }, target)

    syncProjectPathMutation(target.project_id, {
      checkout: target.checkout,
      kind: 'rename',
      oldPath: 'src/app.ts',
      newPath: 'src/main.ts',
      isDir: false,
    })
    const renamedUri = projectTab({ ...target, path: 'src/main.ts' })
    const renamedKey = projectFileKey(target.project_id, target.checkout, 'src/main.ts')
    expect(useStore.getState().selectedPath).toBe(renamedUri)
    expect(useStore.getState().noteBackstack.map((e) => e.path)).toContain(renamedUri)
    expect(useStore.getState().noteForwardstack.map((e) => e.path)).toContain(renamedUri)
    expect(useStore.getState().closedTabStack.map((e) => e.path)).toContain(renamedUri)
    expect(useProjectFileStore.getState().files[renamedKey]?.dirty).toBe(true)

    syncProjectPathMutation(target.project_id, {
      checkout: target.checkout,
      kind: 'delete',
      oldPath: 'src/main.ts',
      isDir: false,
    })
    // Dirty tab stays open with diskDeleted banner; history/closed stacks drop deleted path.
    expect(useProjectFileStore.getState().files[renamedKey]?.diskDeleted).toBe(true)
    expect(useStore.getState().selectedPath).toBe(renamedUri)
    expect(useStore.getState().noteBackstack.map((e) => e.path)).not.toContain(renamedUri)
    expect(useStore.getState().noteForwardstack.map((e) => e.path)).not.toContain(renamedUri)
    expect(useStore.getState().closedTabStack.map((e) => e.path)).not.toContain(renamedUri)
  })

  it('prompts 3-choice confirmation when closing a dirty project file tab', async () => {
    const tabPath = projectTab(target)
    const leaf = makeLeaf([tabPath], tabPath)
    useStore.setState({ paneLayout: leaf, activePaneId: leaf.id, selectedPath: tabPath })
    const key = projectFileKey(target.project_id, target.checkout, target.path)
    useProjectFileStore.getState().setBuffer(key, {
      loading: false,
      content: 'edited',
      savedContent: 'orig',
      dirty: true,
    }, target)

    const unsub = subscribeConfirmRequests((req) => {
      if (req) settleConfirmChoice(req, 'cancel')
    })
    await useStore.getState().closeTabInPane(leaf.id, tabPath)
    unsub()
    expect(getConfirmRequest()).toBeNull()
    const afterCancel = useStore.getState().paneLayout
    expect(afterCancel.kind === 'leaf' ? afterCancel.tabs : []).toContain(tabPath)

    const unsubDiscard = subscribeConfirmRequests((req) => {
      if (req) settleConfirmChoice(req, 'alternate')
    })
    await useStore.getState().closeTabInPane(leaf.id, tabPath)
    unsubDiscard()
    const afterDiscard = useStore.getState().paneLayout
    expect(afterDiscard.kind === 'leaf' ? afterDiscard.tabs : []).not.toContain(tabPath)
    expect(useProjectFileStore.getState().files[key]).toBeUndefined()
  })
})

describe('ExtensionHost sidebar slot & api.workspace scope guards', () => {
  it('identifies sidebar views only on non-singleton valid extensions', () => {
    expect(
      isSidebarExtensionView(
        { name: 'project-admin', source: 'global', scope: 'project', error: null, views: [{ id: 'files', title: 'Files', slot: 'sidebar' }] },
        'files',
      ),
    ).toBe(true)
    expect(
      isSidebarExtensionView(
        { name: 'project-admin', source: 'global', scope: 'singleton', error: null, views: [{ id: 'files', title: 'Files', slot: 'sidebar' }] },
        'files',
      ),
    ).toBe(false)
  })

  it('rejects all api.workspace methods on singleton extensions', () => {
    const api = makeExtensionAPI({ name: 'global-tool', source: 'global', scope: 'singleton', error: null })
    expect(() => api.workspace.getWorktree()).toThrow('No project context: singleton has no implicit workspace')
    expect(() => api.workspace.openTreeSwitcher()).toThrow('No project context: singleton has no implicit workspace')
    expect(() => api.workspace.getActiveFile()).toThrow('No project context: singleton has no implicit workspace')
    expect(() => api.workspace.openFile({ checkout: '/repo', path: 'a.ts' })).toThrow('No project context: singleton has no implicit workspace')
    expect(() => api.workspace.syncPathMutation({ checkout: '/repo', kind: 'delete', oldPath: 'a.ts', isDir: false })).toThrow('No project context: singleton has no implicit workspace')
    expect(() => api.workspace.openView({ viewId: 'workbench' })).toThrow('No project context: singleton has no implicit workspace')
    expect(() => api.workspace.openChatSession({ sessionKey: 's1' })).toThrow('No project context: singleton has no implicit workspace')
    expect(() => api.workspace.openTerminal()).toThrow('No project context: singleton has no implicit workspace')
  })
})
