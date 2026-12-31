import { useEffect, useRef } from 'react'
import { Annotation, Compartment, EditorState, StateEffect, StateField, type Extension } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { HighlightStyle, LanguageDescription, foldGutter, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { vim } from '@replit/codemirror-vim'
import { useStore } from '../store'
import { minimalTextChange } from '../lib/minimal-text-change'
import { isTouchPrimaryDevice, vimImeGuard } from '../lib/cm-vim-ime-guard'

// Theme-adaptive highlight classes backed by index.css `.cm-editor .tok-*` rules
// (`--z-*` CSS variables), matching EditorPane / PinnedReferencePane across light and dark themes.
export const projectHighlightStyle = HighlightStyle.define([
  { tag: t.heading, class: 'tok-heading1' },
  { tag: t.heading1, class: 'tok-heading1' },
  { tag: t.heading2, class: 'tok-heading2' },
  { tag: t.heading3, class: 'tok-heading3' },
  { tag: t.heading4, class: 'tok-heading4' },
  { tag: t.heading5, class: 'tok-heading5' },
  { tag: t.heading6, class: 'tok-heading6' },
  { tag: t.emphasis, class: 'tok-emphasis' },
  { tag: t.strong, class: 'tok-strong' },
  { tag: t.strikethrough, class: 'tok-strikethrough' },
  { tag: t.link, class: 'tok-link' },
  { tag: t.url, class: 'tok-url' },
  { tag: t.monospace, class: 'tok-monospace' },
  { tag: t.quote, class: 'tok-quote' },
  { tag: t.list, class: 'tok-list' },
  { tag: t.meta, class: 'tok-meta' },
  { tag: t.processingInstruction, class: 'tok-meta-code' },
  { tag: t.keyword, class: 'tok-keyword' },
  { tag: t.controlKeyword, class: 'tok-keyword' },
  { tag: t.definitionKeyword, class: 'tok-keyword' },
  { tag: t.moduleKeyword, class: 'tok-keyword' },
  { tag: t.modifier, class: 'tok-keyword' },
  { tag: t.operatorKeyword, class: 'tok-keyword' },
  { tag: t.controlOperator, class: 'tok-keyword' },
  { tag: t.string, class: 'tok-string' },
  { tag: t.special(t.string), class: 'tok-string' },
  { tag: t.regexp, class: 'tok-string' },
  { tag: t.character, class: 'tok-string' },
  { tag: t.escape, class: 'tok-string' },
  { tag: t.attributeValue, class: 'tok-string' },
  { tag: t.comment, class: 'tok-comment' },
  { tag: t.lineComment, class: 'tok-comment' },
  { tag: t.blockComment, class: 'tok-comment' },
  { tag: t.docComment, class: 'tok-comment' },
  { tag: t.number, class: 'tok-number' },
  { tag: t.integer, class: 'tok-number' },
  { tag: t.float, class: 'tok-number' },
  { tag: t.bool, class: 'tok-atom' },
  { tag: t.atom, class: 'tok-atom' },
  { tag: t.null, class: 'tok-atom' },
  { tag: t.self, class: 'tok-atom' },
  { tag: t.special(t.variableName), class: 'tok-atom' },
  { tag: t.operator, class: 'tok-operator' },
  { tag: t.logicOperator, class: 'tok-operator' },
  { tag: t.arithmeticOperator, class: 'tok-operator' },
  { tag: t.bitwiseOperator, class: 'tok-operator' },
  { tag: t.compareOperator, class: 'tok-operator' },
  { tag: t.updateOperator, class: 'tok-operator' },
  { tag: t.definitionOperator, class: 'tok-operator' },
  { tag: t.typeOperator, class: 'tok-operator' },
  { tag: t.typeName, class: 'tok-type' },
  { tag: t.className, class: 'tok-type' },
  { tag: t.namespace, class: 'tok-type' },
  { tag: t.standard(t.variableName), class: 'tok-type' },
  { tag: t.function(t.variableName), class: 'tok-function' },
  { tag: t.function(t.definition(t.variableName)), class: 'tok-function' },
  { tag: t.function(t.propertyName), class: 'tok-function' },
  { tag: t.definition(t.variableName), class: 'tok-variable-def' },
  { tag: t.definition(t.propertyName), class: 'tok-variable-def' },
  { tag: t.variableName, class: 'tok-variable' },
  { tag: t.propertyName, class: 'tok-property' },
  { tag: t.labelName, class: 'tok-label' },
  { tag: t.punctuation, class: 'tok-punct' },
  { tag: t.separator, class: 'tok-punct' },
  { tag: t.bracket, class: 'tok-bracket' },
  { tag: t.paren, class: 'tok-bracket' },
  { tag: t.brace, class: 'tok-bracket' },
  { tag: t.squareBracket, class: 'tok-bracket' },
  { tag: t.angleBracket, class: 'tok-bracket' },
  { tag: t.tagName, class: 'tok-tag' },
  { tag: t.attributeName, class: 'tok-attr' },
  { tag: t.annotation, class: 'tok-meta-code' },
  { tag: t.inserted, class: 'tok-string' },
  { tag: t.deleted, class: 'tok-tag' },
  { tag: t.invalid, class: 'tok-tag' },
])

const saveHandlers = new WeakMap<EditorView, () => void>()
let activeCodeEditorView: EditorView | null = null

/** Called by Editor.tsx's Vim :w ex-command before falling back to Vault persistActive(). */
export function tryRunCodeEditorSave(cm?: unknown): boolean {
  const candidate = (cm as { cm6?: EditorView } | undefined)?.cm6 ?? activeCodeEditorView
  if (!candidate) return false
  const handler = saveHandlers.get(candidate)
  if (!handler) return false
  handler()
  return true
}

const setHighlightRange = StateEffect.define<{ start: number; end: number } | null>()

const highlightLineDeco = Decoration.line({ class: 'bg-accent/12' })

const highlightLineField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none
  },
  update(decos, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setHighlightRange)) {
        if (!effect.value || effect.value.start < 1 || effect.value.start > tr.state.doc.lines) {
          return Decoration.none
        }
        const start = effect.value.start
        const end = Math.min(Math.max(effect.value.end, start), tr.state.doc.lines)
        const ranges = []
        for (let ln = start; ln <= end; ln++) {
          ranges.push(highlightLineDeco.range(tr.state.doc.line(ln).from))
        }
        return Decoration.set(ranges)
      }
    }
    return decos.map(tr.changes)
  },
  provide: (f) => EditorView.decorations.from(f),
})

