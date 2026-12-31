import {
  isInternalHashRoute,
  isMaxaLinkScheme,
  parseMaxaLink,
} from '@shared/maxa-links'
import { followServerLink } from './server-links'
import { followApplicationLink } from './application-link-open'
import {
  navigateMaxaLink,
  shouldBlockNonNoteLink,
  tryOpenProjectCodeLink,
} from './navigate-maxa-link'
import { useStore } from '../store'
import { useToastStore } from './toast'
import { createNoteFromLinkNow, offerCreateNoteFromLink } from './create-note-from-link'
import { externalFileLink, openExternalFileLink } from './external-file-link'
import { externalUrlForLink, resolveInternalNoteHref, type LineLinkKind } from './internal-links'
import { openWikilinkAttachment } from './open-wikilink-attachment'
import { resolveWikilinkPath } from './wikilinks'
import {
  openDatabaseFromWikilink,
  openWikilinkTarget
} from './wikilink-navigation'

/**
 * Follow a link target from the active note. The `target` is either a
 * `[[wikilink]]` name (e.g. `Doc` or `Doc#Heading`) or a Markdown/URL href
 * (e.g. `Note.md`, `https://…`, `~/file.txt`). Routes, in order, to an external
 * URL, a relative Markdown link, a wikilink, a `.base` database, a file outside
 * the vault, or (for a dead link) an offer to create the note.
 *
 * Shared so links follow the same way wherever they're rendered — the main
 * editor's click / Cmd-click handlers and the WYSIWYG table cell both call this
 * (#445). Returns true when it handled the target.
 *
 * With `createWithoutAsking`, a dead link creates its note at the suggested
 * path right away instead of asking first: the modifier-click and `gD` fast
 * path (#768).
 *
 * `kind` says how the target was written; an href unless told otherwise. A
 * caller holding a `[[wikilink]]` passes 'wikilink', so a note name that looks
 * like a domain (`[[2024.01.15]]`) opens its note instead of the browser.
 */
export interface FollowLinkOptions {
  createWithoutAsking?: boolean
  sourcePath?: string
  kind?: LineLinkKind
}

/** Handle `maxa://` URIs and isomorphic internal `#hash` routes before note lookup. */
export function followMaxaLink(target: string): boolean {
  if (!isMaxaLinkScheme(target) && !isInternalHashRoute(target)) return false
  const parsed = parseMaxaLink(target)
  if (!parsed) {
    useToastStore.getState().addToast('无法识别或不允许访问的 Maxa 链接', 'error')
    return true
  }
  void navigateMaxaLink(parsed, { source: 'markdown' })
  return true
}

export function followLinkTarget(target: string, options: FollowLinkOptions = {}): boolean {
  if (followMaxaLink(target)) return true
  if (followApplicationLink(target, options.sourcePath)) return true
  const external = externalUrlForLink(target, options.kind ?? 'markdown')
  if (external) {
    window.open(external, '_blank')
    return true
  }
  const state = useStore.getState()
  if (window.zen?.getLinks && (options.sourcePath || state.selectedPath)) {
    void followServerLink(target, options.sourcePath || state.selectedPath!, options.kind === "wikilink" ? "wikilink" : "markdown")
    return true
  }
  const focusSoon = (): void => {
    state.setFocusedPanel('editor')
    requestAnimationFrame(() => useStore.getState().editorViewRef?.focus())
  }
  const internal = resolveInternalNoteHref(state.selectedPath, target, state.notes)
  if (internal) {
    if (internal.anchor) void openWikilinkTarget(internal.path, `#${internal.anchor}`).then(focusSoon)
    else void state.selectNote(internal.path).then(focusSoon)
    return true
  }
  const wikilinkPath = resolveWikilinkPath(state.notes, target, state.selectedPath)
  if (wikilinkPath) {
    void openWikilinkTarget(wikilinkPath, target).then(focusSoon)
    return true
  }
  if (openDatabaseFromWikilink(target)) {
    focusSoon()
    return true
  }
  // A wikilink at a file in the vault (`[[assets/diagram.png]]`, a PDF) opens
  // that file in its own tab. Before #757 it fell through to the create offer
  // below and proposed a note named `assets/diagram.png.md`.
  if (openWikilinkAttachment(target)) return true
  // In a project workspace, scheme-less relative code paths (non-.md with an
  // extension) open as project files instead of proposing a missing note.
  if (options.kind !== 'wikilink' && tryOpenProjectCodeLink(target, 'markdown')) return true
  // A link to a file outside the vault (`~/…`, `file://…`, an absolute path):
  // open it with the OS default app instead of treating it as a note. (#424)
  if (externalFileLink(target)) {
    void openExternalFileLink(target)
    return true
  }
  // Never propose creating a `.md` note for forbidden paths or non-Markdown file hrefs.
  const blocked = shouldBlockNonNoteLink(target, options.kind === 'wikilink')
  if (blocked) {
    useToastStore.getState().addToast(
      blocked.forbidden
        ? `该路径受限，不允许访问：${blocked.path}`
        : `未找到文件或当前工作区不支持打开：${blocked.path}`,
      blocked.forbidden ? 'error' : 'info',
    )
    return true
  }
  // Dead link — don't leave it a silent dead end. Offer to create the note (with
  // a confirmation), matching the `gd` follow-link path. (Discord: dead links)
  if (options.createWithoutAsking) void createNoteFromLinkNow(target)
  else void offerCreateNoteFromLink(target)
  return true
}
