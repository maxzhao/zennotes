// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  selectedPath: 'inbox/Current.md' as string | null,
  notes: [
    {
      path: 'inbox/Current.md',
      title: 'Current',
      folder: 'inbox' as const
    }
  ],
  setFocusedPanel: vi.fn(),
  editorViewRef: null,
  selectNote: vi.fn(() => Promise.resolve()),
  assetFiles: [{ path: 'assets/diagram.png' }],
  openNoteInTab: vi.fn(() => Promise.resolve())
}))

const openWikilinkTarget = vi.hoisted(() => vi.fn(() => new Promise<void>(() => undefined)))
const offerCreateNoteFromLink = vi.hoisted(() => vi.fn())
const createNoteFromLinkNow = vi.hoisted(() => vi.fn())
const navigateMaxaLink = vi.hoisted(() => vi.fn(() => ({ ok: true })))
const tryOpenProjectCodeLink = vi.hoisted(() => vi.fn(() => false))
const shouldBlockNonNoteLink = vi.hoisted(() =>
  vi.fn((raw: string, onlyForbidden = false) => {
    const bare = raw.split('#')[0]?.split('?')[0]?.replace(/^\.\//, '') ?? ''
    if (!bare || /^[a-z]+:/i.test(bare) || bare.startsWith('#') || bare.startsWith('/')) return null
    const parts = bare.split('/')
    const forbidden = parts.some((p) => p === '..') || parts[0] === '.git' || parts[0] === '.maxa'
    if (forbidden) return { path: bare, forbidden: true }
    if (onlyForbidden) return null
    const base = parts.at(-1) ?? ''
    const dot = base.lastIndexOf('.')
    if (dot <= 0) return null
    const ext = base.slice(dot + 1).toLowerCase()
    if (ext === 'md' || ext === 'markdown') return null
    return { path: bare, forbidden: false }
  }),
)

vi.mock('../store', () => ({
  useStore: { getState: () => state }
}))

vi.mock('./wikilink-navigation', () => ({
  openDatabaseFromWikilink: () => false,
  openWikilinkHeading: vi.fn(),
  openWikilinkTarget
}))

vi.mock('./create-note-from-link', () => ({ offerCreateNoteFromLink, createNoteFromLinkNow }))

vi.mock('./navigate-maxa-link', () => ({
  navigateMaxaLink,
  tryOpenProjectCodeLink,
  shouldBlockNonNoteLink,
}))

const { followLinkTarget } = await import('./follow-link')
const { followServerLink } = await import('./server-links')
const { useToastStore } = await import('./toast')

describe('followLinkTarget: same-note anchors (#601)', () => {
  it('opens [[^block]] in the selected note instead of offering to create a note', () => {
    expect(followLinkTarget('^standalone')).toBe(true)

    expect(openWikilinkTarget).toHaveBeenCalledWith('inbox/Current.md', '^standalone')
    expect(offerCreateNoteFromLink).not.toHaveBeenCalled()
  })
})

describe('followLinkTarget: wikilinks at vault files (#757)', () => {
  it('opens the file in an asset tab instead of offering to create a note named after it', () => {
    offerCreateNoteFromLink.mockClear()
    state.openNoteInTab.mockClear()

    expect(followLinkTarget('assets/diagram.png')).toBe(true)

    expect(state.openNoteInTab).toHaveBeenCalledWith('zen://asset/assets%2Fdiagram.png')
    expect(offerCreateNoteFromLink).not.toHaveBeenCalled()
  })

  it('still offers to create a note for a target no file answers', () => {
    offerCreateNoteFromLink.mockClear()
    state.openNoteInTab.mockClear()

    expect(followLinkTarget('Nowhere')).toBe(true)

    expect(state.openNoteInTab).not.toHaveBeenCalled()
    expect(offerCreateNoteFromLink).toHaveBeenCalledWith('Nowhere')
  })
})

// #768: with the modifier held (or `gD`), a dead link creates its note at the
// suggested path at once; the confirmation is what the modifier answers.
describe('followLinkTarget: creating without asking (#768)', () => {
  it('creates the note straight away when asked not to confirm', () => {
    offerCreateNoteFromLink.mockClear()
    createNoteFromLinkNow.mockClear()

    expect(followLinkTarget('Brand new idea', { createWithoutAsking: true })).toBe(true)

    expect(createNoteFromLinkNow).toHaveBeenCalledWith('Brand new idea')
    expect(offerCreateNoteFromLink).not.toHaveBeenCalled()
  })

  it('still asks by default', () => {
    offerCreateNoteFromLink.mockClear()
    createNoteFromLinkNow.mockClear()

    expect(followLinkTarget('Brand new idea')).toBe(true)

    expect(offerCreateNoteFromLink).toHaveBeenCalledWith('Brand new idea')
    expect(createNoteFromLinkNow).not.toHaveBeenCalled()
  })

  it('never creates over an existing note, modifier or not', () => {
    createNoteFromLinkNow.mockClear()
    state.selectNote.mockClear()

    expect(followLinkTarget('Current', { createWithoutAsking: true })).toBe(true)

    expect(state.selectNote).toHaveBeenCalledWith('inbox/Current.md')
    expect(createNoteFromLinkNow).not.toHaveBeenCalled()
  })
})

// A wikilink names a note. Followed as an href, `[[2024.01.15]]` passed the
// bare-domain guess and opened https://2024.01.15 in the browser.
describe('followLinkTarget: wikilink names that look like domains', () => {
  const open = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('open', open)
    state.notes.push({ path: 'inbox/2024.01.15.md', title: '2024.01.15', folder: 'inbox' })
  })
  afterEach(() => {
    state.notes.splice(1)
    vi.unstubAllGlobals()
  })

  it('opens the note [[2024.01.15]] names, not https://2024.01.15', () => {
    expect(followLinkTarget('2024.01.15', { kind: 'wikilink' })).toBe(true)

    expect(open).not.toHaveBeenCalled()
    expect(state.selectNote).toHaveBeenCalledWith('inbox/2024.01.15.md')
  })

  it('creates a dated note that does not exist yet instead of opening the browser', () => {
    expect(followLinkTarget('2025.12.31', { kind: 'wikilink', createWithoutAsking: true })).toBe(true)

    expect(open).not.toHaveBeenCalled()
    expect(createNoteFromLinkNow).toHaveBeenCalledWith('2025.12.31')
  })

  it('still opens a wikilink written with a scheme, and a bare-domain href (#201)', () => {
    followLinkTarget('https://example.net', { kind: 'wikilink' })
    followLinkTarget('example.com')

    expect(open.mock.calls).toEqual([
      ['https://example.net', '_blank'],
      ['https://example.com', '_blank']
    ])
  })
})

