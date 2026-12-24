import { t as tr } from '@shared/i18n'
import { usePreferences, editPreferences, serverPreferencesEnabled } from './server-preferences'
import { create } from 'zustand'

export type ActivityBarStyle = 'icon-text' | 'icon-only' | 'compact'
export type ActivityBarSize = 'small' | 'medium' | 'large'

export const ACTIVITY_BAR_STYLE_OPTIONS: Array<{
  value: ActivityBarStyle
  label: string
  description: string
}> = [
  { value: 'icon-text', get label() { return tr('settings.iconsAndLabels') }, get description() { return tr('settings.72pxRailWithLabels') } },
  { value: 'compact', get label() { return tr('settings.compact2') }, get description() { return tr('settings.60pxRailWithSmallerIconsAndLabels') } },
  { value: 'icon-only', get label() { return tr('settings.iconsOnly') }, get description() { return tr('settings.52pxRailWithTitlesOnHover') } },
]

export const ACTIVITY_BAR_SIZE_OPTIONS: Array<{
  value: ActivityBarSize
  label: string
  description: string
}> = [
  { value: 'small', get label() { return tr('settings.sizeSmall') }, get description() { return tr('settings.activityBarSizeSmallDesc') } },
  { value: 'medium', get label() { return tr('settings.sizeMedium') }, get description() { return tr('settings.activityBarSizeMediumDesc') } },
  { value: 'large', get label() { return tr('settings.sizeLarge') }, get description() { return tr('settings.activityBarSizeLargeDesc') } },
]

const STORAGE_KEY = 'zen:activity-bar:style'
const SIZE_STORAGE_KEY = 'zen:activity-bar:size'

export function parseStyle(raw: unknown): ActivityBarStyle {
  return raw === 'icon-only' || raw === 'compact' || raw === 'icon-text' ? raw : 'icon-text'
}

export function parseSize(raw: unknown): ActivityBarSize {
  return raw === 'small' || raw === 'large' || raw === 'medium' ? raw : 'medium'
}

function readStoredStyle(): ActivityBarStyle {
  try {
    return parseStyle(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return 'icon-text'
  }
}

function readStoredSize(): ActivityBarSize {
  try {
    return parseSize(window.localStorage.getItem(SIZE_STORAGE_KEY))
  } catch {
    return 'medium'
  }
}

interface ActivityBarPrefsState {
  style: ActivityBarStyle
  size: ActivityBarSize
  setStyle: (style: ActivityBarStyle) => void
  setSize: (size: ActivityBarSize) => void
}

export const useActivityBarPrefs = create<ActivityBarPrefsState>((set) => ({
  style: typeof window !== 'undefined' ? readStoredStyle() : 'icon-text',
  size: typeof window !== 'undefined' ? readStoredSize() : 'medium',
  setStyle: (next) => {
    const style = parseStyle(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, style)
    } catch {
      /* ignore quota / private mode */
    }
    if (serverPreferencesEnabled()) editPreferences({ activityBarStyle: style })
    set({ style })
  },
  setSize: (next) => {
    const size = parseSize(next)
    try {
      window.localStorage.setItem(SIZE_STORAGE_KEY, size)
    } catch {
      /* ignore quota / private mode */
    }
    if (serverPreferencesEnabled()) editPreferences({ activityBarSize: size })
    set({ size })
  },
}))

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (serverPreferencesEnabled()) return
    if (event.key === STORAGE_KEY) {
      useActivityBarPrefs.setState({ style: parseStyle(event.newValue) })
    } else if (event.key === SIZE_STORAGE_KEY) {
      useActivityBarPrefs.setState({ size: parseSize(event.newValue) })
    }
  })
}

usePreferences.subscribe(({ effective }) =>
  useActivityBarPrefs.setState({
    style: parseStyle(effective.activityBarStyle),
    size: parseSize(effective.activityBarSize),
  }),
)
