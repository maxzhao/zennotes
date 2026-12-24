import zh from './zh-CN'
import en from './en-US'
export type TranslationKey = keyof typeof zh | keyof typeof en
export const dictionaries: Record<'zh-CN' | 'en-US', Record<TranslationKey, string>> = {
  'zh-CN': zh,
  'en-US': en,
}
