import { useContext, useEffect, useRef, useState } from 'react'
import type {
  PipelineDetailDTO,
  PipelinePhaseDetailDTO,
  PipelineSliceDetailDTO,
} from '@zennotes/bridge-contract/pipelines'
import type { MandateRun, RunSummary } from '@zennotes/bridge-contract/supervisor'
import { isoDateLocal, type GanttZoom, type ScheduleSnapshot } from '@shared/schedule'
import { PipelineOverview, type Props } from './PipelineOverview'
import { pipelineTimelineRange } from './pipeline-phase-schedule'
import { ScheduleGantt, ganttRange } from './ScheduleGantt'
import {
  newThread,
  sendMessage,
  usePlane,
  useResource,
  PlaneContext,
  Choices,
  when,
} from '../supervisor/controls'
import { Detail } from '../supervisor/Approvals'
import { WorktreeDiff } from '../supervisor/WorktreeDiff'
import { openApprovals, openChatTab } from '../sessions/navigation'
import { CopyButton } from '../CopyButton'
import { LoadMoreBar, usePages } from '../supervisor/LoadMoreBar'
import { enc } from '../supervisor/feed'
const button =
  'rounded border border-paper-300 px-3 py-1 text-xs hover:bg-paper-200 aria-pressed:bg-accent/15 aria-pressed:text-accent disabled:opacity-50'
