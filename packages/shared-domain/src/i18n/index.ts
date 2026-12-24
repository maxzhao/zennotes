import { dictionaries, type TranslationKey } from './messages'
export type { TranslationKey }
export type Locale = 'zh-CN' | 'en-US'
export type LocalePreference = Locale | 'system'
export function localePreference(value: unknown): LocalePreference {
  return value === 'system' || value === 'en-US' ? value : 'zh-CN'
}
// Keep the domain package usable in non-DOM hosts (CLI, workers and SSR).
const host = globalThis as {
  document?: { documentElement?: { lang: string } }
  navigator?: { language?: string }
  addEventListener?: (name: string, callback: () => void) => void
}
let preference: LocalePreference = 'zh-CN'
let active: Locale = 'zh-CN'
const listeners = new Set<(next: Locale) => void>()
export const getLocale = () => active
export function onLocaleChange(callback: (next: Locale) => void) {
  listeners.add(callback)
  return () => {
    listeners.delete(callback)
  }
}
export function setLocale(next: LocalePreference) {
  preference = next
  const locale =
    next === 'system' ? (/^zh/i.test(host.navigator?.language ?? 'zh-CN') ? 'zh-CN' : 'en-US') : next
  if (host.document?.documentElement) host.document.documentElement.lang = locale
  if (locale === active) return
  active = locale
  listeners.forEach((listener) => listener(active))
}
host.addEventListener?.('languagechange', () => setLocale(preference))
export function t(key: TranslationKey, params?: Record<string, unknown>, locale: Locale = active): string {
  const message = dictionaries[locale][key]
  return params
    ? message.replace(/\{(\w+)\}/g, (match, name) =>
        Object.hasOwn(params, name) ? String(params[name]) : match,
      )
    : message
}
export function localizedTitle(
  item: { title?: string; title_i18n?: Record<string, string> },
  locale = active,
) {
  return item.title_i18n?.[locale] || item.title || ''
}
