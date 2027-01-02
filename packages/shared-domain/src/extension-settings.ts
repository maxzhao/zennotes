import type {
  ExtensionSettingField,
  ExtensionSettingScope,
  ExtensionSettingsManifest,
} from '@zennotes/bridge-contract/extensions'

export const EXTENSION_PREF_KEY_RE =
  /^ext\.([a-z0-9]+(?:-[a-z0-9]+)*)\.([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*)$/

export function extensionSettingPrefKey(extensionName: string, key: string): string {
  return `ext.${extensionName}.${key}`
}

export function extensionSettingPrefix(extensionName: string): string {
  return `ext.${extensionName}.`
}

export function isValidExtensionSettingKey(fullKey: string): boolean {
  return EXTENSION_PREF_KEY_RE.test(fullKey)
}

export function localizedSettingText(
  fallback: string,
  i18n?: Record<string, string>,
  locale?: string,
): string {
  if (!i18n || !locale) return fallback
  const exact = i18n[locale]
  if (typeof exact === 'string' && exact.trim()) return exact
  const lang = locale.split('-')[0]
  if (lang) {
    const matched = Object.entries(i18n).find(
      ([k, v]) => k.toLowerCase().startsWith(lang.toLowerCase()) && typeof v === 'string' && v.trim(),
    )
    if (matched) return matched[1]
  }
  return fallback
}

function decimalsOf(step: number): number {
  const s = String(step)
  const exp = s.toLowerCase().indexOf('e-')
  if (exp >= 0) return Number(s.slice(exp + 2)) || 0
  const dot = s.indexOf('.')
  return dot >= 0 ? s.length - dot - 1 : 0
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function resolveExtensionSetting<T = unknown>(
  field: ExtensionSettingField,
  rawValue: unknown,
): T {
  switch (field.type) {
    case 'boolean':
      return (typeof rawValue === 'boolean' ? rawValue : field.default) as T

    case 'select': {
      if (typeof rawValue !== 'string') return field.default as T
      const allowed = new Set(field.options.map((opt) => opt.value))
      return (allowed.has(rawValue) ? rawValue : field.default) as T
    }

    case 'number':
    case 'range': {
      if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
        return field.default as T
      }
      let next = rawValue
      const min = typeof field.min === 'number' && Number.isFinite(field.min) ? field.min : undefined
      const max = typeof field.max === 'number' && Number.isFinite(field.max) ? field.max : undefined
      const step = typeof field.step === 'number' && Number.isFinite(field.step) && field.step > 0
        ? field.step
        : undefined
      if (min !== undefined && next < min) next = min
      if (max !== undefined && next > max) next = max
      if (step !== undefined) {
        const origin = min ?? 0
        const aligned = origin + Math.round((next - origin) / step) * step
        const decimals = decimalsOf(step)
        next = decimals > 0 ? Number(aligned.toFixed(decimals)) : Math.round(aligned)
        if (min !== undefined && next < min) next = min
        if (max !== undefined && next > max) next = max
      }
      if (field.integer) next = Math.round(next)
      return next as T
    }

    case 'string':
    case 'text': {
      if (typeof rawValue !== 'string') return field.default as T
      if (
        typeof field.max_length === 'number' &&
        Number.isFinite(field.max_length) &&
        field.max_length >= 0 &&
        rawValue.length > field.max_length
      ) {
        return rawValue.slice(0, Math.floor(field.max_length)) as T
      }
      return rawValue as T
    }

    case 'json': {
      if (Array.isArray(field.default)) {
        return (Array.isArray(rawValue) ? rawValue : field.default) as T
      }
      return (isPlainObject(rawValue) ? rawValue : field.default) as T
    }
  }
}

export function resolveExtensionSettingScope(
  extensionScope: 'project' | 'singleton' | undefined,
  fieldScope: ExtensionSettingScope | undefined,
  requestedScope?: 'global' | 'project',
  workspaceScope: 'global' | 'project' = 'global',
): 'global' | 'project' {
  if (extensionScope === 'singleton') return 'global'
  if (fieldScope === 'global') return 'global'
  if (fieldScope === 'project') return 'project'
  if (requestedScope === 'global' || requestedScope === 'project') return requestedScope
  return workspaceScope
}

export function collectExtensionGlobalOnlyKeys(
  extensions: readonly {
    name: string
    scope?: 'project' | 'singleton'
    settings?: ExtensionSettingsManifest
  }[],
): string[] {
  const keys: string[] = []
  for (const ext of extensions) {
    const fields = ext.settings?.fields
    if (!fields?.length) continue
    for (const field of fields) {
      if (ext.scope === 'singleton' || field.scope === 'global') {
        keys.push(extensionSettingPrefKey(ext.name, field.key))
      }
    }
  }
  return keys
}
