import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { Compartment, EditorState } from '@codemirror/state'
import { onLocaleChange, t } from '@shared/i18n'
import { useContext, useState } from 'react'
import { vim, getCM, Vim } from '@replit/codemirror-vim'
import { vimClipboardPasteExtension } from '../../lib/cm-vim-clipboard'
import { useStore as useAppStore } from '../../store'
import { ChatVim, composerKeys, insertMode } from './chat-vim'

import { rolePath } from '../supervisor/Glyph'
import { roleToken } from './summary'
import { useComposerFocus } from './navigation'
import { useEffect, useRef } from 'react'
import { useStore } from 'zustand'
import { EditorView, keymap, placeholder, tooltips } from '@codemirror/view'
import { history, historyKeymap, insertNewline } from '@codemirror/commands'
import {
  acceptCompletion,
  autocompletion,
  completionStatus,
  startCompletion,
  type Completion,
  type CompletionResult,
  type CompletionSource,
} from '@codemirror/autocomplete'
import type { ChatCompletion, Delivery } from '@zennotes/bridge-contract/web-chat'
import { scoreMatch } from '../../lib/fuzzy-score'
import { Glyph } from '../supervisor/Glyph'
import { PlusIcon } from '../icons'
import { canCancel, canSend, isWaitingChildMeeting, liveExecution, type SessionChannel } from './channel'
import { useTabUiState } from '../../lib/tab-ui-state'