export interface CodeEditorCoreProps {
  path: string
  value: string
  readOnly?: boolean
  lineWrap?: boolean
  highlightLine?: number
  highlightEndLine?: number
  onChange?: (value: string) => void
  onSave?: () => void
  className?: string
  ariaLabel?: string
}

export function CodeEditorCore({
  path,
  value,
  readOnly = false,
  lineWrap,
  highlightLine,
  highlightEndLine,
  onChange,
  onSave,
  className = '',
  ariaLabel,
}: CodeEditorCoreProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  onChangeRef.current = onChange
  onSaveRef.current = onSave

  const vimMode = useStore((s) => s.vimMode)
  const storeWordWrap = useStore((s) => s.wordWrap)
  const editorFontSize = useStore((s) => s.editorFontSize)
  const editorLineHeight = useStore((s) => s.editorLineHeight)
  const editorTabSize = useStore((s) => s.editorTabSize)
  const effectiveWrap = lineWrap ?? storeWordWrap

  const compartmentsRef = useRef<{
    readOnly: Compartment
    vim: Compartment
    wrap: Compartment
    language: Compartment
    theme: Compartment
    tabSize: Compartment
  } | null>(null)

  const makeTheme = () =>
    EditorView.theme({
      '&': {
        height: '100%',
        fontSize: `${editorFontSize || 14}px`,
        backgroundColor: 'transparent',
        color: 'rgb(var(--z-fg))',
      },
      '.cm-scroller': {
        overflow: 'auto',
        fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace)',
        lineHeight: String(editorLineHeight || 1.6),
      },
      '.cm-gutters': {
        backgroundColor: 'transparent',
        color: 'rgb(var(--z-fg-muted, var(--z-ink-400)))',
        borderRight: '1px solid rgb(var(--z-border, var(--z-paper-300)) / 0.6)',
      },
      '.cm-activeLine': {
        backgroundColor: 'rgb(var(--z-accent) / 0.06)',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'rgb(var(--z-accent) / 0.08)',
        color: 'rgb(var(--z-fg))',
      },
      '.cm-content': {
        padding: '8px 0',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: 'rgb(var(--z-accent))',
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
        backgroundColor: 'rgb(var(--z-accent) / 0.22)',
      },
    })

  // Create EditorView once per mounted file path.
  useEffect(() => {
    const parent = containerRef.current
    if (!parent) return
    const compartments = {
      readOnly: new Compartment(),
      vim: new Compartment(),
      wrap: new Compartment(),
      language: new Compartment(),
      theme: new Compartment(),
      tabSize: new Compartment(),
    }
    compartmentsRef.current = compartments

    const extensions: Extension[] = [
      compartments.vim.of(vimMode ? vim() : []),
      vimImeGuard(() => useStore.getState().vimBlockImeInNormalMode && !isTouchPrimaryDevice()),
      compartments.readOnly.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
      compartments.wrap.of(effectiveWrap ? EditorView.lineWrapping : []),
      compartments.tabSize.of(EditorState.tabSize.of(editorTabSize || 2)),
      compartments.theme.of(makeTheme()),
      compartments.language.of([]),
      lineNumbers(),
      foldGutter(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      highlightSelectionMatches(),
      history(),
      syntaxHighlighting(projectHighlightStyle),
      highlightLineField,
      keymap.of([
        {
          key: 'Mod-s',
          run: () => {
            onSaveRef.current?.()
            return true
          },
        },
        indentWithTab,
        ...searchKeymap,
        ...historyKeymap,
        ...defaultKeymap,
      ]),
      EditorView.domEventHandlers({
        focus: (_e, view) => {
          activeCodeEditorView = view
          return false
        },
        blur: (_e, view) => {
          if (activeCodeEditorView === view) activeCodeEditorView = null
          return false
        },
      }),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return
        if (update.transactions.some((tr) => tr.annotation(externalSyncAnnotation))) return
        onChangeRef.current?.(update.state.doc.toString())
      }),
      EditorView.contentAttributes.of(ariaLabel ? { 'aria-label': ariaLabel } : {}),
    ]

    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: value, extensions }),
    })
    viewRef.current = view
    saveHandlers.set(view, () => onSaveRef.current?.())

    let mounted = true
    const targetName = path.endsWith('.svg') ? 'source.xml' : path
    const match = LanguageDescription.matchFilename(languages, targetName)
    void match
      ?.load()
      .then((support) => {
        if (mounted && viewRef.current === view) {
          view.dispatch({ effects: compartments.language.reconfigure(support) })
        }
      })
      .catch(() => {
        // Plain text stays readable if a grammar chunk fails to load.
      })

    return () => {
      mounted = false
      saveHandlers.delete(view)
      if (activeCodeEditorView === view) activeCodeEditorView = null
      view.destroy()
      viewRef.current = null
      compartmentsRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])

  // Sync external document updates without destroying undo history or caret.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current === value) return
    const change = !value.includes('\r') ? minimalTextChange(current, value) : null
    view.dispatch({
      changes: change ?? { from: 0, to: current.length, insert: value },
      annotations: externalSyncAnnotation.of(true),
    })
  }, [value])

  // Reconfigure dynamic compartments.
  useEffect(() => {
    const view = viewRef.current
    const c = compartmentsRef.current
    if (!view || !c) return
    view.dispatch({
      effects: [
        c.readOnly.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
        c.vim.reconfigure(vimMode ? vim() : []),
        c.wrap.reconfigure(effectiveWrap ? EditorView.lineWrapping : []),
        c.tabSize.reconfigure(EditorState.tabSize.of(editorTabSize || 2)),
        c.theme.reconfigure(makeTheme()),
      ],
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, vimMode, effectiveWrap, editorFontSize, editorLineHeight, editorTabSize])

  // Scroll to, highlight, and select requested ?line=N[-M].
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (!highlightLine || highlightLine < 1 || highlightLine > view.state.doc.lines) {
      view.dispatch({ effects: setHighlightRange.of(null) })
      return
    }
    const end =
      highlightEndLine && highlightEndLine > highlightLine
        ? Math.min(highlightEndLine, view.state.doc.lines)
        : highlightLine
    const startLineObj = view.state.doc.line(highlightLine)
    const endLineObj = view.state.doc.line(end)
    view.dispatch({
      effects: [
        setHighlightRange.of({ start: highlightLine, end }),
        EditorView.scrollIntoView(startLineObj.from, { y: 'center' }),
      ],
      selection:
        end > highlightLine
          ? { anchor: startLineObj.from, head: endLineObj.to }
          : { anchor: startLineObj.from },
    })
  }, [highlightLine, highlightEndLine, value, path])

  return (
    <div
      ref={containerRef}
      data-code-editor-core=""
      data-path={path}
      className={`min-h-0 min-w-0 flex-1 overflow-hidden ${className}`}
    />
  )
}

const externalSyncAnnotation = Annotation.define<boolean>()
