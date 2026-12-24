import {
  acceptCompletion, autocompletion, completionKeymap,
  type Completion, type CompletionContext, type CompletionResult
} from '@codemirror/autocomplete'
import { Prec } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import type { MermaidWysiwygEditor } from '@visimer/core'

const declarations = [
  'flowchart TD', 'flowchart LR', 'flowchart TB', 'flowchart RL', 'flowchart BT',
  'sequenceDiagram', 'stateDiagram-v2', 'classDiagram', 'erDiagram', 'gantt',
  'pie', 'mindmap', 'timeline', 'journey', 'gitGraph', 'quadrantChart', 'requirementDiagram'
]
const keywords: Record<string, string[]> = {
  flowchart: ['subgraph', 'end', 'direction', 'style', 'classDef', 'class', 'linkStyle', 'click'],
  sequence: ['participant', 'actor', 'as', 'activate', 'deactivate', 'autonumber', 'loop', 'alt', 'else', 'opt', 'par', 'and', 'end', 'Note over', 'Note left of', 'Note right of'],
  state: ['state', '[*]', 'as', 'direction', 'note left of', 'note right of', 'end note', 'classDef', 'class'],
  class: ['class', 'namespace', 'direction', 'note for', 'classDef', 'style', 'annotation'],
  er: ['direction', 'PK', 'FK', 'UK'],
  gantt: ['title', 'dateFormat', 'axisFormat', 'section', 'excludes', 'after', 'milestone', 'active', 'done', 'crit'],
  pie: ['title', 'showData'], mindmap: ['root', '::icon'], timeline: ['title', 'section']
}
const relations: Record<string, string[]> = {
  flowchart: ['-->', '-.->', '==>', '---', '<-->', '--o', '--x'],
  sequence: ['->>', '-->>', '->', '-->', '-x', '--x', '-)', '--)'],
  state: ['-->'], class: ['<|--', '*--', 'o--', '-->', '--', '..>', '..|>'],
  er: ['||--o{', '||--|{', '||--||', '|o--o{', '}o--o{', '}|--|{']
}

// Visimer already parses both typed and visual edits. Read the current graph on
// every completion, rather than retaining a copy which gets stale after undo.
export function mermaidCompletions(editor: MermaidWysiwygEditor, context: CompletionContext): CompletionResult | null {
  const { pos, state } = context
  const line = state.doc.lineAt(pos)
  const before = line.text.slice(0, pos - line.from)
  if (before.includes('%%')) return null
  const graph = editor.result
  const kind = graph.typeInfo?.id
  const header = !kind || graph.headerIndex === line.number - 1
  if (header) {
    const prefix = before.trimStart()
    if (!prefix && !context.explicit) return null
    return { from: pos - prefix.length, options: declarations.map(label => ({ label, type: 'type', detail: '图表' })) }
  }
  const operator = before.match(/[.<>|*={}\-]+$/)?.[0]
  const word = before.match(/[\p{L}\p{N}_]+$/u)?.[0] ?? ''
  // After a complete arrow, suggest a target instead of overwriting the arrow.
  const arrows = relations[kind] ?? []
  const afterArrow = !!operator && arrows.includes(operator) && !arrows.some(a => a !== operator && a.startsWith(operator))
  const from = pos - (afterArrow ? 0 : operator?.length ?? word.length)
  if (from === pos && !context.explicit && !afterArrow) return null
  const entities = graph.flowchart?.nodes ?? graph.sequence?.participants ?? graph.state?.states
    ?? graph.classGraph?.classes ?? graph.er?.entities ?? []
  const options: Completion[] = []
  if (!operator || afterArrow) {
    const ids = new Set(entities.map(entity => entity.id))
    for (const label of ids) {
      // Visimer may already have parsed the partial identifier as a new node.
      if (word && label === word) continue
      options.push({ label, type: 'variable', detail: '当前图表', boost: 5 })
    }
    for (const label of keywords[kind] ?? []) options.push({ label, type: 'keyword' })
  }
  // Break equal fuzzy matches in diagram-specific order, not ASCII order.
  if (!afterArrow) arrows.forEach((label, index) => {
    options.push({ label, type: 'operator', detail: '连线', boost: -index })
  })
  return options.length ? { from, options } : null
}

export function mermaidAutocomplete(editor: MermaidWysiwygEditor) {
  return [
    autocompletion({ override: [context => mermaidCompletions(editor, context)], defaultKeymap: false }),
    // The Visimer adapter installs its default Enter binding first.
    Prec.highest(keymap.of([...completionKeymap, { key: 'Tab', run: acceptCompletion }]))
  ]
}