const draftInsert = new WeakSet<SessionChannel>()
const encoder = new TextEncoder()
const COMPLETION_DEBOUNCE_MS = 100
const BRACKET_TOKEN_RE = /(?:^|[^A-Za-z0-9_])(#[A-Za-z0-9_-]+(?::[A-Za-z0-9_/-]+)?\[[^\]]*)$/
const MENTION_TOKEN_RE = /(?:^|[^A-Za-z0-9_])([@#][^\s]*)$/
const SLASH_TOKEN_RE = /(?:^|\s)(\/[\w_:-]*)$/
const URL_CHUNK_RE = /^(?:https?:\/\/|www\.|mailto:)/i
const HASH_EXPANSION_PREFIX_RE = /^(?:[a-z0-9_-]+(?::[a-z0-9_/-]*)?\[|[a-z0-9_-]+:)/i

export function crossesHashExpansionBoundary(fetchedQuery: string, nextQuery: string): boolean {
  const prevPrefix = (HASH_EXPANSION_PREFIX_RE.exec(fetchedQuery)?.[0] ?? '').toLowerCase()
  const nextPrefix = (HASH_EXPANSION_PREFIX_RE.exec(nextQuery)?.[0] ?? '').toLowerCase()
  return nextPrefix !== '' && nextPrefix !== prevPrefix
}

export interface CompletionToken {
  trigger: '@' | '#' | '/'
  start: number
  text: string
  query: string
}

export function utf16Offset(text: string, bytes: number) {
  return new TextDecoder('utf-8', { fatal: true }).decode(encoder.encode(text).slice(0, bytes)).length
}

export function extractCompletionToken(line: string, cursorUtf16: number): CompletionToken | null {
  const before = line.slice(0, cursorUtf16)
  if (!before) return null
  const bracket = BRACKET_TOKEN_RE.exec(before)
  if (bracket) {
    const text = bracket[1]
    return {
      trigger: '#',
      start: before.length - text.length,
      text,
      query: text.slice(1),
    }
  }
  const chunkStart = before.search(/\S+$/)
  const chunk = chunkStart >= 0 ? before.slice(chunkStart) : ''
  if (URL_CHUNK_RE.test(chunk)) return null
  const mention = MENTION_TOKEN_RE.exec(before)
  if (mention) {
    const text = mention[1]
    const trigger = text[0] as '@' | '#'
    return {
      trigger,
      start: before.length - text.length,
      text,
      query: text.slice(1),
    }
  }
  const slash = SLASH_TOKEN_RE.exec(before)
  if (slash) {
    const text = slash[1]
    return {
      trigger: '/',
      start: before.length - text.length,
      text,
      query: text.slice(1),
    }
  }
  return null
}

export function fuzzyMatchIndices(query: string, text: string): number[] {
  if (!query || !text) return []
  const q = query.toLowerCase()
  const t = text.toLowerCase()
  const direct = t.indexOf(q)
  if (direct >= 0) {
    return Array.from({ length: q.length }, (_, idx) => direct + idx)
  }
  const matched: number[] = []
  let i = 0
  for (let j = 0; j < t.length && i < q.length; j++) {
    if (t[j] === q[i]) {
      matched.push(j)
      i++
    }
  }
  return i === q.length ? matched : []
}

export function indicesToRanges(indices: readonly number[], offset = 0): number[] {
  if (!indices.length) return []
  const ranges: number[] = []
  let start = indices[0] + offset
  let end = start + 1
  for (let i = 1; i < indices.length; i++) {
    const pos = indices[i] + offset
    if (pos === end) {
      end = pos + 1
    } else {
      ranges.push(start, end)
      start = pos
      end = pos + 1
    }
  }
  ranges.push(start, end)
  return ranges
}

type ChatCompletionItem = ChatCompletion['items'][number]

export interface FilteredCompletionItem {
  item: ChatCompletionItem
  matched: number[]
}

export function filterCompletionItems(
  items: ChatCompletionItem[],
  token: Pick<CompletionToken, 'trigger' | 'query'>,
  strictClientFilter: boolean,
): FilteredCompletionItem[] {
  const q = token.query.trim()
  if (!q) {
    return items.map((item) => ({ item, matched: [] }))
  }
  const scored: { item: ChatCompletionItem; matched: number[]; score: number; index: number }[] = []
  items.forEach((item, index) => {
    const hasTriggerPrefix = item.label.startsWith(token.trigger)
    const labelBody = hasTriggerPrefix ? item.label.slice(1) : item.label
    const offset = hasTriggerPrefix ? 1 : 0
    const labelScore = scoreMatch(q, labelBody)
    const detailScore = item.detail ? scoreMatch(q, item.detail) * 0.6 : 0
    const best = Math.max(labelScore, detailScore)
    if (strictClientFilter && best <= 0) return
    const rawMatched = labelScore > 0 ? fuzzyMatchIndices(q, labelBody) : []
    scored.push({
      item,
      matched: indicesToRanges(rawMatched, offset),
      score: best,
      index,
    })
  })
  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index))
  return scored.map(({ item, matched }) => ({ item, matched }))
}

function completion(c: SessionChannel, upload: () => void): CompletionSource {
  let requestSeq = 0
  let latestAppliedSeq = 0

  const makeResult = (
    from: number,
    to: number,
    fetchedToken: CompletionToken,
    rawItems: ChatCompletionItem[],
    truncated: boolean,
    activeToken: CompletionToken,
    strictClientFilter: boolean,
  ): CompletionResult | null => {
    const filtered = filterCompletionItems(rawItems, activeToken, strictClientFilter)
    if (!filtered.length) return null
    const matchedByOption = new WeakMap<Completion, readonly number[]>()
    const options: Completion[] = filtered.map(({ item, matched }) => {
      const option: Completion = {
        label: item.label,
        type: fetchedToken.trigger === '@' ? 'role' : undefined,
        detail: item.detail,
        apply(view: EditorView, _option, start: number, end: number) {
          const draft = view.state.doc
          const apply = (insert: string) => {
            if (view.state.doc !== draft || view.composing) return
            view.dispatch({
              changes: { from: start, to: end, insert },
              selection: { anchor: start + insert.length },
              userEvent: 'input.complete',
            })
          }
          if (fetchedToken.trigger !== '/') return apply(item.insertText)
          if (item.label === '/upload') {
            apply('')
            upload()
            return
          }
          void c
            .slash(item.label)
            .then((res) => apply(res.mode === 'insert' ? (res.text ?? item.insertText) : ''))
            .catch(c.report)
        },
      }
      if (matched.length) matchedByOption.set(option, matched)
      return option
    })
    return {
      from,
      to,
      filter: false,
      options,
      getMatch: (option) => matchedByOption.get(option) ?? [],
      update: truncated
        ? undefined
        : (_current, curFrom, _curTo, nextCtx) => {
            if (nextCtx.view?.composing) return null
            const nextLine = nextCtx.state.doc.lineAt(nextCtx.pos)
            const nextToken = extractCompletionToken(nextLine.text, nextCtx.pos - nextLine.from)
            if (!nextToken || nextToken.trigger !== fetchedToken.trigger) return null
            if (nextLine.from + nextToken.start !== curFrom) return null
            if (
              nextToken.query.length < fetchedToken.query.length ||
              !nextToken.query.toLowerCase().startsWith(fetchedToken.query.toLowerCase()) ||
              (fetchedToken.trigger === '#' &&
                crossesHashExpansionBoundary(fetchedToken.query, nextToken.query))
            ) {
              return null
            }
            return makeResult(
              curFrom,
              nextCtx.pos,
              fetchedToken,
              rawItems,
              truncated,
              nextToken,
              nextToken.query.length > fetchedToken.query.length,
            )
          },
    }
  }

  return async (ctx) => {
    if (ctx.view?.composing || c.state.getState().network !== 'online') return null
    const line = ctx.state.doc.lineAt(ctx.pos)
    const cursor = ctx.pos - line.from
    const token = extractCompletionToken(line.text, cursor)
    if (!token) return null
    const prefix = line.text.slice(0, cursor)
    const seq = ++requestSeq
    ctx.addEventListener('abort', () => {}, { onDocChange: true })
    try {
      const result = await c.rpc<ChatCompletion>({
        op: 'completion.query',
        line: line.text,
        col: encoder.encode(prefix).length,
      })
      if (seq < latestAppliedSeq || seq !== requestSeq || ctx.aborted || ctx.view?.composing) return null
      latestAppliedSeq = seq
      if (!result?.items?.length) return null
      const from = line.from + utf16Offset(line.text, result.replaceFrom)
      const to = line.from + utf16Offset(line.text, result.replaceTo)
      const effectiveTrigger = (
        result.trigger === '@' || result.trigger === '#' || result.trigger === '/'
          ? result.trigger
          : token.trigger
      )
      const fetchedToken: CompletionToken = { ...token, trigger: effectiveTrigger }
      return makeResult(from, to, fetchedToken, result.items, result.truncated === true, fetchedToken, false)
    } catch (e) {
      if (seq === requestSeq && !ctx.aborted) c.report(e)
      return null
    }
  }
}
export function StopControls({ channel }: { channel: SessionChannel }) {
  useLiveLocale()

  const waitingChildMeeting = useStore(channel.state, isWaitingChildMeeting)
  const running = useStore(
    channel.state,
    (s) => (liveExecution(s) || isWaitingChildMeeting(s)) && canCancel(s),
  )
  const online = useStore(channel.state, (s) => s.network === 'online')
  if (!running) return null
  return (
    <>
      {!waitingChildMeeting && (
        <button
          type="button"
          disabled={!online}
          onClick={() => void channel.cancel('soft').catch(channel.report)}
        >
          {tr('sessions.stopAfterStep')}
        </button>
      )}
      <button
        type="button"
        aria-label={tr('sessions.stopGenerating')}
        title={tr('sessions.interruptCtrlC')}
        className="rounded-md border border-red-500/50 px-2 py-1 font-medium text-red-500 disabled:opacity-50"
        disabled={!online}
        onClick={() => void channel.cancel().catch(channel.report)}
      >
        {tr('sessions.stop')}
      </button>
    </>
  )
}
export interface ComposerHandle {
  focus: (insert?: boolean) => void
  insert: (value: string) => void
  fill: (value: string) => void
  saveSelection: () => void
}
export function Composer({
  channel: c,
  handle,
}: {
  channel: SessionChannel
  handle: React.MutableRefObject<ComposerHandle | undefined>
}) {
  useLiveLocale()

  const chat = useContext(ChatVim)
  const vimMode = useAppStore((s) => s.vimMode)
  const [delivery, chooseDelivery] = useTabUiState<Delivery>('session.composerDelivery', 'queue')
  const deliveryRef = useRef<Delivery>(delivery)
  deliveryRef.current = delivery
  const editor = useRef<EditorView>(),
    mount = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null),
    savedSelection = useRef<{ anchor: number; head: number } | null>(null),
    pendingRestore = useRef(false)
  const hintRef = useRef<Compartment>()
  const editableRef = useRef<Compartment>()
  const view = useStore(c.state)
  const { files, sending, preparing, session } = view
  const running = liveExecution(view)
  const waitingChildMeeting = isWaitingChildMeeting(view)
  const permissions = session?.action_permissions
  const target = permissions?.external_reply_target
  const disabled = sending || !canSend(view)
  useEffect(() => {
    if (!running || !vimMode) {
      deliveryRef.current = 'queue'
      chooseDelivery('queue')
      chat.delivery('queue')
    }
  }, [running, vimMode, chat])
  function focusBlankArea(event: React.MouseEvent<HTMLDivElement>) {
    if (isWaitingChildMeeting(c.state.getState())) return
    const v = editor.current
    const target = event.target
    if (!v || v.composing || event.button !== 0 || event.defaultPrevented || !(target instanceof Element))
      return
    // CodeMirror owns clicks and drag selections on lines, widgets and completions.
    if (target.closest('button, input, .cm-line, .cm-tooltip')) return
    if (target === v.scrollDOM && v.scrollDOM.clientWidth) {
      const { left } = v.scrollDOM.getBoundingClientRect()
      if (event.clientX >= left + v.scrollDOM.clientLeft + v.scrollDOM.clientWidth) return
    }
    // A drag from a line to the background can emit a click on their common ancestor.
    const selection = v.state.selection.main
    if (event.type === 'click' && event.detail > 0 && !selection.empty) return
    event.preventDefault()
    if (!selection.empty || selection.head !== v.state.doc.length) {
      v.dispatch({ selection: { anchor: v.state.doc.length }, scrollIntoView: true })
    }
    v.focus()
  }
  function attach(list: FileList | null) {
    if (isWaitingChildMeeting(c.state.getState())) return
    if (list?.length) c.state.setState((s) => ({ files: [...s.files, ...Array.from(list)] }))
  }
  async function send(delivery: Delivery) {
    const view = editor.current
    if (!view || view.composing || !canSend(c.state.getState())) return
    await c.submit(view.state.doc.toString(), c.state.getState().files, delivery)
  }
  useEffect(() => {
    const hint = (hintRef.current = new Compartment())
    const editable = (editableRef.current = new Compartment())
    const initialWaiting = isWaitingChildMeeting(c.state.getState())
    const hintText = (waiting = isWaitingChildMeeting(c.state.getState())) =>
      placeholder(waiting ? t('sessions.waitingChildMeetingPlaceholder') : t('sessions.compose'))
    const editableExt = (waiting = isWaitingChildMeeting(c.state.getState())) => [
      EditorView.editable.of(!waiting),
      EditorState.readOnly.of(waiting),
    ]
    let retriggerTimer: number | undefined
    let syncingDraft = false
    const clearRetrigger = () => {
      if (retriggerTimer !== undefined) {
        window.clearTimeout(retriggerTimer)
        retriggerTimer = undefined
      }
    }
    const scheduleRetrigger = (view: EditorView) => {
      clearRetrigger()
      if (syncingDraft || view.composing || !view.hasFocus || c.state.getState().network !== 'online') return
      if (completionStatus(view.state) !== null) return
      const pos = view.state.selection.main.head
      const line = view.state.doc.lineAt(pos)
      if (!extractCompletionToken(line.text, pos - line.from)) return
      retriggerTimer = window.setTimeout(() => {
        retriggerTimer = undefined
        if (editor.current !== view || view.composing || !view.hasFocus) return
        if (c.state.getState().network !== 'online' || completionStatus(view.state) !== null) return
        const head = view.state.selection.main.head
        const currentLine = view.state.doc.lineAt(head)
        if (extractCompletionToken(currentLine.text, head - currentLine.from)) {
          startCompletion(view)
        }
      }, COMPLETION_DEBOUNCE_MS)
    }
    const view = (editor.current = new EditorView({
      parent: mount.current!,
      doc: c.draft,
      extensions: [
        ...(vimMode ? [vim({ status: false }), vimClipboardPasteExtension] : []),
        history(),
        keymap.of(historyKeymap),
        EditorView.lineWrapping,
        hint.of(hintText(initialWaiting)),
        editable.of(editableExt(initialWaiting)),
        EditorView.contentAttributes.of({ 'aria-label': tr('sessions.message'), 'aria-multiline': 'true' }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            c.draft = update.state.doc.toString()
            const skip = update.transactions.some(
              (tr) => tr.isUserEvent('input.complete') || tr.isUserEvent('undo') || tr.isUserEvent('redo'),
            )
            if (skip) clearRetrigger()
            else scheduleRetrigger(update.view)
          }
        }),
        tooltips({ parent: document.body, position: 'fixed' }),
        autocompletion({
          override: [completion(c, () => input.current?.click())],
          addToOptions: [
            {
              position: 15,
              render: (item) => {
                if (item.type !== 'role') return null
                const ns = 'http://www.w3.org/2000/svg'
                const svg = document.createElementNS(ns, 'svg')
                for (const [key, value] of Object.entries({
                  width: '14',
                  height: '14',
                  viewBox: '0 0 24 24',
                  stroke: 'currentColor',
                  fill: 'none',
                  'stroke-width': '1.75',
                  'stroke-linecap': 'round',
                  'stroke-linejoin': 'round',
                  'aria-hidden': 'true',
                }))
                  svg.setAttribute(key, value)
                const path = document.createElementNS(ns, 'path')
                path.setAttribute('d', rolePath(roleToken(item.label.split(/\s/)[0])))
                svg.append(path)
                return svg
              },
            },
          ],
          activateOnTypingDelay: COMPLETION_DEBOUNCE_MS,
          interactionDelay: 0,
          tooltipClass: () => 'zn-chat-completions',
          aboveCursor: true,
        }),
      ],
    }))
    const onCompositionEnd = () => scheduleRetrigger(view)
    view.contentDOM.addEventListener('compositionend', onCompositionEnd)
    const detach = vimMode
      ? composerKeys(view, {
          running: () => liveExecution(c.state.getState()),
          chat: {
            ...chat,
            delivery(d) {
              deliveryRef.current = d
              chooseDelivery(d)
              chat.delivery(d)
            },
          },
          send() {
            const state = c.state.getState()
            if (!state.sending && canSend(state)) void send(liveExecution(state) ? deliveryRef.current : 'send')
          },
          cancel() {
            if (canCancel(c.state.getState()))
              void c.cancel('hard').catch(c.report)
          },
        })
      : undefined
    const stopDraftSync = c.onDraftChange((nextDraft, force) => {
      if (editor.current !== view || view.composing) return
      const current = view.state.doc.toString()
      if (current === nextDraft) return
      if (force || nextDraft === '' || current === '') {
        syncingDraft = true
        try {
          view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: nextDraft },
            selection: { anchor: nextDraft.length },
            scrollIntoView: true,
          })
        } finally {
          syncingDraft = false
        }
        if (!view.dom.closest('[hidden]')) view.focus()
      }
    })
    const stopFocusSync = useComposerFocus.subscribe((state) => {
      if (state.key !== c.key) return
      useComposerFocus.setState({ key: undefined })
      const root = view.dom.closest('.zn-chat')
      if (view.dom.closest('[hidden]') && root) {
        root.dispatchEvent(new CustomEvent('chat-compose', { cancelable: true, detail: { insert: false } }))
      } else {
        view.focus()
      }
    })
    const unsubscribe = onLocaleChange(() =>
      view.dispatch({ effects: hint.reconfigure(hintText()) }),
    )
    if (vimMode && c.draft && draftInsert.has(c)) insertMode(view)
    if (useComposerFocus.getState().key === c.key) {
      useComposerFocus.setState({ key: undefined })
      view.focus()
    }
    handle.current = {
      saveSelection: () => {
        const sel = view.state.selection.main
        savedSelection.current = { anchor: sel.anchor, head: sel.head }
        pendingRestore.current = true
      },
      focus: (insert) => {
        if (pendingRestore.current && savedSelection.current) {
          pendingRestore.current = false
          const max = view.state.doc.length
          const anchor = Math.max(0, Math.min(max, savedSelection.current.anchor))
          const head = Math.max(0, Math.min(max, savedSelection.current.head))
          if (view.state.selection.main.anchor !== anchor || view.state.selection.main.head !== head) {
            view.dispatch({ selection: { anchor, head }, scrollIntoView: true })
          }
        }
        view.focus()
        if (vimMode) {
          if (insert) insertMode(view)
          else {
            const cm = getCM(view)
            if (cm?.state.vim?.insertMode || cm?.state.vim?.visualMode) Vim.handleKey(cm, '<Esc>', 'user')
          }
        }
      },
      insert(text) {
        if (isWaitingChildMeeting(c.state.getState())) return
        if (!view.composing) {
          view.dispatch(view.state.replaceSelection(text))
          view.focus()
        }
      },
      fill(text) {
        if (isWaitingChildMeeting(c.state.getState())) return
        if (!text || view.composing) return
        const current = view.state.doc.toString()
        const next =
          current.trim().length === 0
            ? text
            : current.endsWith('\n')
              ? `${current}${text}`
              : `${current}\n${text}`
        syncingDraft = true
        try {
          view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: next },
            selection: { anchor: next.length },
            scrollIntoView: true,
          })
        } finally {
          syncingDraft = false
        }
        if (!view.dom.closest('[hidden]')) {
          view.focus()
          if (vimMode) insertMode(view)
        }
      },
    }
    return () => {
      clearRetrigger()
      view.contentDOM.removeEventListener('compositionend', onCompositionEnd)
      detach?.()
      if (vimMode && c.draft && getCM(view)?.state.vim?.insertMode) draftInsert.add(c)
      else draftInsert.delete(c)
      stopDraftSync()
      stopFocusSync()
      unsubscribe()
      view.destroy()
      editor.current = undefined
      handle.current = undefined
      hintRef.current = undefined
      editableRef.current = undefined
    }
  }, [c, handle, vimMode, chat])
  useEffect(() => {
    const view = editor.current
    const hint = hintRef.current
    const editable = editableRef.current
    if (!view || !hint || !editable) return
    view.dispatch({
      effects: [
        hint.reconfigure(
          placeholder(waitingChildMeeting ? t('sessions.waitingChildMeetingPlaceholder') : t('sessions.compose')),
        ),
        editable.reconfigure([
          EditorView.editable.of(!waitingChildMeeting),
          EditorState.readOnly.of(waitingChildMeeting),
        ]),
      ],
    })
  }, [waitingChildMeeting])
  return (
    <div
      className="zn-composer"
      data-waiting-child-meeting={waitingChildMeeting ? 'true' : undefined}
      onMouseDownCapture={focusBlankArea}
      onClick={(event) => {
        if (waitingChildMeeting) return
        focusBlankArea(event)
        if (
          vimMode &&
          editor.current &&
          mount.current?.contains(event.target as Node) &&
          editor.current.state.selection.main.empty
        )
          insertMode(editor.current)
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPasteCapture={(e) => {
        if (e.clipboardData.files.length) {
          e.preventDefault()
          e.stopPropagation()
          attach(e.clipboardData.files)
        }
      }}
      onDragOverCapture={(e) => {
        if (e.dataTransfer.types.includes(tr('sessions.files'))) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      onDropCapture={(e) => {
        if (e.dataTransfer.files.length) {
          e.preventDefault()
          e.stopPropagation()
          attach(e.dataTransfer.files)
        }
      }}
    >
      <input
        hidden
        ref={input}
        type="file"
        multiple
        aria-label={tr('sessions.uploadAttachment')}
        onChange={(e) => {
          attach(e.currentTarget.files)
          e.currentTarget.value = ''
        }}
      />
      {files.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {files.map((f, i) => (
            <button
              className="truncate rounded bg-paper-200 px-2 py-1 text-xs"
              key={i}
              disabled={sending}
              onClick={() => c.state.setState({ files: files.filter((_, j) => j !== i) })}
              aria-label={(""+tr('sessions.remove')+" ") + f.name}
            >
              {f.name} ×
            </button>
          ))}
        </div>
      )}
      <div
        ref={mount}
        onKeyDownCapture={(event) => {
          // Mobile CodeMirror can defer Enter and replay it without Shift. Handle
          // the original event before it reaches the editor's input handlers.
          const v = editor.current
          if (vimMode || !v || event.key !== 'Enter' || event.defaultPrevented) return
          event.stopPropagation()
          if (v.composing || event.nativeEvent.isComposing || event.keyCode === 229) return
          event.preventDefault()
          if (event.ctrlKey || event.metaKey || event.altKey) return
          if (event.shiftKey) {
            insertNewline(v)
            return
          }
          if (completionStatus(v.state) === 'active') {
            acceptCompletion(v)
            return
          }
          const state = c.state.getState()
          if (!state.sending && canSend(state)) void send(liveExecution(state) ? 'queue' : 'send')
        }}
      />
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
        <button
          className="flex items-center gap-1 rounded px-1 py-2 hover:bg-paper-200 disabled:opacity-50"
          disabled={waitingChildMeeting}
          onClick={() => input.current?.click()}
        >
          <PlusIcon />
          {tr('sessions.attachments')}
        </button>
        <span className="mr-auto hidden sm:inline">{vimMode ? tr('sessions.sendShortcut') : tr('sessions.shiftEnterForNewline')}</span>
        <StopControls channel={c} />
        {running && !waitingChildMeeting && canCancel(view) && view.network === 'online' && (
          <button disabled={disabled} onClick={() => void send('interrupt')}>
            {tr('sessions.sendNext')}
          </button>
        )}
        {permissions?.can_send && target && (
          <span className="rounded bg-accent/10 px-2 py-1 font-medium text-accent">
            {tr('sessions.sendAndSyncTo')} {typeof target === 'string' ? target : target.label}
          </span>
        )}
        <button
          className="ml-auto flex items-center gap-1 rounded-lg bg-accent px-3 py-2 text-paper-50 disabled:opacity-50"
          disabled={disabled}
          onClick={() => void send(running ? delivery : 'send')}
        >
          <Glyph name="send" size={15} />
          {preparing
            ? tr('sessions.preparingRuntime')
            : sending
              ? tr('sessions.submitting')
              : running
                ? delivery === 'interrupt'
                  ? tr('sessions.sendNext')
                  : tr('sessions.queue')
                : tr('sessions.send')}
        </button>
      </div>
    </div>
  )
}
