import { useState } from 'react'
import {
  BundleError,
  type BundleInfo,
  type Decision,
  type Mark,
  type MarkMutation,
  type ReviewAction,
  type ReviewMutation
} from '@zennotes/bridge-contract/bundles'
const decisions: Record<Decision, string> = { approve: '通过', revise: '需修改', reject: '拒绝' }
const reasons: Record<string, string> = {
  rev: '评审已更新，请核对后重试。',
  manifest_changed: '清单已变化，请重新核对。',
  scope_changed: '评审范围已变化，请确认新范围。',
  asset_changed: '资产已变化，请重新试听或查看。',
  marks_changed: '标注已变化，请核对最新标注。'
}
const button =
  'rounded border border-paper-300 px-2 py-1 text-sm hover:bg-paper-200 disabled:opacity-50'
const field = 'w-full rounded border border-paper-300 bg-paper-50 p-2 text-sm'
type Props = {
  id: string
  hidden: boolean
  info: BundleInfo
  selected: string
  select: (id: string) => void
  writable: boolean
  previewCurrent: boolean
  review: (input: ReviewMutation) => Promise<void>
  mark: (input: MarkMutation) => Promise<unknown>
  dirty: (value: boolean) => void
}
export function ReviewPanel({
  id,
  hidden,
  info,
  selected,
  select,
  writable,
  previewCurrent,
  review,
  mark,
  dirty
}: Props) {
  const [notes, setNotes] = useState<Record<string, string>>({}),
    [bundleNote, setBundleNote] = useState<string | null>(null)
  const [markEdits, setMarkEdits] = useState<Record<string, string>>({})
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const config = info.bundle.review!,
    required = info.items.filter((i) => i.review === 'required'),
    refs = info.items.filter((i) => i.review === 'reference')
  const item = info.items.find((i) => i.id === selected),
    draft = info.review.drafts[selected],
    saved = info.review.items[selected]
  const note = notes[selected] ?? saved?.note ?? '',
    stale = !item?.exists || !item.sha256 || item.sha256 !== item.manifestSha256
  const canWrite = writable && !busy
  const canDecide = (decision: Decision) =>
    canWrite &&
    item?.review === 'required' &&
    !stale &&
    previewCurrent &&
    info.scopeOk &&
    !!info.scopeHash &&
    config.decisions.includes(decision) &&
    [...note].length <= 500 &&
    (!config.note_required.includes(decision) || !!note.trim())
  const notifyDirty = (n: typeof notes, b: string | null, m: typeof markEdits) =>
    dirty(Object.keys(n).length > 0 || b !== null || Object.keys(m).length > 0)
  async function submit(fn: () => Promise<unknown>, done?: () => void) {
    if (!canWrite) return
    setBusy(true)
    setError('')
    try {
      await fn()
      done?.()
    } catch (e) {
      setError(
        e instanceof BundleError
          ? (reasons[e.reason ?? ''] ?? e.message)
          : e instanceof Error
            ? e.message
            : '提交失败'
      )
    } finally {
      setBusy(false)
    }
  }
  const mutate = (action: ReviewAction, done?: () => void) =>
    submit(() => review({ ...action, manifest: info.manifest, rev: info.review.rev }), done)
  const decide = (decision: Decision) => {
    if (!canDecide(decision) || !item?.sha256 || !info.scopeHash) return
    void mutate(
      {
        op: 'decide',
        item: selected,
        decision,
        note,
        expectedAssetHash: item.sha256,
        manifestVersion: info.manifestVersion,
        scopeHash: info.scopeHash,
        marksRev: draft?.marksRev ?? 0
      },
      () => {
        const next = { ...notes }
        delete next[selected]
        setNotes(next)
        notifyDirty(next, bundleNote, markEdits)
      }
    )
  }
  const rows = (items: typeof required) =>
    items.map((i) => {
      const d = info.review.items[i.id],
        outdated = !i.exists || i.sha256 !== i.manifestSha256 || (d && d.sha256 !== i.sha256)
      return (
        <button
          className={
            'block w-full rounded p-1 text-left ' +
            (selected === i.id ? 'bg-accent/10 text-accent' : '')
          }
          aria-pressed={selected === i.id}
          key={i.id}
          onClick={() => select(i.id)}
        >
          {info.bundle.items.find((x) => x.id === i.id)?.label ?? i.id}{' '}
          <small>
            {outdated
              ? '已过期'
              : d
                ? decisions[d.decision]
                : i.review === 'required'
                  ? '待审'
                  : ''}
          </small>
        </button>
      )
    })
  const editMark = (m: Mark, op: 'update' | 'delete') => {
    const { id, at: _at, by: _by, ...fields } = m
    const base = { manifest: info.manifest, item: selected, markId: id }
    void submit(
      () =>
        mark(
          op === 'delete'
            ? { ...base, op }
            : { ...fields, ...base, op, by: 'user', note: markEdits[id] ?? m.note }
        ),
      () => {
        const next = { ...markEdits }
        delete next[id]
        setMarkEdits(next)
        notifyDirty(notes, bundleNote, next)
      }
    )
  }
  return (
    <aside
      id={id}
      hidden={hidden}
      aria-label="包评审"
      tabIndex={0}
      className={`${hidden ? 'hidden' : 'flex'} min-h-0 flex-col gap-3 overflow-y-auto border-paper-300 bg-paper-50 p-4 md:w-80 md:shrink-0 md:border-l`}
      onKeyDown={(e) => {
        if (
          e.defaultPrevented ||
          e.nativeEvent.isComposing ||
          e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          e.repeat ||
          (e.target as HTMLElement).closest('input,textarea,select,[contenteditable=true]')
        )
          return
        const order = [...required, ...refs],
          idx = order.findIndex((i) => i.id === selected)
        if (e.key === 'a') decide('approve')
        else if (e.key === 'r') decide('revise')
        else if (e.key === 'j' || e.key === 'k')
          select(order[Math.max(0, Math.min(order.length - 1, idx + (e.key === 'j' ? 1 : -1)))].id)
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <header>
        <h3 className="font-semibold">{config.label}</h3>
        <p className="text-xs text-ink-500">
          必审 {required.length} 项{!writable && ' · 只读'}
        </p>
      </header>
      {!info.scopeOk && (
        <button
          className={button}
          disabled={!canWrite || !info.scopeHash}
          onClick={() => void mutate({ op: 'confirm-scope', scopeHash: info.scopeHash! })}
        >
          确认新范围
        </button>
      )}
      <nav aria-label="必审条目">{rows(required)}</nav>
      {refs.length > 0 && (
        <details>
          <summary>参考条目（{refs.length}）</summary>
          {rows(refs)}
        </details>
      )}
      {item && (
        <section className="space-y-2 border-t border-paper-300 pt-3">
          <h4 className="font-medium">
            {info.bundle.items.find((i) => i.id === selected)?.label ?? selected}
          </h4>
          {stale && <p role="status">清单过期，需 Agent 重新生成</p>}
          {item.review === 'required' && (
            <>
              <label>
                结论备注
                <textarea
                  className={field}
                  value={note}
                  disabled={!canWrite}
                  onChange={(e) => {
                    const next = { ...notes, [selected]: e.target.value }
                    setNotes(next)
                    notifyDirty(next, bundleNote, markEdits)
                  }}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                {config.decisions.map((d) => (
                  <button
                    key={d}
                    className={button}
                    disabled={!canDecide(d) || [...note].length > 500}
                    onClick={() => decide(d)}
                  >
                    {decisions[d]}
                  </button>
                ))}
                {saved && (
                  <button
                    className={button}
                    disabled={!canWrite}
                    onClick={() => void mutate({ op: 'clear', item: selected })}
                  >
                    清除结论
                  </button>
                )}
              </div>
            </>
          )}
          <h4>标注（{draft?.marks.length ?? 0}）</h4>
          {(draft?.marks ?? []).map((m) => (
            <div key={m.id} className="space-y-1 rounded bg-paper-100 p-2">
              <label>
                {m.by === 'user' ? '用户标注' : '页面标注'}{' '}
                {Object.entries(m)
                  .filter(([k]) => !['id', 'by', 'at', 'note'].includes(k))
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(' · ')}
                <input
                  className={field}
                  disabled={!canWrite}
                  value={markEdits[m.id] ?? m.note}
                  onChange={(e) => {
                    const next = { ...markEdits, [m.id]: e.target.value }
                    setMarkEdits(next)
                    notifyDirty(notes, bundleNote, next)
                  }}
                />
              </label>
              <button
                className={button}
                disabled={!canWrite || markEdits[m.id] === undefined}
                onClick={() => editMark(m, 'update')}
              >
                保存标注
              </button>{' '}
              <button className={button} disabled={!canWrite} onClick={() => editMark(m, 'delete')}>
                删除
              </button>
            </div>
          ))}
        </section>
      )}
      <label>
        整包备注
        <textarea
          className={field}
          disabled={!canWrite}
          value={bundleNote ?? info.review.note}
          onChange={(e) => {
            setBundleNote(e.target.value)
            notifyDirty(notes, e.target.value, markEdits)
          }}
        />
      </label>
      <button
        className={button}
        disabled={!canWrite || bundleNote === null || [...bundleNote].length > 500}
        onClick={() =>
          void mutate({ op: 'note', note: bundleNote! }, () => {
            setBundleNote(null)
            notifyDirty(notes, null, markEdits)
          })
        }
      >
        保存整包备注
      </button>
      {error && (
        <p role="alert" className="text-sm text-ink-800">
          {error} 输入已保留。
        </p>
      )}
    </aside>
  )
}
