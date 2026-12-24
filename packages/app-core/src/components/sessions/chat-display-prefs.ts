import { t as tr } from '@shared/i18n'
import { usePreferences, editPreferences, serverPreferencesEnabled } from '../../lib/server-preferences'
import type { CSSProperties } from 'react'
import { create } from 'zustand'

export type ChatWidthPreset = 'standard' | 'wide' | 'full'
export type ChatMessageStyle = 'ade' | 'minimal' | 'bubble'
export type ChatUserAccentStyle = 'bar' | 'tint' | 'outline'
export type ChatDensity = 'compact' | 'comfortable' | 'spacious'
export type ChatCodeMaxHeight = 'none' | 'sm' | 'md' | 'lg'
export type ChatActionsVisibility = 'hover' | 'always'

export interface ChatDisplayPrefs {
  widthPreset: ChatWidthPreset
  messageStyle: ChatMessageStyle
  userAccentStyle: ChatUserAccentStyle
  density: ChatDensity
  fontSize: number
  lineHeight: number
  codeFontSize: number
  codeWrap: boolean
  codeMaxHeight: ChatCodeMaxHeight
  showRoleHeaders: boolean
  showTurnNumbers: boolean
  showTurnDividers: boolean
  renderMermaid: boolean
  actionsVisibility: ChatActionsVisibility
  autoExpandTools: boolean
  autoCollapseComposer: boolean
}

export const CHAT_WIDTH_PRESETS: Record<
  ChatWidthPreset,
  { label: string; css: string; next: ChatWidthPreset }
> = {
  standard: { get label() { return tr('sessions.standard') }, css: '54rem', next: 'wide' },
  wide: { get label() { return tr('sessions.wide') }, css: '76rem', next: 'full' },
  full: { get label() { return tr('sessions.full') }, css: '100%', next: 'standard' },
}

export const CHAT_CODE_MAX_HEIGHT_CSS: Record<ChatCodeMaxHeight, string> = {
  none: 'none',
  sm: '240px',
  md: '400px',
  lg: '600px',
}

export const DEFAULT_CHAT_DISPLAY_PREFS: ChatDisplayPrefs = {
  widthPreset: 'standard',
  messageStyle: 'ade',
  userAccentStyle: 'bar',
  density: 'comfortable',
  fontSize: 15,
  lineHeight: 1.65,
  codeFontSize: 13,
  codeWrap: false,
  codeMaxHeight: 'none',
  showRoleHeaders: true,
  showTurnNumbers: true,
  showTurnDividers: true,
  renderMermaid: true,
  actionsVisibility: 'hover',
  autoExpandTools: false,
  autoCollapseComposer: false,
}

const STORAGE_KEY = 'zen:chat:display-prefs'
const LEGACY_WIDTH_KEY = 'zen:chat:width-preset'

function clamp(n: unknown, min: number, max: number, fallback: number, decimals = 0): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback
  const bounded = Math.min(max, Math.max(min, n))
  if (decimals <= 0) return Math.round(bounded)
  const factor = 10 ** decimals
  return Math.round(bounded * factor) / factor
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback
}

export function normalizeChatDisplayPrefs(raw: unknown): ChatDisplayPrefs {
  const p = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    widthPreset: oneOf(p.widthPreset, ['standard', 'wide', 'full'] as const, DEFAULT_CHAT_DISPLAY_PREFS.widthPreset),
    messageStyle: oneOf(p.messageStyle, ['ade', 'minimal', 'bubble'] as const, DEFAULT_CHAT_DISPLAY_PREFS.messageStyle),
    userAccentStyle: oneOf(p.userAccentStyle, ['bar', 'tint', 'outline'] as const, DEFAULT_CHAT_DISPLAY_PREFS.userAccentStyle),
    density: oneOf(p.density, ['compact', 'comfortable', 'spacious'] as const, DEFAULT_CHAT_DISPLAY_PREFS.density),
    fontSize: clamp(p.fontSize, 13, 20, DEFAULT_CHAT_DISPLAY_PREFS.fontSize, 0),
    lineHeight: clamp(p.lineHeight, 1.35, 1.95, DEFAULT_CHAT_DISPLAY_PREFS.lineHeight, 2),
    codeFontSize: clamp(p.codeFontSize, 11, 16, DEFAULT_CHAT_DISPLAY_PREFS.codeFontSize, 0),
    codeWrap: typeof p.codeWrap === 'boolean' ? p.codeWrap : DEFAULT_CHAT_DISPLAY_PREFS.codeWrap,
    codeMaxHeight: oneOf(p.codeMaxHeight, ['none', 'sm', 'md', 'lg'] as const, DEFAULT_CHAT_DISPLAY_PREFS.codeMaxHeight),
    showRoleHeaders: typeof p.showRoleHeaders === 'boolean' ? p.showRoleHeaders : DEFAULT_CHAT_DISPLAY_PREFS.showRoleHeaders,
    showTurnNumbers: typeof p.showTurnNumbers === 'boolean' ? p.showTurnNumbers : DEFAULT_CHAT_DISPLAY_PREFS.showTurnNumbers,
    showTurnDividers: typeof p.showTurnDividers === 'boolean' ? p.showTurnDividers : DEFAULT_CHAT_DISPLAY_PREFS.showTurnDividers,
    renderMermaid: typeof p.renderMermaid === 'boolean' ? p.renderMermaid : DEFAULT_CHAT_DISPLAY_PREFS.renderMermaid,
    actionsVisibility: oneOf(p.actionsVisibility, ['hover', 'always'] as const, DEFAULT_CHAT_DISPLAY_PREFS.actionsVisibility),
    autoExpandTools: typeof p.autoExpandTools === 'boolean' ? p.autoExpandTools : DEFAULT_CHAT_DISPLAY_PREFS.autoExpandTools,
    autoCollapseComposer: p.autoCollapseComposer === true,
  }
}

