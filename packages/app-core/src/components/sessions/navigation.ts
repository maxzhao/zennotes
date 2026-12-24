import { t as tr } from '@shared/i18n'
import { showSide, useChatLayout } from './layout'
import { setSessionTitle } from './summary'
import { sessionMembershipChanged } from './session-list'
import { create } from 'zustand'
import type { SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import type { WebSession, CreateSession } from '@zennotes/bridge-contract/web-chat'
import { change, post } from '../supervisor/feed'
import { chatTabPath } from '@shared/web-chat'
import { selectedTree } from '@shared/workbench'
import { APPROVALS_TAB_PATH } from '@shared/workspace-tools'
import { allLeaves } from '../../lib/pane-layout'
import { closeKnowledgeDrawer } from '../../lib/knowledge-panel'
import { webWorkspace } from '../../lib/web-workspace'
import { useStore } from '../../store'

export const executionLabels = {
  get idle() { return tr('sessions.idle') },
  get queued() { return tr('sessions.queued') },
  get running() { return tr('sessions.running') },
  get waiting_ask() { return tr('nav.awaitingApproval') },
  get failed() { return tr('sessions.failed') },
} as const
export { useSessionTitles, setSessionTitle } from './summary'
export function sessionTitle(session: WebSession) {
  return session.display_title?.trim() || session.title?.trim() || tr('sessions.untitledSession')
}
export function canEditTitle(session: WebSession) {
  return (
    !session.protected &&
    session.origin_kind === 'manual' &&
    !session.locked_by_local_nvim &&
    session.action_permissions?.can_send
  )
}
export async function renameSession(endpoint: string, key: string, title: string) {
  const updated = await change<Partial<WebSession>>(endpoint, 'PATCH', { title })
  setSessionTitle(key, updated?.title || title)
}
const TREE_SELECTION_KEY = 'zen:worktree-selection:v1'

function isSafeProjectId(projectId: string) {
  return !!projectId && projectId !== '__proto__' && projectId !== 'constructor' && projectId !== 'prototype'
}

function readSavedTrees(): Record<string, string> {
  const result: Record<string, string> = Object.create(null)
  try {
    const raw = JSON.parse(localStorage.getItem(TREE_SELECTION_KEY) ?? 'null')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result
    for (const [projectId, checkout] of Object.entries(raw)) {
      if (isSafeProjectId(projectId) && typeof checkout === 'string' && checkout) {
        result[projectId] = checkout
      }
    }
  } catch {
    // Storage may be disabled or contain invalid JSON.
  }
  return result
}

export function getSavedTree(projectId?: string): string | undefined {
  if (!projectId || !isSafeProjectId(projectId)) return undefined
  const saved = readSavedTrees()
  return Object.hasOwn(saved, projectId) ? saved[projectId] : undefined
}

function saveTree(projectId: string, checkout: string) {
  if (!isSafeProjectId(projectId) || !checkout) return
  try {
    const next = readSavedTrees()
    next[projectId] = checkout
    localStorage.setItem(TREE_SELECTION_KEY, JSON.stringify(next))
  } catch {
    // Storage may be disabled or full. The in-memory selection still works.
  }
}

export function resolveTree(
  project?: SupervisorProject,
  selection?: { projectId?: string; checkout?: string },
) {
  if (!project) return undefined
  if (selection?.projectId === project.project_id && selection.checkout) {
    return selectedTree(project, selection)
  }
  const saved = getSavedTree(project.project_id)
  return selectedTree(project, saved ? { projectId: project.project_id, checkout: saved } : undefined)
}

function initialTreeSelection(): { projectId?: string; checkout?: string } {
  if (webWorkspace?.scope !== 'project' || !webWorkspace.projectId) return {}
  const checkout = getSavedTree(webWorkspace.projectId)
  return checkout ? { projectId: webWorkspace.projectId, checkout } : {}
}

// A selection changes the list and creation default, never an open tab's checkout.
export const useTreeSelection = create<{ projectId?: string; checkout?: string }>(() => initialTreeSelection())
export function setTreeSelection(projectId: string, checkout?: string) {
  if (checkout) saveTree(projectId, checkout)
  useTreeSelection.setState({ projectId, checkout })
}
export function selectTree(projectId: string, checkout?: string) {
  setTreeSelection(projectId, checkout)
  useStore.setState({ sidebarPanel: 'sessions', sidebarOpen: true })
}
export function focus(path: string) {
  useStore.setState({ projectDirectoryOpen: false })
  const state = useStore.getState()
  const pane = allLeaves(state.paneLayout).find((l) => l.tabs.includes(path))
  void state.openNoteInPane(pane?.id ?? state.activePaneId, path)
  closeKnowledgeDrawer()
}
export function openChatTab(key: string, title?: string) {
  if (!key) return
  setSessionTitle(key, title)
  if (useChatLayout.getState().sides[key]) {
    useStore.setState({ projectDirectoryOpen: false })
    showSide(key)
  } else {
    useChatLayout.setState({ sideFocused: false })
    focus(chatTabPath(key))
  }
}
export const useApprovalSelection = create<{ id: string; all: boolean }>(() => ({ id: '', all: false }))
export function openApprovals(id = '', all = false) {
  useApprovalSelection.setState({ id, all })
  focus(APPROVALS_TAB_PATH)
}
export const useCronSelection = create<{ id: string | null }>(() => ({ id: null }))
export function openScheduleRule(_global: boolean, id: string) {
  useCronSelection.setState({ id })
}

export async function forkSession(endpoint: string, upToCycle?: number) {
  const fork = await post<WebSession>(endpoint + '/fork', { up_to_cycle: upToCycle })
  sessionMembershipChanged()
  return fork
}

export const useComposerFocus = create<{ key?: string }>(() => ({}))
export async function createSession(base: string, body: CreateSession, close: () => void) {
  const result = await post<{ session_key?: string; thread_key?: string; title?: string }>(
    base + '/sessions',
    body,
  )
  const key = result.session_key || result.thread_key
  if (!key) throw Error(tr('sessions.missingSessionID'))
  sessionMembershipChanged()
  close()
  if (body.session_kind !== 'auto') useComposerFocus.setState({ key })
  openChatTab(key, result.title)
}
