import { posix } from 'node:path'
import type { AssetMeta, AssetsQueryParams, AssetsQueryResult, NoteMeta } from '@shared/ipc'

/** Electron's local vault has no HTTP link index. Resolve once per query,
 * never cross IPC with the whole asset index for an individual page. */
export function queryLocalAssets(assets: AssetMeta[], notes: NoteMeta[], params: AssetsQueryParams): AssetsQueryResult {
  const countsByKind: Record<string, number> = { image: 0, audio: 0, video: 0, file: 0, pdf: 0, svg: 0 }
  const paths = new Set(assets.map(a => a.path))
  const names = new Map<string, string | null>()
  const usage = new Map<string, string[]>()
  for (const a of assets) names.set(a.name, names.has(a.name) ? null : a.path)
  for (const n of notes) {
    if (n.folder === 'trash') continue
    const used = new Set<string>()
    for (const href of n.assetEmbeds ?? []) {
      let value = href.split(/[?#]/)[0]
      try { value = decodeURIComponent(value) } catch { /* literal filename */ }
      const rel = posix.join(posix.dirname(n.path), value)
      const path = paths.has(rel) ? rel : paths.has(value) ? value : names.get(value)
      if (path) used.add(path)
    }
    for (const path of used) {
      const sources = usage.get(path)
      if (sources) sources.push(n.path)
      else usage.set(path, [n.path])
    }
  }
  const q = params.q?.toLowerCase()
  const kinds = new Set(params.kind?.split(',').filter(Boolean))
  const items: AssetMeta[] = []
  for (const a of assets) {
    if (q && !a.path.toLowerCase().includes(q)) continue
    countsByKind[a.kind]++
    const svg = /\.svgz?$/i.test(a.name)
    if (svg) countsByKind.svg++
    if (!kinds.size || kinds.has('all') || kinds.has(a.kind) || (svg && kinds.has('svg')) || (a.kind === 'file' && kinds.has('other'))) {
      const usedIn = usage.get(a.path) ?? []
      items.push({ ...a, usedCount: usedIn.length, usedIn })
    }
  }
  const cmp = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const order = params.order ?? (params.sort === 'name' || params.sort === 'type' ? 'asc' : 'desc')
  items.sort((a,b) => {
    const n = params.sort === 'used' ? a.usedCount! - b.usedCount! : params.sort === 'size' ? a.size - b.size
      : params.sort === 'type' ? cmp.compare(a.kind,b.kind) : params.sort === 'name' ? cmp.compare(a.name,b.name) : a.updatedAt - b.updatedAt
    return (order === 'asc' ? n : -n) || cmp.compare(a.path, b.path)
  })
  const start = Number(params.cursor || 0)
  const limit = params.limit ?? 80
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error('Invalid asset page')
  return { items: items.slice(start,start+limit), total: items.length, countsByKind,
    nextCursor: start + limit < items.length ? String(start + limit) : null }
}
