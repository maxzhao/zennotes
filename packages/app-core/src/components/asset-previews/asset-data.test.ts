import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseCsv } from '@shared/database-csv'
import { decodeText, readBounded, referencingNotes, TEXT_LIMIT } from './asset-data'
import { appendPage, emptyPage } from '../assets/use-asset-pages'
vi.mock('../../store', () => ({ useStore: {} }))
afterEach(() => vi.unstubAllGlobals())

describe('asset preview boundaries', () => {
  it('combines unique backlink sources with indexed uploads, including on a failed backlink lookup', async () => {
    const getLinks = vi.fn().mockResolvedValueOnce([{ source: 'A.md' }, { source: 'B.md' }, { source: 'B.md' }])
      .mockRejectedValueOnce(new Error('offline'))
    vi.stubGlobal('window', { zen: { getLinks } })
    expect(await referencingNotes('a.docx', ['A.md'])).toEqual(['A.md', 'B.md'])
    expect(await referencingNotes('a.docx', ['A.md'])).toEqual(['A.md'])
  })
  it('requests a byte range and honors Content-Range', async () => {
    const fetch = vi.fn(async () => new Response('demo', { status: 206, headers: { 'Content-Range': 'bytes 0-3/1000000' } }))
    vi.stubGlobal('fetch', fetch)
    const result = await readBounded('file.log', new AbortController().signal)
    expect(fetch).toHaveBeenCalledWith('file.log', expect.objectContaining({ headers: { Range: 'bytes=0-524287' } }))
    expect(result.truncated).toBe(true)
    expect(decodeText(result.bytes)).toBe('demo')
  })
  it('limits hosts ignoring Range and rejects a binary disguised as text', async () => {
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array(TEXT_LIMIT + 32)))
    const result = await readBounded('file.log', new AbortController().signal)
    expect(result.bytes).toHaveLength(TEXT_LIMIT)
    expect(result.truncated).toBe(true)
    expect(() => decodeText(result.bytes)).toThrow(/二进制/)
  })
  it('preserves quoted tabs, embedded commas and newlines in TSV', () => {
    expect(parseCsv('a,b\t"c\td\ne"', '\t')).toEqual([['a,b','c\td\ne']])
  })
  it('deduplicates overlapping pages without losing the next cursor', () => {
    const item = { path: 'a.png', name: 'a.png', kind: 'image' as const, siblingOrder: 0, size: 1, updatedAt: 0 }
    const first = { ...emptyPage, items: [item] }
    const result = appendPage(first, { ...first, nextCursor: 'next', items: [item, { ...item, path: 'b.png' }] })
    expect(result.items.map(item => item.path)).toEqual(['a.png', 'b.png'])
    expect(result.nextCursor).toBe('next')
  })
})
