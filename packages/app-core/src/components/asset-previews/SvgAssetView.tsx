import { lazy, Suspense } from 'react'
import { UnifiedMediaView } from '../media'
import type { PreviewProps } from './asset-data'

const Source = lazy(() => import('./TextAssetView'))

export default function SvgAssetView(props: PreviewProps) {
  return (
    <UnifiedMediaView
      kind="svg"
      path={props.path}
      name={props.asset?.name}
      url={props.url}
      renderSvgSource={() => (
        <Suspense fallback={<p role="status" className="p-3 text-xs">正在加载源码…</p>}>
          <Source {...props} />
        </Suspense>
      )}
    />
  )
}
