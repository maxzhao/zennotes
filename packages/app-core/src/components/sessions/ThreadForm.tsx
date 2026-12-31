import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useManagerRoles } from './summary'
import { useState } from 'react'
import type { SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import { Choices, Modal, ProjectSelect, RoleSelect, TreeSelect, usePlane } from '../supervisor/controls'
import { MeetingForm } from '../Meetings'
import { createSession, useComposerFocus } from './navigation'
import { existingChannel, seedChatDraft } from './channel'
import {
  setPendingChatDispatch,
  usePendingChatDispatch,
} from './pending-dispatch'
import { GLOBAL_PROJECT_ID } from './scope'

function normalizeRoleInput(role?: string): string {
  if (!role) return '@default'
  const clean = role.trim()
  if (!clean) return '@default'
  return clean.startsWith('@') ? clean : `@${clean}`
}

function normalizeProjectId(id?: string | null): string {
  if (!id || id === GLOBAL_PROJECT_ID) return ''
  return id
}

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
  const pending = usePendingChatDispatch((s) => s.pending)
  const matchedPending =
    pending && (!project || !pending.projectId || pending.projectId === project.project_id)
      ? pending
      : null
  const initialPid = normalizeProjectId(
    project?.project_id ?? matchedPending?.projectId ?? initial?.project_id,
  )
  const [mode, setMode] = useState<string>(initialMode)
  const [pid, setPid] = useState(initialPid)
  const [tree, setTree] = useState(initialPid ? (matchedPending?.checkout ?? checkout ?? '') : '')
  const [message, setMessage] = useState(matchedPending?.prompt ?? '')
  const excluded = new Set(useManagerRoles())
  for (const r of data.roles_catalog ?? []) {
    if (r.tags?.includes('groupmanager')) excluded.add(r.role_id.replace(/^@/, ''))
  }
  const [role, setRole] = useState(() => {
    const preferred = normalizeRoleInput(matchedPending?.preferRole)
    return excluded.has(preferred.replace(/^@/, '')) ? '@default' : preferred
  })
  const handleClose = () => {
    if (matchedPending) setPendingChatDispatch(null)
    close()
  }
  const auto = mode === 'auto'
  const normalizedPid = normalizeProjectId(pid)
  const p = normalizedPid ? data.fleet.find((p) => p.project_id === normalizedPid) : undefined
  const path = p ? (tree || p.project_root) : undefined
  const disabled =
    busy ||
    (!auto && excluded.has(role.replace(/^@/, ''))) ||
    (auto && !message.trim()) ||
    (!!normalizedPid && !p?.checkouts.some((c) => c.available && c.path === path))
  return (
    <Modal title={project ? tr('sessions.newProjectSession') : tr('sessions.newSession')} close={handleClose}>
      <Choices
        labels={{ chat: tr('sessions.singleRoleChat'), meeting: tr('sessions.multiRoleMeeting'), auto: tr('sessions.automatic') }}
        value={mode}
        onChange={setMode}
      />
      {mode === 'meeting' ? (
        <MeetingForm initial={p} checkout={path} close={handleClose} />
      ) : (
        <form
          className="sv-stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (disabled) return
            run(async () => {
              const draftText = message.trim()
              await createSession(
                base,
                {
                  scope: p ? 'project' : 'global',
                  project_id: p?.project_id,
                  checkout: path,
                  ...(auto
                    ? { session_kind: 'auto', initial_message: draftText }
                    : { session_kind: 'single_role', default_role: role }),
                },
                handleClose,
                !auto && draftText
                  ? (sessionKey) => {
                      const channel = existingChannel(sessionKey)
                      if (channel) channel.replaceDraft(draftText)
                      else seedChatDraft(sessionKey, draftText)
                      useComposerFocus.setState({ key: sessionKey })
                    }
                  : undefined,
                matchedPending?.dockSide ? { dockSide: true } : undefined,
              )
              return auto ? tr('sessions.sessionCreatedAndDispatched') : tr('sessions.sessionCreated')
            })
          }}
        >
          {matchedPending && (
            <div className="space-y-1.5 rounded-lg border border-paper-300 bg-paper-50 p-2.5 text-xs" data-pending-chat-dispatch="">
              {matchedPending.requirePrimaryCheckout && (
                <span
                  className="inline-block rounded px-1.5 py-0.5 font-medium"
                  style={{ backgroundColor: 'rgb(var(--z-yellow) / 0.16)', color: 'rgb(var(--z-yellow))' }}
                >
                  主工作树会话
                </span>
              )}
              {!auto && (
                <label className="block space-y-1 text-ink-600">
                  <span>预填草稿（创建后不自动发送，可先核对编辑）</span>
                  <textarea
                    aria-label="预填草稿"
                    rows={3}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </label>
              )}
            </div>
          )}
          {!project && (
            <ProjectSelect
              value={normalizedPid}
              emptyLabel={auto ? tr('sessions.matchProjectOrGlobalAutomatically') : tr('sessions.opcCoordinator')}
              onChange={(id) => {
                setPid(normalizeProjectId(id))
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
