import { parseProjectDiffTab, parseProjectTab, projectTab } from '@shared/workbench'
import {
  extensionTabBasePath,
  isExtensionTabPath,
  isWorkbenchExtensionTabPath,
  replaceExtensionTabInLeaf,
} from './extension-path'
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
import { allLeaves, type PaneLayout, type PaneLeaf } from './pane-layout'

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

/** Canonical key identifying the same underlying tab resource across line/query variants. */
export function sameSourceTabKey(path: string | null | undefined): string | null {
  if (!path) return null
  if (isWorkbenchExtensionTabPath(path)) return extensionTabBasePath(path)
  const projectFile = parseProjectTab(path)
  if (projectFile) {
    return projectTab({
      project_id: projectFile.project_id,
      checkout: projectFile.checkout,
      path: projectFile.path,
    })
  }
  return null
}

/** Find an already-open leaf containing `path` (exact match first, then same-source key),
 *  preferring `preferredPaneId` on ties. */
export function findExistingTabLeaf(
  layout: PaneLayout,
  path: string,
  preferredPaneId?: string,
): PaneLeaf | null {
  const leaves = allLeaves(layout)
  const preferred = preferredPaneId ? leaves.find((l) => l.id === preferredPaneId) : undefined
  if (preferred?.tabs.includes(path)) return preferred
  const exact = leaves.find((l) => l.tabs.includes(path))
  if (exact) return exact
  const baseKey = sameSourceTabKey(path)
  if (!baseKey) return null
  if (preferred?.tabs.some((t) => sameSourceTabKey(t) === baseKey)) return preferred
  return leaves.find((l) => l.tabs.some((t) => sameSourceTabKey(t) === baseKey)) ?? null
}

/** Replace an existing same-source workbench or project-file tab in place while preserving
 *  tab position and pinned state. Returns null when no matching tab exists in `leaf`. */
export function replaceSameSourceTabInLeaf<
  T extends { tabs: string[]; pinnedTabs: string[]; activeTab: string | null; previewTab?: string | null },
>(leaf: T, nextPath: string, promotePreview = false): T | null {
  if (isWorkbenchExtensionTabPath(nextPath)) {
    return replaceExtensionTabInLeaf(leaf, nextPath, promotePreview)
  }
  const baseKey = sameSourceTabKey(nextPath)
  if (!baseKey) return null
  const existing = leaf.tabs.find((t) => sameSourceTabKey(t) === baseKey)
  if (!existing) return null
  const nextPreview =
    leaf.previewTab === existing ? (promotePreview ? null : nextPath) : leaf.previewTab
  if (existing === nextPath && leaf.activeTab === nextPath && leaf.previewTab === nextPreview) {
    return leaf
  }
  if (existing === nextPath) {
    return { ...leaf, activeTab: nextPath, previewTab: nextPreview }
  }
  return {
    ...leaf,
    tabs: leaf.tabs.map((t) => (t === existing ? nextPath : t)),
    pinnedTabs: leaf.pinnedTabs.map((t) => (t === existing ? nextPath : t)),
    previewTab: nextPreview,
    activeTab: nextPath,
  }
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
