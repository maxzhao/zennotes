import { useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties } from 'react'
import { useProjectListPrefs } from '../lib/project-list-prefs'
import { projectTerminalApiBase, useProjectTerminal } from '../lib/project-terminal-state'
import { webWorkspace } from '../lib/web-workspace'
import { useWorktree } from './sessions/workbench'
import { change, enc, observeInstances, post, useRead } from './supervisor/feed'
import { Button } from './ui/Button'

interface WorktreeHost {
  host_id: string
  project_id: string
  project_name: string
  checkout: string
  unit: string
  pid: number | null
  rss_kb: number | null
  host_state: string
  execution_state: string
  started_at: string | null
  active_exec_key: string | null
  occupying_title: string | null
  occupying_save_id: string | null
  slot_count: number
  active_async_tasks: number
  last_error: string | null
  slots: Array<{ session_key: string; save_id: string | null; title: string | null; execution_state: string }>
}
export interface NvimInstance {
  instance_id: string
  name: string
  cwd: string
  project_id: string | null
  status: 'running' | 'stopped'
  pid: number | null
  attached: boolean
  unit: string | null
  created_at: string | null
  started_at: string | null
}

export const instanceURL = (id: string) => `${projectTerminalApiBase()}/nvim-instances/${enc(id)}`
const hostURL = (host: WorktreeHost) => `${projectTerminalApiBase()}/worktree-hosts/${enc(host.host_id)}`

export function useInstanceInventory(open: boolean) {
  const [revision, refresh] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (open) return observeInstances(refresh)
  }, [open])
  const base = projectTerminalApiBase()
  const { project } = useWorktree()
  // The ZenNotes vault ID can differ from the Supervisor ID. Until the
  // overview resolves, let znserver scope both requests by project slug.
  const supervisorProjectId = webWorkspace.scope === 'project' ? project?.project_id : undefined
  const suffix = supervisorProjectId ? `?project_id=${enc(supervisorProjectId)}` : ''
  const hosts = useRead<{ hosts: WorktreeHost[] }>(open ? `${base}/worktree-hosts${suffix}` : '', revision)
  const instances = useRead<{ instances: NvimInstance[] }>(open ? `${base}/nvim-instances${suffix}` : '', revision)
  if (!supervisorProjectId) return { hosts, instances, refresh }
  // Older supervisors may ignore the query or return vault-keyed rows.
  const matches = (row: { project_id: string | null }) =>
    row.project_id === supervisorProjectId || row.project_id === webWorkspace.projectId
  return {
    hosts: { ...hosts, data: hosts.data && { hosts: (hosts.data.hosts ?? []).filter(matches) } },
    instances: { ...instances, data: instances.data && { instances: (instances.data.instances ?? []).filter(matches) } },
    refresh,
  }
}
type Inventory = ReturnType<typeof useInstanceInventory>

