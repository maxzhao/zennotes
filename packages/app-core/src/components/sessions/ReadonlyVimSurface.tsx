import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useContext, useLayoutEffect, useRef } from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { getCM, vim } from '@replit/codemirror-vim'
import { ensurePatched, yankRenderedText } from '../../lib/cm-vim-clipboard'
import { useStore } from '../../store'
import { ChatVim, type ReadTarget } from './chat-vim'

export function ReadonlySource({ text }: { text: string }) {
  useLiveLocale()

  const enabled = useStore((s) => s.vimMode)
  const chat = useContext(ChatVim)
  const mount = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!enabled || !mount.current) return
    ensurePatched()
    const view = new EditorView({
      parent: mount.current,
      doc: text,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ tabindex: '0', 'aria-readonly': 'true' }),
        EditorState.transactionFilter.of((tr) => (tr.docChanged ? [] : tr)),
        vim({ status: false }),
      ],
    })
    const update = () =>
      chat.mode(getCM(view)?.state.vim?.visualMode ? tr('sessions.messagesVISUALReadOnly') : tr('sessions.messagesNORMALReadOnly'))
    getCM(view)?.on('vim-mode-change', update)
    view.contentDOM.addEventListener('focus', update)
    view.dom.addEventListener(
      'keydown',
      (e) => {
        if (e.isComposing || e.keyCode === 229 || e.key === 'Tab' || (e.ctrlKey && e.key === 'c')) return
        if (!e.ctrlKey && (e.key === 'o' || e.key === 'i') && getCM(view)?.state.vim?.visualMode) return
        if (
          e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          !e.shiftKey &&
          e.key === 'j' &&
          !getCM(view)?.state.vim?.visualMode
        ) {
          e.preventDefault()
          e.stopPropagation()
          chat.compose(false, false)
          return
        }
        if (
          e.ctrlKey
            ? ['d', 'u'].includes(e.key)
            : [
                'h',
                'j',
                'k',
                'l',
                'w',
                'b',
                'e',
                '0',
                '^',
                '$',
                'g',
                'G',
                'v',
                'V',
                'y',
                'Escape',
                'Shift',
              ].includes(e.key)
        )
          return
        e.preventDefault()
        e.stopPropagation()
        if (!e.ctrlKey && ['i', 'a', 'o'].includes(e.key)) chat.compose()
      },
      true,
    )
    return () => view.destroy()
  }, [text, enabled, chat])
  return enabled ? (
    <div className="zn-chat-raw-source" ref={mount} onKeyDown={(e) => e.stopPropagation()} />
  ) : (
    <pre className="zn-chat-raw-source">{text}</pre>
  )
}

// A text-only index keeps DOM offsets out of the editing model. Preserve inline
// formatting while giving separate paragraphs and messages logical line breaks.
function indexText(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const spans: { node: Text; from: number; to: number; body: HTMLElement; code: Element | null }[] = []
  let text = ''
  let previous: Element | null = null
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement
    const body = el?.closest<HTMLElement>('.zn-chat-body,[data-stream-body],p[data-message]')
    if (
      !el ||
      !body ||
      !n.textContent ||
      el.closest('button,svg,script,style,[hidden],[aria-hidden=true],.cm-editor,.zn-chat-actions')
    )
      continue
    if (!body.hasAttribute('data-stream-body') && el.closest('.zn-session-card')) continue
    // Markdown emits whitespace between block tags. Those nodes have no glyph
    // box and would create phantom last lines and dead stops for j/k and G.
    if (!n.textContent.trim() && /[\r\n]/.test(n.textContent) && !el.closest('pre')) continue
    const block = el.closest('p,pre,li,h1,h2,h3,h4,h5,h6,td,th,blockquote') ?? body
    if (previous && previous !== block && !text.endsWith('\n')) text += '\n'
    previous = block
    spans.push({
      node: n as Text,
      from: text.length,
      to: text.length + n.textContent.length,
      body,
      code: el.closest('pre,code'),
    })
    text += n.textContent
  }
  return { text: text.replace(/\n+$/, ''), spans }
}

