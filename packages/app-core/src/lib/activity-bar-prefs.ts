import { t as tr } from '@shared/i18n'
import { usePreferences, editPreferences, serverPreferencesEnabled } from './server-preferences'
import { create } from 'zustand'

export type ActivityBarStyle = 'icon-text' | 'icon-only' | 'compact'
export type ActivityBarSize = 'small' | 'medium' | 'large'
export type ActivityBarPosition = 'left' | 'right' | 'bottom'

export const ACTIVITY_BAR_WIDTHS: Record<ActivityBarSize, Record<ActivityBarStyle, number>> = {
  small: { 'icon-text': 60, compact: 52, 'icon-only': 44 },
  medium: { 'icon-text': 72, compact: 60, 'icon-only': 52 },
  large: { 'icon-text': 88, compact: 74, 'icon-only': 64 },
}

export const ACTIVITY_BAR_DOCK_HEIGHTS: Record<ActivityBarSize, Record<ActivityBarStyle, number>> = {
  small: { 'icon-text': 48, compact: 42, 'icon-only': 38 },
  medium: { 'icon-text': 56, compact: 48, 'icon-only': 44 },
  large: { 'icon-text': 64, compact: 54, 'icon-only': 50 },
}

export function activityBarThickness(
  size: ActivityBarSize,
  style: ActivityBarStyle,
  position: ActivityBarPosition,
): number {
  return position === 'bottom'
    ? ACTIVITY_BAR_DOCK_HEIGHTS[size][style]
    : ACTIVITY_BAR_WIDTHS[size][style]
}

export const ACTIVITY_BAR_POSITION_OPTIONS: Array<{
  value: ActivityBarPosition
  label: string
}> = [
  { value: 'left', get label() { return tr('settings.positionLeft') } },
  { value: 'right', get label() { return tr('settings.positionRight') } },
  { value: 'bottom', get label() { return tr('settings.positionBottom') } },
]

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
const POSITION_STORAGE_KEY = 'zen:activity-bar:position'
const HIDDEN_STORAGE_KEY = 'zen:activity-bar:hidden'

export function parseStyle(raw: unknown): ActivityBarStyle {
  return raw === 'icon-only' || raw === 'compact' || raw === 'icon-text' ? raw : 'icon-text'
}

export function parseSize(raw: unknown): ActivityBarSize {
  return raw === 'small' || raw === 'large' || raw === 'medium' ? raw : 'medium'
}

export function parsePosition(raw: unknown): ActivityBarPosition {
  return raw === 'right' || raw === 'bottom' || raw === 'left' ? raw : 'left'
}

export function parseHidden(raw: unknown): boolean {
  return raw === true || raw === 'true'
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

function readStoredPosition(): ActivityBarPosition {
  try {
    return parsePosition(window.localStorage.getItem(POSITION_STORAGE_KEY))
  } catch {
    return 'left'
  }
}

function readStoredHidden(): boolean {
  try {
    return parseHidden(window.localStorage.getItem(HIDDEN_STORAGE_KEY))
  } catch {
    return false
  }
}

interface ActivityBarPrefsState {
  style: ActivityBarStyle
  size: ActivityBarSize
  position: ActivityBarPosition
  hidden: boolean
  setStyle: (style: ActivityBarStyle) => void
  setSize: (size: ActivityBarSize) => void
  setPosition: (position: ActivityBarPosition) => void
  setHidden: (hidden: boolean) => void
  toggleHidden: () => void
}

export const useActivityBarPrefs = create<ActivityBarPrefsState>((set, get) => ({
  style: typeof window !== 'undefined' ? readStoredStyle() : 'icon-text',
  size: typeof window !== 'undefined' ? readStoredSize() : 'medium',
  position: typeof window !== 'undefined' ? readStoredPosition() : 'left',
  hidden: typeof window !== 'undefined' ? readStoredHidden() : false,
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
  setPosition: (next) => {
    const position = parsePosition(next)
    try {
      window.localStorage.setItem(POSITION_STORAGE_KEY, position)
    } catch {
      /* ignore quota / private mode */
    }
    if (serverPreferencesEnabled()) editPreferences({ activityBarPosition: position })
    set({ position })
  },
  setHidden: (next) => {
    const hidden = parseHidden(next)
    try {
      window.localStorage.setItem(HIDDEN_STORAGE_KEY, String(hidden))
    } catch {
      /* ignore quota / private mode */
    }
    if (serverPreferencesEnabled()) editPreferences({ activityBarHidden: hidden })
    set({ hidden })
  },
  toggleHidden: () => {
    get().setHidden(!get().hidden)
  },
}))

export interface ActivityBarBadgeSnapshot {
  pendingCount: number
  unreadCount: number
  otherPending: boolean
  otherUnread: boolean
  runningSessions: number
  gitTotalCount: number
  gitHasConflicts: boolean
  gitTooltip?: string
  updateBadge?: string
}

export const useActivityBarBadges = create<ActivityBarBadgeSnapshot>(() => ({
  pendingCount: 0,
  unreadCount: 0,
  otherPending: false,
  otherUnread: false,
  runningSessions: 0,
  gitTotalCount: 0,
  gitHasConflicts: false,
}))

export const useActivityBarPeek = create<{
  peeking: boolean
  setPeeking: (peeking: boolean) => void
}>((set) => ({
  peeking: false,
  setPeeking: (peeking) => set({ peeking }),
}))

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (serverPreferencesEnabled()) return
    if (event.key === STORAGE_KEY) {
      useActivityBarPrefs.setState({ style: parseStyle(event.newValue) })
    } else if (event.key === SIZE_STORAGE_KEY) {
      useActivityBarPrefs.setState({ size: parseSize(event.newValue) })
    } else if (event.key === POSITION_STORAGE_KEY) {
      useActivityBarPrefs.setState({ position: parsePosition(event.newValue) })
    } else if (event.key === HIDDEN_STORAGE_KEY) {
      useActivityBarPrefs.setState({ hidden: parseHidden(event.newValue) })
    }
  })
}

usePreferences.subscribe(({ effective }, { effective: prev }) => {
  const patch: Partial<Pick<ActivityBarPrefsState, 'style' | 'size' | 'position' | 'hidden'>> = {}
  if (effective.activityBarStyle !== prev.activityBarStyle) {
    patch.style = parseStyle(effective.activityBarStyle)
  }
  if (effective.activityBarSize !== prev.activityBarSize) {
    patch.size = parseSize(effective.activityBarSize)
  }
  if (effective.activityBarPosition !== prev.activityBarPosition) {
    patch.position = parsePosition(effective.activityBarPosition)
  }
  if (effective.activityBarHidden !== prev.activityBarHidden) {
    patch.hidden = parseHidden(effective.activityBarHidden)
  }
  if (Object.keys(patch).length > 0) useActivityBarPrefs.setState(patch)
})