describe('application links (#764)', () => {
  const openExternalUrl = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
    useToastStore.setState({ toasts: [] })
    Object.defineProperty(window, 'zen', { configurable: true, value: { openExternalUrl } })
  })

  it.each([false, true])('never offers or creates a note for a disabled scheme (modifier: %s)', async (createWithoutAsking) => {
    openExternalUrl.mockResolvedValue({ ok: false, error: 'scheme-disabled' })
    followLinkTarget('zotero://open-pdf/library/items/W78FUE98', { createWithoutAsking })
    await vi.waitFor(() => expect(useToastStore.getState().toasts[0]?.action?.label).toBe('Open settings'))
    expect(offerCreateNoteFromLink).not.toHaveBeenCalled()
    expect(createNoteFromLinkNow).not.toHaveBeenCalled()
  })

  it('hands enabled application links to the host intact', async () => {
    openExternalUrl.mockResolvedValue({ ok: true })
    const url = 'zotero://open-pdf/library/items/W78FUE98?page=3#annotation=ABC'
    expect(followLinkTarget(url)).toBe(true)
    await vi.waitFor(() => expect(openExternalUrl).toHaveBeenCalledWith(url))
    expect(offerCreateNoteFromLink).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it('blocks executable schemes before calling the host', () => {
    followLinkTarget('javascript:alert(1)', { createWithoutAsking: true })
    expect(openExternalUrl).not.toHaveBeenCalled()
    expect(createNoteFromLinkNow).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts[0]?.type).toBe('error')
  })

  it('explains failed app launches', async () => {
    openExternalUrl.mockResolvedValue({ ok: false, error: 'open-failed' })
    followLinkTarget('zotero://open-pdf/item')
    await vi.waitFor(() => expect(useToastStore.getState().toasts[0]?.message).toContain('Check that its application is installed'))
    expect(offerCreateNoteFromLink).not.toHaveBeenCalled()
  })
})

