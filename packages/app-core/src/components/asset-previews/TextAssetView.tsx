import { useEffect, useRef } from 'react'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'
import { LanguageDescription, foldGutter, syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { searchKeymap } from '@codemirror/search'
import { decodeText, readBounded, useAssetData, type PreviewProps } from './asset-data'
import { GenericAssetCard } from './GenericAssetCard'

async function loadText(url: string, signal: AbortSignal) {
  const { bytes, truncated } = await readBounded(url, signal)
  return { text: decodeText(bytes), truncated }
}

export default function TextAssetView(props: PreviewProps) {
  const { path, url } = props
  const { data, error } = useAssetData(url, loadText)
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!data || !container.current) return
    const language = new Compartment()
    const view = new EditorView({ parent: container.current, doc: data.text, extensions: [
      EditorState.readOnly.of(true), EditorView.editable.of(false), lineNumbers(), foldGutter(),
      keymap.of(searchKeymap), syntaxHighlighting(defaultHighlightStyle), language.of([]),
      EditorView.theme({ '&': { height: '100%' }, '.cm-scroller': { overflow: 'auto' } })
    ] })
    let mounted = true
    const match = LanguageDescription.matchFilename(languages, path.endsWith('.svg') ? 'source.xml' : path)
    void match?.load().then(support => {
      if (mounted) view.dispatch({ effects: language.reconfigure(support) })
    }).catch(() => { /* Plain text remains readable without the grammar. */ })
    return () => { mounted = false; view.destroy() }
  }, [path, data])
  if (error) return <GenericAssetCard {...props} reason={error} />
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    {data?.truncated && <p role="status" className="bg-warning/10 px-3 py-2 text-xs">仅显示前 512 KiB · <a href={url} download className="text-accent">下载完整文件</a></p>}
    {!data && <span role="status">正在加载…</span>}
    <div ref={container} className="min-h-0 flex-1 overflow-hidden text-sm" />
  </div>
}
