import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { CopyButton } from '../CopyButton'
import { useResource } from './controls'
import { enc } from './feed'
export function WorktreeDiff({ projectId, checkout }: { projectId: string; checkout: string }) {
  useLiveLocale()

  const diff = useResource<{ diff_text: string; truncated: boolean }>(
    '/projects/' + enc(projectId) + '/diff',
    { checkout },
  )
  return (
    <section>
      <div className="flex items-center gap-1">
        <small className="truncate">{checkout} {tr('supervisor.readOnly64KiBLimit')}</small>
        <CopyButton value={checkout} label="工作树路径" />
      </div>
      <pre className="max-h-96 overflow-auto">
        {diff.error || diff.data?.diff_text || (diff.data ? tr('supervisor.noDifference') : tr('supervisor.loading'))}
      </pre>
      {diff.data?.truncated && <small>{tr('supervisor.truncated')}</small>}
    </section>
  )
}
