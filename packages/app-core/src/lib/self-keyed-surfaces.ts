/**
 * Surfaces that run their own keyboard, which the global VimNav listener must
 * not touch.
 *
 * VimNav's handler is CAPTURE-PHASE on window and calls
 * stopImmediatePropagation, so by default it wins every key in the app and
 * routes it into sidebar and note-list navigation. Any panel with its own
 * focus and its own keys has to be excluded there, and forgetting does not
 * look like a routing bug: the panel simply appears to have no keyboard at
 * all. Both Workflows surfaces shipped with exactly that symptom (arrows
 * moved the SIDEBAR cursor, Backspace "focused the left sidebar", m opened
 * the sidebar folder menu), and each was diagnosed from scratch because the
 * previous fix was an anonymous copy of the same three lines.
 *
 * One list and one condition, so a new surface is one entry rather than a
 * fourth near-identical block, and the Ctrl+W passthrough cannot be got wrong
 * per surface. Ctrl+W and its pending direction key always survive, so a
 * panel can still hand off to pane and tab navigation.
 *
 * The list is shared with `setFocusedPanel`: the yield means a store
 * `focusedPanel` that disagrees with DOM focus makes the app deaf (the
 * sidebar renders its vim cursor and `m` hint while the grid quietly keeps
 * every key), so handing the keyboard to the sidebar must also release DOM
 * focus from these surfaces.
 */
/**
 * Layer 1 (Hard-blocked): surfaces that own every keystroke outright, including
 * Space leader and pane prefixes. Text inputs, xterm, and modal dialogs are
 * checked alongside this selector in VimNav.
 */
export const HARD_BLOCKED_SURFACES = [
  // The link popover: its editor and its Create button own every key, and
  // its Escape closes it rather than walking the sidebar.
  '[data-link-popover]',
  '[data-mermaid-editor]',
  '.mw-popover',
  '.mw-popover-panel',
  '[data-asset-lightbox]',
].join(', ')

/**
 * Backward-compatible alias for surfaces where VimNav yields non-prefix keys
 * (keeping only Ctrl+W pane handoff where applicable).
 */
export const SELF_KEYED_SURFACES = [
  '[data-zen-db-grid][data-editing="true"]',
  '[data-link-popover]',
].join(', ')

/**
 * Layer 2 (Global prefix passthrough): surfaces that keep their internal
 * single-key navigation (j/k/h/l/m/Enter/Escape/etc.) while letting global
 * Vim prefixes (Space leader, Ctrl+W pane switch, gt/gT tab cycle) through.
 */
export const GLOBAL_PREFIX_PASSTHROUGH_SURFACES = [
  '[data-atlas-view]',
  '[data-zen-db-grid]:not([data-editing="true"])',
  '[data-workflow-list-pane]',
  '[data-workflow-canvas]',
  '[data-extension-vim-surface]',
  '[data-project-diff-tab]',
].join(', ')

/**
 * Layer 3 (Space tap vs hold-pan): drawing/whiteboard canvases where holding
 * Space pans and a quick tap (< 250ms) opens the leader menu.
 */
export const EXCALIDRAW_SURFACE = '[data-excalidraw-view]'
export const SPACE_PAN_SURFACES = [
  '[data-space-pan-surface]',
  EXCALIDRAW_SURFACE,
].join(', ')

/** Extension sidebars and diff viewers keep their internal normal-mode keys
 *  while still allowing global Ctrl+W pane switching, Space leader, and gt/gT. */
export const GLOBAL_VIM_PASSTHROUGH_SURFACES = [
  '[data-extension-vim-surface]',
  '[data-project-diff-tab]',
].join(', ')

/** Every surface that keeps the keys while it holds DOM focus. */
const FOCUS_HANDOFF_SURFACES = `${HARD_BLOCKED_SURFACES}, ${SELF_KEYED_SURFACES}, ${GLOBAL_PREFIX_PASSTHROUGH_SURFACES}, ${SPACE_PAN_SURFACES}`

/** Blur the active element when it sits inside a surface that keeps its own
 *  keys, so keys follow the store's focused panel instead of the surface's own
 *  handler. An interactive control inside the surface (a cell editor mid-edit,
 *  a header button, Excalidraw's text editor) keeps focus: blurring it commits
 *  or cancels the user's edit, the exact yank DatabaseTableView's claimFocus
 *  refuses in the other direction. The handoff only needs the surface's own
 *  container blurred. */
export function releaseSelfKeyedSurfaceFocus(targetPanel?: string | null): void {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || !active.closest(FOCUS_HANDOFF_SURFACES)) return
  if (active.closest('input, textarea, button, [contenteditable="true"]')) return
  // Keep focus when handing the keyboard to the sidebar that owns this extension surface.
  if (
    targetPanel === 'sidebar' &&
    active.closest('[data-extension-slot="sidebar"] [data-extension-vim-surface]')
  ) {
    return
  }
  active.blur()
}
