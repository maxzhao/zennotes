import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { workspaceUi, updateUi } from '../../lib/workspace-ui-state'
import { useState } from 'react'
import { create } from 'zustand'
import type { SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import { useSupervisor, enc } from '../supervisor/feed'

interface Preference {
  enabled: boolean
  intensity: number
}
const usePreferences = create<Record<string, Preference>>(() => ({}))
function clamp(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 45
}
function useBackground(project: SupervisorProject) {
  const { base } = useSupervisor()
  const key = `zen:background:${base}:${project.project_id}`
  const saved = usePreferences((s) => s[key])
  const [initial] = useState(() => {
    try {
      const item = JSON.parse(localStorage.getItem(key) || '{}')
      return { enabled: item.enabled !== false, intensity: clamp(item.intensity) }
    } catch {
      return { enabled: true, intensity: 45 }
    }
  })
  const remote = workspaceUi.store(s => s[key]) as Preference | undefined
  const pref = saved ?? (remote ? {enabled:remote.enabled !== false, intensity:clamp(remote.intensity)} : initial)
  function change(patch: Partial<Preference>) {
    const value = { ...pref, ...patch }
    usePreferences.setState({ [key]: value })
    updateUi({ [key]: value })
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      /* keep session preference */
    }
  }
  const path = project.background_path
  const route = `/projects/${enc(project.project_id)}/brand/background`
  const relative = path?.startsWith('/v1/') ? path.slice(3) : path
  const src = relative && relative.split('?')[0] === route ? base + relative : null
  return { pref, change, src }
}
export function BackgroundSettings({ project }: { project: SupervisorProject }) {
  useLiveLocale()

  const { pref, change, src } = useBackground(project)
  return (
    <section className="sv-card sv-stack" aria-label={tr('sessions.projectBackground')}>
      <h2>{tr('sessions.projectBackground')}</h2>
      <label>
        <input
          type="checkbox"
          disabled={!src}
          checked={!!src && pref.enabled}
          onChange={(e) => change({ enabled: e.target.checked })}
        />
        {tr('sessions.showProjectBackground')}
      </label>
      <label>
        {tr('sessions.opacity')} {pref.intensity}%
        <input
          aria-label={tr('sessions.backgroundOpacity')}
          type="range"
          min={0}
          max={100}
          disabled={!src || !pref.enabled}
          value={pref.intensity}
          onChange={(e) => change({ intensity: clamp(Number(e.target.value)) })}
        />
      </label>
      {!src && <small>{tr('sessions.noBackgroundConfiguredUsingThemeColor')}</small>}
    </section>
  )
}
export function ProjectBackground({ project }: { project: SupervisorProject }) {
  const { pref, src } = useBackground(project)
  const [loaded, setLoaded] = useState<string>()
  if (!pref.enabled || !src) return null
  return (
    <div aria-hidden="true" className="zn-project-background">
      <img
        key={src}
        alt=""
        src={src}
        decoding="async"
        onLoad={() => setLoaded(src)}
        onError={() => setLoaded(undefined)}
        style={{ opacity: loaded === src ? pref.intensity / 100 : 0 }}
      />
    </div>
  )
}
