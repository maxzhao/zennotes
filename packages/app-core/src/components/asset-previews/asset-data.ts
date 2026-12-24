import { useEffect, useState } from 'react'
import type { AssetMeta } from '@shared/ipc'
import { useStore } from '../../store'
import { resolveAssetVaultRelativePath } from '../../lib/local-assets'

export interface PreviewProps { path: string; url: string; asset?: AssetMeta }
export const TEXT_LIMIT = 512 * 1024
export const XLSX_LIMIT = 10 * 1024 * 1024
export const textFile = /\.(txt|log|md|mdx|jsonl?|json5|geojson|ya?ml|ini|properties|toml|xml|xsl|svg|sql|lua|go|py|[cm]?[jt]sx?|[sc]ss|less|sass|sh|zsh|bash|env|gitignore|vue|rs|java|rb|c|cpp|cc|h|hpp|cs|php|r|tex|diff|patch|conf|cfg|srt|vtt|graphql)$/i

/** Stop at the byte boundary even when a desktop host ignores Range. */
export async function readBounded(url: string, signal: AbortSignal, limit = TEXT_LIMIT) {
  const response = await fetch(url, { signal, headers: { Range: `bytes=0-${limit - 1}` } })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const range = response.headers.get('Content-Range')
  const size = Number(range?.split('/')[1] ?? response.headers.get('Content-Length'))
  let truncated = size > limit || (response.status === 206 && !Number.isFinite(size))
  const reader = response.body?.getReader()
  if (!reader) throw new Error('无法读取文件')
  const bytes = new Uint8Array(limit)
  let length = 0
  try {
    while (length < limit) {
      const { value, done } = await reader.read()
      if (done) break
      truncated ||= length + value.byteLength > limit
      const chunk = value.subarray(0, limit - length)
      bytes.set(chunk, length)
      length += chunk.byteLength
    }
    if (!size && length === limit) truncated = true
  } finally { await reader.cancel().catch(() => {}) }
  return { bytes: bytes.subarray(0, length), truncated }
}

export function decodeText(bytes: Uint8Array) {
  if (bytes.subarray(0, 8192).includes(0)) throw new Error('检测到二进制内容，无法按文本预览')
  return new TextDecoder().decode(bytes)
}

export function useAssetData<T>(url: string, load: (url: string, signal: AbortSignal) => Promise<T>) {
  const [state, set] = useState<{ data?: T; error?: string }>({})
  useEffect(() => {
    const controller = new AbortController()
    set({})
    load(url, controller.signal).then(data => {
      if (!controller.signal.aborted) set({ data })
    }, err => { if (!controller.signal.aborted) set({ error: String(err) }) })
    return () => controller.abort()
  }, [url, load])
  return state
}

export async function referencingNotes(path: string, usedIn?: readonly string[]): Promise<string[]> {
  // The asset index also resolves vault-root upload links in nested notes.
  // Generic Markdown backlinks alone do not cover that form.
  const paths = new Set(usedIn)
  if (window.zen?.getLinks) {
    try {
      const links = await window.zen.getLinks('backlinks', path)
      for (const link of links) if (link.source) paths.add(link.source)
    } catch (error) {
      if (!usedIn) throw error
    }
  } else if (!usedIn) {
    const { notes, vault } = useStore.getState()
    for (const n of notes) {
      if (n.folder !== 'trash' && n.assetEmbeds?.some(href =>
        resolveAssetVaultRelativePath(vault?.root ?? null, n.path, href) === path)) paths.add(n.path)
    }
  }
  return [...paths]
}
