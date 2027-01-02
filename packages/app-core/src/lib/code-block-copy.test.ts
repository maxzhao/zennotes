// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CODE_BLOCK_FOLDS_STORAGE_PREFIX,
  CODE_EXPAND_BUTTON_SELECTOR,
  copyCodeBlockToClipboard,
  enhanceCodeBlockCopy,
  getCodeBlockTextForCopyButton,
  getCodeBlockViewerData,
  splitHighlightedHtmlLines,
  toggleCodeBlockFold
} from './code-block-copy'

type TestWindow = Omit<Window, 'zen'> & { zen?: Window['zen'] }

const getOptionalWindow = (): TestWindow => window as unknown as TestWindow

afterEach(() => {
  vi.useRealTimers()
  window.localStorage.clear()
  delete getOptionalWindow().zen
})

describe('code block controls enhancement', () => {
  it('wraps rendered code blocks with one accessible toolbar', () => {
    const root = document.createElement('article')
    root.innerHTML = '<pre><code>const answer = 42;\n</code></pre>'

    enhanceCodeBlockCopy(root)
    enhanceCodeBlockCopy(root)

    const buttons = root.querySelectorAll<HTMLButtonElement>('.zen-code-copy-button')
    const foldButtons = root.querySelectorAll<HTMLButtonElement>('.zen-code-fold-button')
    const code = root.querySelector<HTMLElement>('.zen-code-block pre > code')

    expect(buttons).toHaveLength(1)
    expect(foldButtons).toHaveLength(1)
    expect(buttons[0]?.type).toBe('button')
    expect(buttons[0]?.getAttribute('aria-label')).toBe('Copy code block')
    expect(foldButtons[0]?.getAttribute('aria-expanded')).toBe('true')
    expect(code?.textContent).toBe('const answer = 42;\n')
    expect(getCodeBlockTextForCopyButton(buttons[0]!)).toBe('const answer = 42;\n')
  })

  it('copies the code text through the Zen clipboard bridge', () => {
    vi.useFakeTimers()
    const writeText = vi.fn()
    getOptionalWindow().zen = {
      clipboardWriteText: writeText
    } as Partial<Window['zen']> as Window['zen']

    const root = document.createElement('article')
    root.innerHTML = '<pre><code>console.log("hi")\n</code></pre>'
    enhanceCodeBlockCopy(root)
    const button = root.querySelector<HTMLButtonElement>('.zen-code-copy-button')!

    expect(copyCodeBlockToClipboard(button)).toBe(true)
    expect(writeText).toHaveBeenCalledWith('console.log("hi")\n')
    expect(button.textContent).toBe('Copied')
    expect(button.dataset.copyState).toBe('copied')

    vi.runOnlyPendingTimers()
    expect(button.textContent).toBe('Copy')
    expect(button.dataset.copyState).toBeUndefined()
  })

  it('persists folded code blocks by note path and block index', () => {
    const html = [
      '<pre><code class="language-ts">const answer = 42;\n</code></pre>',
      '<pre><code>console.log("open")\n</code></pre>'
    ].join('')
    const root = document.createElement('article')
    root.innerHTML = html

    enhanceCodeBlockCopy(root, { notePath: 'inbox/Code Copy.md' })

    const blocks = root.querySelectorAll<HTMLElement>('.zen-code-block')
    const firstFoldButton = blocks[0]?.querySelector<HTMLButtonElement>('.zen-code-fold-button')
    expect(firstFoldButton).toBeTruthy()
    expect(toggleCodeBlockFold(firstFoldButton!)).toBe(true)
    expect(blocks[0]?.getAttribute('data-code-folded')).toBe('true')
    expect(firstFoldButton?.textContent).toBe('Expand')
    expect(firstFoldButton?.getAttribute('aria-expanded')).toBe('false')

    const rerendered = document.createElement('article')
    rerendered.innerHTML = html

    enhanceCodeBlockCopy(rerendered, { notePath: 'inbox/Code Copy.md' })

    const nextBlocks = rerendered.querySelectorAll<HTMLElement>('.zen-code-block')
    expect(nextBlocks[0]?.getAttribute('data-code-folded')).toBe('true')
    expect(nextBlocks[1]?.getAttribute('data-code-folded')).toBe('false')
    expect(
      nextBlocks[0]?.querySelector<HTMLButtonElement>('.zen-code-fold-button')?.textContent
    ).toBe('Expand')
    expect(nextBlocks[0]?.querySelector<HTMLElement>('.zen-code-block-summary')?.textContent).toBe(
      'TS code block folded (1 line)'
    )

    const expandedButton = nextBlocks[0]?.querySelector<HTMLButtonElement>('.zen-code-fold-button')
    expect(toggleCodeBlockFold(expandedButton!)).toBe(true)

    const reopened = document.createElement('article')
    reopened.innerHTML = html
    enhanceCodeBlockCopy(reopened, { notePath: 'inbox/Code Copy.md' })
    expect(reopened.querySelector<HTMLElement>('.zen-code-block')?.getAttribute('data-code-folded')).toBe(
      'false'
    )
  })

  it('adds language label, optional expand button, custom i18n labels, and viewer data', () => {
    const root = document.createElement('article')
    root.innerHTML = '<pre><code class="hljs language-python"><span class="hljs-keyword">print</span>(1)\n<span class="hljs-keyword">print</span>(2)\n</code></pre>'

    const labels = {
      copy: '复制代码',
      copyAria: '复制代码',
      copied: '已复制',
      copiedAria: '已复制',
      copyFailed: '复制失败',
      copyFailedAria: '复制失败',
      fold: '折叠',
      foldAria: '折叠代码块',
      expand: '展开',
      expandAria: '展开代码块',
      expandModal: '展开宽窗',
      expandModalAria: '展开宽窗',
      foldedSummary: (lang: string, count: number) => `${lang.toUpperCase()} 已折叠（${count} 行）`,
    }

    enhanceCodeBlockCopy(root, { expandable: true, labels })
    enhanceCodeBlockCopy(root, { expandable: true, labels })

    expect(root.querySelector('.zen-code-lang-label')?.textContent).toBe('python')
    const expandButtons = root.querySelectorAll<HTMLButtonElement>(CODE_EXPAND_BUTTON_SELECTOR)
    expect(expandButtons).toHaveLength(1)
    expect(expandButtons[0]?.textContent).toBe('展开宽窗')

    const data = getCodeBlockViewerData(expandButtons[0]!)
    expect(data).toEqual({
      html: '<span class="hljs-keyword">print</span>(1)\n<span class="hljs-keyword">print</span>(2)\n',
      text: 'print(1)\nprint(2)\n',
      language: 'python',
      className: 'hljs language-python',
      lineCount: 2,
    })

    const foldButton = root.querySelector<HTMLButtonElement>('.zen-code-fold-button')!
    expect(foldButton.textContent).toBe('折叠')
    expect(toggleCodeBlockFold(foldButton)).toBe(true)
    expect(foldButton.textContent).toBe('展开')
    expect(root.querySelector('.zen-code-block-summary')?.textContent).toBe('PYTHON 已折叠（2 行）')

    // Disabling expandable removes the button cleanly on re-enhance.
    enhanceCodeBlockCopy(root, { expandable: false, labels })
    expect(root.querySelectorAll(CODE_EXPAND_BUTTON_SELECTOR)).toHaveLength(0)
  })

  it('disables copy and expand buttons on empty code blocks', () => {
    const root = document.createElement('article')
    root.innerHTML = '<pre><code></code></pre>'

    enhanceCodeBlockCopy(root, { expandable: true })
    const copyButton = root.querySelector<HTMLButtonElement>('.zen-code-copy-button')!
    const expandButton = root.querySelector<HTMLButtonElement>(CODE_EXPAND_BUTTON_SELECTOR)!
    expect(copyButton.disabled).toBe(true)
    expect(expandButton.disabled).toBe(true)
    expect(copyCodeBlockToClipboard(copyButton)).toBe(false)
  })

  it('splits pre-highlighted HTML lines while keeping multiline spans balanced', () => {
    expect(splitHighlightedHtmlLines('')).toEqual([])
    expect(splitHighlightedHtmlLines('const x = 1\n')).toEqual(['const x = 1'])
    expect(
      splitHighlightedHtmlLines('<span class="hljs-comment">/* a\nb */\r\n</span>\nconst x = 1\n')
    ).toEqual([
      '<span class="hljs-comment">/* a</span>',
      '<span class="hljs-comment">b */</span>',
      '',
      'const x = 1',
    ])
    expect(splitHighlightedHtmlLines('a\r\n\r\nb')).toEqual(['a', '', 'b'])
  })

  it('clears persisted code block folds on zn:workspace-logout', () => {
    window.localStorage.setItem(`${CODE_BLOCK_FOLDS_STORAGE_PREFIX}:a.md`, '{"0":true}')
    window.localStorage.setItem(`${CODE_BLOCK_FOLDS_STORAGE_PREFIX}:b.md`, '{"1":true}')
    window.localStorage.setItem('zen:unrelated-key', 'keep')

    window.dispatchEvent(new Event('zn:workspace-logout'))

    expect(window.localStorage.getItem(`${CODE_BLOCK_FOLDS_STORAGE_PREFIX}:a.md`)).toBeNull()
    expect(window.localStorage.getItem(`${CODE_BLOCK_FOLDS_STORAGE_PREFIX}:b.md`)).toBeNull()
    expect(window.localStorage.getItem('zen:unrelated-key')).toBe('keep')
  })
})
