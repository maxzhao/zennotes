import { t as tr } from '@shared/i18n'
import { copyCurrentContext, toggleGrabMode } from './context-copy'
import { createCanvas } from './canvas-actions'
import { useMaxaPanels, translateNote, translationAllowed } from './maxa-panels'
/**
 * Command registry for the app's Cmd+Shift+P palette.
 *
 * `buildCommands()` is called once every time the palette opens, so
 * each command's `title`, `when`, and keyboard-shortcut display
 * reflect the store state at that moment (toggle labels flip, context-
 * sensitive commands like "Unarchive" only show up when applicable).
 */
import { requestAgentEditReview } from './agent-review-runtime'
import {
  isTagsViewActive,
  isTasksViewActive,
  isTrashViewActive,
  isUnresolvedLinksViewActive,
  useStore
} from '../store'
import { openLinkPopoverAtCursor } from './link-popover-open'
import { confirmApp } from './confirm-requests'
import { requestSettingsTarget } from './settings-navigation'
import { hideWindowToTray, useTrayStore } from './tray-runtime'
import { promptApp } from './prompt-requests'
import { captureNavigationContext } from './navigation-context'
import { buildMoveNotePrompt, moveNoteVocabulary, parseMoveNoteTarget } from './move-note'
import { focusPaneInDirection } from './pane-nav'
import { focusSidebarPanel } from './sidebar-focus'
import { findLeaf } from './pane-layout'
import { getTabStepTarget, stepActiveTab } from './buffer-navigation'
import { requestPaneMode } from './pane-mode'
import { resolveQuickNoteTitle } from './quick-note-title'
import { forwardTaskWithPicker, taskAtEditorCursor } from './forward-task'
import { canManageWorkflows } from './workflow-workspace'
import { toggleCheckbox } from './cm-toggle-checkbox'
import { isProjectTerminalSupported, useProjectTerminal } from './project-terminal-state'
import { toggleWorktreeBar } from '../components/WorktreeSwitcher'
import { OPEN_CREATE_MENU_EVENT } from '../components/create/GlobalCreateMenu'
import { useActivityBarPrefs } from './activity-bar-prefs'
import { webWorkspace } from './web-workspace'
import {
  harperAddWordAtCursor,
  harperApplyFirstSuggestion,
  harperIgnoreAtCursor,
  harperNextSuggestion,
  harperOpenSuggestions,
  harperPreviousSuggestion
} from './cm-harper'
import { harperEditorConfig, harperSupported } from './harper-runtime'
import { reflowParagraph } from './cm-reflow'
import { convertTableToDatabase } from './table-to-database'
import { csvPathFromDatabaseTab } from '@shared/databases'
import { canRenameVault, renameVaultWithPrompt } from './rename-vault'
import { promptImageWidth } from './image-resize'
import { copyLinkAtCursor } from './link-copy'
import { getKeymapDisplay, getLeaderChordDisplay, formatKeymapBinding, type KeymapId } from './keymaps'
import { dispatchKeyboardContextMenu, findTabContextMenuTarget } from './keyboard-context-menu'
import { resolveSystemFolderLabels } from './system-folder-labels'
import { isCalendarToggleAvailable, noteFolderSubpath } from './vault-layout'
import { runWorkflowById } from './workflow-trigger'
import { requestPublishNote } from './publish-note-requests'
import {
  hasCloudVaultRemovalNotice,
  hasPendingCloudReview,
  openPendingCloudReview
} from './cloud-auto-sync'
import { DEMO_TOUR_START_PATH, isDemoTourStartPath } from '@shared/demo-tour'

const APP_WEBSITE_URL = 'https://zennotes.org'
const APP_DISCORD_URL = 'https://discord.gg/W4fWzapKS6'
const APP_REPOSITORY_URL = 'https://github.com/ZenNotes/zennotes'
const APP_RELEASES_URL = 'https://github.com/ZenNotes/zennotes/releases/latest'
const APP_ISSUES_URL = 'https://github.com/ZenNotes/zennotes/issues'

type FoldCommand = 'foldAtCursor' | 'unfoldAtCursor' | 'foldAllOutline' | 'unfoldAll'

async function runFoldCommand(command: FoldCommand): Promise<void> {
  const view = useStore.getState().editorViewRef
  if (!view) return
  if (command === 'unfoldAll') {
    const language = await import('@codemirror/language')
    language.unfoldAll(view)
  } else {
    // Headings and list items alike (#848); loaded on demand like the
    // editor itself.
    const folding = await import('./cm-heading-fold')
    folding[command](view)
  }
  view.focus()
}

export interface Command {
  /** Stable identifier — used as React key and for analytics. */
  id: string
  /** Display title. */
  title: string
  /** Category shown as a leading prefix ("Note", "View", etc.). */
  category: string
  /** Extra search terms, e.g. synonyms the user might type. */
  keywords?: string
  /** Optional keybinding to render on the right of the row. */
  shortcut?: string
  /** When false, the command is filtered out of the palette. */
  when?: () => boolean
  /** Runs when the user picks this entry. Async is fine. */
  run: () => void | Promise<void>
}

