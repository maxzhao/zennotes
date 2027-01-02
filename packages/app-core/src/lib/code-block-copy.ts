import { writeClipboardText } from './clipboard-text'

const CODE_BLOCK_CLASS = 'zen-code-block'
const CODE_BLOCK_TOOLBAR_CLASS = 'zen-code-block-toolbar'
const CODE_BLOCK_LANG_CLASS = 'zen-code-lang-label'
const CODE_BLOCK_ACTIONS_CLASS = 'zen-code-block-actions'
const CODE_BLOCK_SUMMARY_CLASS = 'zen-code-block-summary'
const CODE_BLOCK_FOLDED_ATTR = 'data-code-folded'
const CODE_BLOCK_STORAGE_KEY_ATTR = 'data-code-fold-storage-key'
const CODE_BLOCK_INDEX_ATTR = 'data-code-block-index'
export const CODE_BLOCK_FOLDS_STORAGE_PREFIX = 'zen:code-block-folds:v1'

export const CODE_COPY_BUTTON_SELECTOR = '.zen-code-copy-button'
export const CODE_FOLD_BUTTON_SELECTOR = '.zen-code-fold-button'
export const CODE_EXPAND_BUTTON_SELECTOR = '.zen-code-expand-button'

export interface CodeBlockLabels {
  copy: string
  copyAria: string
  copied: string
  copiedAria: string
  copyFailed: string
  copyFailedAria: string
  fold: string
  foldAria: string
  expand: string
  expandAria: string
  expandModal: string
  expandModalAria: string
  foldedSummary: (language: string, lineCount: number) => string
}

export interface CodeBlockViewerData {
  html: string
  text: string
  language: string
  className: string
  lineCount: number
}

const DEFAULT_CODE_BLOCK_LABELS: CodeBlockLabels = {
  copy: 'Copy',
  copyAria: 'Copy code block',
  copied: 'Copied',
  copiedAria: 'Copied code block',
  copyFailed: 'Failed',
  copyFailedAria: 'Copy failed',
  fold: 'Fold',
  foldAria: 'Collapse code block',
  expand: 'Expand',
  expandAria: 'Expand code block',
  expandModal: 'Wide',
  expandModalAria: 'Expand code block in wide view',
  foldedSummary: (language, lineCount) => {
    const noun = lineCount === 1 ? 'line' : 'lines'
    const label = language ? `${language.toUpperCase()} code block` : 'Code block'
    return `${label} folded (${lineCount} ${noun})`
  },
}

const resetTimers = new WeakMap<HTMLButtonElement, number>()
const blockLabels = new WeakMap<HTMLElement, CodeBlockLabels>()

interface CodeBlockEnhanceOptions {
  notePath?: string | null
  expandable?: boolean
  labels?: Partial<CodeBlockLabels>
}

export function clearCodeBlockFoldStorage(): void {
  if (typeof window === 'undefined') return
  try {
    const keysToRemove: string[] = []
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i)
      if (key && key.startsWith(`${CODE_BLOCK_FOLDS_STORAGE_PREFIX}:`)) {
        keysToRemove.push(key)
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key)
    }
  } catch {
    // Storage access may be unavailable in restricted contexts.
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('zn:workspace-logout', clearCodeBlockFoldStorage)
}

export function countCodeLines(text: string): number {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n$/, '')
  if (!normalized) return 0
  return normalized.split('\n').length
}

export function getCodeLanguage(code: Element): string {
  const classes = Array.from(code.classList)
  return (
    classes
      .find((className) => className.startsWith('language-'))
      ?.slice('language-'.length)
      .trim() ?? ''
  )
}

const VOID_HTML_TAGS = new Set(['br', 'hr', 'wbr', 'img', 'input', 'meta', 'link', 'area', 'base', 'col', 'embed', 'source', 'track'])
const HTML_TAG_RE = /<\/?([a-zA-Z][\w-]*)(?:\s+(?:"[^"]*"|'[^']*'|[^'">])*)?\s*(\/?)>/g

/**
 * Splits pre-highlighted HTML into balanced per-line fragments so multiline
 * highlight.js spans (block comments, template literals) stay valid per line.
 */
