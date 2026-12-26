import { parseProjectDiffTab, parseProjectTab } from '@shared/workbench'
import { isExtensionTabPath } from './extension-path'
import { isArchiveTabPath } from '@shared/archive'
import { isHelpTabPath } from '@shared/help'
import { isQuickNotesTabPath } from '@shared/quick-notes'
import { isTagsTabPath } from '@shared/tags'
import { isTasksTabPath } from '@shared/tasks'
import { isTrashTabPath } from '@shared/trash'
import { isWorkflowsTabPath } from '@shared/workflows-view'
import { isAtlasTabPath } from '@shared/atlas-view'
import { isScheduleTabPath } from '@shared/schedule'
import { isChatTabPath } from '@shared/web-chat'
import { isTerminalTabPath } from './project-terminal-state'
import { isWorkspaceTool } from '@shared/workspace-tools'
import { isDatabaseTabPath } from '@shared/databases'
import { isAssetsViewTabPath } from '@shared/assets-view'
import { isUnresolvedLinksTabPath } from '@shared/unresolved-links'
import { isAssetTabPath } from './asset-tabs'
import { isDiagramTabPath } from './diagram-tabs'
import { allLeaves, type PaneLayout } from './pane-layout'

export function isWorkspaceVirtualTabPath(path: string): boolean {
  return (
    !!parseProjectTab(path) ||
    !!parseProjectDiffTab(path) ||
    isExtensionTabPath(path) ||
    isQuickNotesTabPath(path) ||
    isTasksTabPath(path) ||
    isWorkflowsTabPath(path) ||
    isAtlasTabPath(path) ||
    isChatTabPath(path) ||
    isTerminalTabPath(path) ||
    isWorkspaceTool(path) ||
    isScheduleTabPath(path) ||
    isTagsTabPath(path) ||
    isHelpTabPath(path) ||
    isArchiveTabPath(path) ||
    isTrashTabPath(path) ||
    isAssetsViewTabPath(path) ||
    isUnresolvedLinksTabPath(path) ||
    isAssetTabPath(path) ||
    isDiagramTabPath(path) ||
    isDatabaseTabPath(path)
  )
}

/** Restore runs before the vault index exists (#564), so the snapshot's active
 *  tabs cannot be checked against a note list here: each path is read straight
 *  from disk, and a failed read prunes its tab. */
export function initialWorkspaceRestoreContentPaths(layout: PaneLayout): string[] {
  const seen = new Set<string>()
  const paths: string[] = []

  for (const leaf of allLeaves(layout)) {
    const path = leaf.activeTab
    if (!path || isWorkspaceVirtualTabPath(path) || seen.has(path)) {
      continue
    }
    seen.add(path)
    paths.push(path)
  }

  return paths
}

export function workspaceRestorePrefetchContentPaths(
  layout: PaneLayout,
  existingPaths: Set<string>,
  initiallyLoadedPaths: Set<string>
): string[] {
  const seen = new Set(initiallyLoadedPaths)
  const paths: string[] = []

  for (const leaf of allLeaves(layout)) {
    for (const path of leaf.tabs) {
      if (isWorkspaceVirtualTabPath(path) || !existingPaths.has(path) || seen.has(path)) {
        continue
      }
      seen.add(path)
      paths.push(path)
    }
  }

  return paths
}
