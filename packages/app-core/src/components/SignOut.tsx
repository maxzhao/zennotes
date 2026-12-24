import { useState } from 'react'
import { useStore } from '../store'
import { workspaceUi } from '../lib/workspace-ui-state'
import { useI18n } from '../lib/i18n'
export function SignOut() {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function logout() {
    setBusy(true)
    try {
      await useStore.getState().flushDirtyNotes()
      await workspaceUi.flush()
      await window.zen.logoutServerSession()
      window.dispatchEvent(new Event('zn:workspace-logout'))
      location.reload()
    } catch (reason) {
      setBusy(false)
      setError(String(reason))
    }
  }
  return (
    <div>
      <button
        type="button"
        disabled={busy}
        className="rounded-lg border border-paper-300 px-4 py-2 text-sm hover:bg-paper-200"
        onClick={() => void logout()}
      >
        {t('common.signOut')}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