export function splitHighlightedHtmlLines(html: string): string[] {
  const normalized = html.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (!normalized) return []

  const openTags: Array<{ name: string; open: string; reopened: boolean }> = []
  const lines: string[] = []
  let current = ''
  let cursor = 0

  const closeLineTags = () => {
    const skipped = new Set<number>()
    for (let j = openTags.length - 1; j >= 0; j -= 1) {
      const tag = openTags[j]
      if (tag.reopened && current.endsWith(tag.open)) {
        current = current.slice(0, current.length - tag.open.length)
        skipped.add(j)
      }
    }
    for (let j = openTags.length - 1; j >= 0; j -= 1) {
      if (!skipped.has(j)) current += `</${openTags[j].name}>`
    }
  }

  const reopenLineTags = () => {
    current = openTags.map((tag) => {
      tag.reopened = true
      return tag.open
    }).join('')
  }

  const appendText = (chunk: string) => {
    const parts = chunk.split('\n')
    for (let i = 0; i < parts.length; i += 1) {
      current += parts[i]
      if (i < parts.length - 1) {
        closeLineTags()
        lines.push(current)
        reopenLineTags()
      }
    }
  }

  for (const match of normalized.matchAll(HTML_TAG_RE)) {
    const index = match.index ?? 0
    if (index > cursor) appendText(normalized.slice(cursor, index))
    const raw = match[0]
    const name = match[1].toLowerCase()
    const isClosing = raw.startsWith('</')
    const isSelfClosing = match[2] === '/' || VOID_HTML_TAGS.has(name)

    if (isClosing) {
      let strippedEmpty = false
      for (let j = openTags.length - 1; j >= 0; j -= 1) {
        if (openTags[j].name === name) {
          const [removed] = openTags.splice(j, 1)
          if (removed.reopened && current.endsWith(removed.open)) {
            current = current.slice(0, current.length - removed.open.length)
            strippedEmpty = true
          }
          break
        }
      }
      if (!strippedEmpty) current += raw
    } else if (isSelfClosing) {
      current += raw
    } else {
      openTags.push({ name, open: raw, reopened: false })
      current += raw
    }
    cursor = index + raw.length
  }

  if (cursor < normalized.length) appendText(normalized.slice(cursor))
  closeLineTags()
  lines.push(current)

  if (lines.length > 1 && lines[lines.length - 1] === '' && normalized.endsWith('\n')) {
    lines.pop()
  }
  return lines
}

function resolveLabels(labels?: Partial<CodeBlockLabels>): CodeBlockLabels {
  if (!labels) return DEFAULT_CODE_BLOCK_LABELS
  return { ...DEFAULT_CODE_BLOCK_LABELS, ...labels }
}

export function enhanceCodeBlockCopy(
  root: ParentNode,
  options: CodeBlockEnhanceOptions = {}
): void {
  const blocks = Array.from(root.querySelectorAll<HTMLPreElement>('pre'))
  const storageKey = options.notePath ? codeBlockFoldStorageKey(options.notePath) : null
  const labels = resolveLabels(options.labels)
  const expandable = options.expandable === true
  let blockIndex = 0

  for (const pre of blocks) {
    const code = pre.firstElementChild
    if (!(code instanceof HTMLElement) || code.tagName.toLowerCase() !== 'code') {
      continue
    }

    const index = blockIndex
    blockIndex += 1
    const wrapper = ensureCodeBlockWrapper(pre)
    blockLabels.set(wrapper, labels)
    wrapper.setAttribute(CODE_BLOCK_INDEX_ATTR, String(index))
    if (storageKey) wrapper.setAttribute(CODE_BLOCK_STORAGE_KEY_ATTR, storageKey)
    else wrapper.removeAttribute(CODE_BLOCK_STORAGE_KEY_ATTR)

    ensureCodeBlockToolbar(wrapper, pre, code, labels, expandable)
    ensureCodeBlockSummary(wrapper, code, labels)

    const persisted = storageKey ? readPersistedFoldState(storageKey, index) : null
    applyCodeBlockFoldState(wrapper, persisted ?? false)
  }
}

export function getCodeBlockTextForCopyButton(button: Element): string | null {
  const block = button.closest(`.${CODE_BLOCK_CLASS}`)
  const code = block?.querySelector<HTMLElement>('pre > code')
  return code?.textContent ?? null
}