const empty: ScheduleSnapshot = { tasks: [], meetings: [], tag: '', tags: [], current_tag: '' }
function Deadline({ until }: { until: string }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])
  const minutes = Math.ceil((Date.parse(until) - now) / 60000)
  if (!Number.isFinite(minutes)) return null
  return (
    <strong className="text-warning">
      外部等待 · {minutes > 0 ? '剩余' : '超时'} {Math.abs(minutes)} 分钟
    </strong>
  )
}
export function PipelineCanvas(props: Props) {
  const { pipeline: p, openPath, disabled, save } = props
  const plane = useContext(PlaneContext)
  const [view, choose] = useState('泳道拓扑')
  const [zoom, setZoom] = useState<GanttZoom>('month')
  const [node, select] = useState<{ phase: string; slice?: string }>()
  const [tab, setTab] = useState('notes')
  const [draft, edit] = useState<{ text: string; version: string }>()
  const today = isoDateLocal(new Date())
  const extent = pipelineTimelineRange(p, today),
    base = ganttRange(zoom, today, 1)
  const from = extent && extent.from < base.from ? extent.from : base.from
  const to = extent && extent.to > base.to ? extent.to : base.to
  const inspect = (phase: string, slice?: string) => {
    select({ phase, slice })
    setTab('notes')
  }
  const phase = p.phases.find((n) => n.id === node?.phase)
  const slice = phase?.slices.find((s) => s.id === node?.slice)
  const owner = plane?.project
  const checkout = owner?.checkouts.find((c) =>
    slice?.workspace
      ? c.label === slice.workspace || c.path === slice.workspace
      : slice?.branch
        ? c.branch === slice.branch
        : c.is_primary || c.path === owner.project_root,
  )
  const cards = plane?.data.needs_you.filter((c) => {
    if (
      !['meeting_verdict', 'pipeline_blocked'].includes(c.kind) ||
      (owner && c.project_id !== owner.project_id)
    )
      return false
    const mandate = plane.data.active_mandates.find((m) => m.id === c.mandate_id)?.value
    return (
      String(
        c.prompt.pipeline_ref ||
          c.prompt.pipeline_slug ||
          mandate?.pipeline_ref ||
          mandate?.pipeline_slug ||
          '',
      ).split('/')[0] === p.slug
    )
  })
  const drawer = useRef<HTMLElement>(null)
  useEffect(() => {
    if (node) drawer.current?.focus()
  }, [node])
  const canWake = !!plane && (!owner || !!checkout?.available) && !plane.busy && !disabled
  function wake(withNote: boolean) {
    if (!canWake || !plane) return
    plane.run(async () => {
      if (withNote) {
        if (
          !draft ||
          !(await save({ action: 'update_human_notes', human_notes_markdown: draft.text }, draft.version))
        )
          return ''
        edit(undefined)
      }
      try {
        const thread = await newThread(
          plane.base,
          owner?.project_id,
          checkout?.path,
          '@orchestrator',
          '流水线 · ' + p.title,
        )
        await sendMessage(plane.base, thread.thread_key, {
          text: '/advance 请核对流水线状态与最新人工备注后继续',
          pipeline_slug: p.slug,
          project_id: owner?.project_id,
          checkout: checkout?.path,
        })
        return withNote ? '已保存备注并提交唤醒' : '已提交唤醒'
      } catch (error) {
        if (withNote) throw Error('人工备注已保存，唤醒未确认，请检查运行记录。')
        throw error
      }
    })
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-paper-300 p-3 text-xs">
        {['泳道拓扑', '切片甘特', '切片明细表'].map((label) => (
          <button key={label} className={button} aria-pressed={view === label} onClick={() => choose(label)}>
            {label}
          </button>
        ))}
        {p.external_wait?.expected_by && !p.external_wait.resolved_at && (
          <Deadline until={p.external_wait.expected_by} />
        )}
        <button className={button + ' ml-auto'} disabled={!canWake} onClick={() => wake(false)}>
          唤醒推进
        </button>
        <button className={button} onClick={() => inspect(p.current_phase_id)}>
          追加人工备注并唤醒
        </button>
      </div>
      {cards?.map((c) => (
        <div className="sv shrink-0" style={{ height: 'auto', flex: 'none' }} key={c.request_id}>
          <Detail
            card={c}
            review={c.kind === 'meeting_verdict' ? () => openApprovals(c.request_id) : undefined}
          />
        </div>
      ))}
      <PipelineOverview {...props} inspect={inspect} details={view === '切片明细表'} />
      {view === '泳道拓扑' && (
        <section aria-label="流水线泳道" className="space-y-3 px-3 pb-4">
          {p.phases.map((n) => (
            <article key={n.id} className="rounded-lg border border-paper-300 p-3">
              <button className="mb-3 font-semibold hover:text-accent" onClick={() => inspect(n.id)}>
                {n.title || n.id} · {n.topology} · {n.status}
              </button>
              <div className={n.topology === 'fan_out' ? 'flex flex-wrap gap-2' : 'grid gap-2'}>
                {n.slices.map((s) => (
                  <button
                    key={s.id}
                    className="flex min-w-36 flex-1 flex-col gap-1 rounded-lg bg-paper-200 p-3 text-left text-sm hover:bg-paper-300"
                    onClick={() => inspect(n.id, s.id)}
                  >
                    {s.title || s.id}
                    <small>
                      {s.status} · {s.kind} · ↻{s.rework_count}/{s.max_rework}
                    </small>
                    {s.git_probe && (
                      <small>
                        {s.git_probe.branch} · {s.git_probe.state}
                      </small>
                    )}
                  </button>
                ))}
              </div>
              {n.join_gate && (
                <button className="mt-3 text-xs text-accent" onClick={() => inspect(n.id)}>
                  ◆ JoinGate · {n.meeting_summary?.verdict || n.join_gate.verdict || 'PENDING'}
                </button>
              )}
            </article>
          ))}
        </section>
      )}
      {view === '切片甘特' && (
        <div className="flex min-h-[24rem] flex-1 flex-col">
          <div className="flex gap-1 px-3">
            {(['week', 'month', 'quarter'] as const).map((v, i) => (
              <button key={v} aria-pressed={zoom === v} className={button} onClick={() => setZoom(v)}>
                {['周', '月', '季度'][i]}
              </button>
            ))}
          </div>
          <ScheduleGantt
            inspect={inspect}
            pipeline={p}
            anchor={today}
            navigation={0}
            zoom={zoom}
            from={from}
            to={to}
            today={today}
            snapshot={empty}
            openMeeting={(m) => openPath(m.path)}
            openPath={openPath}
            moveTask={() => {}}
            toggleChecklist={() => {}}
          />
        </div>
      )}
      {node && (
        <aside
          ref={drawer}
          aria-label="节点检查"
          tabIndex={-1}
          onKeyDown={(e) => {
            if (e.key === 'Escape') select(undefined)
          }}
          className="sv fixed inset-y-0 right-0 z-40 w-[min(560px,100vw)] shadow-xl"
        >
          <div className="sv-row p-3">
            <h2 className="sv-grow">{slice?.title || phase?.title || p.title}</h2>
            <CopyButton
              value={slice ? `${p.slug}/${phase?.id ?? ''}/${slice.id}` : phase ? `${p.slug}/${phase.id}` : p.slug}
              label="节点引用"
              text="ref"
            />
            <button aria-label="关闭节点检查" onClick={() => select(undefined)}>
              ×
            </button>
          </div>
          <div className="sv-stack min-h-0 overflow-auto p-3">
            <Choices
              labels={{
                notes: '节点契约与人工批注',
                logs: '关联会话与运行日志',
                diff: 'Worktree Git Diff 与终端',
              }}
              value={tab}
              onChange={setTab}
            />
            {tab === 'notes' ? (
              <>
                <pre>{JSON.stringify(slice || phase, null, 2)}</pre>
                <label>
                  人工备注
                  <textarea
                    aria-label="人工备注"
                    rows={6}
                    value={draft?.text ?? p.human_notes_markdown ?? ''}
                    onChange={(e) => edit({ text: e.target.value, version: draft?.version ?? p.version })}
                  />
                </label>
                <div className="sv-row">
                  <button
                    disabled={!draft || disabled}
                    onClick={async () => {
                      if (
                        draft &&
                        (await save(
                          { action: 'update_human_notes', human_notes_markdown: draft.text },
                          draft.version,
                        ))
                      )
                        edit(undefined)
                    }}
                  >
                    仅保存备注
                  </button>
                  <button disabled={!draft || !canWake} onClick={() => wake(true)}>
                    保存并唤醒流水线
                  </button>
                </div>
              </>
            ) : tab === 'logs' ? (
              <>
                <Sessions pipeline={p} phase={phase} slice={slice} />
                {plane ? <Logs key={checkout?.path} checkout={checkout?.path} /> : '运行服务未连接'}
              </>
            ) : owner && checkout ? (
              <WorktreeDiff projectId={owner.project_id} checkout={checkout.path} />
            ) : (
              '此节点没有匹配的授权工作树'
            )}
          </div>
        </aside>
      )}
    </>
  )
}
function Sessions({
  pipeline,
  phase,
  slice,
}: {
  pipeline: PipelineDetailDTO
  phase?: PipelinePhaseDetailDTO
  slice?: PipelineSliceDetailDTO
}) {
  const driver = pipeline.driver_save_id || pipeline.last_chat_save_id
  const meeting = slice?.meeting_summary?.chat_save_id || phase?.meeting_summary?.chat_save_id
  return (
    <div className="sv-row flex-wrap">
      {driver && (
        <span className="inline-flex items-center gap-1">
          <button onClick={() => openChatTab(driver)}>打开驱动会话</button>
          <CopyButton value={driver} label="驱动会话 save_id" />
        </span>
      )}
      {meeting && (
        <span className="inline-flex items-center gap-1">
          <button onClick={() => openChatTab(meeting)}>打开关联会议</button>
          <CopyButton value={meeting} label="会议 save_id" />
        </span>
      )}
    </div>
  )
}
function Logs({ checkout }: { checkout?: string }) {
  const { project } = usePlane()
  const [id, select] = useState('')
  const page = usePages<RunSummary>('/runs', {
    project_id: project?.project_id ?? '__global__',
    checkout,
    limit: '30',
  })
  const row = page.items.find((item) => item.run_id === id) ?? page.items[0]
  const detail = useResource<MandateRun>(row && page.fresh ? '/runs/' + enc(row.run_id) : '')
  return (
    <>
      <h3>工作树运行记录</h3>
      {page.error ||
        page.items.map((r) => (
          <button key={r.run_id} aria-pressed={r === row} onClick={() => select(r.run_id)}>
            {when(r.started_at)} · {r.summary || r.status}
          </button>
        ))}
      <LoadMoreBar page={page} />
      {row && (
        <div className="sv-row flex-wrap gap-1">
          <CopyButton value={row.run_id} label="run_id" text="run_id" />
          <CopyButton value={row.thread_key} label="thread_key" text="thread_key" />
          {row.thread_key && <button onClick={() => openChatTab(row.thread_key!)}>打开运行会话</button>}
        </div>
      )}
      <pre>{detail.error || detail.data?.log_redacted || '暂无日志'}</pre>
    </>
  )
}