export function buildCommands(options?: { includeUnavailable?: boolean }): Command[] {
  const getState = (): ReturnType<typeof useStore.getState> => useStore.getState()
  const labels = () => resolveSystemFolderLabels(getState().systemFolderLabels)
  const pathLabel = (): string =>
    getState().workspaceMode === 'remote' ? tr('editor.serverPath') : tr('editor.absolutePath')
  const shortcut = (id: KeymapId): string => getKeymapDisplay(getState().keymapOverrides, id)
  // A chord with an unbound step cannot be pressed, so the palette shows no
  // key for it rather than half a sequence.
  const chord = (...ids: KeymapId[]): string => {
    const parts = ids.map(shortcut)
    return parts.every(Boolean) ? parts.join(' ') : ''
  }
  const leaderShortcut = (id: KeymapId): string =>
    getLeaderChordDisplay(getState().keymapOverrides, id)
  const paneShortcut = (id: KeymapId): string => chord('vim.panePrefix', id)
  const searchShortcut = (): string => {
    const state = getState()
    const primary = shortcut('global.searchNotes')
    if (state.vimMode) return primary
    return [primary, shortcut('global.searchNotesNonVim')].filter(Boolean).join(' / ')
  }
  const openExternal = (url: string): void => {
    window.open(url, '_blank')
  }
  const isActiveNoteFavorite = (): boolean => {
    const state = getState()
    return !!state.activeNote && state.vaultSettings.favorites.includes(state.activeNote.path)
  }
  const cmds: Command[] = [
    { id: 'context.copy', title: tr('editor.copyContext'), category: tr('editor.context'), shortcut: formatKeymapBinding('Mod+Alt+C', 'shortcut'), run: copyCurrentContext },
    { id: 'context.grab', title: tr('editor.toggleGrabMode'), category: tr('editor.context'), shortcut: formatKeymapBinding('Mod+Alt+G', 'shortcut'), run: toggleGrabMode },
    { id: 'canvas.new', title: tr('editor.newCanvas'), category: tr('editor.canvas'), when: () => !!window.zen.createCanvas, run: () => createCanvas() },
    { id: 'view.recent', title: tr('editor.openRecent'), category: tr('editor.view'), shortcut: shortcut('global.openRecent'), keywords: 'recent files quick open', run: () => { useMaxaPanels.setState({ recent: true }) } },
    { id: 'note.translate', title: tr('editor.translate'), category: tr('editor.note'), when: () => !!window.zen.translateNote && !!window.zen.translationCacheStatus && translationAllowed(getState().selectedPath ?? ''), run: () => translateNote(getState().selectedPath!) },
    ...(['group', 'jump-group', 'export'] as const).map((action) => ({ id: 'canvas.' + action, title: action === 'group' ? tr('editor.createGroup') : action === 'jump-group' ? tr('editor.jumpToGroup') : tr('editor.exportAsImage'), category: tr('editor.canvas'), when: () => !!getState().selectedPath?.endsWith('.canvas'), run: () => { window.dispatchEvent(new CustomEvent('zen:canvas-command', { detail: action })) } }))
  ]

  /* ---------------- Note actions ---------------- */
  cmds.push(
    {
      id: 'note.new.quick',
      title: tr('editor.newQuickNote'),
      category: tr('editor.note'),
      shortcut: shortcut('global.newQuickNote'),
      keywords: 'scratch capture jot',
      run: () => {
        const s = getState()
        const title = resolveQuickNoteTitle(
          s.notes,
          s.quickNoteDateTitle,
          s.quickNoteTitlePrefix ?? undefined
        )
        return s.createAndOpen('quick', '', { title, focusTitle: true })
      }
    },
    {
      id: 'note.new.inbox',
      title:
        getState().vaultSettings.primaryNotesLocation === 'root'
          ? tr('editor.newNoteInVaultRoot')
          : tr('editor.newNoteIn0', {0: labels().inbox}),
      category: tr('editor.note'),
      keywords: 'create add write',
      run: () => getState().createAndOpen('inbox', '', { focusTitle: true })
    },
    {
      id: 'database.new',
      title: tr('editor.newDatabase'),
      category: tr('editor.note'),
      keywords: 'database table csv records spreadsheet board kanban base',
      run: () => void getState().newDatabase()
    },
    {
      id: 'task.new',
      title: tr('editor.newTask'),
      category: tr('editor.note'),
      keywords: 'task todo checkbox tasknotes taskforge new add create file due priority',
      run: () => void getState().newTaskFile()
    },
    {
      id: 'task.new.folder',
      title: tr('editor.newTaskInFolder'),
      category: tr('editor.note'),
      keywords: 'task todo new create folder project location directory organize where place',
      run: () => void getState().newTaskFileInChosenFolder()
    },
    {
      id: 'note.daily.today',
      title: tr('editor.openTodaySDailyNote'),
      category: tr('editor.note'),
      keywords: 'daily journal date today log',
      shortcut: leaderShortcut('vim.leaderDailyNote'),
      when: () => getState().vaultSettings.dailyNotes.enabled,
      run: () => getState().openTodayDailyNote()
    },
    {
      id: 'note.daily.rollover',
      title: tr('editor.rollOverUnfinishedTasksToToday'),
      category: tr('editor.note'),
      keywords: 'daily tasks rollover roll over migrate unfinished carry forward today',
      when: () => getState().vaultSettings.dailyNotes.enabled,
      run: () => {
        void getState().rolloverUnfinishedTasksIntoToday({ force: true, open: true })
      }
    },
    {
      id: 'note.weekly.thisWeek',
      title: tr('editor.openThisWeekSNote'),
      category: tr('editor.note'),
      keywords: 'weekly week review date log',
      shortcut: leaderShortcut('vim.leaderWeeklyNote'),
      when: () => getState().vaultSettings.weeklyNotes.enabled,
      run: () => getState().openThisWeekWeeklyNote()
    },
    {
      id: 'note.monthly.thisMonth',
      title: tr('editor.openThisMonthSNote'),
      category: tr('editor.note'),
      keywords: 'monthly month review reflection date log',
      shortcut: leaderShortcut('vim.leaderMonthlyNote'),
      when: () => getState().vaultSettings.monthlyNotes.enabled,
      run: () => getState().openThisMonthMonthlyNote()
    },
    {
      id: 'template.create',
      title: tr('editor.newNoteFromTemplate'),
      category: tr('editor.note'),
      keywords: 'template scaffold adr rfc meeting daily weekly boilerplate new',
      shortcut:
        shortcut('global.newNoteFromTemplate') ||
        (getState().vimMode ? leaderShortcut('vim.leaderTemplatePicker') : undefined),
      run: () => getState().setTemplatePaletteOpen(true)
    },
    {
      id: 'template.insert',
      title: tr('editor.insertTemplateIntoCurrentNote'),
      category: tr('editor.note'),
      keywords: 'template insert apply into current note scaffold fill',
      shortcut:
        shortcut('global.insertTemplate') ||
        (getState().vimMode ? leaderShortcut('vim.leaderInsertTemplate') : undefined),
      when: () => !!getState().activeNote,
      run: () => getState().openTemplatePaletteForInsert()
    },
    {
      id: 'mermaid.new',
      title: tr('editor.newMermaidDiagram'),
      category: tr('editor.canvas'),
      keywords: 'mermaid mmd flowchart sequence diagram 图表',
      run: () => getState().createMermaidAndOpen()
    },
    {
      id: 'drawing.new',
      title: tr('editor.newDrawing'),
      category: tr('editor.note'),
      keywords: 'excalidraw drawing diagram sketch create new canvas',
      run: () => void getState().newDrawing()
    },
    {
      id: 'embed.drawing.existing',
      title: tr('editor.embedExistingDrawing'),
      category: tr('editor.note'),
      keywords: 'excalidraw drawing diagram sketch insert embed image picture canvas',
      when: () => !!getState().activeNote,
      run: () => getState().setEmbedDrawingPaletteOpen(true)
    },
    {
      id: 'embed.drawing.new',
      title: tr('editor.embedNewDrawing'),
      category: tr('editor.note'),
      keywords: 'excalidraw drawing diagram sketch create new insert embed canvas',
      when: () => !!getState().activeNote,
      run: () => void getState().embedNewDrawing()
    },
    {
      id: 'note.publish',
      title: tr('editor.publishNote2'),
      category: tr('editor.note'),
      keywords: 'share public link web cloud update',
      when: () => {
        const note = getState().activeNote
        return window.zen.getCapabilities().supportsCloudSync === true
          && note !== null
          && note.folder !== 'trash'
      },
      run: () => {
        const note = getState().activeNote
        if (note) requestPublishNote(note)
      }
    },
    {
      id: 'template.removeBuiltins',
      title: tr('editor.removeBuiltInTemplates'),
      category: tr('editor.note'),
      keywords: 'template built-in builtin remove hide delete clear shipped default',
      when: () => !getState().hideBuiltinTemplates,
      run: async () => {
        const ok = await confirmApp({
          title: tr('settings.removeAllBuiltInTemplates'),
          description:
            tr('settings.theShippedTemplatesWillBeHiddenFrom'),
          confirmLabel: tr('settings.remove'),
          danger: true
        })
        if (!ok) return
        getState().setHideBuiltinTemplates(true)
      }
    },
    {
      id: 'template.restoreBuiltins',
      title: tr('editor.restoreBuiltInTemplates'),
      category: tr('editor.note'),
      keywords: 'template built-in builtin restore bring back show shipped default',
      when: () => getState().hideBuiltinTemplates,
      run: () => getState().setHideBuiltinTemplates(false)
    },
    {
      id: 'template.saveCurrent',
      title: tr('editor.saveCurrentNoteAsTemplate'),
      category: tr('editor.note'),
      keywords: 'template save custom create from note',
      when: () => !!getState().activeNote,
      run: () => getState().saveActiveNoteAsTemplate()
    },
    {
      id: 'note.new.here',
      title: tr('editor.newNoteInCurrentFolder'),
      category: tr('editor.note'),
      shortcut: shortcut('global.newNoteHere'),
      keywords: 'create add write',
      when: () => {
        const s = getState()
        if (isTrashViewActive(s)) return false
        if (s.activeNote && s.activeNote.folder !== 'trash') return true
        return s.view.kind === 'folder' && s.view.folder !== 'trash'
      },
      run: () => getState().createNoteInCurrentFolder()
    },
    {
      id: 'note.save',
      title: tr('editor.saveNote'),
      category: tr('editor.note'),
      shortcut: ':w',
      keywords: 'persist write',
      when: () => !!getState().selectedPath,
      run: () => getState().persistActive()
    },
    {
      id: 'note.format',
      title: tr('editor.formatMarkdown'),
      category: tr('editor.note'),
      shortcut: ':format',
      keywords: 'prettier',
      when: () => !!getState().selectedPath,
      run: () => getState().formatActiveNote()
    },
    {
      id: 'note.rename',
      title: tr('editor.renameNote2'),
      category: tr('editor.note'),
      when: () => !!getState().activeNote,
      run: async () => {
        const isCurrent = captureNavigationContext()
        const active = getState().activeNote
        if (!active) return
        const next = await promptApp({
          title: tr('editor.renameNote'),
          initialValue: active.title,
          okLabel: tr('editor.rename2')
        })
        if (next && next !== active.title && isCurrent() && getState().selectedPath === active.path)
          await getState().renameActive(next)
      }
    },
    {
      id: 'note.favorite',
      // The sidebar row's context menu was the only mouse route and the
      // leader chord the only keyboard one; the palette gives every host,
      // phones included, a way to fill the Favorites section on Home. (#810)
      title: isActiveNoteFavorite() ? tr('editor.removeNoteFromFavorites') : tr('editor.addNoteToFavorites'),
      category: tr('editor.note'),
      keywords: 'favourite star bookmark home sidebar',
      shortcut: chord('vim.leaderPrefix', 'vim.leaderNoteActions', 'vim.leaderToggleFavorite'),
      when: () => {
        const active = getState().activeNote
        return !!active && active.folder !== 'trash'
      },
      run: () => getState().toggleFavoriteActiveNote()
    },
    {
      id: 'note.archive',
      title: tr('editor.moveNoteTo0', {0: labels().archive}),
      category: tr('editor.note'),
      when: () => {
        const f = getState().activeNote?.folder
        return f === 'inbox' || f === 'quick'
      },
      run: () => getState().archiveActive()
    },
    {
      id: 'note.unarchive',
      title: tr('editor.unarchiveNote'),
      category: tr('editor.note'),
      when: () => getState().activeNote?.folder === 'archive',
      run: () => getState().unarchiveActive()
    },
    {
      id: 'note.trash',
      title: tr('editor.moveNoteTo0', {0: labels().trash}),
      category: tr('editor.note'),
      keywords: 'delete',
      when: () => !!getState().activeNote && getState().activeNote?.folder !== 'trash',
      run: () => getState().trashActive()
    },
    {
      id: 'note.restore',
      title: tr('editor.restoreNoteFrom0', {0: labels().trash}),
      category: tr('editor.note'),
      when: () => getState().activeNote?.folder === 'trash',
      run: () => getState().restoreActive()
    },
    {
      id: 'note.delete-permanently',
      title: tr('editor.deleteNotePermanently'),
      category: tr('editor.note'),
      keywords: 'trash purge forever remove',
      when: () => getState().activeNote?.folder === 'trash',
      run: () => getState().deleteActivePermanently()
    },
    {
      id: 'note.copy-wikilink',
      title: tr('editor.copyNoteAsWikilink'),
      category: tr('editor.note'),
      keywords: 'link clipboard',
      when: () => !!getState().activeNote,
      run: async () => {
        const active = getState().activeNote
        if (!active) return
        const title = active.title || active.path.split('/').pop()?.replace(/\.md$/i, '') || ''
        window.zen.clipboardWriteText(`[[${title}]]`)
      }
    },
    {
      id: 'note.copy-markdown',
      title: tr('editor.copyNoteAsMarkdown'),
      category: tr('editor.note'),
      keywords: 'copy clipboard markdown source document whole content text yank',
      when: () => !!getState().activeNote,
      run: async () => {
        await getState().copyActiveNoteAsMarkdown()
      }
    },
    {
      id: 'note.copy-html',
      title: tr('editor.copyNoteAsHTMLForEmail'),
      category: tr('editor.note'),
      keywords: 'copy clipboard html email rich mail paste share formatted',
      when: () => !!getState().activeNote,
      run: async () => {
        await getState().copyActiveNoteAsHtml()
      }
    },
    {
      id: 'note.export-pdf',
      title: tr('editor.exportNoteAsPDF'),
      category: tr('editor.note'),
      shortcut: shortcut('global.exportNotePdf'),
      keywords: 'save print pdf export',
      when: () =>
        !!getState().activeNote &&
        (window.zen.getCapabilities().supportsLocalFilesystemPickers ||
          window.zen.getAppInfo().runtime === 'web'),
      run: async () => {
        await getState().exportActiveNotePdf()
      }
    },
    {
      id: 'note.export-docx',
      title: tr('editor.exportNoteAsWordDocument'),
      category: tr('editor.note'),
      keywords: 'save word docx doc export office editable',
      // Desktop-only: the serializer embeds local images from the main
      // process, which the web app has no access to.
      when: () =>
        !!getState().activeNote &&
        getState().workspaceMode !== 'remote' &&
        window.zen.getAppInfo().runtime === 'desktop' &&
        typeof window.zen.exportNoteDocx === 'function',
      run: async () => {
        await getState().exportActiveNoteDocx()
      }
    },
    {
      id: 'note.copy-path',
      title: tr('editor.copyNotePath'),
      category: tr('editor.note'),
      keywords: 'clipboard relative vault',
      when: () => !!getState().activeNote,
      run: async () => {
        const active = getState().activeNote
        if (!active) return
        window.zen.clipboardWriteText(active.path)
      }
    },
    {
      id: 'note.copy-absolute-path',
      title: tr('editor.copyNote0', {0: pathLabel()}),
      category: tr('editor.note'),
      keywords: 'clipboard full system file server path',
      when: () => !!getState().activeNote && !!getState().vault?.root,
      run: async () => {
        const s = getState()
        if (!s.activeNote || !s.vault) return
        // vault.root is the OS-native absolute path; note.path is POSIX
        // vault-relative. Joining with the platform separator keeps the
        // output pasteable into Finder/Explorer/terminal as-is.
        const sep = s.vault.root.includes('\\') ? '\\' : '/'
        const segments = s.activeNote.path.split('/').filter(Boolean)
        window.zen.clipboardWriteText(
          [s.vault.root.replace(/[\\/]+$/, ''), ...segments].join(sep)
        )
      }
    },
    {
      id: 'folder.copy-path',
      title: tr('editor.copyCurrentFolderPath'),
      category: tr('editor.folder'),
      keywords: 'clipboard relative vault',
      when: () => {
        const v = getState().view
        return v.kind === 'folder'
      },
      run: async () => {
        const v = getState().view
        if (v.kind !== 'folder') return
        const rel = v.subpath ? `${v.folder}/${v.subpath}` : v.folder
        window.zen.clipboardWriteText(rel)
      }
    },
    {
      id: 'folder.copy-absolute-path',
      title: tr('editor.copyCurrentFolder0', {0: pathLabel()}),
      category: tr('editor.folder'),
      keywords: 'clipboard full system file server path',
      when: () => {
        const s = getState()
        return s.view.kind === 'folder' && !!s.vault?.root
      },
      run: async () => {
        const s = getState()
        if (s.view.kind !== 'folder' || !s.vault) return
        const sep = s.vault.root.includes('\\') ? '\\' : '/'
        const segments = [s.view.folder, ...s.view.subpath.split('/').filter(Boolean)]
        window.zen.clipboardWriteText(
          [s.vault.root.replace(/[\\/]+$/, ''), ...segments].join(sep)
        )
      }
    },
    {
      id: 'note.reveal',
      title: tr('editor.revealNoteInFileManager'),
      category: tr('editor.note'),
      when: () =>
        !!getState().activeNote &&
        getState().workspaceMode !== 'remote' &&
        window.zen.getAppInfo().runtime === 'desktop',
      run: async () => {
        const p = getState().activeNote?.path
        if (p) await window.zen.revealNote(p)
      }
    },
    {
      id: 'note.float',
      title: tr('editor.openInFloatingWindow'),
      category: tr('editor.note'),
      keywords: 'popout window detach',
      when: () => !!getState().activeNote,
      run: async () => {
        const p = getState().activeNote?.path
        if (p) await window.zen.openNoteWindow(p)
      }
    },
    {
      id: 'note.move',
      title: tr('editor.moveNoteToFolder'),
      category: tr('editor.note'),
      keywords: 'move mv relocate folder archive inbox',
      when: () => !!getState().activeNote,
      run: async () => {
        const isCurrent = captureNavigationContext()
        const state = getState()
        const active = state.activeNote
        if (!active) return
        const vocabulary = moveNoteVocabulary(state.vaultSettings, state.systemFolderLabels, state.folders)
        const target = await promptApp(buildMoveNotePrompt(active, state.folders, vocabulary))
        // Empty is an answer (the notes root); only null is the Cancel.
        if (target === null || !isCurrent()) return
        const dest = parseMoveNoteTarget(target, vocabulary)
        await state.moveNote(active.path, dest.folder, dest.subpath, isCurrent)
      }
    }
  )

  /* ---------------- Tabs ---------------- */
  const getActiveLeaf = () => {
    const s = getState()
    return findLeaf(s.paneLayout, s.activePaneId)
  }
  const getActiveTabContext = () => {
    const leaf = getActiveLeaf()
    if (!leaf?.activeTab) return null
    const path = leaf.activeTab
    const pinnedSet = new Set(leaf.pinnedTabs)
    const tabIndex = leaf.tabs.indexOf(path)
    return {
      leaf,
      path,
      isPinned: pinnedSet.has(path),
      closableRight: leaf.tabs.slice(tabIndex + 1).filter((tab) => !pinnedSet.has(tab)),
      closableOthers: leaf.tabs.filter((tab) => tab !== path && !pinnedSet.has(tab))
    }
  }
  const getActiveTabMenuTarget = (): HTMLElement | null => {
    const ctx = getActiveTabContext()
    if (!ctx) return null
    return findTabContextMenuTarget(ctx.leaf.id, ctx.path)
  }
  // Is the active tab currently pinned in the active pane? Used to flip
  // the Pin/Unpin command title and gate visibility.
  const isActiveTabPinned = (): boolean => getActiveTabContext()?.isPinned ?? false

  cmds.push(
    {
      id: 'tab.close',
      title: tr('editor.closeTab'),
      category: tr('editor.tabs'),
      // In Vim mode the Mod+W binding resolves to Ctrl+W on Linux/Windows, which
      // is the pane-command prefix — not close-tab — so showing it is misleading
      // (#242). Vim closes the tab with `:q` (→ closeActiveNote), matching how
      // save shows `:w`. Outside Vim, the real Mod+W binding is correct.
      shortcut: getState().vimMode ? ':q' : shortcut('global.closeActiveTab'),
      when: () => !!getState().selectedPath,
      run: () => getState().closeActiveNote()
    },
    {
      id: 'tab.reopen',
      title: tr('editor.reopenClosedTab'),
      category: tr('editor.tabs'),
      keywords: 'restore last undo closed reopen',
      shortcut: shortcut('global.reopenClosedTab'),
      when: () => getState().closedTabStack.length > 0,
      run: () => getState().reopenLastClosedTab()
    },
    {
      id: 'tab.next',
      title: tr('editor.nextTab'),
      category: tr('editor.tabs'),
      shortcut: shortcut('tabs.next'),
      keywords: 'cycle switch right gt ctrl+tab',
      when: () => {
        const s = getState()
        return getTabStepTarget(s.paneLayout, s.activePaneId, 1).kind !== 'none'
      },
      run: () => stepActiveTab(getState(), 1)
    },
    {
      id: 'tab.previous',
      title: tr('editor.previousTab'),
      category: tr('editor.tabs'),
      shortcut: shortcut('tabs.previous'),
      keywords: 'cycle switch left gT back ctrl+shift+tab',
      when: () => {
        const s = getState()
        return getTabStepTarget(s.paneLayout, s.activePaneId, -1).kind !== 'none'
      },
      run: () => stepActiveTab(getState(), -1)
    },
    {
      id: 'tab.pin',
      title: isActiveTabPinned() ? tr('editor.unpinTab') : tr('editor.pinTab'),
      category: tr('editor.tabs'),
      keywords: 'stick sticky',
      when: () => !!getState().activeNote,
      run: () => {
        const s = getState()
        if (s.activeNote) s.toggleTabPin(s.activePaneId, s.activeNote.path)
      }
    },
    {
      id: 'tab.close-others',
      title: tr('editor.closeOtherTabsInPane'),
      category: tr('editor.tabs'),
      keywords: 'only siblings keep current close others',
      when: () => (getActiveTabContext()?.closableOthers.length ?? 0) > 0,
      run: async () => {
        const ctx = getActiveTabContext()
        if (!ctx) return
        for (const path of ctx.closableOthers) {
          await getState().closeTabInPane(ctx.leaf.id, path)
        }
      }
    },
    {
      id: 'tab.close-right',
      title: tr('editor.closeTabsToTheRight'),
      category: tr('editor.tabs'),
      keywords: 'siblings later right side close',
      when: () => (getActiveTabContext()?.closableRight.length ?? 0) > 0,
      run: async () => {
        const ctx = getActiveTabContext()
        if (!ctx) return
        for (const path of ctx.closableRight) {
          await getState().closeTabInPane(ctx.leaf.id, path)
        }
      }
    },
    {
      id: 'tab.menu',
      title: tr('editor.openActiveTabMenu'),
      category: tr('editor.tabs'),
      shortcut: 'Shift+F10',
      keywords: 'context menu right click active tab',
      when: () => !!getActiveTabMenuTarget(),
      run: () => {
        const target = getActiveTabMenuTarget()
        if (target) dispatchKeyboardContextMenu(target)
      }
    },
    {
      id: 'tab.buffers',
      title: tr('editor.openBufferSwitcher'),
      category: tr('editor.tabs'),
      shortcut: getState().vimMode ? leaderShortcut('vim.leaderOpenBuffers') : undefined,
      keywords: 'buffers hidden tabs switch list vim leader',
      when: () => {
        const s = getState()
        const leaf = findLeaf(s.paneLayout, s.activePaneId)
        return !!leaf && leaf.tabs.length > 0
      },
      run: () => getState().setBufferPaletteOpen(true)
    },
    {
      id: 'nav.outline',
      title: tr('editor.openNoteOutline'),
      category: tr('editor.navigation'),
      shortcut: getState().vimMode ? leaderShortcut('vim.leaderNoteOutline') : undefined,
      keywords: 'outline headings toc jump toc table of contents leader',
      when: () => !!getState().activeNote,
      run: () => getState().setOutlinePaletteOpen(true)
    },
    {
      id: 'view.outline-panel',
      title: tr('editor.toggleOutlinePanel'),
      category: tr('editor.view'),
      shortcut: shortcut('global.toggleOutlinePanel'),
      keywords: 'outline panel sidebar right headings',
      when: () => !!getState().activeNote,
      run: () => {
        window.dispatchEvent(new Event('zen:toggle-outline'))
      }
    },
    {
      id: 'view.comments-panel',
      title: tr('editor.toggleCommentsPanel'),
      category: tr('editor.view'),
      shortcut: shortcut('global.toggleCommentsPanel'),
      keywords: 'comments annotations discussion margin review',
      when: () => !!getState().activeNote,
      run: () => {
        window.dispatchEvent(new Event('zen:toggle-comments'))
      }
    },
    {
      id: 'editor.add-comment',
      title: tr('editor.addCommentToSelection'),
      category: tr('settings.editor'),
      shortcut: shortcut('global.addComment'),
      keywords: 'comment annotate selection note review',
      when: () => !!getState().activeNote,
      run: () => {
        window.dispatchEvent(new Event('zen:add-comment'))
      }
    },
    {
      id: 'view.calendar-panel',
      title: tr('editor.toggleCalendarPanel'),
      category: tr('editor.view'),
      shortcut: getState().vimMode ? leaderShortcut('vim.leaderCalendar') : undefined,
      keywords: 'calendar daily weekly date navigate month week',
      // The calendar attaches to a note in the pane, so it's unavailable in the
      // note-less Tasks/Tags views and the Quick Notes scratchpad. (#413)
      when: () => isCalendarToggleAvailable(getState().vaultSettings, getState().activeNote),
      run: () => {
        window.dispatchEvent(new Event('zen:toggle-calendar'))
      }
    },
    {
      id: 'view.close-right-panel',
      title: tr('editor.closeRightPanel'),
      category: tr('editor.view'),
      keywords: 'close hide dismiss right panel pane connections comments outline calendar',
      when: () => !!getState().activeNote,
      run: () => {
        window.dispatchEvent(new Event('zen:close-right-panel'))
      }
    },
    {
      id: 'view.mode.edit',
      title: tr('editor.switchToEditMode'),
      category: tr('editor.view'),
      shortcut: shortcut('global.modeEdit'),
      keywords: 'editor writing raw markdown pane mode toolbar editmode',
      when: () => !!getState().activeNote,
      run: () => requestPaneMode('edit')
    },
    {
      id: 'view.mode.split',
      title: tr('editor.switchToSplitMode'),
      category: tr('editor.view'),
      shortcut: shortcut('global.modeSplit'),
      keywords: 'editor preview side by side pane mode toolbar splitmode',
      when: () => !!getState().activeNote,
      run: () => requestPaneMode('split')
    },
    {
      id: 'view.mode.preview',
      title: tr('editor.switchToPreviewMode'),
      category: tr('editor.view'),
      shortcut: shortcut('global.modePreview'),
      keywords: 'reading rendered markdown pane mode toolbar previewmode',
      when: () => !!getState().activeNote,
      run: () => requestPaneMode('preview')
    },
    {
      id: 'view.zoom.in',
      title: tr('editor.zoomIn'),
      category: tr('editor.view'),
      shortcut: shortcut('global.zoomIn'),
      keywords: 'bigger larger scale ui app browser',
      run: async () => {
        await window.zen.zoomInApp()
      }
    },
    {
      id: 'view.zoom.out',
      title: tr('editor.zoomOut'),
      category: tr('editor.view'),
      shortcut: shortcut('global.zoomOut'),
      keywords: 'smaller decrease scale ui app browser',
      run: async () => {
        await window.zen.zoomOutApp()
      }
    },
    {
      id: 'view.zoom.reset',
      title: tr('editor.resetZoom'),
      category: tr('editor.view'),
      shortcut: shortcut('global.zoomReset'),
      keywords: 'actual size normal reset scale ui app browser',
      run: async () => {
        await window.zen.resetAppZoom()
      }
    },
    {
      id: 'app.check-updates',
      title: tr('editor.checkForUpdates'),
      category: tr('editor.app'),
      keywords: 'update updates upgrade version release github',
      run: async () => {
        await window.zen.checkForAppUpdatesWithUi()
      }
    },
    {
      id: 'app.website',
      title: tr('editor.openZenNotesWebsite'),
      category: tr('editor.app'),
      keywords: 'homepage website docs learn',
      run: () => openExternal(APP_WEBSITE_URL)
    },
    {
      id: 'app.discord',
      title: tr('editor.joinZenNotesDiscord'),
      category: tr('editor.app'),
      keywords: 'community chat support server discord',
      run: () => openExternal(APP_DISCORD_URL)
    },
    {
      id: 'app.github',
      title: tr('editor.openGitHubRepository'),
      category: tr('editor.app'),
      keywords: 'github source repository code',
      run: () => openExternal(APP_REPOSITORY_URL)
    },
    {
      id: 'app.release',
      title: tr('editor.viewLatestRelease'),
      category: tr('editor.app'),
      keywords: 'release download changelog latest',
      run: () => openExternal(APP_RELEASES_URL)
    },
    {
      id: 'app.whatsNew',
      title: tr('editor.whatSNewInZenNotes'),
      category: tr('editor.app'),
      keywords: "whats what's new release notes changelog update announcement",
      when: () => window.zen.getAppInfo().runtime === 'desktop',
      run: () => void getState().openWhatsNew()
    },
    {
      id: 'app.hideToTray',
      title: tr('editor.hideWindowToTray'),
      category: tr('editor.app'),
      keywords: 'tray menu bar background hide window close minimize keep running',
      shortcut: getState().vimMode ? leaderShortcut('vim.leaderHideToTray') : undefined,
      when: () =>
        window.zen.getAppInfo().runtime === 'desktop' && useTrayStore.getState().keepRunningInTray,
      run: () => void hideWindowToTray()
    },
    {
      id: 'app.quit',
      title: tr('editor.quitZenNotes'),
      category: tr('editor.app'),
      keywords: 'quit exit close app tray background stop',
      when: () => window.zen.getAppInfo().runtime === 'desktop' && !!window.zen.quitApp,
      run: () => window.zen.quitApp?.()
    },
    {
      id: 'app.report-issue',
      title: tr('editor.reportAnIssue'),
      category: tr('editor.app'),
      keywords: 'bug issue github feedback problem',
      run: () => openExternal(APP_ISSUES_URL)
    },
    {
      id: 'fold.heading',
      title: tr('editor.foldHeadingOrListItemAtCursor'),
      category: tr('settings.editor'),
      shortcut: shortcut('vim.foldCurrent'),
      keywords: 'collapse fold heading section list item task bullet children callout',
      when: () => !!getState().editorViewRef && !!getState().activeNote,
      run: () => runFoldCommand('foldAtCursor')
    },
    {
      id: 'fold.unfold-heading',
      title: tr('editor.unfoldHeadingOrListItemAtCursor'),
      category: tr('settings.editor'),
      shortcut: shortcut('vim.unfoldCurrent'),
      keywords: 'expand unfold heading section list item task bullet children callout',
      when: () => !!getState().editorViewRef && !!getState().activeNote,
      run: () => runFoldCommand('unfoldAtCursor')
    },
    {
      id: 'fold.all',
      title: tr('editor.foldAllHeadingsAndLists'),
      category: tr('settings.editor'),
      shortcut: shortcut('vim.foldAll'),
      keywords: 'collapse fold all every heading list item task outline callout',
      when: () => !!getState().editorViewRef && !!getState().activeNote,
      run: () => runFoldCommand('foldAllOutline')
    },
    {
      id: 'fold.unfold-all',
      title: tr('editor.unfoldAllHeadingsAndLists'),
      category: tr('settings.editor'),
      shortcut: shortcut('vim.unfoldAll'),
      keywords: 'expand unfold all every reset heading list item task outline callout',
      when: () => !!getState().editorViewRef && !!getState().activeNote,
      run: () => runFoldCommand('unfoldAll')
    },
    {
      id: 'task.forward',
      title: tr('editor.forwardTaskToNote'),
      category: tr('settings.editor'),
      keywords: 'forward task move migrate rollover bullet journal due',
      when: () => {
        const view = getState().editorViewRef
        return !!view && !!getState().activeNote && !!taskAtEditorCursor(view)
      },
      run: async () => {
        const view = getState().editorViewRef
        if (!view) return
        const task = taskAtEditorCursor(view)
        if (!task) {
          window.alert(tr('editor.putTheCursorOnATaskLine'))
          return
        }
        await forwardTaskWithPicker(task)
      }
    },
    {
      id: 'task.start',
      title: tr('editor.markTaskInProgress'),
      category: tr('settings.editor'),
      keywords: 'start begin task in progress doing wip partial half started',
      when: () => {
        const view = getState().editorViewRef
        return !!view && !!getState().activeNote && !!taskAtEditorCursor(view)
      },
      run: async () => {
        const view = getState().editorViewRef
        if (!view) return
        const task = taskAtEditorCursor(view)
        if (!task) {
          window.alert(tr('editor.putTheCursorOnATaskLine'))
          return
        }
        await getState().startTaskFromList(task)
      }
    },
    {
      id: 'task.cancel',
      title: tr('editor.cancelTask'),
      category: tr('settings.editor'),
      keywords: 'cancel task abandon drop dropped scrap wontfix strike',
      when: () => {
        const view = getState().editorViewRef
        return !!view && !!getState().activeNote && !!taskAtEditorCursor(view)
      },
      run: async () => {
        const view = getState().editorViewRef
        if (!view) return
        const task = taskAtEditorCursor(view)
        if (!task) {
          window.alert(tr('editor.putTheCursorOnATaskLine'))
          return
        }
        await getState().cancelTaskFromList(task)
      }
    },
    {
      id: 'editor.link-popover',
      title: tr('editor.openLinkPopover'),
      category: tr('settings.editor'),
      shortcut: getState().vimMode
        ? [shortcut('vim.linkPopover'), shortcut('editor.linkPopover')].filter(Boolean).join(' / ')
        : shortcut('editor.linkPopover'),
      keywords: 'link popover hover preview edit create note wikilink peek floating in place',
      when: () => !!getState().editorViewRef && !!getState().activeNote,
      run: () => {
        const view = getState().editorViewRef
        if (!view) return
        // The palette took focus; the cursor the popover reads is the
        // editor's, which it kept.
        if (!openLinkPopoverAtCursor(view)) {
          window.alert(tr('editor.putTheCursorOnAWikilinkTo'))
        }
      }
    },
    {
      id: 'task.toggle-checkbox',
      title: tr('editor.toggleCheckbox'),
      category: tr('settings.editor'),
      shortcut: shortcut('editor.toggleCheckbox'),
      keywords: 'toggle checkbox task check uncheck line todo checklist convert done',
      when: () => !!getState().editorViewRef && !!getState().activeNote,
      run: () => {
        const view = getState().editorViewRef
        if (view) toggleCheckbox(view)
      }
    },
    {
      id: 'editor.reflow-paragraph',
      title: tr('editor.reflowParagraph'),
      category: tr('settings.editor'),
      shortcut: shortcut('editor.reflowParagraph'),
      keywords: 'reflow join lines unwrap hard wrap word wrap format paragraph gq fill',
      when: () => !!getState().editorViewRef && !!getState().activeNote,
      run: () => {
        const view = getState().editorViewRef
        if (!view) return
        reflowParagraph(view)
        view.focus()
      }
    },
    {
      id: 'database.create-record-pages',
      title: tr('editor.createPagesForAllRecords'),
      category: tr('editor.database'),
      shortcut: getState().vimMode ? 'O' : undefined,
      keywords: 'database base records rows pages notes link wikilink bulk all csv',
      when: () => {
        const tab = getActiveLeaf()?.activeTab
        return !!tab && !!csvPathFromDatabaseTab(tab)
      },
      run: async () => {
        const tab = getActiveLeaf()?.activeTab
        const csvPath = tab ? csvPathFromDatabaseTab(tab) : null
        if (csvPath) await getState().createAllRecordPages(csvPath)
      }
    },
    {
      id: 'table.to-database',
      title: tr('editor.convertTableToDatabase'),
      category: tr('settings.editor'),
      shortcut: getState().vimMode
        ? chord('vim.leaderPrefix', 'vim.leaderNoteActions', 'vim.leaderTableToDatabase')
        : undefined,
      keywords: 'table database convert csv base grid board rows columns markdown pipe extract',
      // Stays listed whenever a note is open: with no table under the cursor
      // the run says so, which beats an entry that vanishes from the palette
      // and an ex command that returns nothing.
      when: () => !!getState().editorViewRef && !!getState().activeNote,
      run: async () => {
        const view = getState().editorViewRef
        if (!view) return
        await convertTableToDatabase(view)
      }
    },
    {
      id: 'editor.copy-link',
      title: tr('editor.copyLinkUnderCursor'),
      category: tr('settings.editor'),
      keywords: 'copy link url email address clipboard gy',
      when: () => !!getState().editorViewRef && !!getState().activeNote,
      run: () => {
        const view = getState().editorViewRef
        if (!view) return
        copyLinkAtCursor(view)
        view.focus()
      }
    },
    {
      id: 'editor.resize-image',
      title: tr('editor.resizeImage'),
      category: tr('settings.editor'),
      keywords: 'image picture width size resize embed px hint shrink grow',
      when: () => !!getState().editorViewRef && !!getState().activeNote,
      run: async () => {
        const view = getState().editorViewRef
        if (!view) return
        await promptImageWidth(view)
      }
    },
    {
      id: 'nav.back',
      title: tr('editor.goBack'),
      category: tr('editor.tabs'),
      shortcut: shortcut('vim.historyBack'),
      keywords: 'history previous',
      run: () => getState().jumpToPreviousNote()
    },
    {
      id: 'nav.forward',
      title: tr('editor.goForward'),
      category: tr('editor.tabs'),
      shortcut: shortcut('vim.historyForward'),
      keywords: 'history next',
      run: () => getState().jumpToNextNote()
    },
    {
      id: 'nav.toggle-recent',
      title: tr('editor.switchToPreviousNote'),
      category: tr('editor.tabs'),
      shortcut: shortcut('global.toggleRecentNote'),
      keywords: 'recent last previous alternate toggle switch note',
      run: () => getState().toggleRecentNote()
    }
  )

  /* ---------------- Panes / Splits ---------------- */
  cmds.push(
    {
      id: 'split.right',
      title: tr('editor.splitRight'),
      category: tr('editor.panes'),
      shortcut: ':vsplit',
      keywords: 'vsplit vertical',
      when: () => !!getState().selectedPath,
      run: () => {
        const st = getState()
        const path = st.selectedPath
        if (!path) return
        return st.splitPaneWithTab({
          targetPaneId: st.activePaneId,
          edge: 'right',
          path
        })
      }
    },
    {
      id: 'split.down',
      title: tr('editor.splitDown'),
      category: tr('editor.panes'),
      shortcut: ':split',
      keywords: 'split horizontal',
      when: () => !!getState().selectedPath,
      run: () => {
        const st = getState()
        const path = st.selectedPath
        if (!path) return
        return st.splitPaneWithTab({
          targetPaneId: st.activePaneId,
          edge: 'bottom',
          path
        })
      }
    },
    {
      id: 'pane.focus.left',
      title: tr('editor.focusPaneLeft'),
      category: tr('editor.panes'),
      shortcut: paneShortcut('vim.paneFocusLeft'),
      run: () => {
        focusPaneInDirection('h')
      }
    },
    {
      id: 'pane.focus.down',
      title: tr('editor.focusPaneBelow'),
      category: tr('editor.panes'),
      shortcut: paneShortcut('vim.paneFocusDown'),
      run: () => {
        focusPaneInDirection('j')
      }
    },
    {
      id: 'pane.focus.up',
      title: tr('editor.focusPaneAbove'),
      category: tr('editor.panes'),
      shortcut: paneShortcut('vim.paneFocusUp'),
      run: () => {
        focusPaneInDirection('k')
      }
    },
    {
      id: 'pane.focus.right',
      title: tr('editor.focusPaneRight'),
      category: tr('editor.panes'),
      shortcut: paneShortcut('vim.paneFocusRight'),
      run: () => {
        focusPaneInDirection('l')
      }
    }
  )

  /* ---------------- Navigation ---------------- */
  cmds.push(
    {
      id: 'nav.search',
      title: tr('editor.searchNotes'),
      category: tr('editor.go'),
      shortcut: searchShortcut(),
      keywords: 'find open cmd+f ctrl+f leader',
      run: () => getState().setSearchOpen(true)
    },
    {
      id: 'nav.search-text',
      title: tr('editor.searchTextInVault'),
      category: tr('editor.go'),
      shortcut: getState().vimMode ? leaderShortcut('vim.leaderSearchVaultText') : undefined,
      keywords: 'grep live grep telescope fuzzy content body line text vault',
      run: () => {
        const s = getState()
        s.setSearchOpen(false)
        s.setVaultTextSearchOpen(true)
      }
    },
    {
      id: 'nav.folder.quick',
      title: tr('editor.goTo0', {0: labels().quick}),
      category: tr('editor.go'),
      keywords: 'quick scratch',
      run: () => getState().setView({ kind: 'folder', folder: 'quick', subpath: '' })
    },
    {
      id: 'nav.folder.inbox',
      title: tr('editor.goTo0', {0: labels().inbox}),
      category: tr('editor.go'),
      run: () => getState().setView({ kind: 'folder', folder: 'inbox', subpath: '' })
    },
    {
      id: 'nav.folder.archive',
      title: tr('editor.goTo0', {0: labels().archive}),
      category: tr('editor.go'),
      keywords: 'archive archived storage',
      run: () => getState().openArchiveView()
    },
    {
      id: 'nav.folder.trash',
      title: tr('editor.goTo0', {0: labels().trash}),
      category: tr('editor.go'),
      keywords: 'trash deleted restore bin',
      run: () => getState().openTrashView()
    },
    {
      id: 'nav.assets',
      title: tr('editor.goToFiles'),
      category: tr('editor.go'),
      keywords: 'assets files images',
      run: () => getState().setView({ kind: 'assets' })
    },
    {
      id: 'nav.focus.sidebar',
      title: tr('editor.focusSidebar'),
      category: tr('editor.go'),
      run: () => {
        const st = getState()
        if (!st.sidebarOpen) st.toggleSidebar()
        // Moves DOM focus too (with retries), not just the store panel: the
        // closing palette restores focus on unmount, and if that lands in a
        // self-keyed surface (database grid) it re-steals every key while the
        // sidebar paints its vim cursor. See focusSidebarPanel.
        focusSidebarPanel()
      }
    },
    {
      id: 'nav.focus.editor',
      title: tr('editor.focusEditor'),
      category: tr('editor.go'),
      run: () => {
        const st = getState()
        st.setFocusedPanel('editor')
        requestAnimationFrame(() => useStore.getState().editorViewRef?.focus())
      }
    }
  )

  /* ---------------- View / Layout ---------------- */
  cmds.push(
    {
      id: 'view.tasks',
      title: tr('editor.open0', {0: labels().tasks}),
      category: tr('editor.view'),
      shortcut: ':tasks',
      keywords: 'tasks todo checklist due waiting done vault',
      when: () => !isTasksViewActive(getState()),
      run: () => getState().openTasksView()
    },
    {
      id: 'view.workflows',
      title: tr('editor.openWorkflows'),
      category: tr('editor.view'),
      shortcut: ':workflows',
      keywords: 'workflow automation pipeline graph canvas nodes run dry',
      // Hidden entirely when the feature is switched off in Settings, so the
      // palette never offers a command that would open nothing.
      when: () => getState().workflowsEnabled,
      run: () => getState().openWorkflowsView()
    },
    {
      id: 'view.atlas',
      title: tr('editor.openAtlas'),
      category: tr('editor.view'),
      shortcut: leaderShortcut('vim.leaderAtlas'),
      keywords: 'atlas map graph vault visualize notes links regions sky 3d',
      // Hidden entirely when the feature is switched off in Settings
      when: () => getState().atlasEnabled,
      run: () => getState().openAtlasView()
    },
    {
      id: 'view.unresolved-links',
      title: tr('editor.openUnresolvedLinks'),
      category: tr('editor.view'),
      shortcut: getState().vimMode ? leaderShortcut('vim.leaderUnresolvedLinks') : ':unresolved',
      keywords:
        'unresolved links missing broken dangling wikilinks notes to write later create orphan dead',
      when: () => !isUnresolvedLinksViewActive(getState()),
      run: () => getState().openUnresolvedLinksView()
    },
    {
      id: 'view.tags',
      title: tr('editor.openTags'),
      category: tr('editor.view'),
      shortcut: ':tag',
      keywords: 'tags browse filter vault',
      when: () => !isTagsViewActive(getState()),
      run: () => getState().openTagView()
    },
    {
      id: 'view.toggle.sidebar',
      title: tr('editor.toggleSidebar'),
      category: tr('editor.view'),
      shortcut: shortcut('global.toggleSidebar'),
      run: () => getState().toggleSidebar()
    },
    {
      id: 'view.toggle.connections',
      title: tr('editor.toggleConnectionsPanel'),
      category: tr('editor.view'),
      shortcut: shortcut('global.toggleConnections'),
      run: () => {
        window.dispatchEvent(new Event('zen:toggle-connections'))
      }
    },
    {
      id: 'view.toggle.note-list',
      title: tr('editor.toggleNoteListColumn'),
      category: tr('editor.view'),
      keywords: 'middle pane list browser',
      when: () => !getState().unifiedSidebar,
      run: () => getState().toggleNoteList()
    },
    {
      id: 'view.content-align',
      title: getState().contentAlign === 'center'
        ? tr('editor.alignContentLeft')
        : tr('editor.centerContent'),
      category: tr('editor.view'),
      keywords: 'align center left width reading',
      run: () =>
        getState().setContentAlign(
          getState().contentAlign === 'center' ? 'left' : 'center'
        )
    },
    {
      id: 'view.sort.name-asc',
      title: tr('editor.sortNotesNameAZ'),
      category: tr('editor.view'),
      keywords: 'alphabetical order',
      when: () => getState().noteSortOrder !== 'name-asc',
      run: () => getState().setNoteSortOrder('name-asc')
    },
    {
      id: 'view.sort.name-desc',
      title: tr('editor.sortNotesNameZA'),
      category: tr('editor.view'),
      keywords: 'alphabetical order reverse',
      when: () => getState().noteSortOrder !== 'name-desc',
      run: () => getState().setNoteSortOrder('name-desc')
    },
    {
      id: 'view.sort.updated-desc',
      title: tr('editor.sortNotesUpdatedNewestFirst'),
      category: tr('editor.view'),
      keywords: 'date recent time modified',
      when: () => getState().noteSortOrder !== 'updated-desc',
      run: () => getState().setNoteSortOrder('updated-desc')
    },
    {
      id: 'view.sort.updated-asc',
      title: tr('editor.sortNotesUpdatedOldestFirst'),
      category: tr('editor.view'),
      keywords: 'date time modified',
      when: () => getState().noteSortOrder !== 'updated-asc',
      run: () => getState().setNoteSortOrder('updated-asc')
    },
    {
      id: 'view.sort.created-desc',
      title: tr('editor.sortNotesCreatedNewestFirst'),
      category: tr('editor.view'),
      keywords: 'date added',
      when: () => getState().noteSortOrder !== 'created-desc',
      run: () => getState().setNoteSortOrder('created-desc')
    },
    {
      id: 'view.sort.created-asc',
      title: tr('editor.sortNotesCreatedOldestFirst'),
      category: tr('editor.view'),
      keywords: 'date added reverse',
      when: () => getState().noteSortOrder !== 'created-asc',
      run: () => getState().setNoteSortOrder('created-asc')
    },
    {
      id: 'view.sort.manual',
      title: tr('editor.sortNotesManual'),
      category: tr('editor.view'),
      keywords: 'none drag order',
      when: () => getState().noteSortOrder !== 'none',
      run: () => getState().setNoteSortOrder('none')
    },
    {
      id: 'view.group-by-kind',
      title: getState().groupByKind
        ? tr('editor.ungroupNotesByKind')
        : tr('editor.groupNotesByKind'),
      category: tr('editor.view'),
      keywords: 'folders notes split section',
      run: () => getState().setGroupByKind(!getState().groupByKind)
    },
    {
      id: 'view.focus-mode',
      title: (() => {
        const st = getState()
        return st.zenMode ? tr('editor.exitZenMode') : tr('editor.enterZenMode')
      })(),
      category: tr('editor.view'),
      shortcut: shortcut('global.toggleZenMode'),
      keywords: 'zn distraction-free focus',
      run: () => {
        const st = getState()
        st.setFocusMode(!st.zenMode)
      }
    },
    {
      id: 'view.togglePaneMaximize',
      title: (() => {
        const st = getState()
        return st.maximizedPaneId ? '还原当前窗格' : '最大化当前文档'
      })(),
      category: tr('editor.view'),
      shortcut: getState().vimMode
        ? leaderShortcut('vim.leaderToggleZoom')
        : shortcut('global.togglePaneMaximize'),
      keywords: 'maximize zoom restore pane document zz 最大化 还原 放大',
      run: () => {
        getState().togglePaneMaximize()
      }
    },
    {
      id: 'view.dark-sidebar',
      title: getState().darkSidebar ? tr('editor.lightSidebar') : tr('editor.darkSidebar'),
      category: tr('editor.view'),
      run: () => getState().setDarkSidebar(!getState().darkSidebar)
    },
    {
      id: 'view.line-numbers.off',
      title: tr('editor.lineNumbersOff'),
      category: tr('editor.view'),
      when: () => getState().lineNumberMode !== 'off',
      run: () => getState().setLineNumberMode('off')
    },
    {
      id: 'view.line-numbers.absolute',
      title: tr('editor.lineNumbersAbsolute'),
      category: tr('editor.view'),
      when: () => getState().lineNumberMode !== 'absolute',
      run: () => getState().setLineNumberMode('absolute')
    },
    {
      id: 'view.line-numbers.relative',
      title: tr('editor.lineNumbersRelative'),
      category: tr('editor.view'),
      when: () => getState().lineNumberMode !== 'relative',
      run: () => getState().setLineNumberMode('relative')
    }
  )

  // The Kanban card order (#889), from any note: the next board opened uses it.
  cmds.push({
    id: 'view.kanban-card-sort',
    title:
      getState().kanbanCardSort === 'due'
        ? tr('editor.kanbanOrderCardsManually')
        : tr('editor.kanbanOrderCardsByDueDate'),
    category: tr('editor.view'),
    keywords: 'tasks board sort due date deadline order cards columns manual',
    run: () => getState().setKanbanCardSort(getState().kanbanCardSort === 'due' ? 'manual' : 'due')
  })

  // The Tasks list's order (#989), from any note: the next list opened uses it.
  cmds.push({
    id: 'view.tasks-list-order',
    title:
      getState().tasksListOrder === 'priority'
        ? tr('editor.tasksOrderListByNoteOrder')
        : tr('editor.tasksOrderListByPriority'),
    category: tr('editor.view'),
    keywords: 'tasks list sort priority high order note line',
    run: () =>
      getState().setTasksListOrder(getState().tasksListOrder === 'priority' ? 'note' : 'priority')
  })

  // Saved Tasks filters (#731): one palette entry per name, so a filter is a
  // few keystrokes away from any note. Opening the view resets the filter, so
  // the query is applied once the open has settled.
  for (const [name, query] of Object.entries(getState().savedTaskFilters)) {
    cmds.push({
      id: `tasks.savedFilter.${name}`,
      title: `${labels().tasks}: ${name}`,
      category: tr('editor.view'),
      keywords: `saved filter tasks ${query}`,
      run: async () => {
        if (!isTasksViewActive(getState())) await getState().openTasksView()
        getState().applySavedTaskFilter(name)
      }
    })
  }

  /* ---------------- Editor preferences ---------------- */
  cmds.push(
    {
      id: 'editor.vim.toggle',
      title: getState().vimMode ? tr('editor.disableVimMode') : tr('editor.enableVimMode'),
      category: tr('settings.editor'),
      run: () => getState().setVimMode(!getState().vimMode)
    },
    {
      id: 'editor.completed-task.none',
      title: tr('editor.completedTasksNoStyle'),
      category: tr('settings.editor'),
      when: () => getState().completedTaskStyle !== 'none',
      run: () => getState().setCompletedTaskStyle('none')
    },
    {
      id: 'editor.completed-task.strikethrough',
      title: tr('editor.completedTasksStrikethrough'),
      category: tr('settings.editor'),
      when: () => getState().completedTaskStyle !== 'strikethrough',
      run: () => getState().setCompletedTaskStyle('strikethrough')
    },
    {
      id: 'editor.completed-task.gray',
      title: tr('editor.completedTasksGray'),
      category: tr('settings.editor'),
      when: () => getState().completedTaskStyle !== 'gray',
      run: () => getState().setCompletedTaskStyle('gray')
    },
    {
      id: 'editor.completed-task.gray-strikethrough',
      title: tr('editor.completedTasksStrikethroughGray'),
      category: tr('settings.editor'),
      when: () => getState().completedTaskStyle !== 'gray-strikethrough',
      run: () => getState().setCompletedTaskStyle('gray-strikethrough')
    },
    {
      id: 'editor.which-key.toggle',
      title: getState().whichKeyHints
        ? tr('editor.disableLeaderKeyHints')
        : tr('editor.enableLeaderKeyHints'),
      category: tr('settings.editor'),
      keywords: 'which-key leader space hints overlay vim',
      when: () => getState().vimMode,
      run: () => getState().setWhichKeyHints(!getState().whichKeyHints)
    },
    {
      id: 'editor.live-preview.toggle',
      title: getState().livePreview ? tr('editor.disableLivePreview') : tr('editor.enableLivePreview'),
      category: tr('settings.editor'),
      keywords: 'decoration inline',
      run: () => getState().setLivePreview(!getState().livePreview)
    },
    {
      id: 'editor.harper.toggle',
      title: getState().harperEnabled
        ? tr('editor.disableGrammarAndSpellingWithHarper')
        : tr('editor.enableGrammarAndSpellingWithHarper'),
      category: tr('settings.editor'),
      keywords: 'harper grammar spelling spell check lint',
      when: () => harperSupported(),
      run: () => getState().setHarperEnabled(!getState().harperEnabled)
    },
    {
      id: 'editor.harper.next',
      title: tr('editor.harperNextSuggestion'),
      category: tr('settings.editor'),
      keywords: 'harper grammar spelling',
      when: () => harperSupported() && getState().harperEnabled && !!getState().editorViewRef,
      run: () => {
        const view = getState().editorViewRef
        if (view) harperNextSuggestion(view)
      }
    },
    {
      id: 'editor.harper.previous',
      title: tr('editor.harperPreviousSuggestion'),
      category: tr('settings.editor'),
      keywords: 'harper grammar spelling',
      when: () => harperSupported() && getState().harperEnabled && !!getState().editorViewRef,
      run: () => {
        const view = getState().editorViewRef
        if (view) harperPreviousSuggestion(view)
      }
    },
    {
      id: 'editor.harper.suggest',
      title: tr('editor.harperShowSuggestionsAtCursor'),
      category: tr('settings.editor'),
      keywords: 'harper grammar spelling fix',
      when: () => harperSupported() && getState().harperEnabled && !!getState().editorViewRef,
      run: () => {
        const view = getState().editorViewRef
        if (view) harperOpenSuggestions(view)
      }
    },
    {
      id: 'editor.harper.apply',
      title: tr('editor.harperApplyFirstSuggestion'),
      category: tr('settings.editor'),
      keywords: 'harper grammar spelling fix',
      when: () => harperSupported() && getState().harperEnabled && !!getState().editorViewRef,
      run: () => {
        const view = getState().editorViewRef
        if (view) harperApplyFirstSuggestion(view)
      }
    },
    {
      id: 'editor.harper.addWord',
      title: tr('editor.harperAddWordToDictionary'),
      category: tr('settings.editor'),
      keywords: 'harper spelling dictionary',
      when: () => harperSupported() && getState().harperEnabled && !!getState().editorViewRef,
      run: () => {
        const view = getState().editorViewRef
        if (view) harperAddWordAtCursor(view, harperEditorConfig())
      }
    },
    {
      id: 'editor.harper.ignore',
      title: tr('editor.harperIgnoreSuggestion'),
      category: tr('settings.editor'),
      keywords: 'harper grammar spelling',
      when: () => harperSupported() && getState().harperEnabled && !!getState().editorViewRef,
      run: () => {
        const view = getState().editorViewRef
        if (view) harperIgnoreAtCursor(view, harperEditorConfig())
      }
    },
    {
      id: 'editor.tabs.toggle',
      title: getState().tabsEnabled ? tr('editor.disableTabs') : tr('editor.enableTabs'),
      category: tr('settings.editor'),
      run: () => getState().setTabsEnabled(!getState().tabsEnabled)
    },
    {
      id: 'editor.keep-panels.toggle',
      title: getState().keepPanelsAcrossNotes
        ? tr('editor.rememberPanelsPerNote')
        : tr('editor.keepPanelsWhenSwitchingNotes'),
      category: tr('settings.editor'),
      keywords: 'panels connections outline comments calendar sticky per note remember switch',
      run: () => getState().setKeepPanelsAcrossNotes(!getState().keepPanelsAcrossNotes)
    },
    {
      id: 'editor.persist-undo-history.toggle',
      title: getState().persistUndoHistory
        ? tr('editor.stopKeepingUndoHistoryAfterQuitting')
        : tr('editor.keepUndoHistoryAfterQuitting'),
      category: tr('settings.editor'),
      keywords: 'undofile undo redo history persistent restart quit vim',
      when: () => !!window.zen?.getCapabilities?.().supportsUndoFile,
      run: () => getState().setPersistUndoHistory(!getState().persistUndoHistory)
    },
    {
      id: 'editor.word-wrap.toggle',
      title: getState().wordWrap ? tr('editor.disableWordWrap') : tr('editor.enableWordWrap'),
      category: tr('settings.editor'),
      shortcut: shortcut('global.toggleWordWrap'),
      keywords: 'wrap line soft hard',
      run: () => getState().setWordWrap(!getState().wordWrap)
    },
    {
      id: 'sidebar.note-label.toggle',
      title: getState().sidebarNoteLabelMode === 'filename'
        ? tr('editor.showNoteTitlesInFileLists') : tr('editor.showFilenamesInFileLists'),
      category: tr('editor.view'),
      keywords: 'sidebar title filename extension',
      run: () => getState().setSidebarNoteLabelMode(getState().sidebarNoteLabelMode === 'filename' ? 'title' : 'filename')
    },
    {
      id: 'editor.auto-reveal.toggle',
      title: getState().autoReveal
        ? tr('editor.disableAutoRevealActiveNote')
        : tr('editor.enableAutoRevealActiveNote'),
      category: tr('settings.editor'),
      run: () => getState().setAutoReveal(!getState().autoReveal)
    },
    {
      id: 'editor.quick-note-date.toggle',
      title: getState().quickNoteDateTitle
        ? tr('editor.disableQuickNoteDateTitles')
        : tr('editor.enableQuickNoteDateTitles')
      ,
      category: tr('settings.editor'),
      keywords: 'daily date today yyyy-mm-dd',
      run: () => getState().setQuickNoteDateTitle(!getState().quickNoteDateTitle)
    },
    {
      id: 'editor.pdf-embed.compact',
      title: 'PDF Embeds: Compact Card',
      category: tr('settings.editor'),
      keywords: 'pdf embed compact card preview reference',
      when: () => getState().pdfEmbedInEditMode !== 'compact',
      run: () => getState().setPdfEmbedInEditMode('compact')
    },
    {
      id: 'editor.pdf-embed.full',
      title: 'PDF Embeds: Inline Viewer',
      category: tr('settings.editor'),
      keywords: 'pdf embed full iframe inline',
      when: () => getState().pdfEmbedInEditMode !== 'full',
      run: () => getState().setPdfEmbedInEditMode('full')
    }
  )

  /* ---------------- Reference pane ---------------- */
  cmds.push(
    {
      id: 'ref.pin',
      title: tr('editor.pinActiveNoteAsReference'),
      category: tr('editor.reference'),
      keywords: 'sticky side companion research',
      when: () => !!getState().activeNote,
      run: async () => {
        const path = getState().activeNote?.path
        if (path) await getState().pinReference(path)
      }
    },
    {
      id: 'ref.unpin',
      title: tr('editor.unpinReference'),
      category: tr('editor.reference'),
      when: () => !!getState().pinnedRefPath,
      run: () => {
        getState().unpinReference()
      }
    },
    {
      id: 'ref.toggle',
      title: getState().pinnedRefVisible
        ? tr('editor.hideReferencePane')
        : tr('editor.showReferencePane'),
      category: tr('editor.reference'),
      when: () => !!getState().pinnedRefPath,
      run: () => {
        getState().togglePinnedRefVisible()
      }
    },
    {
      id: 'ref.focus',
      title: tr('editor.focusReferencePane'),
      category: tr('editor.reference'),
      when: () =>
        !!getState().pinnedRefPath && getState().pinnedRefVisible,
      run: () => {
        const cm = document.querySelector<HTMLElement>(
          '[data-pane-id="pinned-ref"] .cm-content'
        )
        cm?.focus()
      }
    }
  )

  /* ---------------- Theme ---------------- */
  // One entry that opens a dedicated nested picker with live preview.
  // `CommandPalette` recognises this id and swaps its list in-place
  // instead of running anything.
  cmds.push({
    id: 'ui.themes',
    title: tr('editor.themes'),
    category: 'UI',
    keywords: 'color appearance palette dark light',
    run: () => {
      /* handled by CommandPalette */
    }
  })
  cmds.push({
    id: 'ui.newTheme',
    title: tr('editor.newCustomTheme'),
    category: 'UI',
    keywords: 'custom theme create css appearance author new',
    when: () => window.zen.getAppInfo().runtime === 'desktop',
    run: async () => {
      const name = await promptApp({
        title: tr('settings.newTheme'),
        description: tr('settings.createsAFolderWithAManifestJson'),
        placeholder: tr('settings.myTheme'),
        initialValue: tr('settings.myTheme'),
        okLabel: tr('settings.create')
      })
      if (name === null) return
      const slug = await window.zen.createCustomTheme?.({ name: name.trim() || tr('settings.myTheme') })
      if (slug) void window.zen.revealCustomThemesDir?.(slug)
    }
  })
  cmds.push({
    id: 'ui.overrides',
    title: tr('editor.overrides'),
    category: 'UI',
    keywords: 'css override tweak override theme appearance customize color',
    when: () => window.zen.getAppInfo().runtime === 'desktop',
    run: () => getState().setSettingsOpen(true)
  })

  /* ---------------- Tags ---------------- */
  cmds.push(
    {
      id: 'tag.rename',
      title: tr('editor.renameTag'),
      category: tr('editor.tag'),
      run: async () => {
        const from = await promptApp({
          title: tr('editor.renameTagOldName'),
          placeholder: 'tag'
        })
        if (!from) return
        const cleanFrom = from.replace(/^#/, '').trim()
        if (!cleanFrom) return
        const to = await promptApp({
          title: tr('editor.rename0To', {0: cleanFrom}),
          placeholder: 'new-tag'
        })
        if (!to) return
        const cleanTo = to.replace(/^#/, '').trim()
        if (!cleanTo) return
        await getState().renameTag(cleanFrom, cleanTo)
      }
    },
    {
      id: 'tag.delete',
      title: tr('editor.deleteTag'),
      category: tr('editor.tag'),
      run: async () => {
        const tag = await promptApp({
          title: tr('editor.deleteTagAcrossAllNotes'),
          placeholder: 'tag'
        })
        if (!tag) return
        const clean = tag.replace(/^#/, '').trim()
        if (!clean) return
        await getState().deleteTag(clean)
      }
    }
  )

  /* ---------------- App / Vault ---------------- */
  cmds.push(
    {
      id: 'demo.generate',
      title: getState().notes.some((note) => isDemoTourStartPath(note.path))
        ? tr('editor.regenerateDemoTourNotes')
        : tr('editor.generateDemoTourNotes'),
      category: tr('editor.demo'),
      keywords: 'demo onboarding starter tour sample example seed welcome',
      when: () => !!getState().vault,
      run: async () => {
        const installed = getState().notes.some((note) => isDemoTourStartPath(note.path))
        const ok = await confirmApp({
          title: installed
            ? tr('editor.regenerateTheBuiltInDemoTourIn')
            : tr('editor.generateTheBuiltInDemoTourIn'),
          description: installed
            ? tr('editor.thisWillOverwriteTheSeededDemoNotes')
            : tr('editor.thisWillAddStarterNotesUnderInbox'),
          confirmLabel: installed ? tr('editor.regenerate') : tr('editor.generate')
        })
        if (!ok) return
        const result = await window.zen.generateDemoTour()
        await getState().refreshNotes()
        for (const path of result.notePaths) {
          await getState().applyChange({ kind: 'change', path, folder: 'inbox' })
        }
        // A server that still writes the older note names reports them here.
        await getState().selectNote(
          result.notePaths.find(isDemoTourStartPath) ?? DEMO_TOUR_START_PATH
        )
      }
    },
    {
      id: 'demo.remove',
      title: tr('editor.removeDemoTourNotes'),
      category: tr('editor.demo'),
      keywords: 'demo onboarding starter tour sample example delete clear uninstall',
      when: () => getState().notes.some((note) => isDemoTourStartPath(note.path)),
      run: async () => {
        const ok = await confirmApp({
          title: tr('editor.removeTheBuiltInDemoTourFrom'),
          description:
            tr('editor.thisDeletesTheSeededDemoNotesUnder'),
          confirmLabel: tr('editor.removeDemoTour'),
          danger: true
        })
        if (!ok) return
        const result = await window.zen.removeDemoTour()
        await getState().refreshNotes()
        for (const path of result.notePaths) {
          await getState().applyChange({ kind: 'unlink', path, folder: 'inbox' })
        }
      }
    },
    {
      id: 'app.help',
      title: tr('editor.openHelp'),
      category: tr('editor.app'),
      keywords: 'manual docs documentation shortcuts vim onboarding learn',
      run: () => getState().openHelpView()
    },
    {
      id: 'app.onboarding.restart',
      title: tr('editor.showOnboardingWizard'),
      category: tr('editor.app'),
      keywords: 'onboarding welcome wizard setup first-run getting started vim theme vault',
      run: () => getState().restartOnboarding()
    },
    {
      id: 'app.settings',
      title: tr('editor.openSettings'),
      category: tr('editor.app'),
      shortcut: shortcut('global.openSettings'),
      keywords: 'preferences',
      run: () => getState().setSettingsOpen(true)
    },
    {
      id: 'app.vault.pick',
      title:
        window.zen.getCapabilities().supportsRemoteWorkspace &&
        window.zen.getAppInfo().runtime === 'desktop'
          ? tr('settings.openLocalVault')
          : tr('editor.openVault'),
      category: tr('settings.vault'),
      keywords: 'vault local open folder workspace',
      when: () => window.zen.getAppInfo().runtime !== 'web',
      run: () => getState().openVaultPicker()
    },
    {
      id: 'app.vault.openWindow',
      title: tr('editor.openLocalVaultInNewWindow'),
      category: tr('settings.vault'),
      keywords: 'vault local open folder workspace window tab multiple',
      when: () =>
        window.zen.getAppInfo().runtime === 'desktop' &&
        window.zen.getCapabilities().supportsLocalFilesystemPickers,
      run: async () => {
        await window.zen.openVaultWindow()
      }
    },
    {
      id: 'app.file.open',
      title: tr('editor.openFile'),
      category: tr('settings.vault'),
      keywords: 'open file markdown external outside vault one-off document proofread standalone',
      shortcut: shortcut('global.openFile'),
      when: () =>
        window.zen.getAppInfo().runtime === 'desktop' &&
        window.zen.getCapabilities().supportsLocalFilesystemPickers,
      run: async () => {
        await window.zen.openFileDialog()
      }
    },
    {
      id: 'app.vault.close',
      title: tr('editor.closeCurrentVault'),
      category: tr('settings.vault'),
      keywords: 'vault local close remove forget workspace',
      when: () =>
        window.zen.getAppInfo().runtime === 'desktop' &&
        getState().workspaceMode !== 'remote' &&
        !!getState().vault,
      run: () => getState().closeVault()
    },
    {
      id: 'app.cloud.reviewConflicts',
      title: tr('editor.reviewCloudSyncConflicts'),
      category: tr('settings.vault'),
      keywords: 'cloud sync conflict merge review resolve queue two devices differ settings',
      shortcut: getState().vimMode ? leaderShortcut('vim.leaderCloudConflicts') : undefined,
      // Hidden while nothing waits: the same dialogs the status bar's Review
      // opens (the file queue first, then the vault settings question), and
      // there is nothing to review without one of them.
      when: () => hasPendingCloudReview(),
      run: () => openPendingCloudReview(getState().activeNote?.path)
    },
    // One entry per note an assistant edited through MCP that has not been
    // reviewed yet (docs/ideas/agent-edit-review.md), newest first. A record
    // whose note is gone (deleted outside ZenNotes) has nothing to open.
    ...Object.values(getState().agentEdits)
      .filter((summary) => getState().notes.some((note) => note.path === summary.notePath))
      .sort((a, b) => b.at - a.at)
      .map(
        (summary): Command => ({
          id: `app.agentEdits.review:${summary.notePath}`,
          title: tr('editor.reviewAgentChanges0', {0: (summary.notePath.split('/').pop() ?? summary.notePath).replace(/\.md$/i, '')}),
          category: tr('editor.note'),
          keywords: `assistant agent mcp ai changes diff review accept reject ${summary.agent} ${summary.notePath}`,
          run: async () => {
            await getState().selectNote(summary.notePath)
            requestAgentEditReview(summary.notePath)
          }
        })
      ),
    {
      id: 'app.cloud.reviewVaultRemoval',
      title: tr('editor.reviewCloudVault'),
      category: tr('settings.vault'),
      keywords: 'cloud sync vault deleted unavailable gone stopped syncing link choose new',
      shortcut: getState().vimMode ? leaderShortcut('vim.leaderCloudConflicts') : undefined,
      // While this vault's Cloud vault is gone the key opens Settings → Cloud,
      // as the status bar's Review does. A waiting decision keeps the key.
      when: () => !hasPendingCloudReview() && hasCloudVaultRemovalNotice(),
      run: () => {
        requestSettingsTarget('cloud')
        getState().setSettingsOpen(true)
      }
    },
    {
      id: 'app.vault.switch',
      title: tr('editor.switchVault'),
      category: tr('settings.vault'),
      keywords: 'vault local remote switch workspace recent picker server',
      when: () =>
        window.zen.getAppInfo().runtime === 'desktop' &&
        (window.zen.getCapabilities().supportsLocalFilesystemPickers ||
          window.zen.getCapabilities().supportsRemoteWorkspace),
      run: () => {
        /* handled by CommandPalette */
      }
    },
    {
      id: 'vault.rename',
      title: tr('editor.renameVault'),
      category: tr('settings.vault'),
      keywords: 'vault name display name rename label switcher sidebar header folder',
      // Local vaults only (#692): a temporary folder session writes nothing
      // into its folder, and a remote workspace's settings belong to its server.
      when: () => canRenameVault(getState()),
      run: async () => {
        await renameVaultWithPrompt()
      }
    },
    {
      id: 'app.workspace.remote',
      title: tr('editor.connectToRemoteVault'),
      category: tr('settings.vault'),
      keywords: 'vault remote server workspace self-hosted',
      when: () =>
        window.zen.getAppInfo().runtime === 'desktop' &&
        window.zen.getCapabilities().supportsRemoteWorkspace,
      run: () => getState().connectRemoteWorkspace()
    },
    {
      id: 'app.workspace.local',
      title: tr('editor.switchToLocalVault'),
      category: tr('settings.vault'),
      keywords: 'vault local workspace disconnect return',
      when: () =>
        window.zen.getAppInfo().runtime === 'desktop' &&
        getState().workspaceMode === 'remote',
      run: () => getState().disconnectRemoteWorkspace()
    },
    {
      id: 'app.assets.reveal',
      title: tr('editor.revealVaultRoot'),
      category: tr('editor.app'),
      when: () =>
        getState().workspaceMode !== 'remote' &&
        window.zen.getAppInfo().runtime === 'desktop',
      run: () => getState().revealAssetsDir()
    },
    {
      id: 'cli.check-updates',
      title: tr('editor.checkForZnUpdates'),
      category: 'CLI',
      keywords: 'cli zn terminal command line update upgrade version release',
      when: () =>
        window.zen.getAppInfo().runtime === 'desktop' &&
        window.zen.getCapabilities().supportsCliInstall &&
        typeof window.zen.cliUpdateCheck === 'function',
      run: async () => {
        const before = await window.zen.cliUpdateGetState?.()
        if (!before?.supported) return
        const install = await window.zen.cliGetStatus()
        if (!install.installedAt || !install.installedByThisApp) {
          await confirmApp({
            title: 'zn is not managed by ZenNotes',
            description: install.installedAt
              ? tr('editor.theZnAt0CameFromAnother', {0: install.installedAt})
              : tr('editor.installZnFromSettingsCLIFirstZenNotes'),
            confirmLabel: 'OK',
            cancelLabel: tr('editor.close')
          })
          return
        }
        let state = await window.zen.cliUpdateCheck?.({ install: before.autoUpdate })
        if (state?.phase === 'available') {
          const proceed = await confirmApp({
            title: `zn ${state.availableVersion ?? ''} is available`,
            description:
              tr('editor.installItNowTheZnYouHave'),
            confirmLabel: tr('settings.install'),
            cancelLabel: tr('editor.later')
          })
          if (!proceed) return
          state = await window.zen.cliUpdateCheck?.({ install: true })
        }
        await confirmApp({
          title: 'zn updates',
          description: state?.message ?? tr('editor.checkedForZnUpdates'),
          confirmLabel: 'OK',
          cancelLabel: tr('editor.close')
        })
      }
    },
    {
      id: 'cli.install',
      title: tr('editor.installCommandLineToolZn'),
      category: 'CLI',
      keywords: 'cli zn terminal shell command line install symlink path bin',
      when: () =>
        window.zen.getAppInfo().runtime === 'desktop' &&
        window.zen.getCapabilities().supportsCliInstall,
      run: async () => {
        const status = await window.zen.cliGetStatus()
        if (!status.supportedPlatform) {
          await confirmApp({
            title: 'CLI not supported on this platform',
            description: status.reason ?? 'CLI install is currently macOS- and Linux-only.',
            confirmLabel: 'OK',
            cancelLabel: tr('editor.close')
          })
          return
        }
        if (!status.available) {
          await confirmApp({
            title: 'CLI wrapper not bundled',
            description:
              status.reason ?? tr('editor.theCLIWrapperHasNotBeenBuilt'),
            confirmLabel: 'OK',
            cancelLabel: tr('editor.close')
          })
          return
        }
        if (status.installedAt && status.installedByThisApp) {
          await confirmApp({
            title: 'zn is already installed',
            description: tr('editor.installedAt0RunZnHelpFrom', {0: status.installedAt}),
            confirmLabel: 'OK',
            cancelLabel: tr('editor.close')
          })
          return
        }
        if (status.installedAt && !status.installedByThisApp) {
          await confirmApp({
            title: tr('editor.aDifferentZnAlreadyExists'),
            description: `${status.installedAt} is not managed by ZenNotes. Remove it manually if you want ZenNotes to take over.`,
            confirmLabel: 'OK',
            cancelLabel: tr('editor.close')
          })
          return
        }
        const lines: string[] = []
        if (status.requiresSudo) {
          lines.push(
            'macOS will prompt for an admin password because no user-writable directory was found on your PATH.'
          )
        }
        if (status.pathHint) {
          lines.push(
            tr('editor.headsUp0IsNotOnYour', {0: status.defaultTarget.replace(/\/[^/]+$/, '')})
          )
        }
        const ok = await confirmApp({
          title: tr('editor.installZnTo0', {0: status.defaultTarget}),
          description: lines.join('\n\n') || undefined,
          confirmLabel: tr('settings.install')
        })
        if (!ok) return
        try {
          const next = await window.zen.cliInstall()
          const followUp = next.pathHint
            ? `\n\nAdd ${next.defaultTarget.replace(/\/[^/]+$/, '')} to your PATH so the shell can find it:\n${next.pathHint}`
            : ''
          await confirmApp({
            title: 'zn installed',
            description: tr('editor.symlinkCreatedAt0OpenAFresh', {0: next.installedAt ?? next.defaultTarget, 1: followUp}),
            confirmLabel: 'OK',
            cancelLabel: tr('editor.close')
          })
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          if (/canceled/i.test(message)) return
          await confirmApp({
            title: tr('editor.installFailed'),
            description: message,
            confirmLabel: 'OK',
            cancelLabel: tr('editor.close'),
            danger: true
          })
        }
      }
    },
    {
      id: 'cli.uninstall',
      title: tr('editor.uninstallCommandLineToolZn'),
      category: 'CLI',
      keywords: 'cli zn terminal shell command line uninstall remove symlink',
      when: () =>
        window.zen.getAppInfo().runtime === 'desktop' &&
        window.zen.getCapabilities().supportsCliInstall,
      run: async () => {
        const status = await window.zen.cliGetStatus()
        if (!status.installedAt) {
          await confirmApp({
            title: 'zn is not installed',
            description: tr('editor.thereIsNothingToUninstall'),
            confirmLabel: 'OK',
            cancelLabel: tr('editor.close')
          })
          return
        }
        if (!status.installedByThisApp) {
          await confirmApp({
            title: tr('editor.notManagedByZenNotes'),
            description: `${status.installedAt} was not installed by this app. Remove it manually if you really want it gone.`,
            confirmLabel: 'OK',
            cancelLabel: tr('editor.close')
          })
          return
        }
        const ok = await confirmApp({
          title: tr('editor.removeZnFrom0', {0: status.installedAt}),
          description:
            'macOS may prompt for an admin password to remove the symlink. The CLI binary inside the app stays bundled, so you can reinstall any time.',
          confirmLabel: tr('settings.uninstall'),
          danger: true
        })
        if (!ok) return
        try {
          await window.zen.cliUninstall()
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          if (/canceled/i.test(message)) return
          await confirmApp({
            title: tr('editor.uninstallFailed'),
            description: message,
            confirmLabel: 'OK',
            cancelLabel: tr('editor.close'),
            danger: true
          })
        }
      }
    },
    {
      id: 'cli.openSettings',
      title: tr('editor.openCLISettings'),
      category: 'CLI',
      keywords: 'cli zn terminal settings command line preferences',
      when: () =>
        window.zen.getAppInfo().runtime === 'desktop' &&
        window.zen.getCapabilities().supportsCliInstall,
      run: () => {
        // Without a target Settings reopens on whatever page it showed last.
        requestSettingsTarget('cli')
        getState().setSettingsOpen(true)
      }
    }
  )

  if (
    window.zen.getAppInfo().runtime === 'desktop' &&
    window.zen.getCapabilities().supportsRemoteWorkspace
  ) {
    const { remoteWorkspaceProfiles } = getState()
    for (const profile of remoteWorkspaceProfiles) {
      const isCurrent = getState().remoteWorkspaceInfo?.profileId === profile.id
      cmds.push({
        id: `app.workspace.remote.profile.${profile.id}`,
        title: `${isCurrent ? tr('editor.remoteVaultConnected') : tr('editor.remoteVault')} ${profile.name}`,
        category: tr('settings.vault'),
        keywords: `${profile.name} ${profile.baseUrl} ${profile.vaultPath ?? ''} vault remote server workspace saved profile`,
        run: () => {
          if (isCurrent) return
          return getState().connectRemoteWorkspaceProfile(profile.id)
        }
      })
    }
  }

  /* ---------------- Workflows: the picker, and one Run entry each ---------------- */
  // Built from the store's workflow index the same way the remote profiles
  // above are built from theirs, so the palette always reflects the vault as
  // of the moment it opened. Drafts are left out on purpose: a draft cannot
  // run, and a row that only answers with an error is worse than no row.
  {
    const state = getState()
    // Where a workflow could run at all: any host that can keep workflow
    // files and journals, the same predicate the Workflows view uses. Gating
    // on runtime === 'desktop' left capable web workspaces (a 2.29 server
    // advertising supportsWorkflows) with a working view but no palette rows
    // and no vim ex-commands, on the keyboard-first surface of all places.
    // Deliberately NOT gated on the feature switch, because the tutorial below
    // must be findable BEFORE someone has opted in: starting it IS the opt-in,
    // exactly like the button in Settings.
    const workflowsPossibleHere =
      canManageWorkflows(
        window.zen.getAppInfo().runtime,
        state.workspaceMode,
        window.zen.getCapabilities()
      ) && typeof window.zen.applyWorkflow === 'function'
    if (workflowsPossibleHere) {
      cmds.push({
        id: 'workflow.tutorial',
        title: tr('editor.startWorkflowsTutorial'),
        category: tr('editor.workflow'),
        keywords: 'workflow tutorial learn guide walkthrough practice lesson automation onboarding',
        when: () => getState().workspaceMode !== 'remote',
        run: () => {
          // Lazy on purpose: the tutorial's chapters and seeds belong to the
          // lazy layer, and a palette command must not drag them into boot.
          void import('./workflow-tutorial-flow').then((mod) => mod.startWorkflowTutorial())
        }
      })
    }
    const runnableHere = state.workflowsEnabled && workflowsPossibleHere
    if (runnableHere) {
      // `runnableHere` gates what this build of the list contains; the `when`
      // guard gates every LATER use of a captured command object. The vim ex
      // registry snapshots commands at editor mount, so without `when`, a
      // `:workflow_run_…` name kept running the full write ladder after the
      // feature was switched off in Settings.
      const stillOn = (): boolean => getState().workflowsEnabled
      // The browsable list, in the same drill-down shape as `Switch Vault…`.
      cmds.push({
        id: 'workflow.runPicker',
        title: tr('editor.runWorkflow'),
        category: tr('editor.workflow'),
        keywords: 'workflow run list pick choose automation trigger pipeline',
        when: stillOn,
        run: () => {
          /* handled by CommandPalette */
        }
      })
      for (const entry of state.workflowIndex) {
        if (entry.status !== 'active') continue
        cmds.push({
          id: `workflow.run.${entry.id}`,
          title: tr('editor.run0', {0: entry.name}),
          category: tr('editor.workflow'),
          keywords: `${entry.name} ${entry.description} ${entry.id} workflow run automation trigger pipeline`,
          when: stillOn,
          run: () => runWorkflowById(entry.id)
        })
      }
    }
  }

  cmds.push({
    id: 'app.webFullscreen',
    title: tr('editor.toggleFullScreen'),
    category: tr('editor.view'),
    keywords: 'fullscreen full screen 全屏 退出全屏 web view',
    when: () => {
      try {
        return (
          window.zen?.getAppInfo?.().runtime === 'web' &&
          Boolean(document.fullscreenEnabled)
        )
      } catch {
        return false
      }
    },
    run: () => {
      void import('./web-fullscreen').then((m) => m.toggleWebFullscreen())
    },
  })

  cmds.push({
    id: 'app.projectTerminal',
    title: tr('editor.toggleNeovimInstances'),
    category: tr('editor.view'),
    keywords: 'terminal nvim neovim 终端 项目终端 保活',
    when: isProjectTerminalSupported,
    run: () => useProjectTerminal.getState().toggleOpen(),
  })

  cmds.push({
    id: 'app.worktreeBar',
    title: webWorkspace.scope === 'global' ? '显示/隐藏全局状态栏' : '显示/隐藏工作树栏',
    category: tr('editor.view'),
    keywords: 'worktree bar header collapse global status 工作树 全局状态栏 顶栏 折叠 隐藏 显示',
    when: () => window.zen?.getAppInfo?.().runtime === 'web',
    run: () => toggleWorktreeBar(),
  })

  cmds.push({
    id: 'app.activityBar',
    title: '显示/隐藏菜单栏',
    category: tr('editor.view'),
    shortcut: shortcut('global.toggleActivityBar'),
    keywords: 'activity bar nav dock collapse hide show 菜单栏 活动栏 停靠 隐藏 显示 折叠',
    run: () => useActivityBarPrefs.getState().toggleHidden(),
  })

  cmds.push({
    id: 'app.createMenu',
    title: '新建条目…',
    category: tr('editor.view'),
    keywords: 'new create menu 新建 创建 会话 会议 笔记 日程 流水线 任务',
    when: () => window.zen?.getAppInfo?.().runtime === 'web',
    run: () => {
      window.dispatchEvent(new CustomEvent(OPEN_CREATE_MENU_EVENT))
    },
  })

  // Filter out commands whose `when` guard rejects them.
  if (options?.includeUnavailable) return cmds
  return cmds.filter((c) => !c.when || c.when())
}

// Keep workspace-only commands out of desktop and the static keymap catalog.
const workbenchGroups = {
  会话: { get chat() { return tr('editor.newSingleRoleChat') }, get meeting() { return tr('editor.newMultiRoleMeeting') }, get auto() { return tr('editor.chooseMeetingAutomatically') }, get sessions() { return tr('editor.switchSession') }, get copySessionId() { return tr('sessions.copySessionId') }, get stop() { return tr('editor.stopGeneration') }, get fork() { return tr('editor.forkSession') } },
  工作树: { get trees() { return tr('sessions.switchWorktree') }, get occupant() { return tr('sessions.viewActiveSession') }, get diff() { return tr('editor.viewWorktreeGitDiff') }, get terminal() { return tr('supervisor.manageNeovimInstances') } },
  工作台: { get dock() { return tr('editor.dockChatOnTheRight') }, get main() { return tr('editor.moveChatToMainEditor') }, get overlay() { return tr('editor.openChatOverlay') }, get roster() { return tr('editor.toggleMeetingMembers') }, get settings() { return tr('editor.openSettings') } },
  拍板与项目: { get approvals() { return tr('editor.openApprovals') }, get next() { return tr('editor.nextPendingApproval') }, get projects() { return tr('editor.switchProject') }, get governance() { return tr('editor.openProjectGovernance') } },
} as const

type Keys<T> = T extends unknown ? keyof T : never
type WorkbenchAction = Keys<(typeof workbenchGroups)[keyof typeof workbenchGroups]>
export function buildWorkbenchCommands(actions: Partial<Record<WorkbenchAction, Command['run'] | false>>): Command[] {
  const result: Command[] = []
  for (const [category, group] of Object.entries(workbenchGroups)) {
    for (const [id, title] of Object.entries(group)) {
      const run = actions[id as WorkbenchAction]
      if (run) result.push({ id: `workbench.${id}`, category, title, run })
    }
  }
  return result
}