type TextIndex = ReturnType<typeof indexText>
function point({ spans }: TextIndex, at: number) {
  const span = spans.find((s) => s.to > at) ?? spans[spans.length - 1]
  return [span.node, Math.max(0, Math.min(at - span.from, span.node.length))] as const
}
function glyph(node: Text, offset: number) {
  const range = document.createRange()
  range.setStart(node, offset)
  range.setEnd(node, Math.min(node.length, offset + 1))
  return range.getBoundingClientRect?.()
}
function clickedPosition(index: TextIndex, target: Element, x: number, y: number) {
  const caret = document.caretPositionFromPoint?.(x, y)
  const range = caret ? null : document.caretRangeFromPoint?.(x, y)
  const node = caret?.offsetNode ?? (range ? range.startContainer : window.getSelection()?.focusNode)
  const span = index.spans.find((s) => s.node === node && target.contains(node))
  if (!span) return index.spans.find((s) => target.contains(s.node))?.from
  // Caret APIs return insertion boundaries; a click on the right half still
  // belongs to the character immediately before the boundary.
  let offset = caret?.offset ?? (range ? range.startOffset : window.getSelection()?.focusOffset ?? 0)
  if (offset > 0) {
    const prev = glyph(span.node, offset - 1)
    if (prev?.width && x >= prev.left && x < prev.right && y >= prev.top && y < prev.bottom) offset--
  }
  return Math.min(span.to - 1, span.from + offset)
}
function selectionBounds(text: string, anchor: number, pos: number, linewise: boolean) {
  let start = Math.min(anchor, pos), end = Math.max(anchor, pos)
  if (linewise) {
    start = text.lastIndexOf('\n', start - 1) + 1
    end = (text + '\n').indexOf('\n', end) - 1
  }
  return { start, end: Math.max(start, end) }
}

