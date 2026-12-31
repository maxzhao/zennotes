// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteContent, NoteMeta } from '@shared/ipc'
import { useStore } from '../store'
import { ConnectionsPanel } from './ConnectionsPanel'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const focusEditorNormalMode = vi.hoisted(() => vi.fn())
vi.mock('../lib/editor-focus', () => ({ focusEditorNormalMode }))
const promptApp = vi.hoisted(() => vi.fn())
vi.mock('../lib/prompt-requests', () => ({ promptApp }))
const followLinkTarget = vi.hoisted(() => vi.fn(() => true))
vi.mock('../lib/follow-link', () => ({ followLinkTarget }))
const offerCreateNoteFromLink = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../lib/create-note-from-link', () => ({ offerCreateNoteFromLink }))

function meta(title: string): NoteMeta {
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
    assetEmbeds: [],
    excerpt: ''
  }
}

const bodies: Record<string, string> = {
  'inbox/Alpha.md': '# Alpha\n\nSee [[Beta]], and [[Gamma]] which does not exist yet.\n',
  'inbox/Beta.md': '# Beta\n\nBack to [[Alpha]].\n'
}

describe('ConnectionsPanel: following a connection hands the keyboard to the editor (#863)', () => {
  let host: HTMLDivElement
  let root: Root
  let originalState: ReturnType<typeof useStore.getState>
  let selectNote: ReturnType<typeof vi.fn>
  let createAndOpen: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    originalState = useStore.getState()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    focusEditorNormalMode.mockClear()
    promptApp.mockReset()
    selectNote = vi.fn(async () => {})
    createAndOpen = vi.fn(async () => {})
    ;(window as unknown as { zen: unknown }).zen = {
      readNote: vi.fn(async (path: string) => ({
        ...meta(path.replace(/^inbox\/|\.md$/g, '')),
        body: bodies[path] ?? ''
      }))
    }
    useStore.setState({ notes: [meta('Alpha'), meta('Beta')], assetFiles: [], selectNote, createAndOpen })
    const note: NoteContent = { ...meta('Alpha'), body: bodies['inbox/Alpha.md'] }
    await act(async () => root.render(createElement(ConnectionsPanel, { note })))
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalState, true)
  })

  const rowsFor = (path: string): HTMLButtonElement[] => [
    ...host.querySelectorAll<HTMLButtonElement>(`[data-connections-type="note"][data-connections-path="${path}"]`)
  ]

  it('from a link out of the note', async () => {
    await act(async () => rowsFor('inbox/Beta.md')[0]!.click())
    expect(selectNote).toHaveBeenCalledWith('inbox/Beta.md')
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })

  it('from a backlink', async () => {
    // Beta shows twice: linked from Alpha, and linking back to it.
    const rows = rowsFor('inbox/Beta.md')
    expect(rows).toHaveLength(2)
    await act(async () => rows[1]!.click())
    expect(selectNote).toHaveBeenCalledWith('inbox/Beta.md')
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })

  it('only once the note has opened', async () => {
    let opened: () => void = () => {}
    selectNote.mockImplementation(() => new Promise<void>((resolve) => (opened = resolve)))
    await act(async () => rowsFor('inbox/Beta.md')[0]!.click())
    expect(focusEditorNormalMode).not.toHaveBeenCalled()
    await act(async () => opened())
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })

  it('after creating the note a missing link names', async () => {
    promptApp.mockResolvedValue('inbox/Gamma.md')
    const missing = host.querySelector<HTMLButtonElement>('[data-connections-type="missing"]')
    expect(missing).not.toBeNull()
    await act(async () => missing!.click())
    expect(createAndOpen).toHaveBeenCalledWith('inbox', '', { title: 'Gamma' })
    expect(focusEditorNormalMode).toHaveBeenCalledTimes(1)
  })
})

