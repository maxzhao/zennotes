import { useEffect, useState } from 'react'
import { useStore } from '../../store'
import { referencingNotes, type PreviewProps } from './asset-data'

export function GenericAssetCard({ path, url, asset, reason }: PreviewProps & { reason?: string }) {
  const [refs, setRefs] = useState<string[]>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    setFailed(false)
    setRefs(asset?.usedIn)
    referencingNotes(path, asset?.usedIn).then(paths => { if (active) setRefs(paths) }, () => { if (active) setFailed(true) })
    return () => { active = false }
  }, [path, asset?.usedIn])
  return <div className="min-h-0 flex-1 overflow-auto p-6">
    <section className="mx-auto grid max-w-lg gap-3 rounded-xl border border-paper-300 bg-paper-50 p-5 text-sm">
      <h3 className="break-all font-semibold">{asset?.name ?? path}</h3>
      <p className="text-ink-500">{reason || '此类型不支持内联预览'}</p>
      <p>{path.split('.').pop()?.toUpperCase()} {asset && ` · ${asset.size.toLocaleString()} B · ${new Date(asset.updatedAt).toLocaleString()}`}</p>
      <a className="w-fit rounded bg-accent px-3 py-1.5 text-white" href={url} download={asset?.name ?? path.split('/').pop()}>下载原文件</a>
      <h4>引用笔记 · {failed ? '读取失败' : refs?.length ?? '…'}</h4>
      {refs?.map(note => <button key={note} onClick={() => void useStore.getState().openNoteInTab(note)} className="truncate text-left text-accent">{note}</button>)}
    </section>
  </div>
}
