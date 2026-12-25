import { t as tr } from '@shared/i18n'
import { createContext } from 'react'
import { acceptCompletion, closeCompletion, completionStatus } from '@codemirror/autocomplete'
import { insertNewline } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { getCM, Vim } from '@replit/codemirror-vim'
import type { Delivery } from '@zennotes/bridge-contract/web-chat'

export type ReadTarget = 'last-line' | 'last-message' | 'last-user'
export const ChatVim = createContext({
  mode: (_mode: string) => {},
  delivery: (_delivery: Delivery) => {},
  read: (_target: ReadTarget) => {},
  compose: (_paste?: boolean, _insert?: boolean) => {},
})
export function insertMode(view: EditorView) {
  const cm = getCM(view)
  if (!cm || cm.state.vim?.insertMode) return
  if (cm.state.vim?.visualMode) Vim.handleKey(cm, '<Esc>', 'user')
  Vim.handleKey(cm, 'i', 'user')
}
export function composerKeys(
  view: EditorView,
  actions: {
    send(): void
    cancel(): void
    running(): boolean
    chat: React.ContextType<typeof ChatVim>
  },
) {
  let paste = false
  const armPaste = () => {
    paste = true
  }
  const clearPaste = () => {
    paste = false
  }
  view.dom.addEventListener('chat-yank-ready', armPaste)
  view.dom.addEventListener('pointerdown', clearPaste)
  let prefix = ''
  const cm = getCM(view)!
  const update = () =>
    actions.chat.mode(
      (""+tr('sessions.composer')+" ") + (cm.state.vim?.insertMode ? 'INSERT' : cm.state.vim?.visualMode ? 'VISUAL' : 'NORMAL'),
    )
  cm.on('vim-mode-change', update)
  view.contentDOM.addEventListener('focus', update)
  function keydown(e: KeyboardEvent) {
    if (
      e.defaultPrevented ||
      e.isComposing ||
      e.keyCode === 229 ||
      view.composing ||
      ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)
    )
      return
    const { key, ctrlKey, metaKey } = e
    const escape = key === 'Escape' || (ctrlKey && key === '[')
    const insert = cm.state.vim?.insertMode
    const visual = cm.state.vim?.visualMode
    const put = paste && insert && key === 'p' && !ctrlKey && !metaKey && !e.altKey
    paste = false
    if (put) {
      consume()
      view.dispatch(view.state.replaceSelection(Vim.getRegisterController().unnamedRegister.toString()))
      return
    }
    const first = prefix
    prefix = ''
    function consume() {
      e.preventDefault()
      e.stopPropagation()
    }
    if (ctrlKey && key === 'c') {
      if (!view.state.selection.main.empty || window.getSelection()?.toString()) {
        e.stopPropagation()
        return
      }
      if (actions.running()) {
        consume()
        actions.cancel()
      }
      return
    }
    if ((ctrlKey && key === 's') || ((ctrlKey || metaKey) && key === 'Enter')) {
      consume()
      actions.send()
      return
    }
    if (escape) {
      consume()
      if (!closeCompletion(view)) Vim.handleKey(cm, '<Esc>', 'user')
      update()
      return
    }
    if (
      insert &&
      (key === 'Tab' || (key === 'Enter' && !e.shiftKey)) &&
      completionStatus(view.state) === 'active'
    ) {
      consume()
      acceptCompletion(view)
      return
    }
    if (key === 'Enter') {
      consume()
      if (insert) insertNewline(view)
      else if (!visual) actions.send()
      return
    }
    if (insert || visual) return
    if (ctrlKey && !metaKey && !e.altKey && !e.shiftKey && key === 'k' && completionStatus(view.state) !== 'active') {
      consume()
      actions.chat.read('last-line')
      return
    }
    if (ctrlKey && key === 'r') {
      consume()
      Vim.handleKey(cm, '<C-r>', 'user')
      return
    }
    if (ctrlKey || metaKey || e.altKey) return
    const line = view.state.doc.lineAt(view.state.selection.main.head)
    if (first === 'g' && key === 'c') {
      consume()
      const block = '````\n\n````' + (line.length ? '\n' : '')
      view.dispatch({
        changes: { from: line.from, insert: block },
        selection: { anchor: line.from + 5 },
        scrollIntoView: true,
      })
      insertMode(view)
      return
    }
    if (first === 'g' && (key === 'A' || key === 'I')) {
      consume()
      if (actions.running()) actions.chat.delivery(key === 'A' ? 'queue' : 'interrupt')
      return
    }
    if (!first && line.number === 1 && key === 'ArrowUp' && !cm.state.vim?.inputState?.operator) {
      consume()
      actions.chat.read('last-line')
      return
    }
    if (first === '[' && (key === '[' || key === 'u')) {
      consume()
      actions.chat.read(key === 'u' ? 'last-user' : 'last-message')
      return
    }
    if (first) Vim.handleKey(cm, first, 'user')
    else if (key === 'g' || (key === '[' && line.number === 1)) {
      consume()
      prefix = key
    }
  }
  view.dom.addEventListener('keydown', keydown, true)
  return () => {
    view.dom.removeEventListener('chat-yank-ready', armPaste)
    view.dom.removeEventListener('pointerdown', clearPaste)
    cm.off('vim-mode-change', update)
    view.contentDOM.removeEventListener('focus', update)
    view.dom.removeEventListener('keydown', keydown, true)
  }
}
