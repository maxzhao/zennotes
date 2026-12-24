import { describe, expect, it } from 'vitest'
import type { NoteMeta } from '@shared/ipc'
import { normalizeVaultSettings } from './vault-layout'
import { atlasIncludes, graphWithVisibleLinks, projectAtlasSettings } from './atlas-filters'

const settings = { ...normalizeVaultSettings(null), primaryNotesLocation: 'root' as const, projectPathPrefix: '.maxa/' }
const notes = ['index.md','dev/log.md','tasks/x.md','drafts/a.md','docs/a.md','b.md','c.md'].map(path =>
  ({ path, folder: 'inbox', title: path, tags: [], wikilinks: [] } as unknown as NoteMeta))

describe('project atlas exclusions', () => {
  it('applies defaults only when atlas is missing, preserving empty selections', () => {
    const included = notes.filter(atlasIncludes(settings, projectAtlasSettings(settings)))
    expect(included.map(n => n.path)).toEqual(['docs/a.md','b.md','c.md'])
    const config = projectAtlasSettings({ ...settings, atlas: { excludedPresets: [] } })
    expect(notes.filter(atlasIncludes(settings, config))).toHaveLength(notes.length)
    expect(notes.filter(atlasIncludes(settings, { excludeGlobs: ['**/?.md'] }))).toHaveLength(2)
  })
  it('does not attach hidden endpoints or keep nodes linked only to a hidden document', () => {
    const graph = graphWithVisibleLinks(notes.slice(4), [['b.md','c.md'], ['docs/a.md','tasks/x.md']], true)
    expect(graph.nodes.map(n => n.path)).toEqual(['b.md','c.md'])
    expect(graph.edges).toEqual([[0,1]])
  })
})
