import type { AtlasVaultSettings, NoteMeta, VaultSettings } from '@shared/ipc'
import { vaultRelativeFolderPath } from './vault-layout'
import { applyExtraLinkEdges, buildAtlasGraph } from './atlas'

export function projectAtlasSettings(settings: VaultSettings): AtlasVaultSettings {
  return settings.atlas ?? { excludedPresets: settings.projectPathPrefix?.replace(/\/+$/, '') === '.maxa'
    ? ['nav-meta', 'tasks', 'drafts'] : [] }
}

/** Match path segments with * and ?, and whole directories with **. No
 * user input becomes a regular expression; bounded work even for repeated **. */
function matchSegment(pattern: string, text: string): boolean {
  let i = 0, j = 0, star = -1, previous = 0
  while (j < text.length) {
    if (pattern[i] === '*') { star = i++; previous = j }
    else if (pattern[i] === '?' || pattern[i] === text[j]) { i++; j++ }
    else if (star < 0) return false
    else { i = star + 1; j = ++previous }
  }
  while (pattern[i] === '*') i++
  return i === pattern.length
}

function matchesGlob(pattern: string[], parts: string[]): boolean {
  const active = [true, ...parts.map(() => false)]
  for (const part of pattern) {
    if (part === '**') {
      for (let i = 1; i <= parts.length; i++) active[i] ||= active[i - 1]
    } else {
      for (let i = parts.length; i > 0; i--) active[i] = active[i - 1] && matchSegment(part, parts[i - 1])
      active[0] = false
    }
  }
  return active[parts.length]
}

export function atlasIncludes(settings: VaultSettings, config: AtlasVaultSettings) {
  const presets = new Set(config.excludedPresets)
  const daily = vaultRelativeFolderPath('inbox', settings.dailyNotes.directory, settings)
  const patterns = (config.excludeGlobs ?? []).filter(s => typeof s === 'string' && s.trim())
    .map(s => s.trim().replace(/^\/+/, '').split('/'))
  return (note: Pick<NoteMeta, 'path' | 'folder'>): boolean => {
    const path = note.path
    if (note.folder === 'trash' || (presets.has('nav-meta') && /(^|\/)(index|log)\.md$/i.test(path)) ||
        (presets.has('tasks') && path.startsWith('tasks/')) || (presets.has('drafts') && path.startsWith('drafts/')) ||
        (presets.has('daily-notes') && daily && path.startsWith(`${daily}/`))) return false
    if (!patterns.length) return true
    const parts = path.split('/')
    return !patterns.some(pattern => matchesGlob(pattern, parts))
  }
}

export function graphWithVisibleLinks(notes: NoteMeta[], links: Array<[string, string]>, hideIsolated: boolean) {
  const graph = buildAtlasGraph(notes)
  // applyExtraLinkEdges indexes both endpoints against the present nodes only.
  applyExtraLinkEdges(graph, links)
  if (!hideIsolated || !graph.nodes.some(n => !n.degree)) return graph
  const connected = new Set(graph.nodes.filter(n => n.degree).map(n => n.path))
  const compact = buildAtlasGraph(notes.filter(n => connected.has(n.path)).map(n => ({ ...n, wikilinks: [] })))
  applyExtraLinkEdges(compact, graph.edges.map(([a,b]) => [graph.nodes[a].path, graph.nodes[b].path]))
  return compact
}
