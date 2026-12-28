import { describe, expect, it, vi } from 'vitest'
import { SCHEDULE_TAB_PATH } from '@shared/schedule'
import { HELP_TAB_PATH } from '@shared/help'
import { isNonKnowledgeTabPath, knowledgePanelTransition } from './knowledge-panel'
import { setWorkbenchExtensionViewIds } from './extension-path'
import { sidebarNoteLabel, toProjectRelativePath, normalizeVaultSettings } from './vault-layout'

vi.mock('../store', () => ({ useStore: {} }))

describe('knowledge panel context', () => {
  it('collapses on external navigation, not on rerender; a manual override wins on return', () => {
    expect(knowledgePanelTransition('a.md', SCHEDULE_TAB_PATH, true, false, true)).toBe(false)
    expect(knowledgePanelTransition(null, SCHEDULE_TAB_PATH, true, false, true)).toBe(false)
    expect(knowledgePanelTransition(SCHEDULE_TAB_PATH, 'ext:zen/tasks', true, false, true)).toBe(false)
    expect(knowledgePanelTransition(SCHEDULE_TAB_PATH, SCHEDULE_TAB_PATH, true, false, true)).toBeNull()
    expect(knowledgePanelTransition(HELP_TAB_PATH, 'a.md', false, true, true)).toBe(true)
    expect(knowledgePanelTransition(HELP_TAB_PATH, 'a.md', false, false, true)).toBeNull()
    expect(knowledgePanelTransition(HELP_TAB_PATH, 'a.md', false, true, false)).toBeNull()
  })
  it('exempts registered workbench extension views (with or without query) from auto-collapse', () => {
    try {
      setWorkbenchExtensionViewIds(['ext:pipeline-admin/workbench'])
      expect(isNonKnowledgeTabPath('ext:pipeline-admin/workbench')).toBe(false)
      expect(isNonKnowledgeTabPath('ext:pipeline-admin/workbench?slug=main')).toBe(false)
      expect(isNonKnowledgeTabPath('ext:global:pipeline-admin/workbench?slug=main')).toBe(true)
      expect(isNonKnowledgeTabPath('ext:zen/tasks')).toBe(true)
      expect(knowledgePanelTransition('a.md', 'ext:pipeline-admin/workbench?slug=main', true, false, true)).toBeNull()
      expect(knowledgePanelTransition('ext:pipeline-admin/workbench?slug=main', 'a.md', false, true, true)).toBeNull()
    } finally {
      setWorkbenchExtensionViewIds([])
    }
  })
  it('formats paths relative to a project without requiring a prefix', () => {
    const settings = { projectPathPrefix: './.maxa//' }
    expect(toProjectRelativePath('/specs/a.md', settings)).toBe('.maxa/specs/a.md')
    expect(toProjectRelativePath('', settings)).toBe('.maxa')
    expect(toProjectRelativePath('specs\\a.md', {})).toBe('specs/a.md')
  })
  it('keeps extensions distinct from semantic titles and honors empty presets', () => {
    const note = { path: 'A/flow.mmd', title: 'flow', displayTitle: 'Process' }
    expect(sidebarNoteLabel(note, 'filename')).toBe('flow.mmd')
    expect(sidebarNoteLabel(note, 'title')).toBe('Process')
    const settings = normalizeVaultSettings(null)
    expect(settings.atlas).toBeUndefined()
    expect(normalizeVaultSettings({ ...settings, atlas: { excludedPresets: [] } }).atlas?.excludedPresets).toEqual([])
  })
})
