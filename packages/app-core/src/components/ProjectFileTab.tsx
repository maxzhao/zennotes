import { useLayoutEffect, useRef } from 'react'
import type { ProjectFile, ProjectFileTarget } from '@zennotes/bridge-contract/supervisor'
import { enc, query, useRead, useSupervisor } from './supervisor/feed'

export default function ProjectFileTab({ target }: { target: ProjectFileTarget }) {
  const { base } = useSupervisor()
  const url = query(`${base}/projects/${enc(target.project_id)}/file`, {
    checkout: target.checkout,
    path: target.path,
  })
  const { data, error } = useRead<ProjectFile>(url)
  const marker = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    marker.current?.scrollIntoView({ block: 'center' })
  }, [data, target.line])
  if (!data)
    return (
      <p className="p-4 text-sm" role={error ? 'alert' : 'status'}>
        {error || '读取中…'}
      </p>
    )
  const lines = data.content.split('\n')
  const line = Math.min(target.line || 1, lines.length)
  return (
    <section aria-label="只读项目文件" className="flex h-full min-h-0 flex-col">
      <header
        className="truncate border-b border-paper-300 px-4 py-2 text-xs text-ink-600"
        title={target.checkout}
      >
        只读 · {target.path}:{line} {data.truncated && ' · 已截断'}
      </header>
      <pre tabIndex={0} className="min-h-0 flex-1 overflow-auto p-3 font-mono text-sm leading-6">
        {lines.map((text, i) => (
          <span
            className={`block min-w-max ${line === i + 1 ? 'bg-accent/10' : ''}`}
            key={i}
            ref={line === i + 1 ? marker : undefined}
          >
            <span aria-hidden className="mr-4 inline-block w-12 select-none text-right text-ink-400">
              {i + 1}
            </span>
            {text}
          </span>
        ))}
      </pre>
    </section>
  )
}
