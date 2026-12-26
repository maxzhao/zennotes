import { useEffect, useRef, useState, type ReactNode } from 'react'
import { usePaneScroll } from '../../lib/use-tab-scroll-memory'
import {
  PipelineVersionConflictError,
  type PipelineAction,
  type PipelineDetailDTO,
  type PipelineSummaryDTO,
} from '@zennotes/bridge-contract/pipelines'
import type { ScheduleSnapshot } from '@shared/schedule'
import { CopyButton } from '../CopyButton'
import { PipelineCanvas } from './PipelineCanvas'

interface Props {
  selected: string
  select: (slug: string) => void
  snapshot: ScheduleSnapshot | null
  refresh: number
  openPath: (path: string) => void
}

/** The list is already ordered by active group and descending update time. */
export function PipelineWorkbench(props: Props): JSX.Element {
  const [items, setItems] = useState<PipelineSummaryDTO[]>([])
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [listRevision, refreshList] = useState(0)
  useEffect(() => {
    let current = true
    if (!window.zen.listPipelines) {
      setError('当前服务不支持流水线')
      return
    }
    window.zen.listPipelines().then(
      (list) => {
        if (current) {
          setItems(list.items)
          setLoaded(true)
          setError('')
        }
      },
      (err) => {
        if (current) setError(String(err))
      },
    )
    return () => {
      current = false
    }
  }, [props.refresh, listRevision])
  const selected = items.find((item) => item.slug === props.selected) ?? items[0]
  useEffect(() => {
    if (selected && selected.slug !== props.selected) props.select(selected.slug)
  }, [props.selected, props.select, selected])
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-paper-300 px-3 py-1 text-xs text-ink-700">
        <label>
          流水线{' '}
          <select
            aria-label="选择流水线"
            value={props.selected && selected?.slug === props.selected ? props.selected : ''}
            onChange={(e) => props.select(e.target.value)}
            className="rounded border border-paper-300 bg-paper-100 p-1"
          >
            {!selected && <option value="">暂无流水线</option>}
            {items.map((item) => (
              <option key={item.slug} value={item.slug}>
                {item.title} · {item.status}
              </option>
            ))}
          </select>
        </label>
        {selected && (
          <>
            <CopyButton value={selected.slug} label="pipeline slug" text="slug" />
            <CopyButton value={`pipelines/${selected.slug}.md`} label="流水线路径" text="路径" />
          </>
        )}
        {error ? (
          <span role="alert">无法加载流水线：{error}</span>
        ) : !loaded ? (
          '正在加载…'
        ) : !items.length ? (
          '当前项目没有流水线。'
        ) : null}
      </div>
      {selected ? (
        <SelectedPipeline
          key={selected.slug}
          {...props}
          slug={selected.slug}
          onSaved={() => refreshList((n) => n + 1)}
        />
      ) : null}
    </>
  )
}

export type SavePipeline = (action: PipelineAction, baseVersion?: string) => Promise<boolean>

function SelectedPipeline({
  slug,
  refresh,
  openPath,
  snapshot,
  onSaved,
}: Props & { slug: string; onSaved: () => void }): JSX.Element {
  const [detail, setDetail] = useState<PipelineDetailDTO>()
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState<PipelineDetailDTO>()
  const [saving, setSaving] = useState(false)
  const [editorRevision, resetEditor] = useState(0)
  const generation = useRef(0)
  const locked = useRef(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  usePaneScroll(scrollRef, `pipeline:${slug}`)
  useEffect(() => {
    const current = ++generation.current
    window.zen.getPipeline?.(slug).then(
      (data) => {
        if (current === generation.current) {
          setDetail(data)
          setError('')
        }
      },
      (err) => {
        if (current === generation.current) setError(String(err))
      },
    )
    return () => {
      ++generation.current
    }
  }, [slug, refresh])

  const save: SavePipeline = async (action, baseVersion = detail?.version) => {
    if (!baseVersion || locked.current || conflict || !window.zen.patchPipeline) return false
    locked.current = true
    ++generation.current // An older detail GET must not replace the PATCH result.
    setSaving(true)
    setError('')
    try {
      const result = await window.zen.patchPipeline(slug, { baseVersion, ...action })
      ++generation.current
      setDetail(result)
      onSaved()
      return true
    } catch (err) {
      if (err instanceof PipelineVersionConflictError) setConflict(err.conflict.pipeline)
      else setError(String(err))
      return false
    } finally {
      locked.current = false
      setSaving(false)
    }
  }
  return (
    <>
      {error && (
        <div role="alert" className="bg-danger/15 px-3 py-2 text-sm">
          流水线：{error}
        </div>
      )}
      {conflict && (
        <div role="alert" className="bg-warning/20 px-3 py-2 text-sm">
          版本冲突：磁盘已有新版本 {conflict.version.slice(0, 10)}。本次修改未保存，请先复制需要保留的草稿。{' '}
          <button
            className="underline"
            onClick={() => {
              ++generation.current
              setDetail(conflict)
              setConflict(undefined)
              resetEditor((n) => n + 1)
            }}
          >
            放弃草稿并载入冲突版本
          </button>
        </div>
      )}
      <div ref={scrollRef} className="relative flex min-h-0 flex-1 flex-col overflow-auto">
        {detail ? (
          <PipelineCanvas
            key={editorRevision}
            pipeline={detail}
            tasks={snapshot?.tasks ?? []}
            save={save}
            disabled={saving || !!conflict}
            openPath={openPath}
          />
        ) : (
          !error && <p className="p-4 text-sm">正在加载续接卡…</p>
        )}
      </div>
    </>
  )
}