export class ReadonlyVimSurface {
  private yanked = false
  private pos = 0
  private savedPos: number | null = null
  private anchor = 0
  private visual: '' | 'v' | 'V' = ''
  private prefix = ''
  private cursor = document.createElement('span')
  private resize = new ResizeObserver(() => {
    if (document.activeElement === this.root) this.paint(indexText(this.root), false)
  })
  constructor(
    private root: HTMLElement,
    private chat: React.ContextType<typeof ChatVim>,
    private freeze: (on: boolean) => void,
  ) {
    this.cursor.className = 'zn-chat-vim-cursor pointer-events-none absolute z-20'
    this.cursor.setAttribute('aria-hidden', 'true')
    this.cursor.hidden = true
    this.resize.observe(root)
    if (root.firstElementChild) this.resize.observe(root.firstElementChild)
    root.append(this.cursor)
    root.addEventListener('click', this.click)
    root.addEventListener('keydown', this.key)
    root.addEventListener('focus', this.focus)
    root.addEventListener('blur', this.blur)
  }
  destroy() {
    this.blur()
    this.resize.disconnect()
    this.cursor.remove()
    this.root.removeEventListener('click', this.click)
    this.root.removeEventListener('keydown', this.key)
    this.root.removeEventListener('focus', this.focus)
    this.root.removeEventListener('blur', this.blur)
  }
  getPosition() {
    return this.savedPos
  }
  setPosition(pos: number | null) {
    this.savedPos = pos
    if (pos != null) this.pos = pos
  }
  private savePosition() {
    this.savedPos = this.pos
  }
  enter(target: ReadTarget, persistedPos?: number | null): boolean {
    const index = indexText(this.root)
    const { text, spans } = index
    if (!text) return false
    const restored = persistedPos ?? this.savedPos
    if (restored != null) {
      this.pos = Math.max(0, Math.min(text.length - 1, restored))
    } else {
      const body = spans.filter((s) => target !== 'last-user' || s.body.closest('[data-user=true]')).at(-1)?.body
      this.pos = target === 'last-line' ? text.lastIndexOf('\n') + 1 : spans.find((s) => s.body === body)?.from ?? 0
    }
    this.savePosition()
    this.root.focus({ preventScroll: true })
    this.paint(index)
    return true
  }
  // Keep mousedown native: the browser must be able to drag-select or double
  // click a word. A single click otherwise focuses the tabindex=-1 bubble.
  private click = (e: MouseEvent) => {
    const target = e.target
    if (
      e.defaultPrevented || e.button !== 0 || e.detail > 1 || !(target instanceof Element) ||
      !target.closest('.zn-chat-body,[data-stream-body],p[data-message]') ||
      target.closest('a,button,input,textarea,select,summary,video,audio,img,[contenteditable=true],.cm-editor,[data-chat-link-kind],[data-selection]')
    ) return
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && this.root.contains(selection.anchorNode)) return
    const index = indexText(this.root)
    const at = clickedPosition(index, target, e.clientX, e.clientY)
    if (at == null) return
    if (this.visual) this.freeze(false)
    this.prefix = this.visual = ''
    this.yanked = false
    this.pos = at
    this.savePosition()
    this.root.focus({ preventScroll: true })
    this.paint(index, false)
  }
  private focus = () => {
    this.root.dataset.reading = 'true'
    // Don't move the content under a pointer before its click is resolved.
    this.paint(indexText(this.root), this.root.matches(':focus-visible'))
  }
  private blur = () => {
    if (this.savedPos != null) this.savePosition()
    if (this.visual) window.getSelection()?.removeAllRanges()
    this.visual = ''
    this.prefix = ''
    this.yanked = false
    this.cursor.hidden = true
    delete this.root.dataset.reading
    delete this.root.dataset.visual
    delete this.root.dataset.awaiting
    this.freeze(false)
  }
  private paint(index = indexText(this.root), reveal = true) {
    const { text } = index
    if (this.visual) this.root.dataset.visual = 'true'
    else delete this.root.dataset.visual
    if (this.prefix) this.root.dataset.awaiting = 'true'
    else delete this.root.dataset.awaiting
    this.chat.mode(tr('sessions.messages0ReadOnly', {0: this.visual ? 'VISUAL' : 'NORMAL'}))
    if (!text) {
      this.cursor.hidden = true
      return
    }
    this.pos = Math.max(0, Math.min(text.length - 1, this.pos))
    const [node, offset] = point(index, this.pos)
    let rect = glyph(node, offset)
    const inner = node.parentElement?.closest<HTMLElement>('pre,table')
    if (reveal && rect && inner) {
      this.reveal(inner, rect)
      rect = glyph(node, offset)
    }
    if (rect) {
      const box = this.root.getBoundingClientRect()
      this.cursor.hidden = false
      Object.assign(this.cursor.style, {
        left: `${rect.left - box.left - this.root.clientLeft + this.root.scrollLeft}px`,
        top: `${rect.top - box.top - this.root.clientTop + this.root.scrollTop}px`,
        width: `${Math.max(3, rect.width || 8)}px`,
        height: `${rect.height || 16}px`,
      })
      if (reveal) this.reveal(this.root, rect)
    }
    if (this.visual) {
      const { start, end } = selectionBounds(text, this.anchor, this.pos, this.visual === 'V')
      const [a, i] = point(index, start),
        [b, j] = point(index, end)
      const selection = window.getSelection()
      const last = Math.min(b.length, j + 1)
      if (this.pos < this.anchor) selection?.setBaseAndExtent(b, last, a, i)
      else selection?.setBaseAndExtent(a, i, b, last)
    }
  }
  private reveal(scroller: HTMLElement, rect: DOMRect) {
    const box = scroller.getBoundingClientRect()
    const left = box.left + scroller.clientLeft, top = box.top + scroller.clientTop
    const right = left + scroller.clientWidth, bottom = top + scroller.clientHeight
    if (rect.top < top || rect.bottom > bottom)
      scroller.scrollTop += rect.top - top - scroller.clientHeight / 2
    if (rect.left < left || rect.right > right)
      scroller.scrollLeft += rect.left - left - scroller.clientWidth / 2
  }
  // Search rendered rows, not a fixed number of logical lines: Markdown can
  // wrap and use different font sizes. The page motion moves the Visual end too.
  private halfPage(index: TextIndex, direction: number) {
    const distance = direction * this.root.clientHeight / 2
    const top = (pos: number) => glyph(...point(index, pos))?.top ?? 0
    const target = top(this.pos) + distance
    let lo = direction > 0 ? this.pos : 0
    let hi = direction > 0 ? index.text.length - 1 : this.pos
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (top(mid) < target) lo = mid + 1
      else hi = mid
    }
    this.pos = index.text[lo] === '\n' ? lo + 1 : lo
    this.root.scrollTop += distance
  }
  private key = (e: KeyboardEvent) => {
    if (
      e.target !== this.root ||
      e.isComposing ||
      e.keyCode === 229 ||
      ['Tab', 'Shift', 'Control', 'Meta', 'Alt'].includes(e.key)
    )
      return
    if ((e.ctrlKey || e.metaKey) && e.key === 'c') return
    e.preventDefault()
    e.stopPropagation()
    const k = e.key,
      prefix = this.prefix
    const put = this.yanked
    this.yanked = false
    this.prefix = ''
    delete this.root.dataset.awaiting
    if (k === 'Escape') {
      if (this.visual) this.freeze(false)
      this.visual = ''
      window.getSelection()?.removeAllRanges()
      this.paint()
      return
    }
    if (!this.visual && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && k === 'j') {
      this.savePosition()
      this.chat.compose(false, false)
      return
    }
    if (!this.visual && !e.ctrlKey && !e.metaKey && !e.altKey && ['i', 'a', 'o'].includes(k)) {
      this.savePosition()
      this.chat.compose(put)
      return
    }
    if (e.ctrlKey && ['d', 'u'].includes(k)) {
      const index = indexText(this.root)
      if (index.text) {
        this.halfPage(index, k === 'd' ? 1 : -1)
        this.savePosition()
        this.paint(index)
      }
      return
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const index = indexText(this.root),
      { text, spans } = index
    if (!text) return
    const p = (this.pos = Math.min(this.pos, text.length - 1))
    const first = text.lastIndexOf('\n', p - 1) + 1,
      end = (text + '\n').indexOf('\n', p)
    const current = spans.find((s) => s.to > p) ?? spans[spans.length - 1]
    const body = current.body
    const action = prefix + k
    const pieces = action === 'gy' || action === 'ic' ? spans.filter((s) => s.body === body) : []
    const blocks = pieces.filter((s) => s.code?.closest('pre'))
    const code = blocks.filter((s) => s.from <= p).at(-1)?.code ?? blocks[0]?.code ?? current.code
    if (action === 'gy' || action === 'yy' || (k === 'y' && this.visual)) {
      const bounds = selectionBounds(text, this.anchor, p, this.visual === 'V')
      const selected = action === 'gy' ? code?.textContent : action === 'yy'
        ? text.slice(first, end) : text.slice(bounds.start, bounds.end + 1)
      if (selected) {
        yankRenderedText(selected, action === 'yy' || (action !== 'gy' && this.visual === 'V'))
        this.yanked = true
      }
      this.visual = ''
      this.freeze(false)
      window.getSelection()?.removeAllRanges()
      this.paint(index)
      return
    }
    if (this.visual && prefix === 'i') {
      let a = -1,
        b = -1
      if (k === 'w') {
        const match = [...text.matchAll(/[\p{L}\p{N}_]+/gu)].find(
          (m) => m.index! <= p && m.index! + m[0].length > p,
        )
        if (match) {
          a = match.index!
          b = a + match[0].length
        }
      } else if (k === '"' || k === '(') {
        a = text.lastIndexOf(k, p) + 1
        b = text.indexOf(k === '(' ? ')' : k, Math.max(a, p))
        if (!a || a < first || b > end) return
      } else if (k === 'c' && code) {
        const chunk = pieces.filter((s) => s.code === code)
        a = chunk[0].from
        b = chunk[chunk.length - 1].to
      }
      if (b > a) {
        this.visual = 'v'
        this.anchor = a
        this.pos = b - 1
      }
    } else if (['[[', ']]', '[u', ']u'].includes(action)) {
      const bodies = [...new Set(spans.map((s) => s.body))]
      const forward = prefix === ']'
      const ordered = forward
        ? bodies.slice(bodies.indexOf(body) + 1)
        : bodies.slice(0, bodies.indexOf(body)).reverse()
      const target = ordered.find((b) => k !== 'u' || b.closest('[data-user=true]'))
      if (target) this.pos = spans.find((s) => s.body === target)!.from
      else if (action === ']u') {
        this.savePosition()
        this.chat.compose()
        return
      }
    } else if (action === 'gg') this.pos = 0
    else if (['g', '[', ']', 'y', 'i'].includes(k)) {
      this.prefix = k
      this.root.dataset.awaiting = 'true'
      return
    } else if (k === 'v' || k === 'V') {
      if (!this.visual) this.anchor = p
      this.visual = this.visual === k ? '' : k
      if (!this.visual) window.getSelection()?.removeAllRanges()
      this.freeze(!!this.visual)
    } else if (k === 'o' && this.visual) [this.pos, this.anchor] = [this.anchor, this.pos]
    else if (k === 'G') this.pos = text.length - 1
    else if (k === 'h') this.pos = Math.max(first, p - 1)
    else if (k === 'l') this.pos = Math.min(Math.max(first, end - 1), p + 1)
    else if (k === '0') this.pos = first
    else if (k === '^') this.pos = first + Math.max(0, text.slice(first, end).search(/\S/))
    else if (k === '$') this.pos = Math.max(first, end - 1)
    else if (k === 'j' && end < text.length) {
      const next = end + 1
      this.pos = Math.max(next, Math.min(next + p - first, (text + '\n').indexOf('\n', next) - 1))
    } else if (k === 'k' && first > 0) {
      const prev = first === 1 ? 0 : text.lastIndexOf('\n', first - 2) + 1
      this.pos = Math.max(prev, Math.min(first - 2, prev + p - first))
    }
    else if (['w', 'b', 'e'].includes(k)) {
      const words = [...text.matchAll(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]+/gu)].map(
        (m) => m.index! + (k === 'e' ? m[0].length - 1 : 0),
      )
      this.pos = (k === 'b' ? words.reverse().find((n) => n < p) : words.find((n) => n > p)) ?? p
    } else return
    this.savePosition()
    this.root.dataset.reading = 'true'
    this.paint(index)
  }
}
