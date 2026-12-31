import { getLocale, localizedTitle, t as tr, type Locale } from '@shared/i18n'
import type {
  ExtensionCreateAction,
  ExtensionCreateGroup,
  ExtensionCreateItem,
  ExtensionCreateWhen,
} from '@zennotes/bridge-contract/extensions'
import type { Checkout, SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import { noteFolderSubpath } from '../../lib/vault-layout'
import { createCanvas } from '../../lib/canvas-actions'
import { promptApp } from '../../lib/prompt-requests'
import { useToastStore } from '../../lib/toast'
import { webWorkspace } from '../../lib/web-workspace'
import {
  currentMaxaWorkspaceScope,
  navigateMaxaLink,
} from '../../lib/navigate-maxa-link'
import {
  dispatchToChatFromWorkspace,
  useGitSummaryStore,
  type GitSummary,
} from '../../lib/project-git'
import { useStore } from '../../store'
import { extensionIconURL, type Extension } from '../ExtensionHost'
import { panel } from '../sessions/workbench'
import type { GlyphName } from '../supervisor/Glyph'

export const CREATE_GROUP_ORDER: readonly ExtensionCreateGroup[] = [
  'collaboration',
  'knowledge',
  'project',
  'automation',
  'domain',
]

export function createGroupLabel(group: ExtensionCreateGroup, locale: Locale = getLocale()): string {
  const isEn = locale === 'en-US'
  switch (group) {
    case 'collaboration':
      return isEn ? 'Sessions & Collaboration' : '会话与协作'
    case 'knowledge':
      return isEn ? 'Knowledge & Notes' : '知识与文档'
    case 'project':
      return isEn ? 'Project & Code' : '项目与代码'
    case 'automation':
      return isEn ? 'Tasks & Automation' : '任务与自动化'
    case 'domain':
      return isEn ? 'Extensions & Tools' : '项目应用与扩展'
  }
}

export interface CreateRegistryContext {
  workspace: 'global' | 'project'
  locale?: Locale
  project?: SupervisorProject
  tree?: Checkout
  gitSummary?: GitSummary | null
  projectAdminReady: boolean
  extensions: Extension[]
  globalExtensions: Extension[]
  hasVault: boolean
  workflowsEnabled: boolean
  createWorktreePrompt: string
  globalInitGitPrompt: string
}

export type CreatableAction =
  | { kind: 'host_modal'; mode: 'chat' | 'meeting' | 'auto' }
  | { kind: 'schedule' }
  | { kind: 'vault_note' }
  | { kind: 'vault_note_folder' }
  | { kind: 'vault_quick_note' }
  | { kind: 'vault_drawing' }
  | { kind: 'vault_template' }
  | { kind: 'vault_database' }
  | { kind: 'vault_folder' }
  | { kind: 'workflows' }
  | { kind: 'worktree_prompt'; prompt: string }
  | { kind: 'global_git_init_prompt'; prompt: string }
  | {
      kind: 'extension'
      extension: Extension
      isGlobalSingleton: boolean
      action: ExtensionCreateAction
    }

export interface CreatableItem {
  id: string
  source: 'core' | 'extension'
  title: string
  description?: string
  badge?: string
  glyph?: GlyphName
  iconUrl?: string
  group: ExtensionCreateGroup
  order: number
  disabled: boolean
  disabledReason?: string
  keywords: string
  action: CreatableAction
}

let createNonceCounter = 0

export function nextCreateNonce(): string {
  createNonceCounter += 1
  return `${Date.now().toString(36)}-${createNonceCounter.toString(36)}`
}

export function resetCreateNonceForTest(): void {
  createNonceCounter = 0
}

function localizedOptional(
  fallback: string | undefined,
  map: Record<string, string> | undefined,
  locale: Locale,
): string | undefined {
  if (!fallback && !map) return undefined
  return localizedTitle({ title: fallback, title_i18n: map }, locale) || fallback
}

function evaluateWhen(
  when: ExtensionCreateWhen | undefined,
  ctx: CreateRegistryContext,
): { disabled: boolean; disabledReason?: string } {
  const effective = when ?? 'writable'
  if (effective === 'always') return { disabled: false }
  const isReadOnly = ctx.workspace === 'project' && ctx.project?.automation_tier === 'observe'
  if (effective === 'writable') {
    return isReadOnly
      ? { disabled: true, disabledReason: '只读观察项目，升级授权后可新建' }
      : { disabled: false }
  }
  // effective === 'git_repo'
  if (ctx.workspace === 'project') {
    if (!ctx.tree?.path) {
      return { disabled: true, disabledReason: '当前没有可用工作树' }
    }
    if (ctx.gitSummary?.checkout === ctx.tree.path && !ctx.gitSummary.code.is_git) {
      return { disabled: true, disabledReason: '当前目录不是 Git 仓库' }
    }
    if (isReadOnly) {
      return { disabled: true, disabledReason: '只读观察项目，升级授权后可新建' }
    }
  }
  return { disabled: false }
}

function normalizeCreateGroup(raw: string | undefined): ExtensionCreateGroup {
  if (
    raw === 'collaboration' ||
    raw === 'knowledge' ||
    raw === 'project' ||
    raw === 'automation' ||
    raw === 'domain'
  ) {
    return raw
  }
  return 'domain'
}

export function resolveCreatableItems(ctx: CreateRegistryContext): CreatableItem[] {
  const locale = ctx.locale ?? getLocale()
  const isEn = locale === 'en-US'
  const items: CreatableItem[] = []

  // Core: Sessions & Collaboration
  items.push(
    {
      id: 'core:chat',
      source: 'core',
      title: isEn ? 'New Chat' : '新建会话',
      description: isEn ? 'Start a single-role session' : '发起单角色对话',
      glyph: 'bot',
      group: 'collaboration',
      order: 10,
      disabled: false,
      keywords: 'chat session single role 对话 会话 单角色',
      action: { kind: 'host_modal', mode: 'chat' },
    },
    {
      id: 'core:meeting',
      source: 'core',
      title: isEn ? 'New Meeting' : '发起会议',
      description: isEn ? 'Start a multi-role collaboration meeting' : '发起多角色协作会议',
      glyph: 'users',
      group: 'collaboration',
      order: 20,
      disabled: false,
      keywords: 'meeting group collaboration 会议 多角色 群聊',
      action: { kind: 'host_modal', mode: 'meeting' },
    },
    {
      id: 'core:auto-session',
      source: 'core',
      title: isEn ? 'Auto-Route Session' : '自动选择会话',
      description: isEn ? 'Route automatically by task intent' : '按任务意图自动选择会话形式',
      glyph: 'sparkles',
      group: 'collaboration',
      order: 30,
      disabled: false,
      keywords: 'auto session route 自动 会话 路由',
      action: { kind: 'host_modal', mode: 'auto' },
    },
    {
      id: 'core:schedule',
      source: 'core',
      title: isEn ? 'Schedule Event' : '预约日程',
      description:
        ctx.workspace === 'project'
          ? isEn
            ? 'Open global calendar pre-linked to this project'
            : '跳转全局日程并预填当前项目'
          : isEn
            ? 'Create a personal event or meeting booking'
            : '创建个人日程或预约会议',
      glyph: 'calendar-clock',
      group: 'collaboration',
      order: 40,
      disabled: false,
      keywords: 'schedule calendar booking meeting 日程 预约 会议 日历',
      action: { kind: 'schedule' },
    },
  )

  // Core: Knowledge & Notes
  if (ctx.hasVault) {
    items.push(
      {
        id: 'core:note',
        source: 'core',
        title: tr('editor.newNote'),
        glyph: 'book-open',
        group: 'knowledge',
        order: 10,
        disabled: false,
        keywords: 'note markdown document 笔记 文档',
        action: { kind: 'vault_note' },
      },
      {
        id: 'core:quick-note',
        source: 'core',
        title: isEn ? 'New Quick Note' : '新建速记',
        glyph: 'inbox',
        group: 'knowledge',
        order: 20,
        disabled: false,
        keywords: 'quick capture note 速记 草稿',
        action: { kind: 'vault_quick_note' },
      },
      {
        id: 'core:note-folder',
        source: 'core',
        title: tr('editor.newNoteChooseFolder'),
        glyph: 'layers',
        group: 'knowledge',
        order: 30,
        disabled: false,
        keywords: 'note folder directory 选择目录 笔记',
        action: { kind: 'vault_note_folder' },
      },
      {
        id: 'core:drawing',
        source: 'core',
        title: tr('editor.newDrawing'),
        glyph: 'paintbrush',
        group: 'knowledge',
        order: 40,
        disabled: false,
        keywords: 'drawing whiteboard canvas excalidraw 白板 绘图 画板',
        action: { kind: 'vault_drawing' },
      },
      {
        id: 'core:template',
        source: 'core',
        title: tr('editor.newFromTemplate'),
        glyph: 'layout-template',
        group: 'knowledge',
        order: 50,
        disabled: false,
        keywords: 'template 模板',
        action: { kind: 'vault_template' },
      },
      {
        id: 'core:database',
        source: 'core',
        title: tr('editor.newDatabase'),
        glyph: 'box',
        group: 'knowledge',
        order: 60,
        disabled: false,
        keywords: 'database table board 数据库 数据表 表格',
        action: { kind: 'vault_database' },
      },
      {
        id: 'core:folder',
        source: 'core',
        title: tr('editor.newFolder'),
        glyph: 'stage-hunk',
        group: 'knowledge',
        order: 70,
        disabled: false,
        keywords: 'folder directory 文件夹 目录',
        action: { kind: 'vault_folder' },
      },
    )
  }

  // Core: Project & Code
  if (ctx.workspace === 'project') {
    const wtGate = evaluateWhen('git_repo', ctx)
    items.push({
      id: 'core:worktree',
      source: 'core',
      title: isEn ? 'New Git Worktree' : '创建新 Worktree',
      description: isEn ? 'Ask Agent to create a parallel Git branch worktree' : '委托 Agent 创建并行开发分支工作树',
      glyph: 'git-branch',
      group: 'project',
      order: 10,
      disabled: wtGate.disabled,
      disabledReason: wtGate.disabledReason,
      keywords: 'git worktree branch 工作树 分支',
      action: { kind: 'worktree_prompt', prompt: ctx.createWorktreePrompt },
    })
  } else if (ctx.projectAdminReady && ctx.gitSummary?.vault && !ctx.gitSummary.vault.is_git) {
    items.push({
      id: 'core:global-git-init',
      source: 'core',
      title: isEn ? 'Initialize Global Git' : '初始化全局 Git',
      description: isEn ? 'Ask Agent to initialize Git in ~/.maxa' : '委托 Agent 初始化 ~/.maxa 独立 Git 仓库',
      glyph: 'git-branch',
      group: 'project',
      order: 10,
      disabled: false,
      keywords: 'git init global vault 初始化 仓库',
      action: { kind: 'global_git_init_prompt', prompt: ctx.globalInitGitPrompt },
    })
  }

  if (ctx.workflowsEnabled) {
    items.push({
      id: 'core:workflows',
      source: 'core',
      title: isEn ? 'Workflows' : '工作流',
      description: isEn ? 'Open workflow editor' : '打开工作流视图',
      glyph: 'network',
      group: 'automation',
      order: 90,
      disabled: false,
      keywords: 'workflow flow 工作流',
      action: { kind: 'workflows' },
    })
  }

  // Extensions: manifest-only discovery (zero activate() calls).
  const seen = new Set<string>()
  const sources: Array<{ list: Extension[]; isSingletonSource: boolean }> =
    ctx.workspace === 'global'
      ? [{ list: ctx.extensions, isSingletonSource: false }]
      : [
          { list: ctx.extensions, isSingletonSource: false },
          { list: ctx.globalExtensions, isSingletonSource: true },
        ]

  for (const { list, isSingletonSource } of sources) {
    for (const ext of list) {
      if (!ext || ext.error || !Array.isArray(ext.create_items) || ext.create_items.length === 0) {
        continue
      }
      const isGlobalSingleton = isSingletonSource || ext.scope === 'singleton'
      const extLabel =
        localizedTitle({ title: ext.title || ext.name, title_i18n: ext.title_i18n }, locale) ||
        ext.name
      for (const raw of ext.create_items as ExtensionCreateItem[]) {
        if (!raw || !raw.id || !raw.title || !Array.isArray(raw.workspaces)) continue
        if (!raw.workspaces.includes(ctx.workspace)) continue
        if (isGlobalSingleton && ctx.workspace === 'project') continue
        const key = isGlobalSingleton
          ? `ext:global:${ext.name}:${raw.id}`
          : `ext:${ext.name}:${raw.id}`
        if (seen.has(key)) continue
        seen.add(key)
        const gate = evaluateWhen(raw.when, ctx)
        const iconView =
          raw.icon ?? (raw.action.kind === 'open_view' ? raw.action.view : raw.action.view)
        const validIconView = iconView && ext.views?.some((v) => v.id === iconView)
        const title =
          localizedTitle({ title: raw.title, title_i18n: raw.title_i18n }, locale) || raw.title
        const description = localizedOptional(raw.description, raw.description_i18n, locale)
        items.push({
          id: key,
          source: 'extension',
          title,
          description,
          badge: extLabel,
          iconUrl: validIconView ? extensionIconURL(ext, iconView) : undefined,
          group: normalizeCreateGroup(raw.group),
          order: raw.order ?? ext.order ?? 1000,
          disabled: gate.disabled,
          disabledReason: gate.disabledReason,
          keywords: [title, description ?? '', ext.name, extLabel, raw.id].join(' ').toLowerCase(),
          action: {
            kind: 'extension',
            extension: ext,
            isGlobalSingleton,
            action: raw.action,
          },
        })
      }
    }
  }

  items.sort((a, b) => {
    const ga = CREATE_GROUP_ORDER.indexOf(a.group)
    const gb = CREATE_GROUP_ORDER.indexOf(b.group)
    if (ga !== gb) return ga - gb
    if (a.order !== b.order) return a.order - b.order
    return a.id.localeCompare(b.id)
  })
  return items
}

function buildCreateSearch(
  baseQuery: Record<string, string> | undefined,
  fallbackCreateId: string | undefined,
  includeNonce: boolean,
): string {
  const params = new URLSearchParams()
  if (baseQuery && Object.keys(baseQuery).length > 0) {
    for (const [k, v] of Object.entries(baseQuery)) {
      if (v != null) params.set(k, String(v))
    }
  } else if (fallbackCreateId) {
    params.set('create', fallbackCreateId)
  }
  if (includeNonce) params.set('create_nonce', nextCreateNonce())
  const str = params.toString()
  return str ? `?${str}` : ''
}

export async function executeCreateItem(
  item: CreatableItem,
  ctx: CreateRegistryContext,
): Promise<void> {
  if (item.disabled) return
  const store = useStore.getState()
  const action = item.action

  switch (action.kind) {
    case 'host_modal':
      panel(action.mode)
      return

    case 'schedule': {
      const slug = ctx.workspace === 'project' ? ctx.project?.zennotes_slug ?? undefined : undefined
      navigateMaxaLink(
        {
          workspace: { kind: 'global' },
          payload: {
            kind: 'schedule',
            create: true,
            ...(slug ? { project: slug } : {}),
          },
        },
        { source: 'extension' },
      )
      return
    }

    case 'vault_note':
      await store.createAndOpen('inbox', '', { focusTitle: true })
      return

    case 'vault_quick_note':
      await store.createAndOpen('quick', '', { focusTitle: true })
      return

    case 'vault_note_folder': {
      const initialPath =
        store.activeNote && store.activeNote.folder === 'inbox'
          ? noteFolderSubpath(store.activeNote, store.vaultSettings)
          : ''
      await store.createNoteInChosenFolder({ initialPath })
      return
    }

    case 'vault_drawing':
      await createCanvas()
      return

    case 'vault_template':
      store.openTemplatePaletteForFolder('inbox', '')
      return

    case 'vault_database':
      await store.createDatabase('inbox', '')
      return

    case 'vault_folder': {
      const name = await promptApp({
        title: tr('editor.newFolderAtTheVaultRoot'),
        placeholder: tr('editor.folderName'),
        okLabel: tr('settings.create'),
        validate: (v) => (v.includes('/') ? tr('editor.folderNameCannotContain') : null),
      })
      const clean = name?.trim().replace(/^\/+|\/+$/g, '')
      if (!clean) return
      try {
        await store.createFolder('inbox', clean)
        if (!useStore.getState().showEmptyFolders) {
          useToastStore
            .getState()
            .addToast('已创建空目录（当前已隐藏空目录，可在「⋯ → 空目录」中显示）', 'info')
        }
      } catch (err) {
        useToastStore
          .getState()
          .addToast(err instanceof Error ? err.message : String(err), 'error')
      }
      return
    }

    case 'workflows':
      await store.openWorkflowsView()
      return

    case 'worktree_prompt': {
      if (!ctx.project || !ctx.tree?.path) return
      try {
        const res = dispatchToChatFromWorkspace(
          { targetCheckout: ctx.tree.path, prompt: action.prompt },
          ctx.project.project_id,
        )
        if (res.mode === 'existing') {
          useToastStore.getState().addToast('已填入会话草稿，请确认后发送', 'info')
        }
      } catch (err) {
        useToastStore
          .getState()
          .addToast(err instanceof Error ? err.message : String(err), 'error')
      }
      return
    }

    case 'global_git_init_prompt': {
      try {
        const res = dispatchToChatFromWorkspace(
          { prompt: action.prompt },
          '__global__',
        )
        if (res.mode === 'existing') {
          useToastStore.getState().addToast('已填入会话草稿，请确认后发送', 'info')
        }
      } catch (err) {
        useToastStore
          .getState()
          .addToast(err instanceof Error ? err.message : String(err), 'error')
      }
      return
    }

    case 'extension': {
      const ext = action.extension
      const act = action.action
      if (act.kind === 'open_view') {
        const search = buildCreateSearch(act.query, item.id.split(':').pop() ?? item.id, true)
        navigateMaxaLink(
          {
            workspace: action.isGlobalSingleton
              ? { kind: 'global' }
              : currentMaxaWorkspaceScope(ctx.project),
            payload: {
              kind: 'ext',
              global: action.isGlobalSingleton,
              name: ext.name,
              view: act.view,
              search,
            },
          },
          { source: 'extension' },
        )
        return
      }
      // chat_draft: seed editable draft in ChatSide without auto-sending; optionally open companion view.
      const projectId =
        ctx.workspace === 'global' ? '__global__' : (ctx.project?.project_id ?? null)
      try {
        const res = dispatchToChatFromWorkspace(
          {
            targetCheckout: ctx.tree?.path,
            requirePrimaryCheckout: act.require_primary_checkout,
            prompt: act.prompt,
            dockSide: true,
          },
          projectId,
        )
        if (res.mode === 'existing') {
          useToastStore.getState().addToast('已填入会话草稿，请确认后发送', 'info')
        }
      } catch (err) {
        useToastStore
          .getState()
          .addToast(err instanceof Error ? err.message : String(err), 'error')
      }
      if (act.view) {
        const search = buildCreateSearch(act.query, undefined, false)
        navigateMaxaLink(
          {
            workspace: action.isGlobalSingleton
              ? { kind: 'global' }
              : currentMaxaWorkspaceScope(ctx.project),
            payload: {
              kind: 'ext',
              global: action.isGlobalSingleton,
              name: ext.name,
              view: act.view,
              search,
            },
          },
          { source: 'extension' },
        )
      }
    }
  }
}

export function currentGitSummarySnapshot(): GitSummary | null {
  return useGitSummaryStore.getState().summary
}

export function currentWorkspaceScope(): 'global' | 'project' {
  return webWorkspace.scope === 'global' ? 'global' : 'project'
}
