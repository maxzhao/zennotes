// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssetMeta, NoteMeta } from '@shared/ipc'
import { useStore } from '../store'
import { AssetsView } from './AssetsView'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const focusEditorNormalMode = vi.hoisted(() => vi.fn())
vi.mock('../lib/editor-focus', () => ({ focusEditorNormalMode }))

function note(title: string, assetEmbeds: string[]): NoteMeta {
  return {
    path: `inbox/${title}.md`,
    title,
    folder: 'inbox',
    siblingOrder: 0,
    createdAt: 0,
    updatedAt: 0,
    size: 0,
    tags: [],
    wikilinks: [],
    hasAttachments: false,
    assetEmbeds,
    excerpt: ''
  }
}

function asset(name: string): AssetMeta {
  return { path: `assets/${name}`, name, kind: 'image', siblingOrder: 0, size: 1, updatedAt: 0 }
}

describe('AssetsView: a note opened through the asset it uses takes the keyboard (#863)', () => {
  let host: HTMLDivElement
  let root: Root
  let originalState: ReturnType<typeof useStore.getState>
  let openNoteInTab: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    originalState = useStore.getState()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    focusEditorNormalMode.mockClear()
    openNoteInTab = vi.fn(async () => {})
    useStore.setState({
      vault: { ...(originalState.vault ?? {}), root: '/vault', name: 'Vault' } as NonNullable<typeof originalState.vault>,
      assetFiles: [asset('solo.png'), asset('shared.png')],
      notes: [note('Alpha', ['solo.png', 'shared.png']), note('Beta', ['shared.png'])],
      openNoteInTab
    })
    vi.stubGlobal('zen', {
      queryAssets: vi.fn(async () => ({ items: [{ ...asset('solo.png'), usedCount: 1 }, { ...asset('shared.png'), usedCount: 2 },
        { ...asset('report.docx'), kind: 'file', usedCount: 1, usedIn: ['specs/alpha-design.md'] }],
        total: 3, nextCursor: null, countsByKind: { image: 2, file: 1 } })),
      resolveVaultAssetUrl: () => '/assets/solo.png'
    })
    // jsdom has HTMLDialogElement but not its modal lifecycle.
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) { this.open = true },
      close(this: HTMLDialogElement) { this.open = false }
    })
    await act(async () => root.render(createElement(AssetsView)))
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalState, true)
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
    vi.unstubAllGlobals()
  })

  const usedButton = (assetPath: string): HTMLButtonElement => {
    const row = host.querySelector(`[title="${assetPath}"]`)
    const button = row && [...row.querySelectorAll('button')].find((b) => !b.disabled)
    expect(button).toBeTruthy()
    return button as HTMLButtonElement
  }

  it('from the Used count, when one note uses the asset', async () => {
    await act(async () => usedButton('assets/solo.png').click())
    expect(openNoteInTab).toHaveBeenCalledWith('inbox/Alpha.md')
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })

  it('from the menu of notes, when several use it', async () => {
    await act(async () => usedButton('assets/shared.png').click())
    const item = [...document.querySelectorAll<HTMLElement>('[data-ctx-menu] button, [data-ctx-menu] [role="menuitem"]')].find(
      (el) => el.textContent?.includes('Beta')
    )
    expect(item).toBeTruthy()
    await act(async () => item!.click())
    expect(openNoteInTab).toHaveBeenCalledWith('inbox/Beta.md')
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })

  it('uses the same indexed source for a nested upload in list and card even without generic backlinks', async () => {
    window.zen.getLinks = vi.fn(async () => [])
    await act(async () => usedButton('assets/report.docx').click())
    expect(openNoteInTab).toHaveBeenCalledWith('specs/alpha-design.md')
    await act(async () => host.querySelector<HTMLElement>('[title="assets/report.docx"]')!.click())
    expect(host.querySelector('dialog')?.textContent).toContain('引用笔记 · 1')
    expect(host.querySelector('dialog')?.textContent).toContain('specs/alpha-design.md')
  })

  it('but opening the asset itself leaves the keyboard alone', async () => {
    const row = host.querySelector<HTMLElement>('[title="assets/solo.png"]')
    await act(async () => row!.click())
    expect(openNoteInTab).not.toHaveBeenCalled()
    const dialog = host.querySelector('dialog')!
    expect(dialog.open).toBe(true)
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(document.activeElement).toBe(document.body)
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true })) })
    expect(dialog.textContent).toContain('shared.png')
    await act(async () => [...dialog.querySelectorAll('button')].find(b => b.textContent === '在标签页打开')!.click())
    expect(openNoteInTab).toHaveBeenCalledWith(expect.stringContaining('shared.png'))
    expect(focusEditorNormalMode).not.toHaveBeenCalled()
  })
})
