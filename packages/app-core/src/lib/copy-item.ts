import type { ContextMenuItem } from '../components/ContextMenu'
import { writeClipboardText } from './clipboard-text'
import { useToastStore } from './toast'

/**
 * Copy an identifier or path for referencing items in Chat, showing a compact
 * toast confirmation with graceful fallback when clipboard access fails.
 */
export function copyItemText(value?: string | null, label?: string): boolean {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return false
  const ok = writeClipboardText(text)
  useToastStore
    .getState()
    .addToast(ok ? (label ? `已复制${label}：${text}` : `已复制：${text}`) : '复制失败', ok ? 'success' : 'error')
  return ok
}

export function copyMenuItem(
  menuLabel: string,
  value?: string | null,
  toastLabel?: string,
): ContextMenuItem {
  const text = typeof value === 'string' ? value.trim() : ''
  return {
    label: menuLabel,
    disabled: !text,
    onSelect: () => {
      copyItemText(text, toastLabel)
    },
  }
}

export function absoluteVaultPath(vaultRoot: string | null | undefined, relPath: string): string {
  const root = (vaultRoot ?? '').trim()
  if (!root) return relPath
  const sep = root.includes('\\') ? '\\' : '/'
  const segments = relPath.split(/[\\/]/).filter(Boolean)
  return [root.replace(/[\\/]+$/, ''), ...segments].join(sep)
}
