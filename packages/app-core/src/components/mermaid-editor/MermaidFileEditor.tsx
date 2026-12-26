import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { MermaidCanvas, useMermaidEditor, type MermaidCanvasView } from '@visimer/react'
import { MermaidCodeMirror } from '@visimer/codemirror'
import { EditorView } from '@codemirror/view'
import type { Tool } from '@visimer/dom'
import { mermaidAutocomplete } from './mermaid-autocomplete'
import type { NoteContent } from '@shared/ipc'
import { useStore } from '../../store'
import { conflictKey, useVersionConflicts } from '../../lib/version-conflicts'
import { useDiagramTheme } from '../../lib/use-diagram-theme-mode'
import { createDiagramRenderer, exportDiagram } from './renderer'

const modes = { split: '分栏', canvas: '画布', source: '源码' } as const
const chrome = {
  '--mw-chrome-bg': 'rgb(var(--z-bg-softer))', '--mw-chrome-border': 'rgb(var(--z-bg-3))',
  '--mw-chrome-fg': 'rgb(var(--z-fg))', '--mw-accent': 'rgb(var(--z-accent))'
} as CSSProperties

export interface MermaidExternalAdapter {
  dirty: boolean
  readonly?: boolean
  onChange: (code: string) => void
  onSave: () => void
}

