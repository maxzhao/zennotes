import { t as tr } from '@shared/i18n'
import type { ContextMenuItem } from '../ContextMenu'
import { useToastStore } from '../../lib/toast'
import { existingChannel } from './channel'
import { useSummaries } from './summary'

const CONTROL_CHAR_RE = /[\u0000-\u001f]/

export function normalizeSaveId(value?: string | null): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.startsWith('pending:') ||
    CONTROL_CHAR_RE.test(trimmed)
  ) {
    return null
  }
  return trimmed
}

export function normalizeSessionKey(value?: string | null): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return null
  return trimmed
}

export function formatSessionIdPayload(opts: {
  saveId?: string | null
  sessionKey?: string | null
}): string | null {
  const saveId = normalizeSaveId(opts.saveId)
  if (saveId) return `save_id:${saveId}`
  const sessionKey = normalizeSessionKey(opts.sessionKey)
  if (sessionKey) return `session_key:${sessionKey}`
  return null
}

export function resolveSessionCopyPayload(
  sessionKey: string,
  opts?: { saveId?: string | null; leafSaveId?: string | null },
): string | null {
  const view = existingChannel(sessionKey)?.state.getState()
  const summary = useSummaries.getState()[sessionKey]
  const saveId =
    normalizeSaveId(opts?.saveId) ??
    normalizeSaveId(opts?.leafSaveId) ??
    normalizeSaveId(view?.info.saveId) ??
    normalizeSaveId(view?.session?.leaf_save_id) ??
    normalizeSaveId(summary?.leaf_save_id)
  return formatSessionIdPayload({ saveId, sessionKey })
}

export function resolveChildCopyPayload(opts: {
  childSaveId?: string | null
  leafChildSaveId?: string | null
  ephemeral?: boolean
}): string | null {
  if (opts.ephemeral) return null
  const saveId = normalizeSaveId(opts.leafChildSaveId) ?? normalizeSaveId(opts.childSaveId)
  return saveId ? `save_id:${saveId}` : null
}

export async function copySessionIdText(payload: string | null): Promise<boolean> {
  if (!payload) return false
  let ok = false
  try {
    if (typeof window !== 'undefined') {
      const bridge = (
        window as Window & {
          zen?: { clipboardWriteText?: (value: string) => void }
        }
      ).zen
      if (typeof bridge?.clipboardWriteText === 'function') {
        bridge.clipboardWriteText(payload)
        ok = true
      }
    }
    if (!ok && typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(payload)
      ok = true
    }
  } catch {
    ok = false
  }

  useToastStore
    .getState()
    .addToast(
      ok ? tr('sessions.sessionIdCopied0', { 0: payload }) : tr('sessions.copySessionIdFailed'),
      ok ? 'success' : 'error',
    )
  return ok
}

export function sessionIdMenuItem(payload: string | null): ContextMenuItem {
  return {
    label: tr('sessions.copySessionId'),
    disabled: !payload,
    hint: payload ? undefined : tr('sessions.noSessionIdYet'),
    onSelect: () => {
      void copySessionIdText(payload)
    },
  }
}
