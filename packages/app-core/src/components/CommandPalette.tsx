import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../lib/i18n'
import { useWorkbenchCommands, type RecipeCommand } from './sessions/workbench-commands'
import { useWorkbench } from './sessions/workbench'
import { useToastStore } from '../lib/toast'
/**
 * Cmd+Shift+P command palette with nested picker modes for themes and
 * vault switching. Theme rows live-preview while vault rows switch
 * workspaces only when explicitly selected.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store'
import { buildCommands, type Command } from '../lib/commands'
import {
  loadRecentCommandIds,
  recordCommandUse,
  RECENT_COMMAND_COUNT
} from '../lib/command-history'
import { rankItems } from '../lib/fuzzy-score'
import { isPaletteNextKey, isPalettePreviousKey } from '../lib/palette-nav'
import { isImeComposing } from '../lib/ime'
import {
  canReturnToCommandList,
  shouldRefocusEditorAfterCommand
} from '../lib/command-palette-mode'
import { THEMES, type ThemeFamily, type ThemeMode, type ThemeOption } from '../lib/themes'
import {
  buildVaultSwitcherEntries,
  newWindowVaultRows,
  type BrowseVaultSwitcherEntry,
  type VaultSwitcherEntry
} from '../lib/vault-switcher'
import { runWorkflowById } from '../lib/workflow-trigger'
import type { WorkflowIndexEntry } from '../lib/workflow-index'
import { focusEditorNormalMode } from '../lib/editor-focus'
import { useCloudSyncStatusStore } from '../lib/cloud-auto-sync'
import { getPublishNoteRequest } from '../lib/publish-note-requests'
import { Modal } from './ui/Modal'

type Mode = 'main' | 'theme' | 'vault' | 'workflow'

/** Picker rows: known vaults, plus the synthetic "Browse…" row (new-window mode). */
type VaultRow = VaultSwitcherEntry | BrowseVaultSwitcherEntry

interface ThemeSnapshot {
  id: string
  family: ThemeFamily
  mode: ThemeMode
}