export default function MermaidFileEditor({ note, external }: { note: NoteContent; external?: MermaidExternalAdapter }) {
  const { path, body } = note
  const { editor } = useMermaidEditor(body)
  const [mode, setMode] = useState<keyof typeof modes>('split')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const source = useRef<HTMLDivElement>(null)
  const canvas = useRef<MermaidCanvasView>()
  const theme = useDiagramTheme()
  const renderer = useMemo(createDiagramRenderer, [])
  const config = useMemo(() => ({ theme: theme.mode === 'dark' ? 'dark' : 'default',
    securityLevel: 'strict', startOnLoad: false, fontFamily: getComputedStyle(document.body).fontFamily }), [theme.key])
  const storeDirty = useStore(s => !!s.noteDirty[path])
  const dirty = external ? external.dirty : storeDirty
  const root = useStore(s => s.vault?.root)
  const storeConflict = useVersionConflicts(s => s.conflicts[conflictKey(root, path)])
  const conflict = external ? undefined : storeConflict
  const diagram = editor.result.typeInfo?.id
  const flow = diagram === 'flowchart'
  const connectable = flow || diagram === 'state' || diagram === 'class' || diagram === 'er'
  const [tool, setTool] = useState<Tool>('select')
  const activeTool = connectable ? tool : 'select'
  useEffect(() => {
    canvas.current?.setTool(activeTool)
    if (!connectable) setTool('select')
  }, [activeTool, connectable])
  const save = () => {
    if (external) { if (!external.readonly) external.onSave(); return }
    void useStore.getState().persistNote(path)
  }

  // Only user edits flow back to the shared versioned note buffer. Peer-pane,
  // conflict resolution and file-watcher updates are not new local edits.
  useEffect(() => editor.on('change', change => {
    if (change.origin === 'external') return
    if (external) {
      if (!external.readonly) external.onChange(change.code)
      return
    }
    useStore.getState().updateNoteBody(path, change.code)
    const accepted = useStore.getState().noteContents[path]?.body
    if (accepted !== undefined && accepted !== change.code) editor.setCode(accepted, 'external')
  }), [editor, path, external])
  useEffect(() => {
    if (editor.code !== body) editor.setCode(body, 'external')
  }, [editor, body])
  useEffect(() => {
    if (!source.current || mode === 'canvas') return
    const binding = new MermaidCodeMirror(source.current, editor, [mermaidAutocomplete(editor), EditorView.lineWrapping,
      EditorView.theme({ '&': { height: '100%', backgroundColor: 'transparent' }, '.cm-scroller': { overflow: 'auto' } })])
    return () => binding.destroy()
  }, [editor, mode === 'canvas'])
  useEffect(() => {
    if (mode === 'source') { canvas.current = undefined; return }
    const frame = requestAnimationFrame(() => canvas.current?.fitView())
    return () => cancelAnimationFrame(frame)
  }, [mode])
  const download = async (format: 'svg' | 'png') => {
    setBusy(true)
    setError('')
    try {
      renderer.initialize(config)
      await exportDiagram(renderer, editor.code, path, format)
    } catch (err) { setError(String(err)) } finally { setBusy(false) }
  }
  const button = 'shrink-0 rounded px-2 py-1 text-xs hover:bg-paper-200 disabled:opacity-40 focus-visible:outline-accent'
  return <section data-mermaid-editor style={chrome} className="flex min-h-0 min-w-0 flex-1 flex-col bg-paper-100 text-ink-900"
    onKeyDownCapture={event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault(); event.stopPropagation(); save()
      }
    }}>
    <header className="flex shrink-0 flex-wrap items-center gap-1 border-b border-paper-300 px-2 py-2 text-xs">
      <div className="flex rounded-lg border border-paper-300 p-0.5" role="group" aria-label="Mermaid 视图">
        {(Object.keys(modes) as (keyof typeof modes)[]).map(key => <button key={key} aria-pressed={key === mode}
          className={`${button} ${key === mode ? 'bg-accent/15 text-accent' : ''}`} onClick={() => setMode(key)}>{modes[key]}</button>)}
      </div>
      {mode !== 'source' && connectable && (
        <div role="group" aria-label="画布工具" className="flex rounded-lg border border-paper-300 p-0.5">
          {(['select', 'connect'] as const).map(item => <button key={item} type="button" aria-pressed={activeTool === item}
            className={`${button} ${activeTool === item ? 'bg-accent/15 text-accent' : ''}`}
            title={item === 'connect' ? '拖拽节点连线，或按住 Alt 拖拽' : '选择节点，双击编辑'}
            onClick={() => setTool(item)}>{item === 'connect' ? '连线' : '选择'}</button>)}
        </div>
      )}
      {mode !== 'source' && activeTool === 'connect' && <span className="text-ink-500">从起点拖到目标节点</span>}
      {mode !== 'source' && diagram === 'sequence' && <span className="text-ink-500">从生命线的 ＋ 拖到另一参与者发送消息</span>}
      <button className={button} disabled={!editor.canUndo} onClick={() => editor.undo()}>撤销</button>
      <button className={button} disabled={!editor.canRedo} onClick={() => editor.redo()}>重做</button>
      {flow && <button className={button} onClick={() => editor.dispatch({ type: 'addNode', label: '节点' })}>＋ 节点</button>}
      {diagram === 'sequence' && <button className={button} onClick={() => editor.dispatch({ type: 'seq.addParticipant' })}>＋ 参与者</button>}
      {(flow || diagram === 'state' || diagram === 'class') && ['TD','LR'].map(direction =>
        <button key={direction} className={button} onClick={() => editor.dispatch({ type: flow ? 'setDirection' : diagram === 'state' ? 'st.setDirection' : 'cl.setDirection', direction })}>{direction}</button>)}
      {mode !== 'source' && <button className={button} onClick={() => canvas.current?.fitView()}>适应视口</button>}
      {(['svg','png'] as const).map(format => <button key={format} className={button} disabled={busy} onClick={() => void download(format)}>导出 {format.toUpperCase()}</button>)}
      <button className={`${button} ml-auto`} disabled={!dirty || !!conflict} onClick={save}>{conflict ? '保存冲突' : dirty ? '保存更改' : '已保存'}</button>
    </header>
    {error && <div role="alert" className="max-h-24 overflow-auto bg-danger/10 p-2 text-xs text-danger">{error}</div>}
    <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
      {mode !== 'canvas' && <div ref={source} className="min-h-0 min-w-0 flex-1 overflow-hidden border-paper-300 text-sm md:border-r" />}
      {mode !== 'source' && <MermaidCanvas editor={editor} mermaid={renderer} mermaidConfig={config} panZoom
        onReady={view => { canvas.current = view; view.setTool(activeTool) }} accentColor="rgb(var(--z-accent))"
        className="relative min-w-0 flex-1 overflow-hidden" style={{ minHeight: 0 }} />}
    </div>
  </section>
}
