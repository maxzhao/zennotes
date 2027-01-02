import {
  isInternalHashRoute,
  isMaxaLinkScheme,
  parseLineRangeFragment,
  parseMaxaLink,
  type MaxaLinkTarget,
} from '@shared/maxa-links'
import { chatTabPath } from '@shared/web-chat'
import { validateVaultRelativePath } from '@shared/vault-relocation'
import { isForbiddenProjectPath, projectTab } from '@shared/workbench'
import { assetTabPath } from '../../lib/asset-tabs'
import { bundleManifestFromHref, redirectBundleTab } from '../../lib/bundle-links'
import { allLeaves } from '../../lib/pane-layout'
import { findExistingTabLeaf } from '../../lib/workspace-tabs'
import { resolveWikilinkPath } from '../../lib/wikilinks'
import { openWikilinkTarget } from '../../lib/wikilink-navigation'
import { useStore } from '../../store'

export type ChatLinkAction =
  | { type: 'maxa'; target: MaxaLinkTarget; raw: string; label: string }
  | { type: 'note'; vaultPath: string; anchor?: string; label: string }
  | { type: 'bundle'; relPath: string; label: string }
  | {
      type: 'media'
      relPath: string
      mediaKind: 'image' | 'audio' | 'video' | 'pdf' | 'download'
      page?: number
      timestamp?: number
      label: string
    }
  | {
      type: 'code'
      relPath: string
      startLine?: number
      endLine?: number
      label: string
    }
  | {
      type: 'external_file'
      href: string
      displayPath: string
      startLine?: number
      endLine?: number
      label: string
    }

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'ico', 'svg', 'avif'])
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'opus', 'm4a', 'aac', 'flac'])
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'm4v'])
const DOWNLOAD_ONLY_EXTS = new Set(['zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'])
const VAULT_ASSET_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'ico', 'svg', 'svgz', 'avif',
  'mp3', 'wav', 'ogg', 'opus', 'm4a', 'aac', 'flac',
  'mp4', 'webm', 'mov', 'mkv', 'm4v',
  'pdf', 'csv', 'tsv', 'xlsx', 'canvas', 'excalidraw',
])

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function normalizePosix(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/+$/, '')
}

const parseLineRange = parseLineRangeFragment

function parseMediaFragment(fragment: string): { page?: number; timestamp?: number } {
  const pageMatch = fragment.match(/(?:^|&)page=(\d+)/i)
  const timeMatch = fragment.match(/(?:^|&)t=(\d+(?:\.\d+)?)/i)
  return {
    page: pageMatch ? Math.max(1, Number.parseInt(pageMatch[1], 10)) : undefined,
    timestamp: timeMatch ? Math.max(0, Number.parseFloat(timeMatch[1])) : undefined,
  }
}

