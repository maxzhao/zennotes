// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { restoreWhenReady } from './use-tab-scroll-memory'
import {
  clearTabScrollMemory,
  tabScrollKey,
  forgetTabScroll,
  recallTabScroll,
  rememberTabScroll
} from './tab-scroll-memory'

afterEach(() => {
  clearTabScrollMemory()
  vi.unstubAllGlobals()
})

describe('async preview scroll restoration', () => {
  it('retries a clamped offset when content grows and stops after user input', () => {
    let notify: (() => void) | undefined
    vi.stubGlobal('ResizeObserver', class {
      constructor(onResize: () => void) { notify = onResize }
      observe() {}
      disconnect() { notify = undefined }
    })
    const el = document.createElement('div')
    let max = 50, top = 0
    Object.defineProperty(el, 'scrollTop', {
      get: () => top, set: (value: number) => { top = Math.min(max, value) }
    })
    const stop = restoreWhenReady(el, 500)
    expect(top).toBe(50)
    max = 700
    notify?.()
    expect(top).toBe(500)
    expect(notify).toBeUndefined()
    stop()
    const cancel = restoreWhenReady(el, 900)
    el.dispatchEvent(new Event('wheel'))
    expect(notify).toBeUndefined()
    cancel()
  })
})

describe('tab scroll memory', () => {
  it('keeps scroll isolated between panes and forgets subviews only in a closed pane', () => {
    const left = tabScrollKey('left', 'a.md')
    const right = tabScrollKey('right', 'a.md')
    rememberTabScroll(left, { editor: 20, preview: 9 })
    rememberTabScroll(right, { editor: 200, preview: 120 })
    rememberTabScroll(`${left}\0list`, { editor: 80, preview: 0 })
    expect(recallTabScroll(left)?.editor).toBe(20)
    forgetTabScroll(left)
    expect(recallTabScroll(right)?.editor).toBe(200)
    expect(recallTabScroll(`${left}\0list`)).toBeUndefined()
  })
  it('remembers and recalls a tab position by path', () => {
    rememberTabScroll('a.md', { editor: 120, preview: 340 })
    expect(recallTabScroll('a.md')).toEqual({ editor: 120, preview: 340 })
  })

  it('returns undefined for an unseen path', () => {
    expect(recallTabScroll('never.md')).toBeUndefined()
  })

  it('overwrites the position on the same path', () => {
    rememberTabScroll('a.md', { editor: 10, preview: 20 })
    rememberTabScroll('a.md', { editor: 11, preview: 22 })
    expect(recallTabScroll('a.md')).toEqual({ editor: 11, preview: 22 })
  })

  it('keeps a remembered editor selection when a later capture only updates scroll', () => {
    rememberTabScroll('a.md', {
      editor: 10,
      preview: 20,
      editorSelectionAnchor: 100,
      editorSelectionHead: 120
    })
    rememberTabScroll('a.md', { editor: 11, preview: 22 })

    expect(recallTabScroll('a.md')).toEqual({
      editor: 11,
      preview: 22,
      editorSelectionAnchor: 100,
      editorSelectionHead: 120
    })
  })

  it('forgets a single path', () => {
    rememberTabScroll('a.md', { editor: 1, preview: 2 })
    forgetTabScroll('a.md')
    expect(recallTabScroll('a.md')).toBeUndefined()
  })

  it('ignores an empty path', () => {
    rememberTabScroll('', { editor: 1, preview: 2 })
    expect(recallTabScroll('')).toBeUndefined()
  })

  it('evicts the least-recently-used entry past the cap', () => {
    // Cap is 60. Insert 61 distinct paths; the first inserted should be gone.
    for (let i = 0; i < 61; i++) {
      rememberTabScroll(`note-${i}.md`, { editor: i, preview: i })
    }
    expect(recallTabScroll('note-0.md')).toBeUndefined()
    expect(recallTabScroll('note-60.md')).toEqual({ editor: 60, preview: 60 })
  })

  it('refreshes LRU order on re-remember so an active tab is not evicted', () => {
    for (let i = 0; i < 60; i++) {
      rememberTabScroll(`note-${i}.md`, { editor: i, preview: i })
    }
    // Touch the oldest so it becomes most-recent, then push one more in.
    rememberTabScroll('note-0.md', { editor: 999, preview: 999 })
    rememberTabScroll('note-60.md', { editor: 60, preview: 60 })
    // note-1 (now oldest) is evicted; the refreshed note-0 survives.
    expect(recallTabScroll('note-1.md')).toBeUndefined()
    expect(recallTabScroll('note-0.md')).toEqual({ editor: 999, preview: 999 })
  })
})
