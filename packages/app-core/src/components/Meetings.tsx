import { MeetingIcon } from './sessions/SessionIndicator'
import { createSession } from './sessions/navigation'
import { useState } from 'react'
import type { MandateRun, MeetingPack, SupervisorProject } from '@zennotes/bridge-contract/supervisor'
import { Empty, openHost, ProjectSelect, TreeSelect, usePlane } from './supervisor/controls'
import { IconSelect } from './supervisor/IconSelect'
import { CopyButton } from './CopyButton'
import { query, useRead } from './supervisor/feed'

export function roleTag(role?: string | null) {
  return role ? `@${role.replace(/^@/, '')}` : ''
}

export function MeetingForm({
  initial,
  checkout,
  close,
}: {
  initial?: SupervisorProject
  checkout?: string
  close: () => void
}) {
  const { project, data } = usePlane()
  const [pid, select] = useState(initial?.project_id ?? '')
  const owner = project ?? data.fleet.find((p) => p.project_id === pid)
  return (
    <>
      {!project && <ProjectSelect value={pid} onChange={select} />}
      {(owner || (!project && pid === '')) && (
        <MeetingEditor
          key={owner?.project_id ?? '__global__'}
          p={owner}
          initial={owner && initial?.project_id === owner.project_id ? checkout : undefined}
          close={close}
        />
      )}
    </>
  )
}
function MeetingEditor({ p, initial, close }: { p?: SupervisorProject; initial?: string; close: () => void }) {
  const { base, busy, run } = usePlane()
  const catalog = useRead<{ items: MeetingPack[] }>(
    query(`${base}/meetings/catalog`, { project_id: p ? (p.zennotes_slug || p.project_id) : '__global__' }),
  )
  const packs = catalog.data?.items ?? []
  const [type, choose] = useState('')
  const [path, setPath] = useState(initial || p?.project_root || '')
  const [optional, select] = useState<string[]>([])
  const defaultPack = packs.find((item) => item.type === 'default') ?? packs[0]
  const pack = type ? packs.find((item) => item.type === type) : defaultPack
  const tree = p?.checkouts.find((c) => c.path === path)
  const restricted = p?.automation_tier === 'observe'
  const disabled = busy || !pack || (p ? !p.enabled || !p.available || restricted || !tree?.available : false)
  return (
    <form
      className="sv-stack"
      aria-label="新建多角色会议"
      onSubmit={(e) => {
        e.preventDefault()
        if (disabled || !pack) return
        run(async () => {
          await createSession(
            base,
            {
              scope: p ? 'project' : 'global',
              ...(p ? { project_id: p.project_id, checkout: path } : {}),
              session_kind: 'meeting',
              meeting_type: pack.type,
              members: pack.seats.filter((s) => !s.optional || optional.includes(s.role)).map((s) => s.role),
            },
            close,
          )
          return '会议已创建'
        })
      }}
    >
      <Empty loading={!catalog.data} error={catalog.error} empty={!packs.length} hint="暂无可用会议类型" />
      {!!packs.length && (
        <IconSelect
          label="会议类型"
          required
          value={pack?.type ?? ''}
          placeholder="请选择会议类型"
          options={packs.map((item) => ({
            value: item.type,
            label: item.display_name?.trim() || item.type,
            icon: <MeetingIcon type={item.type} icon={item.icon} size={16} />,
          }))}
          onChange={(nextType) => {
            choose(nextType)
            select([])
          }}
        />
      )}
      {pack && (
        <section className="sv-stack">
          <div className="sv-row">
            <MeetingIcon type={pack.type} icon={pack.icon} /><strong>{pack.display_name}</strong>
            <span className="sv-meeting-tag">
              {pack.require_human_verdict ? '需人工最终裁决' : '无需人工最终裁决'}
            </span>
          </div>
          {pack.description && <p>{pack.description}</p>}
          <small>主持：{roleTag(pack.manager_role)}</small>
          <p>
            默认席位：
            {pack.seats
              .filter((s) => !s.optional)
              .map((s) => roleTag(s.role))
              .join('、') || '无固定席位'}
          </p>
          {pack.seats.some((s) => s.optional) && (
            <fieldset className="sv-stack">
              <legend>可选席位</legend>
              {pack.seats
                .filter((s) => s.optional)
                .map((s) => (
                  <label key={s.role}>
                    <input
                      type="checkbox"
                      checked={optional.includes(s.role)}
                      onChange={(e) =>
                        select(
                          e.target.checked ? [...optional, s.role] : optional.filter((r) => r !== s.role),
                        )
                      }
                    />
                    {roleTag(s.role)} {s.mandate}
                  </label>
                ))}
            </fieldset>
          )}
        </section>
      )}
      {p && <TreeSelect project={p} value={path} onChange={setPath} />}
      {restricted && <p className="sv-warn">只读观察项目，升级授权后可发起会议。</p>}
      <button className="sv-primary" disabled={disabled}>
        {busy ? '正在创建会议…' : '创建会议'}
      </button>
    </form>
  )
}

export function meetingResult(run?: MandateRun) {
  const parts = [run, run?.meta, run?.receipt, run?.receipt?.meta]
  return {
    type: parts.find((p) => p?.meeting_type)?.meeting_type,
    verdict: parts.find((p) => p?.verdict)?.verdict,
    minutes: parts.find((p) => p?.minutes_path)?.minutes_path,
  }
}

// Host note paths are vault-relative. Never pass an arbitrary worker path to openNoteInPane.
export function minutesNote(path: string, p?: SupervisorProject) {
  let relative: string
  if (p) {
    const root = [p.project_root, ...p.checkouts.map((c) => c.path)].find((root) =>
      path.startsWith(`${root}/.maxa/meetings/`),
    )
    relative = (root ? path.slice(root.length + 1) : path).replace(/^\.maxa\//, '')
  } else {
    const globalAbs = path.match(/\/\.maxa\/(meetings\/[^/\\]+\.md)$/)
    relative = globalAbs ? globalAbs[1] : path.replace(/^\.maxa\//, '')
  }
  if (
    !relative.startsWith('meetings/') ||
    !relative.endsWith('.md') ||
    /[\\?#%\x00-\x1f]/.test(relative) ||
    relative.split('/').some((part) => !part || part === '..' || part === '.')
  )
    return
  return relative
}
export function MinutesLink({
  path,
  owner,
  thread,
}: {
  path?: string | null
  owner?: SupervisorProject
  thread?: string | null
}) {
  const { project, switchTo } = usePlane()
  if (!path) return null
  const note = minutesNote(path, owner)
  if (!note) return null
  const isGlobal = !owner
  const local = isGlobal ? !project : project?.project_id === owner.project_id
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        className="sv-link"
        title={note}
        disabled={isGlobal ? !local : !local && !owner.zennotes_slug}
        onClick={() => {
          if (local) openHost(note)
          else if (owner) switchTo(owner, 'home', thread ?? '', note)
        }}
      >
        查看会议纪要
      </button>
      <CopyButton value={note} label="纪要路径" />
      {thread && <CopyButton value={`session_key:${thread}`} label="会议会话 ID" text="ID" />}
    </span>
  )
}