function loadPrefs(): ChatDisplayPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return normalizeChatDisplayPrefs(JSON.parse(raw))
    const legacyWidth = localStorage.getItem(LEGACY_WIDTH_KEY)
    if (legacyWidth) return normalizeChatDisplayPrefs({ widthPreset: legacyWidth })
  } catch {
    /* local preferences are optional */
  }
  return { ...DEFAULT_CHAT_DISPLAY_PREFS }
}

function persistPrefs(prefs: ChatDisplayPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
    localStorage.setItem(LEGACY_WIDTH_KEY, prefs.widthPreset)
  } catch {
    /* storage unavailable */
  }
}

interface ChatDisplayStore extends ChatDisplayPrefs {
  setPref: <K extends keyof ChatDisplayPrefs>(key: K, value: ChatDisplayPrefs[K]) => void
  cycleWidthPreset: () => void
  reset: () => void
}

function extractPrefs(state: ChatDisplayStore): ChatDisplayPrefs {
  return {
    widthPreset: state.widthPreset,
    messageStyle: state.messageStyle,
    userAccentStyle: state.userAccentStyle,
    density: state.density,
    fontSize: state.fontSize,
    lineHeight: state.lineHeight,
    codeFontSize: state.codeFontSize,
    codeWrap: state.codeWrap,
    codeMaxHeight: state.codeMaxHeight,
    showRoleHeaders: state.showRoleHeaders,
    showTurnNumbers: state.showTurnNumbers,
    showTurnDividers: state.showTurnDividers,
    renderMermaid: state.renderMermaid,
    actionsVisibility: state.actionsVisibility,
    autoExpandTools: state.autoExpandTools,
    autoCollapseComposer: state.autoCollapseComposer,
  }
}

export const useChatDisplayPrefs = create<ChatDisplayStore>((set) => ({
  ...loadPrefs(),
  setPref(key, value) {
    if (serverPreferencesEnabled()) return editPreferences({[key]:value})
    set((state) => {
      const next = normalizeChatDisplayPrefs({ ...extractPrefs(state), [key]: value })
      persistPrefs(next)
      return next
    })
  },
  cycleWidthPreset() {
    if (serverPreferencesEnabled()) return editPreferences({widthPreset:CHAT_WIDTH_PRESETS[useChatDisplayPrefs.getState().widthPreset].next})
    set((state) => {
      const nextPreset = CHAT_WIDTH_PRESETS[state.widthPreset].next
      const next = normalizeChatDisplayPrefs({ ...extractPrefs(state), widthPreset: nextPreset })
      persistPrefs(next)
      return next
    })
  },
  reset() {
    const next = { ...DEFAULT_CHAT_DISPLAY_PREFS }
    if (serverPreferencesEnabled()) return editPreferences(next)
    persistPrefs(next)
    set(next)
  },
}))

if (typeof window !== 'undefined') {
  window.addEventListener('zn:workspace-logout', () => {
    const prefs = useChatDisplayPrefs.getState()
    if (!serverPreferencesEnabled() && prefs.autoCollapseComposer) prefs.setPref('autoCollapseComposer', false)
  })
  window.addEventListener('storage', (event) => {
    if (serverPreferencesEnabled()) return
    if (event.key === STORAGE_KEY || event.key === LEGACY_WIDTH_KEY) {
      useChatDisplayPrefs.setState(loadPrefs())
    }
  })
}

export function chatDisplayRootProps(prefs: ChatDisplayPrefs): {
  style: CSSProperties
  'data-width': ChatWidthPreset
  'data-message-style': ChatMessageStyle
  'data-user-accent': ChatUserAccentStyle
  'data-density': ChatDensity
  'data-code-wrap': string
  'data-turn-dividers': string
  'data-actions-visibility': ChatActionsVisibility
} {
  return {
    style: {
      '--chat-max-width': CHAT_WIDTH_PRESETS[prefs.widthPreset].css,
      '--chat-font-size': `${prefs.fontSize}px`,
      '--chat-line-height': String(prefs.lineHeight),
      '--chat-code-font-size': `${prefs.codeFontSize}px`,
      '--chat-code-max-height': CHAT_CODE_MAX_HEIGHT_CSS[prefs.codeMaxHeight],
    } as CSSProperties,
    'data-width': prefs.widthPreset,
    'data-message-style': prefs.messageStyle,
    'data-user-accent': prefs.userAccentStyle,
    'data-density': prefs.density,
    'data-code-wrap': String(prefs.codeWrap),
    'data-turn-dividers': String(prefs.showTurnDividers),
    'data-actions-visibility': prefs.actionsVisibility,
  }
}

usePreferences.subscribe(({effective}) => useChatDisplayPrefs.setState(normalizeChatDisplayPrefs(effective)))