export function CommandPalette(): JSX.Element {
  const {locale}=useLiveLocale()

  const setOpen = useStore((s) => s.setCommandPaletteOpen)
  const setTheme = useStore((s) => s.setTheme)
  const localVaults = useStore((s) => s.localVaults)
  const remoteWorkspaceProfiles = useStore((s) => s.remoteWorkspaceProfiles)
  const currentVault = useStore((s) => s.vault)
  const workspaceMode = useStore((s) => s.workspaceMode)
  const remoteWorkspaceInfo = useStore((s) => s.remoteWorkspaceInfo)
  const initialMode = useStore((s) => s.commandPaletteInitialMode)
  const workflowIndex = useStore((s) => s.workflowIndex)
  const refreshLocalVaults = useStore((s) => s.refreshLocalVaults)
  const refreshRemoteWorkspaceProfiles = useStore((s) => s.refreshRemoteWorkspaceProfiles)
  const openLocalVault = useStore((s) => s.openLocalVault)
  const connectRemoteWorkspaceProfile = useStore((s) => s.connectRemoteWorkspaceProfile)
  const supportsRemoteWorkspace =
    window.zen.getAppInfo().runtime === 'desktop' &&
    window.zen.getCapabilities().supportsRemoteWorkspace

  const [mode, setMode] = useState<Mode>(initialMode)
  // Whether the vault picker switches the current window or opens a new one (#244).
  const [vaultAction, setVaultAction] = useState<'switch' | 'new-window'>('switch')
  const [query, setQuery] = useState(() => useWorkbench.getState().commandQuery)
  useEffect(() => { useWorkbench.setState({ commandQuery: '' }) }, [])
  const [step, setStep] = useState<{ command: RecipeCommand; args: string[] }>()
  const [working, setWorking] = useState(false)
  const workspace = useWorkbenchCommands()
  const [active, setActive] = useState(0)
  const [recentIds, setRecentIds] = useState<string[]>(() => loadRecentCommandIds())
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  // Original theme snapshot captured when entering the theme picker.
  // Used to revert if the user cancels with Escape or clicks outside.
  const originalThemeRef = useRef<ThemeSnapshot | null>(null)
  const committedRef = useRef(false)

  const builtin = useMemo(() => buildCommands(), [locale])
  const allCommands = [...workspace.commands, ...builtin]

  // Recently-used commands surfaced at the top — only with an empty query, in
  // command mode. `allCommands` is already filtered by each command's `when`
  // guard, so unavailable recents are skipped (and the next one fills in).
  const recentCommands = useMemo<Command[]>(() => {
    if (query.trim() || mode !== 'main') return []
    const byId = new Map(allCommands.map((c) => [c.id, c]))
    const out: Command[] = []
    for (const id of recentIds) {
      const cmd = byId.get(id)
      if (cmd) out.push(cmd)
      if (out.length >= RECENT_COMMAND_COUNT) break
    }
    return out
  }, [query, mode, allCommands, recentIds])

  const commandResults = useMemo<Command[]>(() => {
    const ranked = rankItems(allCommands, query, [
      { get: (c) => c.title, weight: 1 },
      { get: (c) => c.keywords, weight: 0.7 },
      { get: (c) => c.category, weight: 0.5 }
    ])
    if (recentCommands.length === 0) return ranked
    // Pull recents to the top; drop their duplicates from the rest.
    const recentSet = new Set(recentCommands.map((c) => c.id))
    return [...recentCommands, ...ranked.filter((c) => !recentSet.has(c.id))]
  }, [allCommands, query, recentCommands])

  const themeResults = useMemo<ThemeOption[]>(
    () =>
      rankItems(THEMES, query, [
        { get: (t) => t.label, weight: 1 },
        { get: (t) => t.family, weight: 0.9 },
        { get: (t) => t.variant, weight: 0.6 }
      ]),
    [query]
  )

  const vaultOptions = useMemo<VaultRow[]>(() => {
    const entries = buildVaultSwitcherEntries({
      localVaults,
      remoteProfiles: remoteWorkspaceProfiles,
      currentVault,
      workspaceMode,
      remoteWorkspaceInfo
    })
    // The new-window picker lists known local vaults (most-recent first) plus a
    // "Browse…" fallback to the folder picker. Remote workspaces don't apply.
    if (vaultAction === 'new-window') return newWindowVaultRows(entries)
    return entries
  }, [
    vaultAction,
    currentVault,
    localVaults,
    remoteWorkspaceInfo,
    remoteWorkspaceProfiles,
    workspaceMode
  ])

  const vaultResults = useMemo<VaultRow[]>(
    () =>
      rankItems(vaultOptions, query, [
        { get: (v) => v.name, weight: 1 },
        { get: (v) => v.location, weight: 0.7 },
        { get: (v) => v.kind, weight: 0.4 }
      ]),
    [query, vaultOptions]
  )

  // Only what may run: the picker's promise is that Enter does something, and
  // a draft's answer would be an error toast.
  const workflowOptions = useMemo(
    () => workflowIndex.filter((entry) => entry.status === 'active'),
    [workflowIndex]
  )

  const workflowResults = useMemo(
    () =>
      rankItems(workflowOptions, query, [
        { get: (w) => w.name, weight: 1 },
        { get: (w) => w.description, weight: 0.7 },
        { get: (w) => w.id, weight: 0.5 }
      ]),
    [query, workflowOptions]
  )

  const resultsLength =
    mode === 'main'
      ? commandResults.length
      : mode === 'theme'
        ? themeResults.length
        : mode === 'workflow'
          ? workflowResults.length
          : vaultResults.length

  useEffect(() => {
    inputRef.current?.focus()
    if (initialMode === 'vault') {
      void refreshLocalVaults()
      if (supportsRemoteWorkspace) void refreshRemoteWorkspaceProfiles()
    }
  }, [initialMode, refreshLocalVaults, refreshRemoteWorkspaceProfiles, supportsRemoteWorkspace])
  // Selection sync:
  //  - Main mode: start at the top of the results on every query change.
  //  - Theme mode: keep the currently-applied theme highlighted as the
  //    filter narrows. If it's filtered out, leave active at -1 (no
  //    row highlighted, no preview churn) until the user arrows.
  useEffect(() => {
    if (mode === 'main') {
      setActive(0)
      return
    }
    if (mode === 'vault') {
      setActive(vaultResults.length > 0 ? 0 : -1)
      return
    }
    if (mode === 'workflow') {
      setActive(workflowResults.length > 0 ? 0 : -1)
      return
    }
    const currentId = useStore.getState().themeId
    const idx = themeResults.findIndex((t) => t.id === currentId)
    setActive(idx)
  }, [query, mode, themeResults, vaultResults.length, workflowResults.length])

  // Keep the active row in view.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-cmd-idx="${active}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [active])

  /* -------- Theme preview on active change -------- */
  useEffect(() => {
    if (mode !== 'theme') return
    if (active < 0) return
    const theme = themeResults[active]
    if (!theme) return
    // No-op preview when the highlighted theme is already active —
    // prevents re-running `setTheme` each time the filter narrows and
    // we re-sync the cursor onto the currently-applied theme.
    const s = useStore.getState()
    if (s.themeId === theme.id) return
    setTheme({ id: theme.id, family: theme.family, mode: theme.mode })
  }, [active, mode, themeResults, setTheme])

  /* -------- Lifecycle: enter / leave theme mode -------- */
  const enterThemeMode = (): void => {
    const s = useStore.getState()
    originalThemeRef.current = {
      id: s.themeId,
      family: s.themeFamily,
      mode: s.themeMode
    }
    committedRef.current = false
    setMode('theme')
    setQuery('')
    // The query/mode/themeResults useEffect below locks `active` onto
    // the currently-applied theme, so no setActive needed here.
  }

  const enterVaultMode = (action: 'switch' | 'new-window' = 'switch'): void => {
    setVaultAction(action)
    setMode('vault')
    setQuery('')
    setActive(0)
    void refreshLocalVaults()
    if (action === 'switch' && supportsRemoteWorkspace) void refreshRemoteWorkspaceProfiles()
    inputRef.current?.focus()
  }

  const enterWorkflowMode = (): void => {
    setMode('workflow')
    setQuery('')
    setActive(0)
    // Same courtesy the vault picker pays: re-read on entry, so a workflow
    // created since the index last loaded is already in the list.
    void useStore.getState().loadWorkflowIndex()
    inputRef.current?.focus()
  }

  const returnToMain = (): void => {
    if (mode === 'theme') revertTheme()
    setMode('main')
    setQuery('')
    setActive(0)
    inputRef.current?.focus()
  }

  const revertTheme = (): void => {
    const snap = originalThemeRef.current
    if (!snap) return
    setTheme(snap)
  }

  /* -------- Close handling -------- */
  const closePalette = (opts: { commit?: boolean } = {}): void => {
    if (mode === 'theme' && !opts.commit && !committedRef.current) {
      revertTheme()
    }
    setOpen(false)
    focusEditorNormalMode()
  }

  /* -------- Actions -------- */
  const runCommand = async (cmd: Command): Promise<void> => {
    setRecentIds(recordCommandUse(cmd.id))
    if ('recipe' in cmd && (cmd as RecipeCommand).recipe.parameters?.length) {
      setStep({command:cmd as RecipeCommand,args:[]})
      return
    }
    if (cmd.id === 'ui.themes') {
      enterThemeMode()
      inputRef.current?.focus()
      return
    }
    if (cmd.id === 'app.vault.switch') {
      enterVaultMode('switch')
      return
    }
    if (cmd.id === 'app.vault.openWindow') {
      enterVaultMode('new-window')
      return
    }
    if (cmd.id === 'workflow.runPicker') {
      enterWorkflowMode()
      return
    }
    setOpen(false)
    try {
      await cmd.run()
      if (cmd.id.startsWith('workbench.') || cmd.id.startsWith('just.')) return
      // A command that opens a note (or otherwise lands on the editor) should
      // move DOM focus there — not just set focusedPanel. Closing the palette
      // otherwise leaves focus on whatever was focused before (e.g. the
      // explorer), and the editor's own focus-on-`focusedPanel` effect is a
      // single, no-retry `view.focus()` that races the palette unmount. Mirror
      // closePalette's focus restore; the retry wins that race. Skipped when the
      // command opened Settings or another palette (search, vault text search,
      // outline, …) so we don't pull focus behind it, and likewise for the Cloud
      // conflict queue, the Cloud settings prompt and the Publish Note dialog,
      // which claim focus themselves and are tracked outside the store.
      if (
        shouldRefocusEditorAfterCommand(
          useStore.getState(),
          useCloudSyncStatusStore.getState().conflictReviewOpen ||
            useCloudSyncStatusStore.getState().settingsConflictPromptOpen ||
            getPublishNoteRequest() !== null
        )
      )
        focusEditorNormalMode()
    } catch (err) {
      useToastStore.getState().addToast(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  const commitTheme = (theme: ThemeOption): void => {
    setTheme({ id: theme.id, family: theme.family, mode: theme.mode })
    committedRef.current = true
    setOpen(false)
    focusEditorNormalMode()
  }

  const runPickedWorkflow = (entry: WorkflowIndexEntry): void => {
    // Close first: the trigger flow opens its own confirmation, and a palette
    // still up behind it would catch the keystrokes meant for the dialog.
    setOpen(false)
    void runWorkflowById(entry.id)
  }

  const switchVault = async (entry: VaultRow): Promise<void> => {
    setOpen(false)
    if (vaultAction === 'new-window') {
      // Open a known vault directly, or fall back to the folder picker.
      if (entry.kind === 'browse') await window.zen.openVaultWindow()
      else if (entry.kind === 'local') await window.zen.openVaultWindow(entry.root)
      return
    }
    if (entry.current) return
    if (entry.kind === 'local') {
      await openLocalVault(entry.root)
      return
    }
    if (entry.kind === 'remote' && entry.id) await connectRemoteWorkspaceProfile(entry.id)
  }

  const inputPlaceholder =
    mode === 'main'
      ? tr('editor.typeACommand')
      : mode === 'theme'
        ? tr('editor.pickAColorTheme')
        : mode === 'workflow'
          ? tr('editor.pickAWorkflowToRun')
          : vaultAction === 'new-window'
            ? tr('editor.openAVaultInANewWindow')
            : tr('editor.pickAVault')

  if (step) {
    const params = step.command.recipe.parameters!
    const raw = params[step.args.length]
    const param = typeof raw === 'string' ? {name: raw} : raw
    const last = step.args.length + 1 === params.length
    return <Modal size="md" layer="palette" onClose={() => setOpen(false)}>
      <form className="space-y-3 p-4" key={step.args.length} onSubmit={async (e) => {
        e.preventDefault()
        if (working) return
        const value = String(new FormData(e.currentTarget).get('value') || '')
        const args = [...step.args, value]
        if (!last) {setStep({ ...step, args }); return}
        setWorking(true)
        try { await step.command.execute(args); setOpen(false) }
        catch (error) { useToastStore.getState().addToast(String(error),'error') }
        finally { setWorking(false) }
      }}>
        <h3>{step.command.title} · {step.args.length+1}/{params.length}</h3>
        <label className="block">{param.name}
          <input name="value" autoFocus required={param.required ?? param.default == null} defaultValue={param.default ?? ''} className="mt-2 w-full rounded border border-paper-300 bg-paper-100 p-2"/>
        </label>
        <button className="rounded bg-accent px-3 py-1 text-white" disabled={working}>{last ? tr('editor.runRecipe') : tr('editor.next')}</button>
      </form>
    </Modal>
  }
  return (
    <Modal size="md" layer="palette" onClose={() => closePalette()} closeOnEsc={false}>
      {canReturnToCommandList(mode, initialMode) && (
          <div className="flex items-center gap-2 border-b border-paper-300/70 bg-paper-200/40 px-4 py-2 text-xs text-ink-500">
            <button
              type="button"
              onClick={returnToMain}
              className="rounded px-1 py-0.5 text-ink-600 transition-colors hover:bg-paper-200 hover:text-ink-900"
              aria-label={tr('editor.backToCommands')}
              title={tr('editor.backToCommands')}
            >
              {tr('editor.back')}
            </button>
            <span className="uppercase tracking-wide">
              {mode === 'theme'
                ? tr('editor.themePreviewToKeepEscToRevert')
                : mode === 'workflow'
                  ? tr('editor.runWorkflowToRunEscToReturn')
                  : vaultAction === 'new-window'
                    ? tr('editor.openVaultInNewWindowToOpen')
                    : tr('editor.switchVaultToOpenEscToReturn')}
            </span>
          </div>
        )}
        <div className="border-b border-paper-300/70 px-4 py-3">
          <input
            ref={inputRef}
            value={query}
            placeholder={inputPlaceholder}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // While composing (IME), let the input own Enter/Arrows. (#183)
              if (isImeComposing(e)) return
              if (isPaletteNextKey(e)) {
                e.preventDefault()
                e.stopPropagation()
                setActive((a) => Math.min(resultsLength - 1, a + 1))
              } else if (isPalettePreviousKey(e)) {
                e.preventDefault()
                e.stopPropagation()
                setActive((a) => Math.max(0, a - 1))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                if (mode === 'main') {
                  const cmd = commandResults[active]
                  if (cmd) void runCommand(cmd)
                } else if (mode === 'theme') {
                  const theme = themeResults[active]
                  if (theme) commitTheme(theme)
                } else if (mode === 'workflow') {
                  const entry = workflowResults[active]
                  if (entry) runPickedWorkflow(entry)
                } else {
                  const vault = vaultResults[active]
                  if (vault) void switchVault(vault)
                }
              } else if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                if (canReturnToCommandList(mode, initialMode)) {
                  returnToMain()
                  return
                }
                closePalette()
              }
            }}
            className="w-full bg-transparent text-base text-ink-900 outline-none placeholder:text-ink-400"
          />
        </div>
        <div
          ref={listRef}
          className="max-h-[56vh] overflow-x-hidden overflow-y-auto py-1"
        >
          {workspace.error && mode === 'main' && <p role="alert" className="px-4 text-xs text-red-500">{tr('editor.projectRecipe')}{workspace.error}</p>}
          {resultsLength === 0 ? (
            <div className="px-4 py-6 text-center text-sm text-ink-400">
              {mode === 'main'
                ? tr('editor.noMatchingCommands')
                : mode === 'theme'
                  ? tr('editor.noMatchingThemes')
                  : mode === 'workflow'
                    ? tr('editor.noActiveWorkflowsActivateOneInThe')
                    : tr('editor.noVaults')}
            </div>
          ) : mode === 'main' ? (
            commandResults.map((cmd, i) => (
              <Fragment key={cmd.id}>
                {i >= recentCommands.length && (cmd.id.startsWith('workbench.') || cmd.id.startsWith('just.')) && commandResults[i-1]?.category !== cmd.category && (
                  <div className="px-4 py-1 text-xs font-medium text-ink-500">{cmd.category}</div>
                )}
                {recentCommands.length > 0 && i === 0 && (
                  <div className="px-4 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-ink-400">
                    {tr('editor.recent2')}
                  </div>
                )}
                {recentCommands.length > 0 && i === recentCommands.length && (
                  <div className="mt-1 border-t border-paper-300/60 px-4 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-ink-400">
                    {tr('editor.allCommands')}
                  </div>
                )}
                <button
                  data-cmd-idx={i}
                  onClick={() => void runCommand(cmd)}
                  onMouseMove={() => setActive(i)}
                  className={[
                    'flex w-full min-w-0 items-center gap-3 px-4 py-2 text-left',
                    i === active ? 'bg-paper-200' : 'hover:bg-paper-200/70'
                  ].join(' ')}
                >
                  <span className="shrink-0 text-xs uppercase tracking-wide text-ink-400">
                    {cmd.category}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm text-ink-900">
                    {cmd.title}
                  </span>
                  {cmd.shortcut && (
                    <span className="shrink-0 rounded bg-paper-200/80 px-1.5 py-0.5 text-xs text-ink-500">
                      {cmd.shortcut}
                    </span>
                  )}
                </button>
              </Fragment>
            ))
          ) : mode === 'theme' ? (
            themeResults.map((theme, i) => {
              const isOriginal = theme.id === originalThemeRef.current?.id
              const familyTitle =
                theme.family.charAt(0).toUpperCase() + theme.family.slice(1)
              return (
                <button
                  key={theme.id}
                  data-cmd-idx={i}
                  onClick={() => commitTheme(theme)}
                  onMouseMove={() => setActive(i)}
                  className={[
                    'flex w-full min-w-0 items-center gap-3 px-4 py-2 text-left',
                    i === active ? 'bg-paper-200' : 'hover:bg-paper-200/70'
                  ].join(' ')}
                >
                  <span className="shrink-0 text-xs uppercase tracking-wide text-ink-400">
                    {familyTitle}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm text-ink-900">
                    {theme.label}
                  </span>
                  <span className="shrink-0 text-xs text-ink-400">
                    {theme.mode}
                  </span>
                  {isOriginal && (
                    <span
                      aria-label={tr('editor.activeBeforePreview')}
                      className="shrink-0 text-xs text-accent"
                    >
                      {tr('editor.current')}
                    </span>
                  )}
                </button>
              )
            })
          ) : mode === 'workflow' ? (
            workflowResults.map((entry, i) => (
              <button
                key={entry.id}
                data-cmd-idx={i}
                onClick={() => runPickedWorkflow(entry)}
                onMouseMove={() => setActive(i)}
                className={[
                  'flex w-full min-w-0 items-center gap-3 px-4 py-2 text-left',
                  i === active ? 'bg-paper-200' : 'hover:bg-paper-200/70'
                ].join(' ')}
              >
                <span className="shrink-0 text-xs uppercase tracking-wide text-ink-400">
                  {tr('editor.run')}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm text-ink-900">
                  {entry.name}
                </span>
                {entry.description !== '' && (
                  <span className="min-w-0 max-w-[45%] truncate text-xs text-ink-400">
                    {entry.description}
                  </span>
                )}
                {entry.mutates && (
                  <span
                    title={tr('editor.thisWorkflowChangesNotesRunningItAsks')}
                    className="shrink-0 text-xs text-ink-400"
                  >
                    {tr('editor.writes')}
                  </span>
                )}
              </button>
            ))
          ) : (
            vaultResults.map((entry, i) => (
              <button
                key={`${entry.kind}-${
                  entry.kind === 'local'
                    ? entry.root
                    : entry.kind === 'remote'
                      ? entry.id ?? entry.location
                      : 'browse'
                }`}
                data-cmd-idx={i}
                onClick={() => void switchVault(entry)}
                onMouseMove={() => setActive(i)}
                className={[
                  'flex w-full min-w-0 items-center gap-3 px-4 py-2 text-left',
                  i === active ? 'bg-paper-200' : 'hover:bg-paper-200/70'
                ].join(' ')}
              >
                <span className="shrink-0 text-xs uppercase tracking-wide text-ink-400">
                  {entry.kind === 'local' ? tr('editor.local') : entry.kind === 'remote' ? tr('editor.remote') : tr('editor.browse')}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm text-ink-900">
                  {entry.name}
                </span>
                <span className="min-w-0 max-w-[45%] truncate text-xs text-ink-400">
                  {entry.location}
                </span>
                {entry.current && (
                  <span className="shrink-0 text-xs text-accent">
                    {tr('editor.current')}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
        <div className="flex items-center justify-end gap-4 border-t border-paper-300/70 bg-paper-100 px-4 py-2 text-xs text-ink-500">
          <span>
            <kbd className="rounded bg-paper-200 px-1">↑↓</kbd>{' '}
            <kbd className="rounded bg-paper-200 px-1">Ctrl+N/P</kbd> {tr('editor.move2')}
          </span>
          <span>
            <kbd className="rounded bg-paper-200 px-1">↵</kbd>{' '}
            {mode === 'main' || mode === 'workflow'
              ? 'run'
              : mode === 'theme'
                ? 'keep theme'
                : 'switch'}
          </span>
          <span>
            <kbd className="rounded bg-paper-200 px-1">esc</kbd>{' '}
            {!canReturnToCommandList(mode, initialMode)
              ? 'close'
              : mode === 'theme'
                ? 'revert'
                : 'back'}
          </span>
        </div>
    </Modal>
  )
}