describe('maxa:// links, internal hash routes, and project code links', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useToastStore.setState({ toasts: [] })
  })

  it('routes valid maxa:// and #hash links to navigateMaxaLink without prompting to create a note', () => {
    expect(followLinkTarget('maxa://pipeline/combat-v2?phase=p2')).toBe(true)
    expect(navigateMaxaLink).toHaveBeenCalledWith(
      {
        workspace: { kind: 'current' },
        payload: { kind: 'ext', global: false, name: 'pipeline-admin', view: 'workbench', search: '?slug=combat-v2&phase=p2' },
      },
      { source: 'markdown' },
    )
    expect(followLinkTarget('#approvals?tab=unread')).toBe(true)
    expect(navigateMaxaLink).toHaveBeenCalledWith(
      {
        workspace: { kind: 'current' },
        payload: { kind: 'approvals', tab: 'unread' },
      },
      { source: 'markdown' },
    )
    expect(offerCreateNoteFromLink).not.toHaveBeenCalled()
    expect(createNoteFromLinkNow).not.toHaveBeenCalled()
  })

  it('blocks invalid maxa:// links with a toast and never offers to create a note', () => {
    expect(followLinkTarget('maxa://file/../secret.ts', { createWithoutAsking: true })).toBe(true)
    expect(navigateMaxaLink).not.toHaveBeenCalled()
    expect(offerCreateNoteFromLink).not.toHaveBeenCalled()
    expect(createNoteFromLinkNow).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts[0]?.type).toBe('error')
  })

  it('opens scheme-less project code paths and never prompts to create a .md note for non-.md files', () => {
    tryOpenProjectCodeLink.mockReturnValueOnce(true)
    expect(followLinkTarget('lua/maxa/init.lua#L10-L20')).toBe(true)
    expect(tryOpenProjectCodeLink).toHaveBeenCalledWith('lua/maxa/init.lua#L10-L20', 'markdown')
    expect(offerCreateNoteFromLink).not.toHaveBeenCalled()

    tryOpenProjectCodeLink.mockReturnValueOnce(false)
    expect(followLinkTarget('src/missing.ts')).toBe(true)
    expect(offerCreateNoteFromLink).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts[0]?.type).toBe('info')
  })

  it.each([
    ['.git/config', 'markdown'],
    ['.maxa/tmp/a.json', 'markdown'],
    ['../secret.ts', 'markdown'],
    ['../escape.md', 'wikilink'],
  ] as const)('blocks forbidden relative path %s (%s) without offering or creating a note', (href, kind) => {
    useToastStore.setState({ toasts: [] })
    expect(followLinkTarget(href, { kind, createWithoutAsking: true })).toBe(true)
    expect(offerCreateNoteFromLink).not.toHaveBeenCalled()
    expect(createNoteFromLinkNow).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts[0]?.type).toBe('error')
  })

  it('handles unsaved draft code and forbidden links before throwing not-indexed error in followServerLink', async () => {
    const getLinks = vi.fn(async () => [])
    Object.defineProperty(window, 'zen', { configurable: true, value: { getLinks } })

    useToastStore.setState({ toasts: [] })
    tryOpenProjectCodeLink.mockReturnValueOnce(true)
    await followServerLink('lua/maxa/init.lua#L10-L20', 'inbox/Current.md', 'markdown')
    expect(tryOpenProjectCodeLink).toHaveBeenCalledWith('lua/maxa/init.lua#L10-L20', 'markdown')
    expect(useToastStore.getState().toasts).toEqual([])

    for (const bad of ['.git/config', '../outside.md']) {
      useToastStore.setState({ toasts: [] })
      await followServerLink(bad, 'inbox/Current.md', 'markdown')
      expect(useToastStore.getState().toasts[0]?.type).toBe('error')
      expect(useToastStore.getState().toasts[0]?.message).toContain('受限')
    }
  })
})
