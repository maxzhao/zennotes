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
