import { t as tr } from '@shared/i18n'
import { defineToolkit } from '@assistant-ui/react'
import type { ClientCall, WebAsset } from '@zennotes/bridge-contract/web-chat'
import { formatMaxaLink, parseMaxaLink } from '@shared/maxa-links'
import { validateVaultRelativePath } from '@shared/vault-relocation'
import { APPROVALS_TAB_PATH } from '@shared/workspace-tools'
import { chatTabPath } from '@shared/web-chat'
import { allLeaves, findLeaf } from '../../lib/pane-layout'
import { findExistingTabLeaf } from '../../lib/workspace-tabs'
import { bundleManifestFromHref, redirectBundleTab } from '../../lib/bundle-links'
import { navigateMaxaLink } from '../../lib/navigate-maxa-link'
import { useStore } from '../../store'

type Args = ClientCall['args']
export function localPath(path: unknown) {
  if (typeof path !== 'string' || !path || /^[a-z][\w.+-]*:|[?#\\]|(^|\/)\.{1,2}(\/|$)/i.test(path))
    throw Error(tr('sessions.invalidProjectPath'))
  validateVaultRelativePath(path)
  return path
}
export function assetFromPath(path: string): WebAsset {
  const name = path.split('/').pop()!,
    ext = name.split('.').pop()?.toLowerCase() || ''
  const mimeType = /^(png|webp|gif|jpe?g|avif|svg)$/.test(ext)
    ? 'image/' + ext
    : /^(mp4|mov|webm|m4v)$/.test(ext)
      ? 'video/' + ext
      : /^(mp3|wav|flac|m4a|ogg)$/.test(ext)
        ? 'audio/' + ext
        : ext === 'pdf'
          ? 'application/pdf'
          : 'application/octet-stream'
  return { path, name, mimeType }
}
export async function openBundle(key: string, raw: unknown) {
  const value = localPath(raw),
    manifest = bundleManifestFromHref(value.endsWith('zenbundle.json') ? value : value + '/zenbundle.json')
  if (!manifest) throw Error(tr('sessions.onlyProjectZenbundleJsonFilesCanBe'))
  const path = redirectBundleTab(manifest)
  if (!path) throw Error(tr('sessions.appsAreNotSupportedHere'))
  const state = useStore.getState()
  const existing = findExistingTabLeaf(state.paneLayout, path, state.activePaneId)
  if (existing) await state.openNoteInPane(existing.id, path)
  else
    await state.splitPaneWithTab({
      targetPaneId:
        allLeaves(state.paneLayout).find((p) => p.tabs.includes(chatTabPath(key)))?.id ??
        state.activePaneId,
      edge: 'right',
      path,
    })
  return { opened: manifest }
}
export function clientActions(
  key: string,
  preview: (asset: WebAsset) => void,
  form: (args: Args) => Promise<unknown>,
) {
  const action = (execute: (args: Args) => unknown) => ({
    type: 'frontend' as const,
    parameters: { type: 'object' as const, additionalProperties: true },
    execute,
    render: () => null,
  })
  const definitions = {
    web_ui_preview_asset: action((args) => {
      const path = localPath(args.path)
      preview({
        ...assetFromPath(path),
        page: Number(args.page) || 1,
        timestamp: Number(args.timestamp_sec) || 0,
      })
      return { opened: path }
    }),
    web_ui_open_zenbundle: action((args) => openBundle(key, args.path ?? args.manifest)),
    web_ui_inspect_context: action(() => {
      const { paneLayout, activePaneId } = useStore.getState(),
        pane = findLeaf(paneLayout, activePaneId)
      const selection = window.getSelection()
      const selectedText = selection?.anchorNode?.parentElement?.closest('.cm-editor,.markdown-preview')
        ? selection.toString().slice(0, 4096)
        : ''
      return {
        activeTab: pane?.activeTab,
        panes: allLeaves(paneLayout).map((p) => p.activeTab),
        selectedText,
      }
    }),
    web_ui_navigate: action(async (args) => {
      if (args.target === 'maxa') {
        const rawUri = typeof args.uri === 'string' ? args.uri.trim() : ''
        const parsed = parseMaxaLink(rawUri)
        if (!parsed) throw Error('Invalid or forbidden maxa:// URI')
        const res = navigateMaxaLink(parsed, { source: 'chat', chatSessionKey: key })
        if (!res.ok) throw Error(`Could not open maxa link (${res.reason ?? 'failed'})`)
        return { opened: formatMaxaLink(parsed), ...(res.reason ? { reason: res.reason } : {}) }
      }
      if (args.target === 'approvals') {
        const state = useStore.getState()
        const existing = findExistingTabLeaf(state.paneLayout, APPROVALS_TAB_PATH, state.activePaneId)
        await state.openNoteInPane(existing?.id ?? state.activePaneId, APPROVALS_TAB_PATH)
        return { opened: APPROVALS_TAB_PATH }
      }
      const id = args.messageId ?? args.message_id
      if (typeof id === 'string') {
        const root = Array.from(document.querySelectorAll<HTMLElement>('[data-session]')).find(
          (el) => el.dataset.session === key,
        )
        const message = Array.from(root?.querySelectorAll<HTMLElement>('[data-message]') ?? []).find(
          (el) => el.dataset.message === id,
        )
        if (!message) throw Error(tr('sessions.messageNotFound'))
        message.scrollIntoView({ block: 'center' })
        message.focus({ preventScroll: true })
        return { messageId: id }
      }
      const path = localPath(args.path).replace(/^\.maxa\//, '')
      if (!path.endsWith('.md')) throw Error(tr('sessions.onlyProjectNotesAreSupported'))
      const state = useStore.getState()
      const existing = findExistingTabLeaf(state.paneLayout, path, state.activePaneId)
      if (existing) await state.openNoteInPane(existing.id, path)
      else if (!args.pane || args.pane === 'side')
        await state.splitPaneWithTab({ targetPaneId: state.activePaneId, edge: 'right', path })
      else await state.openNoteInPane(state.activePaneId, path)
      if (!allLeaves(useStore.getState().paneLayout).some((p) => p.activeTab === path))
        throw Error(tr('sessions.couldNotOpenNote'))
      return { opened: path }
    }),
    web_ui_present_form: action(form),
  }
  const toolkit: typeof definitions = defineToolkit(definitions)
  return {
    names: Object.keys(toolkit),
    execute(call: ClientCall) {
      if (!Object.hasOwn(toolkit, call.name)) throw Error('capability_unavailable')
      const entry = toolkit[call.name as keyof typeof toolkit]
      return entry.execute(call.args ?? {})
    },
  }
}