describe('ConnectionsPanel and ServerUnresolvedLinksView: maxa:// protection and fallback', () => {
  let host: HTMLDivElement
  let root: Root
  let originalState: ReturnType<typeof useStore.getState>

  beforeEach(() => {
    originalState = useStore.getState()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    followLinkTarget.mockClear()
    offerCreateNoteFromLink.mockClear()
    promptApp.mockReset()
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStore.setState(originalState, true)
  })

  it('routes server maxa-note/maxa-pipeline/raw maxa:// items via followLinkTarget without suggestCreateNotePath', async () => {
    const pipelineNote = { ...meta('combat-v2'), path: 'pipelines/combat-v2.md' }
    const specNote = { ...meta('Spec'), path: 'inbox/Spec.md' }
    const getLinks = vi.fn(async (kind: string) => {
      if (kind !== 'outgoing') return []
      return [
        {
          source: 'inbox/Alpha.md',
          line: 1,
          nodeId: null,
          kind: 'maxa-pipeline',
          raw: 'maxa://pipeline/combat-v2?phase=p2',
          anchor: '',
          status: 'resolved',
          path: 'pipelines/combat-v2.md',
          candidates: [],
        },
        {
          source: 'inbox/Alpha.md',
          line: 2,
          nodeId: null,
          kind: 'maxa-note',
          raw: 'maxa://note/inbox/Spec.md#Details',
          anchor: '#Details',
          status: 'resolved',
          path: 'inbox/Spec.md',
          candidates: [],
        },
        {
          source: 'inbox/Alpha.md',
          line: 3,
          nodeId: null,
          kind: 'maxa-pipeline',
          raw: 'maxa://pipeline/missing-pipe?phase=p1',
          anchor: '',
          status: 'missing',
          path: null,
          candidates: [],
        },
      ]
    })
    ;(window as unknown as { zen: unknown }).zen = {
      getLinks,
      readNote: vi.fn(async (path: string) => ({ ...meta(path), body: '' })),
    }
    const selectNote = vi.fn(async () => {})
    useStore.setState({
      notes: [meta('Alpha'), pipelineNote, specNote],
      assetFiles: [],
      selectNote,
      createAndOpen: vi.fn(async () => {}),
    })
    const note: NoteContent = { ...meta('Alpha'), body: '' }
    await act(async () => root.render(createElement(ConnectionsPanel, { note })))
    await act(async () => {
      await Promise.resolve()
    })

    const resolvedPipeline = host.querySelector<HTMLElement>(
      '[data-connections-type="note"][data-connections-path="pipelines/combat-v2.md"]',
    )
    expect(resolvedPipeline).not.toBeNull()
    await act(async () => resolvedPipeline!.click())
    expect(followLinkTarget).toHaveBeenCalledWith('maxa://pipeline/combat-v2?phase=p2')
    expect(selectNote).not.toHaveBeenCalled()

    const resolvedNote = host.querySelector<HTMLElement>(
      '[data-connections-type="note"][data-connections-path="inbox/Spec.md"]',
    )
    expect(resolvedNote).not.toBeNull()
    await act(async () => resolvedNote!.click())
    expect(followLinkTarget).toHaveBeenCalledWith('maxa://note/inbox/Spec.md#Details')

    const missingMaxa = host.querySelector<HTMLElement>('[data-connections-type="maxa"]')
    expect(missingMaxa).not.toBeNull()
    expect(missingMaxa!.getAttribute('data-connections-target')).toBe('maxa://pipeline/missing-pipe?phase=p1')
    expect(missingMaxa!.getAttribute('data-connections-suggested-path')).toBe('')
    await act(async () => missingMaxa!.click())
    expect(followLinkTarget).toHaveBeenCalledWith('maxa://pipeline/missing-pipe?phase=p1')
    expect(promptApp).not.toHaveBeenCalled()
  })

  it('recognizes same-Vault maxa://note/ and maxa://pipeline/ in desktop local fallback', async () => {
    const pipelineNote = { ...meta('combat-v2'), path: 'pipelines/combat-v2.md' }
    const alphaBody =
      'See [spec](maxa://note/inbox/Beta.md#Plan) and [pipe](maxa://pipeline/combat-v2?phase=p2).\n'
    const betaBody = 'Back via [ref](maxa://note/inbox/Alpha.md).\n'
    ;(window as unknown as { zen: unknown }).zen = {
      readNote: vi.fn(async (path: string) => ({
        ...meta(path),
        body: path === 'inbox/Alpha.md' ? alphaBody : path === 'inbox/Beta.md' ? betaBody : '',
      })),
    }
    const selectNote = vi.fn(async () => {})
    useStore.setState({
      notes: [meta('Alpha'), meta('Beta'), pipelineNote],
      assetFiles: [],
      selectNote,
      createAndOpen: vi.fn(async () => {}),
    })
    const note: NoteContent = { ...meta('Alpha'), body: alphaBody }
    await act(async () => root.render(createElement(ConnectionsPanel, { note })))
    await act(async () => {
      await Promise.resolve()
    })

    const betaRows = host.querySelectorAll<HTMLElement>(
      '[data-connections-type="note"][data-connections-path="inbox/Beta.md"]',
    )
    expect(betaRows).toHaveLength(2) // outgoing + backlink
    await act(async () => betaRows[0]!.click())
    expect(followLinkTarget).toHaveBeenCalledWith('maxa://note/inbox/Beta.md#Plan')
    expect(selectNote).not.toHaveBeenCalled()

    const pipeRow = host.querySelector<HTMLElement>(
      '[data-connections-type="note"][data-connections-path="pipelines/combat-v2.md"]',
    )
    expect(pipeRow).not.toBeNull()
    await act(async () => pipeRow!.click())
    expect(followLinkTarget).toHaveBeenCalledWith('maxa://pipeline/combat-v2?phase=p2')
  })

  it('routes ServerUnresolvedLinksView clicks on maxa-note/maxa-pipeline/raw maxa:// to followLinkTarget and never offers to create notes', async () => {
    const { ServerUnresolvedLinksView } = await import('./ServerLinksView')
    const getLinks = vi.fn(async () => [
      {
        source: 'inbox/Alpha.md',
        line: 1,
        nodeId: null,
        kind: 'maxa-note',
        raw: 'maxa://note/inbox/Missing.md',
        anchor: '',
        status: 'missing',
        path: null,
        candidates: [],
      },
      {
        source: 'inbox/Alpha.md',
        line: 2,
        nodeId: null,
        kind: 'maxa-pipeline',
        raw: 'maxa://pipeline/missing-pipe?phase=p3',
        anchor: '',
        status: 'missing',
        path: null,
        candidates: [],
      },
      {
        source: 'inbox/Alpha.md',
        line: 3,
        nodeId: null,
        kind: 'markdown',
        raw: 'maxa://task/T-042',
        anchor: '',
        status: 'missing',
        path: null,
        candidates: [],
      },
    ])
    ;(window as unknown as { zen: unknown }).zen = {
      getLinks,
      readNote: vi.fn(async () => ({ ...meta('Alpha'), body: '' })),
    }
    useStore.setState({ notes: [meta('Alpha')], assetFiles: [] })
    await act(async () => root.render(createElement(ServerUnresolvedLinksView)))
    await act(async () => {
      await Promise.resolve()
    })

    const targetButtons = [...host.querySelectorAll<HTMLButtonElement>('button[data-connections-path]')]
    expect(targetButtons).toHaveLength(3)
    for (const btn of targetButtons) {
      await act(async () => btn.click())
    }
    expect(followLinkTarget.mock.calls).toEqual([
      ['maxa://note/inbox/Missing.md'],
      ['maxa://pipeline/missing-pipe?phase=p3'],
      ['maxa://task/T-042'],
    ])
    expect(offerCreateNoteFromLink).not.toHaveBeenCalled()
  })
})