function fileExt(path: string): string {
  const base = path.split('/').pop() || ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

function stripFileScheme(rawPath: string): { path: string; isFileUrl: boolean } {
  if (!/^file:\/\//i.test(rawPath)) return { path: rawPath, isFileUrl: false }
  let rest = rawPath.replace(/^file:\/\//i, '')
  if (rest.toLowerCase().startsWith('localhost/')) rest = rest.slice('localhost'.length)
  // Windows file:///C:/... -> C:/...
  if (/^\/[a-zA-Z]:\//.test(rest)) rest = rest.slice(1)
  return { path: safeDecode(rest), isFileUrl: true }
}

function isSafeRelPath(path: string): boolean {
  if (!path || path.startsWith('/') || path.includes('\\') || path.includes('\0')) return false
  const segments = path.split('/')
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return false
  try {
    validateVaultRelativePath(path)
    return true
  } catch {
    return false
  }
}

function classifyProjectRelPath(
  relPath: string,
  fragment: string,
  notes: readonly { path: string }[],
): ChatLinkAction | null {
  if (!isSafeRelPath(relPath)) return null
  const label = relPath.split('/').pop() || relPath

  if (bundleManifestFromHref(relPath)) {
    return { type: 'bundle', relPath, label }
  }

  const ext = fileExt(relPath)

  // Category 1: Vault Markdown notes (.maxa/... or matching an indexed Vault note path).
  if (ext === 'md' || ext === 'markdown') {
    const isMaxaNote = relPath.startsWith('.maxa/') && !relPath.startsWith('.maxa/history/')
    const vaultCandidate = isMaxaNote ? relPath.slice('.maxa/'.length) : relPath
    const noteSet = new Set(notes.map((n) => n.path))
    if (isMaxaNote || noteSet.has(vaultCandidate)) {
      return {
        type: 'note',
        vaultPath: vaultCandidate,
        anchor: fragment && !/^L\d+/i.test(fragment) ? fragment : undefined,
        label,
      }
    }
    // Repo-level Markdown outside .maxa/ (e.g. README.md, abilities/*/SKILL.md) -> Category 3 preview drawer.
    const lines = parseLineRange(fragment)
    return { type: 'code', relPath, ...lines, label }
  }

  // Category 2: Media, PDF, and binary downloads.
  const mediaFrag = parseMediaFragment(fragment)
  if (IMAGE_EXTS.has(ext)) {
    return { type: 'media', relPath, mediaKind: 'image', label }
  }
  if (AUDIO_EXTS.has(ext)) {
    return { type: 'media', relPath, mediaKind: 'audio', ...mediaFrag, label }
  }
  if (VIDEO_EXTS.has(ext)) {
    return { type: 'media', relPath, mediaKind: 'video', ...mediaFrag, label }
  }
  if (ext === 'pdf') {
    return { type: 'media', relPath, mediaKind: 'pdf', ...mediaFrag, label }
  }
  if (DOWNLOAD_ONLY_EXTS.has(ext)) {
    return { type: 'media', relPath, mediaKind: 'download', label }
  }

  // Category 3: Project code & text files (with optional #L10-L20 range).
  const lines = parseLineRange(fragment)
  return { type: 'code', relPath, ...lines, label }
}

export function resolveChatLinkTarget(
  raw: string,
  kind: 'href' | 'wikilink',
  opts: { projectRoot?: string | null; notes: readonly { path: string }[] },
): ChatLinkAction | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  if (kind === 'wikilink') {
    const [targetPart, hashPart = ''] = trimmed.split('#')
    const resolvedNote = resolveWikilinkPath(opts.notes as never[], trimmed, null)
    if (resolvedNote) {
      return {
        type: 'note',
        vaultPath: resolvedNote,
        anchor: hashPart || undefined,
        label: targetPart || resolvedNote,
      }
    }
    const cleanRel = safeDecode(targetPart).replace(/^\.\//, '').replace(/^\/+/, '')
    return classifyProjectRelPath(cleanRel, hashPart, opts.notes)
  }

  // Reject unsafe schemes early.
  if (/^(?:javascript|vbscript|data|blob|mailto|tel):/i.test(trimmed)) return null

  // Allow maxa:// semantic deep links and isomorphic internal #hash routes.
  if (isMaxaLinkScheme(trimmed) || isInternalHashRoute(trimmed)) {
    const parsed = parseMaxaLink(trimmed)
    if (!parsed) return null
    return { type: 'maxa', target: parsed, raw: trimmed, label: trimmed }
  }

  const hashIdx = trimmed.indexOf('#')
  const beforeHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed
  const fragment = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : ''
  const queryIdx = beforeHash.indexOf('?')
  const rawPath = queryIdx >= 0 ? beforeHash.slice(0, queryIdx) : beforeHash
  if (!rawPath) return null

  const { path: decodedPath, isFileUrl } = stripFileScheme(rawPath)
  const cleanedPath = isFileUrl ? decodedPath : safeDecode(rawPath)

  // Block other unknown URL schemes (e.g. obsidian://, zotero://) — not file links.
  if (!isFileUrl && /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(cleanedPath) && !/^[a-zA-Z]:[\\/]/.test(cleanedPath)) {
    return null
  }

  const normalizedRoot = opts.projectRoot ? normalizePosix(opts.projectRoot) : ''
  const normalizedTarget = normalizePosix(cleanedPath)

  // Absolute path / file:// URL
  if (isFileUrl || normalizedTarget.startsWith('/') || /^[a-zA-Z]:\//.test(normalizedTarget)) {
    if (normalizedRoot && normalizedTarget.startsWith(normalizedRoot + '/')) {
      const rel = normalizedTarget.slice(normalizedRoot.length + 1)
      return classifyProjectRelPath(rel, fragment, opts.notes)
    }
    const lines = parseLineRange(fragment)
    return {
      type: 'external_file',
      href: isFileUrl ? trimmed : `file://${normalizedTarget}`,
      displayPath: normalizedTarget,
      ...lines,
      label: normalizedTarget.split('/').pop() || normalizedTarget,
    }
  }

  // Relative path inside project
  const rel = normalizedTarget.replace(/^\.\//, '')
  return classifyProjectRelPath(rel, fragment, opts.notes)
}

export async function openChatVaultNote(
  chatSessionKey: string,
  vaultPath: string,
  anchor?: string,
): Promise<void> {
  const state = useStore.getState()
  state.recordNoteJump?.(vaultPath)
  const existing = findExistingTabLeaf(state.paneLayout, vaultPath, state.activePaneId)
  if (existing) {
    await state.openNoteInPane(existing.id, vaultPath)
  } else {
    const panes = allLeaves(state.paneLayout)
    const chatPane = panes.find((p) => p.tabs.includes(chatTabPath(chatSessionKey)))
    await state.splitPaneWithTab({
      targetPaneId: chatPane?.id ?? state.activePaneId,
      edge: 'right',
      path: vaultPath,
    })
  }
  if (anchor) {
    await openWikilinkTarget(vaultPath, `#${anchor}`)
  }
}

export interface ChatFileTabOptions {
  projectId?: string | null
  checkout?: string | null
  projectAdminReady: boolean
  startLine?: number
  isExternal?: boolean
  binaryFallback?: boolean
  mediaKind?: string
}

/**
 * Resolve a previewed Chat file to a tab path supported by ZenNotes, or null
 * when the file cannot be opened as a tab (external paths, forbidden dirs,
 * binary/download-only items, or missing project context / service).
 */
export function resolveChatFileTabTarget(
  rawPath: string | null | undefined,
  opts: ChatFileTabOptions,
): string | null {
  if (!rawPath || opts.isExternal || opts.binaryFallback || opts.mediaKind === 'download') {
    return null
  }
  const rel = safeDecode(rawPath.trim()).replace(/^\.\//, '')
  if (!isSafeRelPath(rel)) return null

  const manifest = bundleManifestFromHref(rel)
  if (manifest) {
    return redirectBundleTab(manifest) || null
  }

  const state = useStore.getState()
  if (rel.startsWith('.maxa/')) {
    if (rel.startsWith('.maxa/history/') || rel.startsWith('.maxa/.git/')) return null
    const vaultRel = rel.slice('.maxa/'.length)
    if (!vaultRel || !isSafeRelPath(vaultRel)) return null
    if (/\.(md|markdown)$/i.test(vaultRel)) return vaultRel
    if (
      state.assetFiles.some((a) => a.path === vaultRel) ||
      VAULT_ASSET_EXTS.has(fileExt(vaultRel))
    ) {
      return assetTabPath(vaultRel)
    }
    return null
  }

  if (state.notes.some((n) => n.path === rel)) return rel
  if (state.assetFiles.some((a) => a.path === rel)) return assetTabPath(rel)

  if (
    opts.projectId &&
    opts.projectId !== '__global__' &&
    opts.checkout &&
    opts.projectAdminReady &&
    !isForbiddenProjectPath(rel)
  ) {
    return projectTab({
      project_id: opts.projectId,
      checkout: opts.checkout,
      path: rel,
      line: opts.startLine,
    })
  }
  return null
}

export function canOpenChatFileInTab(
  rawPath: string | null | undefined,
  opts: ChatFileTabOptions,
): boolean {
  return resolveChatFileTabTarget(rawPath, opts) !== null
}

export async function openChatFileInTab(
  chatSessionKey: string,
  tabPath: string,
): Promise<void> {
  const state = useStore.getState()
  state.recordNoteJump?.(tabPath)
  const existing = findExistingTabLeaf(state.paneLayout, tabPath, state.activePaneId)
  if (existing) {
    await state.openNoteInPane(existing.id, tabPath)
    return
  }
  const panes = allLeaves(state.paneLayout)
  const chatPane = panes.find((p) => p.tabs.includes(chatTabPath(chatSessionKey)))
  await state.splitPaneWithTab({
    targetPaneId: chatPane?.id ?? state.activePaneId,
    edge: 'right',
    path: tabPath,
  })
}
