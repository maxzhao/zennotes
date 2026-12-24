// Same lazy pattern as LazyAtlasView: the schedule center stays out of the
// boot path and gets no named manualChunks rule.
import { lazy, Suspense } from 'react'
const ScheduleViewImpl = lazy(() => import('./ScheduleView').then((mod) => ({ default: mod.ScheduleView })))
export function LazyScheduleView(): JSX.Element {
  return (
    <Suspense fallback={null}>
      <ScheduleViewImpl />
    </Suspense>
  )
}
