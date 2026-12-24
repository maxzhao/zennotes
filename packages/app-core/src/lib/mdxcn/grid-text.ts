import type { Element, Root } from 'hast'
import { displayWidth } from './types'

export const WIDE_CLASS = 'zen-mdxcn-wide'

/** Split text without changing its characters. Keep combining marks and
 * variation selectors with their display cell. */
export function* gridTextParts(text: string): Generator<{ text: string; wide: boolean }> {
  let start = 0, offset = 0, wide = false
  for (const char of text) {
    if (displayWidth(char) === 2) {
      if (offset > start) yield { text: text.slice(start, offset), wide }
      start = offset
      wide = true
    } else if (wide && !/^[\p{Mn}\p{Me}\p{Cf}]$/u.test(char)) {
      yield { text: text.slice(start, offset), wide: true }
      start = offset
      wide = false
    }
    offset += char.length
  }
  if (offset > start) yield { text: text.slice(start), wide }
}

const excludedTags = new Set(['code', 'pre', 'math', 'svg', 'script', 'style', 'textarea', 'title', 'option'])

/** Apply after Markdown, raw HTML, and math have been rendered, so only text
 * nodes on the MDXCN grid change. Plain fallbacks are outside the grid. */
export function wrapGridText(root: Root): void {
  function visit(parent: Root | Element, onGrid: boolean): void {
    for (let i = 0; i < parent.children.length; i++) {
      const child = parent.children[i]
      if (child.type === 'element') {
        if (excludedTags.has(child.tagName)) continue
        const classes = Array.isArray(child.properties.className) ? child.properties.className : []
        if (classes.some((name) => name === 'katex' || name === 'katex-error' || name === 'zen-typst-math' || name === WIDE_CLASS)) continue
        visit(child, onGrid || classes.includes('zen-mdxcn-decorated') || classes.includes('zen-mdxcn-chart'))
      } else if (onGrid && child.type === 'text' && /[^\x00-\x7f]/.test(child.value)) {
        const parts = [...gridTextParts(child.value)]
        if (!parts.some((part) => part.wide)) continue
        const replacements = parts.map(({ text, wide }) => {
          const node = { type: 'text' as const, value: text }
          if (!wide) return node
          return { type: 'element', tagName: 'span', properties: { className: [WIDE_CLASS] }, children: [node] } satisfies Element
        })
        parent.children.splice(i, 1, ...replacements)
        i += replacements.length - 1
      }
    }
  }
  visit(root, false)
}
