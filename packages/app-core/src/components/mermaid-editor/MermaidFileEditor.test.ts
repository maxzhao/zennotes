// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { MermaidWysiwygEditor } from '@visimer/core'
import { MermaidCodeMirror } from '@visimer/codemirror'
import { isMermaidPath } from '@shared/ipc'
import { noteTagsForCount } from '../../lib/tags'
import { createDiagramRenderer } from './renderer'
import { CompletionContext, currentCompletions, startCompletion } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { mermaidAutocomplete, mermaidCompletions } from './mermaid-autocomplete'

const singleton = vi.hoisted(() => ({
  initialize: vi.fn(), mermaidAPI: { getSiteConfig: () => ({ theme: 'neutral' }) },
  parse: vi.fn(async () => { throw new Error('syntax error') })
}))
vi.mock('mermaid', () => ({ default: singleton }))

describe('Mermaid file editing', () => {
  it('recognizes both extensions without parsing colors as Markdown hashtags', () => {
    expect(isMermaidPath('notes/FLOW.MMD')).toBe(true)
    expect(isMermaidPath('notes/flow.mermaid')).toBe(true)
    expect(isMermaidPath('notes/flow.mermaid.md')).toBe(false)
    expect(isMermaidPath('zen://asset/flow.mmd')).toBe(false)
    const path = 'flow.mmd'
    expect(noteTagsForCount({ path, tags: [] }, { path, body: 'style A fill: #abc' }, '')).toEqual([])
  })
  it('shares one history between source and graph changes', () => {
    const editor = new MermaidWysiwygEditor({ code: 'flowchart TD\n  A --> B\n' })
    const host = document.createElement('div')
    const binding = new MermaidCodeMirror(host, editor)
    try {
      binding.view.dispatch({ changes: { from: editor.code.length, insert: '  B --> C\n' } })
      const edited = editor.code
      expect(edited).toContain('B --> C')
      editor.dispatch({ type: 'setDirection', direction: 'LR' })
      expect(binding.view.state.doc.toString()).toContain('flowchart LR')
      expect(editor.undo()).toBe(true)
      expect(binding.view.state.doc.toString()).toBe(edited)
      expect(editor.redo()).toBe(true)
      expect(binding.view.state.doc.toString()).toContain('flowchart LR')
    } finally { binding.destroy() }
  })
  it('offers diagram headers, graph-specific keywords, operators and live ids', () => {
    const editor = new MermaidWysiwygEditor({ code: 'flow' })
    const completions = () => {
      const state = EditorState.create({ doc: editor.code })
      const context = new CompletionContext(state, state.doc.length, true)
      return mermaidCompletions(editor, context)?.options.map(option => option.label) ?? []
    }
    expect(completions()).toEqual(expect.arrayContaining(['flowchart LR', 'sequenceDiagram', 'mindmap']))
    for (const [source, id, relation, keyword] of [
      ['flowchart TD\n  Input --> Output', 'Output', '-.->', 'subgraph'],
      ['sequenceDiagram\n  participant Alice', 'Alice', '->>', 'Note over'],
      ['stateDiagram-v2\n  Idle --> Ready', 'Ready', '-->', '[*]'],
      ['classDiagram\n  class Animal', 'Animal', '<|--', 'namespace'],
      ['erDiagram\n  USER ||--o{ ORDER : places', 'ORDER', '||--o{', 'PK']
    ]) {
      editor.setCode(`${source}\n  `)
      expect(completions()).toEqual(expect.arrayContaining([id, relation, keyword]))
    }
    expect(completions()).not.toContain('Alice')
  })
  it.each([['flowchart TD', '-->'], ['sequenceDiagram', '->>']])(
    'ranks the preferred %s arrow first after a single dash', async (header, arrow) => {
      const editor = new MermaidWysiwygEditor({ code: `${header}\n  Alpha -` })
      const binding = new MermaidCodeMirror(document.createElement('div'), editor, [mermaidAutocomplete(editor)])
      const { view } = binding
      try {
        view.dispatch({ selection: { anchor: view.state.doc.length } })
        startCompletion(view)
        await vi.waitFor(() => expect(currentCompletions(view.state)[0]?.label).toBe(arrow))
      } finally { binding.destroy() }
    }
  )
  it('ranks the existing node above a live partial ID and retains all IDs for an empty prefix', async () => {
    const editor = new MermaidWysiwygEditor({ code: 'flowchart TD\n  GammaNode[End]\n  Gam' })
    const ids = editor.result.flowchart?.nodes.map(node => node.id)
    expect(ids).toEqual(expect.arrayContaining(['Gam', 'GammaNode']))
    const binding = new MermaidCodeMirror(document.createElement('div'), editor, [mermaidAutocomplete(editor)])
    const { view } = binding
    try {
      view.dispatch({ selection: { anchor: view.state.doc.length } })
      startCompletion(view)
      await vi.waitFor(() => expect(currentCompletions(view.state)[0]?.label).toBe('GammaNode'))
      expect(currentCompletions(view.state).map(item => item.label)).not.toContain('Gam')
      view.dispatch({ changes: { from: view.state.doc.length, insert: '\n  ' } })
      const context = new CompletionContext(view.state, view.state.doc.length, true)
      expect(mermaidCompletions(editor, context)?.options.map(item => item.label))
        .toEqual(expect.arrayContaining(['Gam', 'GammaNode']))
    } finally { binding.destroy() }
  })
  it('applies the connection tool operation to the source with shared undo', () => {
    const editor = new MermaidWysiwygEditor({ code: 'flowchart TD\n  Alpha\n  Beta\n' })
    const original = editor.code
    editor.dispatch({ type: 'connect', source: 'Alpha', target: 'Beta' })
    expect(editor.result.flowchart?.edges).toHaveLength(1)
    expect(editor.code).toMatch(/Alpha\s*-->\s*Beta/)
    editor.undo()
    expect(editor.code).toBe(original)
  })
  it('enforces strict mode and restores the other renderer after a failure', async () => {
    const renderer = createDiagramRenderer()
    renderer.initialize({ securityLevel: 'loose', theme: 'dark' })
    await expect(renderer.parse('bad')).rejects.toThrow('syntax error')
    expect(singleton.initialize).toHaveBeenNthCalledWith(1, expect.objectContaining({ securityLevel: 'strict' }))
    expect(singleton.initialize).toHaveBeenLastCalledWith({ theme: 'neutral' })
  })
})
