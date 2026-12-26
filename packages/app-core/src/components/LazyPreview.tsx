import { lazy, Suspense } from 'react'
import type { DiagramTabPayload } from '../lib/diagram-tabs'
import type { PreviewEditRequest } from '../lib/preview-outline-jump'

const PreviewImpl = lazy(() =>
  import('./Preview').then((mod) => ({ default: mod.Preview }))
)

const DiagramTabViewImpl = lazy(() =>
  import('./Preview').then((mod) => ({ default: mod.DiagramTabView }))
)

export interface PreviewProjectMode {
  checkout: string
  resolveRawUrl: (relativePath: string) => string | null
  onOpenFile: (relativePath: string, line?: number) => void
}

export function LazyPreview({
  markdown,
  notePath,
  onRequestEdit,
  onRendered,
  readOnly,
  onChange,
  projectMode
}: {
  readOnly?: boolean
  onChange?: (body: string) => void
  markdown: string
  notePath: string
  onRequestEdit?: ((request?: PreviewEditRequest | null) => void) | null
  onRendered?: (() => void) | null
  projectMode?: PreviewProjectMode
}): JSX.Element {
  return (
    <Suspense fallback={null}>
      <PreviewImpl
        markdown={markdown}
        notePath={notePath}
        onRequestEdit={onRequestEdit}
        onRendered={onRendered}
        readOnly={readOnly}
        onChange={onChange}
        projectMode={projectMode}
      />
    </Suspense>
  )
}

export function LazyDiagramTabView({
  diagram
}: {
  diagram: DiagramTabPayload | null
}): JSX.Element {
  return (
    <Suspense fallback={null}>
      <DiagramTabViewImpl diagram={diagram} />
    </Suspense>
  )
}
