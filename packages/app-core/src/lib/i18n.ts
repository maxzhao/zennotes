import { useSyncExternalStore } from 'react'
import { getLocale, onLocaleChange, t } from '@shared/i18n'
export { t }
export function useI18n() {
  const locale = useSyncExternalStore(onLocaleChange, getLocale, getLocale)
  return { locale, t }
}
