import { t as tr } from '@shared/i18n'
import { useState } from 'react'
import type { ProjectRecipe, RecipeCatalog } from '@zennotes/bridge-contract/supervisor'
import { recipeExec } from '@shared/workbench'
import { buildWorkbenchCommands, type Command } from '../../lib/commands'
import { useStore } from '../../store'
import { useProjectTerminal, isProjectTerminalSupported } from '../../lib/project-terminal-state'
import { enc, post, query, useRead } from '../supervisor/feed'
import { currentChat, moveMain, moveSide, toggleRoster, useChatLayout } from './layout'
import { existingChannel, isMeeting } from './channel'
import { forkSession, openApprovals, openChatTab, useApprovalSelection } from './navigation'
import { isGlobalApprovalProjectId } from './scope'
import { copySessionIdText, resolveSessionCopyPayload } from './session-id'
import { askKey, useSettled } from './summary'
import { panel, useWorktree } from './workbench'

export type RecipeCommand = Command & { recipe: ProjectRecipe; execute: (args: string[]) => Promise<void> }
export async function executeRecipe(
  base: string,
  projectId: string,
  checkout: string,
  name: string,
  args: string[],
) {
  const result = await post<{ instance_id?: string; title?: string }>(
    base + '/project-terminal/exec', recipeExec(projectId, checkout, name, args),
  )
  useProjectTerminal.getState().connect(result.instance_id || null, result.title || `just ${name}`)
}
export function useWorkbenchCommands() {
  const { project, tree, base, overview, global } = useWorktree()
  const settled = useSettled()
  const side = useChatLayout((s) => s.visible)
  const [key] = useState(() => currentChat() || side)
  const channel = key ? existingChannel(key) : undefined
  const view = channel?.state.getState()
  const session = view?.session
  const recipesAllowed =
    !!project && !!tree && project.automation_tier !== 'observe' && isProjectTerminalSupported()
  const recipes = useRead<RecipeCatalog>(
    recipesAllowed && project && tree
      ? query(`${base}/projects/${enc(project.project_id)}/commands`, { checkout: tree.path })
      : '',
  )
  if (!overview) return { commands: [] as Command[], error: undefined }
  const pending = overview.needs_you.filter(
    (card) =>
      card.status === 'pending' &&
      !settled.has(askKey(card.request_id)) &&
      (!global || isGlobalApprovalProjectId(card.project_id)),
  )
  const occupant = tree?.occupancy
  const commands = buildWorkbenchCommands({
    chat: () => panel('chat'),
    meeting: () => panel('meeting'),
    auto: () => panel('auto'),
    sessions: () => {
      useStore.setState({ sidebarPanel: 'sessions', sidebarOpen: true, projectDirectoryOpen: false })
    },
    copySessionId:
      !!key &&
      (() => {
        void copySessionIdText(
          resolveSessionCopyPayload(key, {
            saveId: view?.info.saveId,
            leafSaveId: session?.leaf_save_id,
          }),
        )
      }),
    stop:
      !!channel &&
      !!view?.running &&
      !!session?.action_permissions.can_cancel &&
      (async () => {
        await channel.cancel()
      }),
    fork:
      !!channel &&
      !!session?.action_permissions.can_send &&
      !view?.running &&
      !session.protected &&
      !isMeeting(channel.key, view) &&
      (async () => {
        const fork = await forkSession(channel.url)
        openChatTab(fork.session_key, fork.title)
      }),
    trees: !!project && (() => panel('trees')),
    occupant: !!occupant && (() => openChatTab(occupant.session_key, occupant.title || undefined)),
    diff: !!tree && (() => panel('diff')),
    terminal: isProjectTerminalSupported() && (() => useProjectTerminal.getState().setOpen(true)),
    dock: !!key && (() => moveSide(key, 'dock')),
    overlay: !!key && (() => moveSide(key, 'overlay')),
    main: !!side && (() => moveMain(side)),
    roster: !!key && isMeeting(key, view) && (() => toggleRoster(key)),
    settings: () => useStore.getState().setSettingsOpen(true),
    approvals: () => openApprovals(),
    next:
      !!pending.length &&
      (() => {
        const index = pending.findIndex((item) => item.request_id === useApprovalSelection.getState().id)
        openApprovals(pending[(index + 1) % pending.length].request_id)
      }),
    projects: () => {
      useStore.setState({ projectDirectoryOpen: true })
    },
    governance: !!project && (() => panel('governance')),
  })
  if (recipesAllowed && project && tree && recipes.data?.just_available && recipes.data.checkout === tree.path)
    for (const recipe of recipes.data?.recipes ?? []) {
      const execute = (args: string[]) =>
        executeRecipe(base, project.project_id, tree.path, recipe.name, args)
      const entry: RecipeCommand = {
        id: `just.${project.project_id}.${tree.path}.${recipe.name}`,
        category: tr('sessions.projectRecipes'),
        title: `just ${recipe.name}`,
        keywords: recipe.doc ?? undefined,
        run: () => execute([]),
        recipe,
        execute,
      }
      commands.push(entry)
    }
  return { commands, error: recipes.error }
}