export function getCodeBlockViewerData(button: Element): CodeBlockViewerData | null {
  const block = button.closest(`.${CODE_BLOCK_CLASS}`)
  const code = block?.querySelector<HTMLElement>('pre > code')
  if (!code) return null
  const text = code.textContent ?? ''
  return {
    html: code.innerHTML,
    text,
    language: getCodeLanguage(code),
    className: code.className,
    lineCount: countCodeLines(text),
  }
}

export function copyCodeBlockToClipboard(button: HTMLButtonElement): boolean {
  const text = getCodeBlockTextForCopyButton(button)
  if (text == null || text.length === 0) return false

  const copied = writeClipboardText(text)
  const block = button.closest<HTMLElement>(`.${CODE_BLOCK_CLASS}`)
  const labels = (block && blockLabels.get(block)) || DEFAULT_CODE_BLOCK_LABELS
  setCopyButtonFeedback(button, copied ? 'copied' : 'failed', labels)
  return copied
}

export function toggleCodeBlockFold(button: HTMLButtonElement): boolean {
  const block = button.closest<HTMLElement>(`.${CODE_BLOCK_CLASS}`)
  if (!block) return false

  const folded = block.getAttribute(CODE_BLOCK_FOLDED_ATTR) !== 'true'
  applyCodeBlockFoldState(block, folded)
  persistCodeBlockFoldState(block, folded)
  return true
}

function ensureCodeBlockWrapper(pre: HTMLPreElement): HTMLElement {
  const parent = pre.parentElement
  if (parent?.classList.contains(CODE_BLOCK_CLASS)) return parent

  const wrapper = pre.ownerDocument.createElement('div')
  wrapper.className = CODE_BLOCK_CLASS
  pre.replaceWith(wrapper)
  wrapper.append(pre)
  return wrapper
}

function ensureCodeBlockToolbar(
  wrapper: HTMLElement,
  pre: HTMLPreElement,
  code: HTMLElement,
  labels: CodeBlockLabels,
  expandable: boolean
): void {
  const doc = pre.ownerDocument
  let toolbar = wrapper.querySelector<HTMLElement>(`:scope > .${CODE_BLOCK_TOOLBAR_CLASS}`)
  if (!toolbar) {
    toolbar = doc.createElement('div')
    toolbar.className = CODE_BLOCK_TOOLBAR_CLASS
    wrapper.insertBefore(toolbar, pre)
  }

  let langLabel = toolbar.querySelector<HTMLElement>(`:scope > .${CODE_BLOCK_LANG_CLASS}`)
  if (!langLabel) {
    langLabel = doc.createElement('span')
    langLabel.className = CODE_BLOCK_LANG_CLASS
    toolbar.insertBefore(langLabel, toolbar.firstChild)
  }
  const language = getCodeLanguage(code)
  langLabel.textContent = language

  let actions = toolbar.querySelector<HTMLElement>(`:scope > .${CODE_BLOCK_ACTIONS_CLASS}`)
  if (!actions) {
    actions = doc.createElement('div')
    actions.className = CODE_BLOCK_ACTIONS_CLASS
    toolbar.appendChild(actions)
  }

  const isEmpty = (code.textContent ?? '').length === 0

  let foldButton = actions.querySelector<HTMLButtonElement>(CODE_FOLD_BUTTON_SELECTOR)
  if (!foldButton) {
    foldButton = doc.createElement('button')
    foldButton.type = 'button'
    foldButton.className = CODE_FOLD_BUTTON_SELECTOR.slice(1)
    foldButton.setAttribute('aria-label', labels.foldAria)
    foldButton.setAttribute('aria-expanded', 'true')
    foldButton.title = labels.foldAria
    foldButton.textContent = labels.fold
    actions.appendChild(foldButton)
  }

  let copyButton = actions.querySelector<HTMLButtonElement>(CODE_COPY_BUTTON_SELECTOR)
  if (!copyButton) {
    copyButton = doc.createElement('button')
    copyButton.type = 'button'
    copyButton.className = CODE_COPY_BUTTON_SELECTOR.slice(1)
    actions.appendChild(copyButton)
  }
  copyButton.disabled = isEmpty
  if (!copyButton.dataset.copyState) {
    copyButton.setAttribute('aria-label', labels.copyAria)
    copyButton.title = labels.copyAria
    copyButton.textContent = labels.copy
  }

  let expandButton = actions.querySelector<HTMLButtonElement>(CODE_EXPAND_BUTTON_SELECTOR)
  if (expandable) {
    if (!expandButton) {
      expandButton = doc.createElement('button')
      expandButton.type = 'button'
      expandButton.className = CODE_EXPAND_BUTTON_SELECTOR.slice(1)
      actions.appendChild(expandButton)
    }
    expandButton.disabled = isEmpty
    expandButton.setAttribute('aria-label', labels.expandModalAria)
    expandButton.title = labels.expandModalAria
    expandButton.textContent = labels.expandModal
  } else if (expandButton) {
    expandButton.remove()
  }
}

