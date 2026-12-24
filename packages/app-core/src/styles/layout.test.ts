import { readFileSync } from 'node:fs'
import { parse, type Root } from 'postcss'
import { expect, it } from 'vitest'

// jsdom has no layout engine. Check the actual declarations, including the
// web-only overrides that allow document scrolling on touch screens.
function css(path: string) {
  return parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
}
function styles(sheet: Root, selector: string) {
  const values: Record<string, string> = {}
  sheet.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return
    if (rule.parent?.type === 'atrule' && rule.parent.params === 'print') return
    rule.walkDecls((decl) => { values[decl.prop] = decl.value })
  })
  return values
}

const core = css('./index.css')

it('keeps wide Markdown inside the pane even when touch preview scrolls the document', () => {
  for (const selector of ['html', 'body', '#root', '.zn-app-shell']) {
    expect(styles(core, selector)).toMatchObject({ 'max-width': '100%', 'overflow-x': 'clip' })
  }
  const web = css('../../../../apps/web/src/browser-scroll.css')
  for (const selector of ['body', '#root', '[data-preview-surfaces]', '[data-preview-scroll]']) {
    expect(styles(web, selector)).toMatchObject({ 'overflow-x': 'clip', 'overflow-y': 'visible' })
  }
  expect(styles(core, '.prose-zen')).toMatchObject({ 'max-width': '100%', 'overflow-wrap': 'anywhere' })
  for (const block of ['pre', 'table:not(.zen-has-col-widths)', '.zen-table-scroll', 'img', 'svg']) {
    expect(styles(core, `.prose-zen ${block}`)).toMatchObject({ 'max-width': '100%', 'overflow-x': 'auto' })
  }
  expect(styles(core, '.cm-editor .cm-scroller')).toMatchObject({ 'min-width': '0', 'overflow-x': 'auto' })
})

it('adds the home indicator inset to the Settings body bottom padding', () => {
  expect(styles(core, '[data-settings-body]')['padding-bottom']).toBe('calc(2rem + env(safe-area-inset-bottom, 0px))')
})

it('fills the resizable composer with the CodeMirror focus surface', () => {
  const chat = css('../components/sessions/sessions.css')
  const height = styles(chat, '.zn-composer-dock .cm-editor .cm-scroller').height
  expect(height).toBe('var(--zn-composer-height)')
  for (const part of ['editor', 'scroller', 'content']) {
    expect(styles(chat, `.zn-composer .cm-${part}`)['min-height']).toBe(height)
  }
  expect(styles(chat, '.zn-composer-dock .cm-editor .cm-content')['min-height']).not.toBe('0')
})
