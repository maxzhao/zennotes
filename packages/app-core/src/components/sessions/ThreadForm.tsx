import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useManagerRoles } from './summary'
import { useState } from 'react'
import type { SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import { Choices, Modal, ProjectSelect, RoleSelect, TreeSelect, usePlane } from '../supervisor/controls'
import { MeetingForm } from '../Meetings'
import { createSession } from './navigation'

export function ThreadForm({
  initialMode = 'chat',
  close,
  initial,
  checkout,
}: {
  initialMode?: 'chat' | 'meeting' | 'auto'
  close: () => void
  initial?: SupervisorProject
  checkout?: string
}) {
  useLiveLocale()

  const { project, data, base, run, busy } = usePlane()
  const [mode, setMode] = useState<string>(initialMode)
  const [pid, setPid] = useState(project?.project_id ?? initial?.project_id ?? '')
  const [tree, setTree] = useState(checkout ?? '')
  const [message, setMessage] = useState('')
  const [role, setRole] = useState('@default')
  const excluded = new Set(useManagerRoles())
  for (const r of data.roles_catalog ?? []) {
    if (r.tags?.includes('groupmanager')) excluded.add(r.role_id.replace(/^@/, ''))
  }
  const auto = mode === 'auto'
  const p = data.fleet.find((p) => p.project_id === pid)
  const path = tree || p?.project_root
  const disabled =
    busy ||
    (!auto && excluded.has(role.replace(/^@/, ''))) ||
    (auto && !message.trim()) ||
    (!!pid && !p?.checkouts.some((c) => c.available && c.path === path))
  return (
    <Modal title={project ? tr('sessions.newProjectSession') : tr('sessions.newSession')} close={close}>
      <Choices
        labels={{ chat: tr('sessions.singleRoleChat'), meeting: tr('sessions.multiRoleMeeting'), auto: tr('sessions.automatic') }}
        value={mode}
        onChange={setMode}
      />
      {mode === 'meeting' ? (
        <MeetingForm initial={p} checkout={path} close={close} />
      ) : (
        <form
          className="sv-stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (disabled) return
            run(async () => {
              await createSession(
                base,
                {
                  scope: p ? 'project' : 'global',
                  project_id: p?.project_id,
                  checkout: path,
                  ...(auto
                    ? { session_kind: 'auto', initial_message: message.trim() }
                    : { session_kind: 'single_role', default_role: role }),
                },
                close,
              )
              return auto ? tr('sessions.sessionCreatedAndDispatched') : tr('sessions.sessionCreated')
            })
          }}
        >
          {!project && (
            <ProjectSelect
              value={pid}
              emptyLabel={auto ? tr('sessions.matchProjectOrGlobalAutomatically') : tr('sessions.opcCoordinator')}
              onChange={(id) => {
                setPid(id)
                setTree('')
              }}
            />
          )}
          {p && <TreeSelect project={p} value={path!} onChange={setTree} />}
          {auto ? (
            <label>
              {tr('sessions.firstMessage')}
              <textarea
                aria-label={tr('sessions.firstMessage')}
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </label>
          ) : (
            <RoleSelect exclude={excluded} auto={false} value={role} onChange={setRole} />
          )}
          <button className="sv-primary" disabled={disabled}>
            {auto ? tr('sessions.createAndSend') : tr('sessions.createSession')}
          </button>
        </form>
      )}
    </Modal>
  )
}