function Status({ value }: { value: string }) {
  const color =
    value === 'failed'
      ? 'bg-danger/10 text-danger'
      : value === 'running'
        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
        : value === 'waiting_ask' || value === 'restarting'
          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
          : 'bg-paper-200 text-ink-700'
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${color}`}>{value}</span>
}

function HostDetails({ host }: { host: WorktreeHost }) {
  const [revision, refresh] = useReducer((n: number) => n + 1, 0)
  const { data, error } = useRead<{ lines: number; logs: string }>(
    `${hostURL(host)}/logs?lines=100`,
    revision,
  )
  return (
    <div className="mt-3 space-y-2 border-t border-paper-300 pt-3 text-xs text-ink-700">
      <p>
        宿主 {host.host_id} · 项目 {host.project_id} · {host.unit} · 启动于 {host.started_at || '—'}
      </p>
      <p>
        宿主状态 {host.host_state} · 执行状态 {host.execution_state} · 执行键 {host.active_exec_key || '—'} ·
        存档 {host.occupying_save_id || '—'}
      </p>
      <h4 className="font-semibold">常驻 slots</h4>
      <ul className="space-y-1 font-mono">
        {host.slots?.length ? (
          host.slots.map((slot) => (
            <li key={slot.session_key}>
              {[slot.title, slot.session_key, slot.save_id, slot.execution_state].filter(Boolean).join(' · ')}
            </li>
          ))
        ) : (
          <li>暂无常驻会话</li>
        )}
      </ul>
      <div className="flex items-center justify-between">
        <h4 className="font-semibold">日志 · 最近 100 行</h4>
        <Button onClick={refresh}>刷新日志</Button>
      </div>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <pre
        tabIndex={0}
        className="max-h-56 overflow-auto overscroll-contain whitespace-pre-wrap rounded-lg bg-paper-200 p-3 font-mono leading-relaxed [overflow-wrap:anywhere]"
      >
        {data?.logs || (data ? '暂无日志' : error ? '' : '读取中…')}
      </pre>
    </div>
  )
}

function HostRow({ host, close }: { host: WorktreeHost; close: () => void }) {
  const [expanded, expand] = useState(false)
  const state = ['restarting', 'failed'].includes(host.host_state)
    ? host.host_state
    : host.execution_state || host.host_state
  return (
    <article
      className={`flex min-w-0 flex-col gap-3 rounded-xl border border-paper-300 bg-paper-50 p-4${expanded ? ' col-span-full' : ''}`}
    >
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 truncate font-semibold" title={host.project_name || host.project_id}>
            {host.project_name || host.project_id}
          </h3>
          <Status value={state} />
        </div>
        {host.occupying_title && (
          <p className="truncate text-xs text-ink-700" title={host.occupying_title}>
            占用：{host.occupying_title}
          </p>
        )}
        <p className="truncate font-mono text-xs text-ink-700" title={host.checkout}>
          {host.checkout}
        </p>
        <p className="text-xs tabular-nums text-ink-600">
          PID {host.pid ?? '—'} · {host.rss_kb == null ? '—' : `${(host.rss_kb / 1024).toFixed(1)} MB`} ·{' '}
          {host.slot_count} slots · {host.active_async_tasks} 个异步任务
        </p>
        {host.last_error && (
          <p className="line-clamp-2 text-xs text-danger" title={host.last_error}>
            {host.last_error}
          </p>
        )}
      </div>
      <div className="mt-auto flex flex-wrap gap-2 pt-1">
        <Button aria-expanded={expanded} onClick={() => expand(!expanded)}>
          详情 / 日志
        </Button>
        <Button onClick={close}>关闭</Button>
      </div>
      {expanded && <HostDetails host={host} />}
    </article>
  )
}

type Action =
  | { kind: 'close'; host: WorktreeHost }
  | { kind: 'create' }
  | { kind: 'rename' | 'delete'; instance: NvimInstance }
  | { kind: 'stop'; id: string | null; name: string }

const titles = {
  close: '关闭工作树会话宿主',
  create: '新建实例',
  rename: '重命名实例',
  delete: '删除实例',
  stop: '停止实例',
}
const field =
  'mt-1 block w-full min-w-0 rounded-md border border-paper-300 bg-paper-50 px-3 py-2 text-ink-900'

function DirectoryFields() {
  const { overview, tree, project } = useWorktree()
  const options = (overview?.fleet ?? []).flatMap((p) =>
    (p.checkouts ?? [])
      .filter((c) => c.available)
      .map((c) => ({
        path: c.path,
        projectId: p.project_id,
        label: `${p.alias || p.name || p.project_id} · ${c.path}`,
      })),
  )
  const [chosen, choose] = useState<string>()
  const current = options.find((o) => o.path === tree?.path && o.projectId === project?.project_id)
  const path = chosen ?? current?.path ?? ''
  const selected = options.find((o) => o.path === path)
  return (
    <>
      <label className="block">
        工作目录
        <select className={field} value={path} onChange={(event) => choose(event.target.value)}>
          {options.map((option) => (
            <option key={option.path} value={option.path}>
              {option.label}
            </option>
          ))}
          <option value="">自定义工作目录</option>
        </select>
      </label>
      {selected ? (
        <>
          <input type="hidden" name="project_id" value={selected.projectId} />
          <input type="hidden" name="cwd" value={selected.path} />
        </>
      ) : (
        <label className="block">
          自定义工作目录
          {webWorkspace.scope === 'project' && webWorkspace.projectId && (
            <input type="hidden" name="project_id" value={webWorkspace.projectId} />
          )}
          <input className={field} name="cwd" required pattern=".*\S.*" placeholder="/path/to/worktree" />
        </label>
      )}
      <label className="flex items-center gap-2">
        <input name="attach" type="checkbox" defaultChecked />
        立即连接
      </label>
    </>
  )
}

export function InstanceDialog({
  action,
  close,
  refresh,
}: {
  action: Action
  close: () => void
  refresh: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const host = action.kind === 'close' ? action.host : null
  const active = host && ['running', 'waiting_ask'].includes(host.execution_state)
  async function submit(form: FormData, force = false) {
    if (busy) return
    setBusy(true)
    setError('')
    const name = String(form.get('name') ?? '').trim()
    const terminal = useProjectTerminal.getState
    try {
      switch (action.kind) {
        case 'close':
          await post(`${hostURL(action.host)}/close`, { force })
          break
        case 'create': {
          const { instance } = await post<{ instance: NvimInstance }>(
            `${projectTerminalApiBase()}/nvim-instances`,
            {
              name,
              cwd: String(form.get('cwd')).trim(),
              project_id: form.get('project_id') ?? undefined,
            },
          )
          if (form.has('attach')) terminal().connect(instance.instance_id, instance.name)
          break
        }
        case 'rename':
          await change(instanceURL(action.instance.instance_id), 'PATCH', { name })
          break
        case 'delete':
          await change(instanceURL(action.instance.instance_id), 'DELETE')
          if (terminal().target?.id === action.instance.instance_id) terminal().disconnect()
          break
        case 'stop':
          await post(
            action.id
              ? `${instanceURL(action.id)}/stop`
              : `${projectTerminalApiBase()}/project-terminal/close`,
            {},
          )
          if (terminal().target?.id === action.id) terminal().disconnect()
      }
      refresh()
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  const title = titles[action.kind]
  const editing = action.kind === 'create' || action.kind === 'rename'
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) close()
      }}
      className="m-auto max-h-[90dvh] w-[min(92vw,28rem)] overflow-y-auto overscroll-contain rounded-xl border border-paper-300 bg-paper-100 p-5 text-sm text-ink-900 shadow-xl backdrop:bg-black/50"
    >
      <form
        className="space-y-4 [overflow-wrap:anywhere]"
        onSubmit={(event) => {
          event.preventDefault()
          const submitter = (event.nativeEvent as SubmitEvent).submitter
          void submit(new FormData(event.currentTarget), submitter?.getAttribute('value') === 'force')
        }}
      >
        <h2 className="text-base font-semibold">{title}</h2>
        {host && (
          <>
            <p>
              {host.project_name || host.project_id} · {host.checkout}
            </p>
            {active ? (
              <p>
                当前占用会话：《
                {host.occupying_title || host.occupying_save_id || host.active_exec_key || '未命名会话'}
                》。强制终止会中断当前任务。
              </p>
            ) : (
              <p>确认关闭该宿主及其 {host.slot_count} 个常驻 slot？</p>
            )}
          </>
        )}
        {editing && (
          <label className="block">
            实例名称
            <input
              className={field}
              required
              maxLength={80}
              pattern=".*\S.*"
              name="name"
              defaultValue={action.kind === 'rename' ? action.instance.name : ''}
            />
          </label>
        )}
        {action.kind === 'create' && <DirectoryFields />}
        {action.kind === 'delete' && (
          <p>
            确认删除「{action.instance.name}」？
            {action.instance.status === 'running' && '实例正在运行，删除将中断连接，未保存的内容可能丢失。'}
          </p>
        )}
        {action.kind === 'stop' && <p>确认停止「{action.name}」？未保存的内容可能丢失。</p>}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={busy} onClick={close}>
            取消
          </Button>
          <Button type="submit" disabled={busy} variant={editing || host ? 'primary' : 'danger'}>
            {host
              ? '优雅关闭'
              : action.kind === 'create'
                ? '创建'
                : action.kind === 'rename'
                  ? '保存'
                  : action.kind === 'stop'
                    ? '确认停止'
                    : '确认删除'}
          </Button>
          {active && (
            <Button type="submit" value="force" disabled={busy} variant="danger">
              强制终止
            </Button>
          )}
        </div>
      </form>
    </dialog>
  )
}

export function InstanceList({ hosts, instances, refresh }: Inventory) {
  const [action, setAction] = useState<Action>()
  const [starting, setStarting] = useState('')
  const [error, setError] = useState('')
  const connect = useProjectTerminal((s) => s.connect)
  const connectedId = useProjectTerminal((s) => s.connected && s.target?.id)
  const cardSize = useProjectListPrefs((s) => s.cardSize)
  const gridStyle = { '--zn-card-min': `${Math.max(cardSize, 240)}px` } as CSSProperties
  async function start(id: string) {
    setStarting(id)
    setError('')
    try {
      await post(`${instanceURL(id)}/start`, {})
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setStarting('')
    }
  }
  const rows = instances.data?.instances ?? []
  const trees = hosts.data?.hosts ?? []
  // The occupant can change while the confirmation dialog is open.
  const confirmingHost = action?.kind === 'close' && trees.find((h) => h.host_id === action.host.host_id)
  return (
    <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-3 text-sm [overflow-wrap:anywhere] sm:p-5">
      <section aria-label="工作树会话宿主" className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 px-1">
          <h2 className="font-semibold">工作树会话宿主</h2>
          <span className="text-xs text-ink-600">{trees.length} · 只读监控，不提供终端连接</span>
        </div>
        {hosts.error && (
          <p className="px-1 text-danger" role="alert">
            {hosts.error}
          </p>
        )}
        {!trees.length && !hosts.error && (
          <p className="rounded-xl border border-paper-300 bg-paper-50 px-4 py-4 text-ink-600">
            {hosts.data ? '暂无工作树宿主' : '读取中…'}
          </p>
        )}
        {!!trees.length && (
          <div className="zn-project-grid" data-terminal-grid="hosts" style={gridStyle}>
            {trees.map((host) => (
              <HostRow key={host.host_id} host={host} close={() => setAction({ kind: 'close', host })} />
            ))}
          </div>
        )}
      </section>
      <section aria-label="独立 Neovim 实例" className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 px-1">
          <h2 className="font-semibold">独立 Neovim 实例</h2>
          <span className="text-xs text-ink-600">
            {rows.length} · {rows.filter((i) => i.status === 'running').length} 个运行中
          </span>
          <Button className="ml-auto" variant="primary" onClick={() => setAction({ kind: 'create' })}>
            + 新建实例
          </Button>
        </div>
        {(error || instances.error) && (
          <p className="px-1 text-danger" role="alert">
            {error || instances.error}
          </p>
        )}
        {!rows.length && !instances.error && (
          <p className="rounded-xl border border-paper-300 bg-paper-50 px-4 py-4 text-ink-600">
            {instances.data ? '暂无独立实例' : '读取中…'}
          </p>
        )}
        {!!rows.length && (
          <div className="zn-project-grid" data-terminal-grid="instances" style={gridStyle}>
            {rows.map((instance) => {
              const { instance_id: id, name, status, attached, cwd, pid } = instance
              return (
                <article
                  key={id}
                  className="flex min-w-0 flex-col gap-3 rounded-xl border border-paper-300 bg-paper-50 p-4"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="min-w-0 truncate font-semibold" title={name}>
                        {name}
                      </h3>
                      <Status value={status} />
                      {pid && <span className="text-xs text-ink-600">PID {pid}</span>}
                      {attached && (
                        <span className="text-xs text-accent">{connectedId === id ? '当前连接' : '已连接'}</span>
                      )}
                    </div>
                    <p className="truncate font-mono text-xs text-ink-700" title={cwd}>
                      {cwd}
                    </p>
                    <p className="text-xs text-ink-600">
                      {instance.project_id || '自定义目录'} ·{' '}
                      {instance.started_at
                        ? `启动于 ${instance.started_at}`
                        : `创建于 ${instance.created_at || '—'}`}
                    </p>
                  </div>
                  <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                    <Button variant="primary" onClick={() => connect(id, name)}>
                      {connectedId === id ? '返回终端' : '连接'}
                    </Button>
                    {status === 'running' ? (
                      <Button onClick={() => setAction({ kind: 'stop', id, name })}>停止</Button>
                    ) : (
                      <Button disabled={!!starting} onClick={() => void start(id)}>
                        {starting === id ? '启动中…' : '启动'}
                      </Button>
                    )}
                    <Button onClick={() => setAction({ kind: 'rename', instance })}>重命名</Button>
                    <Button
                      variant="ghost"
                      className="text-danger"
                      onClick={() => setAction({ kind: 'delete', instance })}
                    >
                      删除
                    </Button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>
      {confirmingHost && (
        <InstanceDialog
          action={{ kind: 'close', host: confirmingHost }}
          close={() => setAction(undefined)}
          refresh={refresh}
        />
      )}
      {action && action.kind !== 'close' && (
        <InstanceDialog action={action} close={() => setAction(undefined)} refresh={refresh} />
      )}
    </div>
  )
}
