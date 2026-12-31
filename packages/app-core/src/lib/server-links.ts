import { useEffect, useState } from 'react'
import type { LinkReference, UriBacklinksResult } from '@zennotes/bridge-contract/maxa'
import { useStore } from '../store'
import { useToastStore } from './toast'
import { openWikilinkTarget } from './wikilink-navigation'
import { assetTabPath } from './asset-tabs'
import { offerCreateNoteFromLink } from './create-note-from-link'
import { shouldBlockNonNoteLink, tryOpenProjectCodeLink } from './navigate-maxa-link'

export function emptyUriBacklinks(uri: string): UriBacklinksResult {
  return { uri, canonical: uri, count: 0, references: [] }
}

export async function fetchBacklinksByUri(uri: string): Promise<UriBacklinksResult> {
  const getter = window.zen?.getBacklinksByUri
  if (!getter) return emptyUriBacklinks(uri)
  const result = await getter(uri)
  if (!result || !Array.isArray(result.references)) return emptyUriBacklinks(uri)
  return {
    uri: result.uri ?? uri,
    canonical: result.canonical ?? uri,
    count: typeof result.count === 'number' ? result.count : result.references.length,
    references: result.references,
  }
}

export function useServerLinks(
  kind: 'outgoing' | 'backlinks' | 'unresolved',
  path?: string
): { links: LinkReference[]; error: string; loading: boolean } {
  const notes = useStore((s) => s.notes)
  const root = useStore((s) => s.vault?.root)
  const [result, setResult] = useState({ links: [] as LinkReference[], error: '', loading: true })
  useEffect(() => {
    let cancelled = false
    const get = window.zen?.getLinks
    if (!get || (kind !== 'unresolved' && !path)) return
    setResult({ links: [], error: '', loading: true })
    void get(kind, path).then(
      (links) => {
        if (!cancelled) setResult({ links: links ?? [], error: '', loading: false })
      },
      (e) => {
        if (!cancelled) setResult({ links: [], error: String(e), loading: false })
      }
    )
    return () => {
      cancelled = true
    }
  }, [kind, path, notes, root])
  return result
}

function rawTarget(raw: string): string {
  return raw.replace(/^!?\[\[|\]\]$/g, '').split('|')[0]
}
export async function followServerLink(
  target: string,
  source: string,
  kind: 'wikilink' | 'markdown'
): Promise<void> {
  try {
    if (target.startsWith('#')) {
      await openWikilinkTarget(source, target)
      return
    }
    const refs = await window.zen?.getLinks!('outgoing', source)
    let wanted = target
    if (kind === 'markdown')
      try {
        wanted = decodeURIComponent(target)
      } catch {
        /* retain malformed text for an actionable error */
      }
    const ref = refs.find(
      (r) =>
        (kind === 'wikilink'
          ? r.kind === 'wikilink' || r.kind === 'embed'
          : r.kind === 'markdown') && rawTarget(r.raw) === rawTarget(wanted)
    )
    const handleNonNoteOrForbidden = (): boolean => {
      if (kind === 'markdown' && tryOpenProjectCodeLink(target, 'markdown')) return true
      const blocked = shouldBlockNonNoteLink(target, kind === 'wikilink')
      if (!blocked) return false
      useToastStore.getState().addToast(
        blocked.forbidden
          ? `该路径受限，不允许访问：${blocked.path}`
          : `未找到文件或当前工作区不支持打开：${blocked.path}`,
        blocked.forbidden ? 'error' : 'info',
      )
      return true
    }
    if (!ref) {
      if (handleNonNoteOrForbidden()) return
      throw new Error('Save this link before following it; it is not in the server index yet.')
    }
    if (ref.status === 'ambiguous')
      throw new Error(`Ambiguous link: ${target}. Candidates: ${ref.candidates.join(', ')}`)
    if (ref.status === 'missing') {
      if (handleNonNoteOrForbidden()) return
      await offerCreateNoteFromLink(target)
      return
    }
    if (!ref.path) throw new Error('Server returned a resolved link without a path.')
    const state = useStore.getState()
    if (state.notes.some((n) => n.path === ref.path))
      await openWikilinkTarget(ref.path, ref.anchor ? '#' + ref.anchor.replace(/^#/, '') : '')
    else await state.openNoteInTab(assetTabPath(ref.path))
  } catch (e) {
    useToastStore.getState().addToast(String(e), 'error')
  }
}