function ensureCodeBlockSummary(
  wrapper: HTMLElement,
  code: HTMLElement,
  labels: CodeBlockLabels
): void {
  let summary = wrapper.querySelector<HTMLElement>(`.${CODE_BLOCK_SUMMARY_CLASS}`)
  if (!summary) {
    summary = code.ownerDocument.createElement('div')
    summary.className = CODE_BLOCK_SUMMARY_CLASS
    wrapper.insertBefore(summary, wrapper.querySelector('pre')?.nextSibling ?? null)
  }
  const lineCount = countCodeLines(code.textContent ?? '')
  const language = getCodeLanguage(code)
  summary.textContent = labels.foldedSummary(language, lineCount)
}

function applyCodeBlockFoldState(block: HTMLElement, folded: boolean): void {
  block.setAttribute(CODE_BLOCK_FOLDED_ATTR, folded ? 'true' : 'false')
  const labels = blockLabels.get(block) || DEFAULT_CODE_BLOCK_LABELS

  const button = block.querySelector<HTMLButtonElement>(CODE_FOLD_BUTTON_SELECTOR)
  if (!button) return
  button.textContent = folded ? labels.expand : labels.fold
  button.setAttribute('aria-expanded', String(!folded))
  button.setAttribute('aria-label', folded ? labels.expandAria : labels.foldAria)
  button.title = folded ? labels.expandAria : labels.foldAria
}

function persistCodeBlockFoldState(block: HTMLElement, folded: boolean): void {
  const storageKey = block.getAttribute(CODE_BLOCK_STORAGE_KEY_ATTR)
  const rawIndex = block.getAttribute(CODE_BLOCK_INDEX_ATTR)
  const index = rawIndex == null ? Number.NaN : Number.parseInt(rawIndex, 10)
  if (!storageKey || !Number.isFinite(index) || index < 0) return

  const next = readFoldMap(storageKey)
  if (folded) next[String(index)] = true
  else delete next[String(index)]

  try {
    if (Object.keys(next).length > 0) {
      window.localStorage.setItem(storageKey, JSON.stringify(next))
    } else {
      window.localStorage.removeItem(storageKey)
    }
  } catch {
    // Persistence is best-effort; folding should still work without storage.
  }
}

function readPersistedFoldState(storageKey: string, index: number): boolean | null {
  const value = readFoldMap(storageKey)[String(index)]
  return typeof value === 'boolean' ? value : null
}

function readFoldMap(storageKey: string): Record<string, boolean> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, boolean] =>
          /^\d+$/.test(entry[0]) && typeof entry[1] === 'boolean'
      )
    )
  } catch {
    return {}
  }
}

function codeBlockFoldStorageKey(notePath: string): string {
  return `${CODE_BLOCK_FOLDS_STORAGE_PREFIX}:${encodeURIComponent(notePath)}`
}

function setCopyButtonFeedback(
  button: HTMLButtonElement,
  state: 'copied' | 'failed',
  labels: CodeBlockLabels
): void {
  const previousTimer = resetTimers.get(button)
  if (previousTimer != null) window.clearTimeout(previousTimer)

  const copied = state === 'copied'
  button.dataset.copyState = state
  button.textContent = copied ? labels.copied : labels.copyFailed
  button.setAttribute('aria-label', copied ? labels.copiedAria : labels.copyFailedAria)
  button.title = copied ? labels.copiedAria : labels.copyFailedAria

  const resetTimer = window.setTimeout(() => {
    resetTimers.delete(button)
    const block = button.closest<HTMLElement>(`.${CODE_BLOCK_CLASS}`)
    const currentLabels = (block && blockLabels.get(block)) || labels
    button.textContent = currentLabels.copy
    button.setAttribute('aria-label', currentLabels.copyAria)
    button.title = currentLabels.copyAria
    delete button.dataset.copyState
  }, 1400)
  resetTimers.set(button, resetTimer)
}
