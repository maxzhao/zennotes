import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useState, useEffect } from 'react'
import type { CleanupResult } from '@zennotes/bridge-contract/supervisor'
import { Modal, usePlane } from './controls'
import { post, change, query } from './feed'

type Action = { title: string; scope: string; path: string; note?: string; done?: () => void } & (
  | { body: object; archive?: boolean; collector?: never }
  | { body?: never; archive?: never; collector?: boolean }
)

// Snapshot both the scope text and payload on open. Preview and commit must
// refer to exactly the same project/rule even when the overview refreshes.
export function useCleanup() {
  const [action, open] = useState<Action>()
  return { open, dialog: action && <ConfirmCleanupDialog action={action} close={() => open(undefined)} /> }
}
function ConfirmCleanupDialog({ action, close }: { action: Action; close: () => void }) {
  useLiveLocale()

  const { base, run, busy } = usePlane()
  const [preview, setPreview] = useState<CleanupResult>()
  const [error, fail] = useState('')
  const [purge, setPurge] = useState(false)
  const supportsExport = ['/storage/cleanup', '/runs/cleanup', '/approvals/cleanup'].includes(action.path)
  const [exportArchive, setExportArchive] = useState(true)
  const url = base + action.path
  useEffect(() => {
    if (!action.body) return
    const controller = new AbortController()
    const { signal } = controller
    void Promise.resolve().then(async () => {
      if (signal.aborted) return
      try {
        const result = await post<CleanupResult>(url, { ...action.body, dry_run: true }, signal)
        if (!Number.isSafeInteger(result.matched_count) || result.matched_count < 0)
          throw Error(tr('supervisor.invalidPreviewCannotConfirm'))
        if (!signal.aborted) setPreview(result)
      } catch (e) {
        if (!signal.aborted) fail((e as Error).message)
      }
    })
    return () => controller.abort()
  }, [url, action])
  const disabled = busy || !!error || (!!action.body && !preview?.matched_count)
  return (
    <Modal title={action.title} close={close}>
      <p>{tr('supervisor.scope')}{action.scope}</p>
      {action.note && <p className="sv-warn">{action.note}</p>}
      {action.collector && (
        <label>
          <input
            type="checkbox"
            checked={purge}
            disabled={busy}
            onChange={(e) => setPurge(e.target.checked)}
          />{' '}
          {tr('supervisor.alsoClearThisSourceSUnfiledLeads')}
        </label>
      )}
      {action.body && (
        <div role="status">
          {error ||
            (!preview
              ? tr('supervisor.previewing')
              : tr('supervisor.matched01', {0: preview.matched_count, 1: preview.matched_count ? '' : tr('supervisor.nothingToClear')}))}
        </div>
      )}
      {preview?.estimated_bytes != null && (
        <small>{tr('supervisor.estimatedCleanup')} {preview.estimated_bytes.toLocaleString()} B</small>
      )}
      {preview?.warning && <p role="alert">{preview.warning}</p>}
      {supportsExport && (
        <label>
          <input
            type="checkbox"
            checked={exportArchive}
            disabled={busy}
            onChange={(e) => setExportArchive(e.target.checked)}
          />{' '}
          {tr('supervisor.exportJsonlGzArchiveBeforeCleanup')}
        </label>
      )}
      <p>{action.archive ? tr('supervisor.hideInArchiveOnlyKeep14Days') : tr('supervisor.deletionIsPermanent')}</p>
      <div className="sv-row">
        <button disabled={busy} onClick={close}>
          {tr('sessions.cancel')}
        </button>
        <button
          className="sv-primary"
          disabled={disabled}
          onClick={() => {
            if (disabled) return
            run(async () => {
              let count: number | undefined
              let archive = ''
              if (action.body) {
                const result = await post<CleanupResult>(url, {
                  ...action.body,
                  dry_run: false,
                  confirm: true,
                  export_archive: supportsExport ? exportArchive : undefined,
                })
                count = result.deleted_count
                if (result.archive_path) archive = (" "+tr('supervisor.archiveSaved0', {0: result.archive_path})+"")
              } else
                await change(
                  query(url, { confirm: 'true', purge_leads: action.collector ? String(purge) : undefined }),
                  'DELETE',
                )
              close()
              action.done?.()
              return action.title + tr('supervisor.completed') + (count == null ? '' : (" "+tr('supervisor.0Items', {0: count})+"")) + archive
            })
          }}
        >
          {action.archive ? tr('supervisor.confirmArchive') : action.body ? tr('supervisor.confirmCleanup') : tr('supervisor.confirmDeletion')}
        </button>
      </div>
    </Modal>
  )
}
