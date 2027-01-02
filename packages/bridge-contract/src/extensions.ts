export type ExtensionCreateGroup =
  | 'collaboration'
  | 'knowledge'
  | 'automation'
  | 'project'
  | 'domain'

export type ExtensionCreateWhen = 'always' | 'writable' | 'git_repo'

export type ExtensionCreateAction =
  | {
      kind: 'open_view'
      view: string
      query?: Record<string, string>
    }
  | {
      kind: 'chat_draft'
      prompt: string
      require_primary_checkout?: boolean
      view?: string
      query?: Record<string, string>
    }

export interface ExtensionCreateItem {
  id: string
  title: string
  title_i18n?: Record<string, string>
  description?: string
  description_i18n?: Record<string, string>
  group?: ExtensionCreateGroup
  icon?: string
  workspaces: ('global' | 'project')[]
  order?: number
  when?: ExtensionCreateWhen
  action: ExtensionCreateAction
}

export type ExtensionSettingScope = 'both' | 'global' | 'project'

export interface ExtensionSettingGroup {
  id: string
  title: string
  title_i18n?: Record<string, string>
  description?: string
  description_i18n?: Record<string, string>
}

interface ExtensionSettingFieldBase {
  key: string
  group?: string
  title: string
  title_i18n?: Record<string, string>
  description?: string
  description_i18n?: Record<string, string>
  scope?: ExtensionSettingScope
  hidden?: boolean
}

export type ExtensionSettingField =
  | (ExtensionSettingFieldBase & {
      type: 'boolean'
      default: boolean
    })
  | (ExtensionSettingFieldBase & {
      type: 'select'
      default: string
      control?: 'select' | 'segmented'
      options: { value: string; label: string; label_i18n?: Record<string, string> }[]
    })
  | (ExtensionSettingFieldBase & {
      type: 'number' | 'range'
      default: number
      min?: number
      max?: number
      step?: number
      unit?: string
      integer?: boolean
    })
  | (ExtensionSettingFieldBase & {
      type: 'string' | 'text'
      default: string
      max_length?: number
      placeholder?: string
      placeholder_i18n?: Record<string, string>
    })
  | (ExtensionSettingFieldBase & {
      type: 'json'
      default: Record<string, unknown> | unknown[]
    })

export interface ExtensionSettingsManifest {
  custom?: boolean
  groups?: ExtensionSettingGroup[]
  fields?: ExtensionSettingField[]
}
