import { MeetingIcon } from '../sessions/SessionIndicator'
import { useState, type ReactNode } from 'react'
import type { PipelineDetailDTO, PipelinePhaseDetailDTO, PipelineSliceDetailDTO } from '@zennotes/bridge-contract/pipelines'
import { diffDaysIso, isoDateLocal, type ScheduleTaskItem } from '@shared/schedule'
import { validateVaultRelativePath } from '@shared/vault-relocation'
import type { SavePipeline } from './PipelineWorkbench'

const pill = 'inline-block rounded bg-paper-200 px-2 py-0.5 text-xs text-ink-700'
const button = 'rounded border border-paper-300 px-2 py-1 text-xs hover:bg-paper-200 disabled:opacity-50'
const input = 'rounded border border-paper-300 bg-paper-100 px-2 py-1 text-xs'
export type Props = {inspect?:(phase:string,slice?:string)=>void; details?:boolean; pipeline: PipelineDetailDTO; tasks: ScheduleTaskItem[]; disabled: boolean; save: SavePipeline; openPath: (path: string) => void }

export function vaultNotePath(ref?: string): string | undefined {
  const path = ref?.replace(/^\.maxa\//, '')
  if (!path || /^[a-z][\w+.-]*:/i.test(path)) return
  try { validateVaultRelativePath(path); return path } catch { return }
}

function Doc({ path, children, openPath }: { path?: string; children: ReactNode; openPath: Props['openPath'] }): JSX.Element {
  const target = vaultNotePath(path)
  return target ? <button type="button" className="text-accent hover:underline" title={target} onClick={() => openPath(target)}>{children}</button> : <span>{children}</span>
}
function Copy({ text }: { text: string }): JSX.Element {
  return <button type="button" title={`复制 ${text}`} onClick={() => window.zen.clipboardWriteText(text)} className={button}><code>{text}</code> ⧉</button>
}
export function Notes({ pipeline, save, disabled }: Pick<Props, 'pipeline' | 'save' | 'disabled'>): JSX.Element {
  const [draft, setDraft] = useState<{ text: string; version: string }>()
  return <div className="grid gap-1">
    <label className="text-xs font-medium">人工备注<textarea rows={3} className={`${input} mt-1 block w-full`} value={draft?.text ?? pipeline.human_notes_markdown} disabled={disabled && !draft} readOnly={disabled}
      onChange={e => setDraft({ text: e.target.value, version: draft?.version ?? pipeline.version })} /></label>
    <button className={`${button} justify-self-start`} disabled={disabled || !draft} onClick={async () => {
      if (draft && await save({ action: 'update_human_notes', human_notes_markdown: draft.text }, draft.version)) setDraft(undefined)
    }}>保存备注</button>
  </div>
}
function ExternalWait({ pipeline, save, disabled }: Pick<Props, 'pipeline' | 'save' | 'disabled'>): JSX.Element {
  const wait = pipeline.external_wait
  const pending = ['external_wait','waiting_external'].includes(pipeline.status)
  const [base, setBase] = useState<string>()
  return <details open={pending || undefined} className="rounded border border-paper-300 p-2 text-xs">
    <summary className="cursor-pointer font-medium">外部审核{pending ? ' · 等待中' : wait?.outcome ? ` · ${wait.outcome}` : ''}</summary>
    {wait && <p className="my-2">{wait.provider} {wait.submission_ref} · {wait.submitted_at} → {wait.expected_by || '未定'} {wait.note}</p>}
    <form className="mt-2" onChange={() => setBase(cur => cur ?? pipeline.version)} onSubmit={async e => {
      e.preventDefault()
      const form = e.currentTarget, fields = new FormData(form)
      const text = (name: string) => String(fields.get(name) ?? '').trim()
      const note = text('note') || undefined
      const ok = await save(pending ? { action: 'update_external_wait', resolve: true, outcome: text('outcome'), note } : {
        action: 'update_external_wait', provider: text('provider'), submission_ref: text('submission_ref') || undefined,
        submitted_at: new Date(text('submitted_at')).toISOString(), expected_by: text('expected_by') ? new Date(text('expected_by')).toISOString() : undefined, note
      }, base ?? pipeline.version)
      if (ok) { setBase(undefined); form.reset() }
    }}><fieldset disabled={disabled} className="flex flex-wrap items-end gap-2">
      {pending ? <label>审核结果 <input name="outcome" required className={input} /></label> : <>
        <label>审核方 <input name="provider" required className={input} /></label>
        <label>提交编号 <input name="submission_ref" className={input} /></label>
        <label>提交时间 <input type="datetime-local" name="submitted_at" required className={input} /></label>
        <label>预计答复 <input type="datetime-local" name="expected_by" className={input} /></label>
      </>}
      <label>说明 <input name="note" className={input} /></label><button className={button}>{pending ? '完结审核' : '提交外部审核'}</button>
    </fieldset></form>
  </details>
}

function SliceRow({ slice, phase, pipeline, tasks, disabled, save, openPath, inspect }: Props & { slice: PipelineSliceDetailDTO; phase: PipelinePhaseDetailDTO }): JSX.Element {
  const { git_probe: git, spec_summary: spec, task_summary: task, meeting_summary: meeting } = slice
  const sliceRef = `${pipeline.slug}/${phase.id}/${slice.id}`
  const upstream = (slice.upstream_slices ?? []).map(ref => {
    const match = pipeline.phases.flatMap(p => p.slices.filter(s => ref === `${p.id}/${s.id}` || ref === `${pipeline.slug}/${p.id}/${s.id}` || (p.id === phase.id && ref === s.id)))
    const found = match[0] ?? pipeline.phases.flatMap(p => p.slices).find(s => s.id === ref)
    return { ref, ready: found?.kind === 'code' ? found.git_probe?.state === 'merged' : !!found && ['completed', 'accepted', 'merged'].includes(found.status) }
  })
  const mid = slice.gate_meeting_id || slice.dailies_meeting_id
  return <tr className="border-t border-paper-300 align-top">
    <th scope="row" className="p-2 text-left"><button onClick={()=>inspect?.(phase.id,slice.id)}>{slice.title || slice.id}</button><span className="font-normal text-ink-500">{slice.kind} · {slice.status}</span></th>
    <td className="space-y-1 p-2">
      {slice.kind === 'code' && <><div role="group" aria-label={`${slice.id} 确定性`}>{(['uphill', 'downhill'] as const).map(c => <button key={c} aria-pressed={slice.certainty === c} disabled={disabled || slice.certainty === c} className={`${button} aria-pressed:bg-accent/20`} onClick={() => void save({ action: 'set_slice_certainty', phase_id: phase.id, slice_id: slice.id, certainty: c })}>{c}</button>)}</div>
        {git && <div title={`${git.branch} ${git.head_sha ?? ''} · +${git.ahead_count}/−${git.behind_count}`}><span className={pill}>{git.state}</span> {slice.verified_sha ? git.matches_verified_sha ? 'HEAD = verified_sha' : 'HEAD ≠ verified_sha' : '尚未验证'}</div>}</>}
      {slice.kind === 'asset_pack' && <><span className={pill}>预算审批 · {slice.budget_approval?.status ?? '未声明'}</span>{slice.deliverables?.map(path => <div key={path}><Doc path={path} openPath={openPath}>{path}</Doc></div>)}</>}
      {slice.kind === 'integration' && <><span className={pill}>主工作区装配 · {upstream.length ? upstream.every(item => item.ready) ? '上游就绪' : '等待上游' : '未声明上游'}</span>{upstream.map(item => <div key={item.ref}>{item.ready ? '✓' : '○'} {item.ref}</div>)}</>}
    </td><td className="space-y-1 p-2">
      {task && <div>任务 {task.done}/{task.total} · 进行中 {task.in_progress} · 会议阻塞 {task.blocked_by_meeting_count} {task.tag && <Copy text={`--tag ${task.tag}`} />}</div>}
      {tasks.filter(t => t.pipeline_ref === sliceRef || (!t.pipeline_ref && t.tag === slice.task_tag)).map(t => <div key={`${t.tag}/${t.id}`}>#{t.id} <Doc path={t.plan_path} openPath={openPath}>计划</Doc> · <Doc path={t.todo_path} openPath={openPath}>TODO</Doc></div>)}
      {slice.spec_ref && <div><Doc path={spec?.path || slice.spec_ref} openPath={openPath}>规格 · {spec?.exists ? spec.status || '已关联' : '未找到'}</Doc></div>}
      {(meeting || mid) && <div><Doc path={meeting?.path || `meetings/${mid}.md`} openPath={openPath}><MeetingIcon type={meeting?.meeting_type} />{meeting?.meeting_type || mid} · {meeting?.verdict || meeting?.status || 'PENDING'}</Doc></div>}
    </td><td className="p-2 tabular-nums">↻ {slice.rework_count}/{slice.max_rework}</td>
  </tr>
}

export function PipelineOverview(props: Props): JSX.Element {
  const { pipeline: p, openPath, save, disabled } = props
  const current = p.phases.find(phase => phase.id === p.current_phase_id)
  const slices = p.phases.flatMap(phase => phase.slices)
  const a = p.appetite, plane = p.two_plane
  const days = a?.due_at ? diffDaysIso(isoDateLocal(new Date()), a.due_at.slice(0, 10)) : undefined
  const budget = a?.budget_days ?? (a?.started_at && a.due_at ? diffDaysIso(a.started_at.slice(0,10), a.due_at.slice(0,10)) : undefined)
  return <div className="space-y-3 p-3 text-ink-800" data-pipeline-overview={p.slug}>
    <article className="space-y-3 rounded-lg border border-paper-300 bg-paper-50 p-4" aria-label="续接卡">
      <div className="text-xs font-semibold text-ink-500">续接卡 · {current?.title || p.current_phase_id}</div>
      <h2 className="text-lg font-semibold"><Doc path={p.path} openPath={openPath}>{p.title}</Doc></h2>
      <div className="flex flex-wrap items-center gap-2"><span className={pill}>{p.status}</span><span className={pill}>{p.freeze_state}</span><span className={pill}>{plane.drift_state}</span>
        <span className={pill}>返工 {slices.reduce((n,s) => n + s.rework_count, 0)}/{Math.max(0, ...slices.map(s => s.max_rework))}{a?.circuit_breaker_tripped && ' · 已触发熔断'}</span>
        {a && <span className={pill}>Appetite · {days === undefined ? `${budget ?? '—'} 天预算` : days < 0 ? `逾期 ${-days} 天` : `剩余 ${days} 天`} {days !== undefined && budget != null && budget > 0 && <progress aria-label="已用预算" max={budget} value={Math.max(0, budget-days)} />}</span>}
      </div>
      <div className="text-xs text-ink-600">当前代码 {plane.current_code_sha?.slice(0,10) || '—'} · 基线代码 {plane.baseline_code_sha?.slice(0,10) || '—'} · 基线 Vault {plane.baseline_vault_sha?.slice(0,10) || '—'}</div>
      {plane.drift_state === 'code_rewound' && <section className="space-y-1 rounded bg-warning/20 p-2 text-sm"><strong>代码已回退{plane.rewound_acknowledged && '（已确认）'}</strong><div className="flex flex-wrap gap-2">
        <button className={button} disabled={disabled} onClick={() => void save({ action: 'resolve_code_rewound', mode: 'inspect_only' })}>仅排障保留当前规格</button>
        <button className={button} disabled={disabled} onClick={() => { if (window.confirm('在 maxa-vault 创建前向提交，回正平面 A 规格？代码分支不会更改。')) void save({ action: 'resolve_code_rewound', mode: 'restore_plane_a' }) }}>一键前向回正平面 A 规格</button>
      </div></section>}
      {p.rendered_card_markdown && <details className="text-xs text-ink-600">
        <summary className="cursor-pointer">查看磁盘上的续接卡原文</summary>
        <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-paper-200 p-2">{p.rendered_card_markdown}</pre>
      </details>}
      <div className="flex flex-wrap items-center gap-2 text-xs"><Copy text={`:Maxa Pipeline ${p.slug}`} /> {p.last_chat_save_id && <>关联会话 <Copy text={p.last_chat_save_id} /></>}</div>
      <ExternalWait {...props} />
    </article>
    {props.details && p.phases.map(phase => <section key={phase.id} className="overflow-x-auto rounded border border-paper-300">
      <h3 className="flex flex-wrap items-center gap-2 bg-paper-200 px-3 py-2 text-sm font-semibold"><button onClick={()=>props.inspect?.(phase.id)}>{phase.title || phase.id}</button> <span className={pill}>{phase.topology}</span>{phase.iterative_loop?.enabled && <span className={pill}>第 {phase.iterative_loop.current_iteration ?? 1}/{phase.iterative_loop.max_iterations} 轮</span>}
        {phase.join_gate && <Doc openPath={openPath} path={phase.meeting_summary?.path}>◆ JoinGate · {phase.meeting_summary?.verdict || phase.join_gate.verdict || 'PENDING'}</Doc>}
      </h3><table className="w-full text-xs"><thead><tr className="text-left text-ink-500">{['切片','交付状态','关联任务 / 规格 / 会议','返工'].map(label => <th className="p-2" key={label}>{label}</th>)}</tr></thead><tbody>{phase.slices.map(slice => <SliceRow key={slice.id} {...props} phase={phase} slice={slice} />)}</tbody></table>
    </section>)}
  </div>
}
