import { useEffect, useMemo, useRef, useState } from 'react'
import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { writeClipboardText } from '../../lib/clipboard-text'
import { countCodeLines, splitHighlightedHtmlLines } from '../../lib/code-block-copy'
import { MediaViewerModal } from './MediaViewerModal'

export interface CodeViewerModalProps {
  /** Pre-highlighted HTML from the markdown pipeline (rendered directly without re-highlighting). */
  html: string
  /** Raw plain-text code copied to clipboard. */
  text: string
  /** Optional fence language tag (e.g. "ts", "python"). */
  language?: string
  /** Original <code> className (e.g. "hljs language-ts"). */
  codeClassName?: string
  /** Optional line count override (computed from text when omitted). */
  lineCount?: number
  /** Optional modal title override. */
  title?: string
  /** Initial soft-wrap state (defaults to false). */
  defaultWrap?: boolean
  /** Initial line-number gutter state (defaults to false). */
  defaultShowLineNumbers?: boolean
  onClose: () => void
}

type CopyState = 'idle' | 'copied' | 'failed'

export function CodeViewerModal({
  html,
  text,
  language,
  codeClassName,
  lineCount,
  title,
  defaultWrap = false,
  defaultShowLineNumbers = false,
  onClose,
}: CodeViewerModalProps): JSX.Element {
  useLiveLocale()

  const [wrap, setWrap] = useState(defaultWrap)
  const [showLineNumbers, setShowLineNumbers] = useState(defaultShowLineNumbers)
  const [copyState, setCopyState] = useState<CopyState>('idle')
  const copyTimerRef = useRef<number | null>(null)

  const clearCopyTimer = () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
  }

  useEffect(() => () => clearCopyTimer(), [])

  useEffect(() => {
    clearCopyTimer()
    setCopyState('idle')
  }, [text])

  const resolvedLineCount = useMemo(
    () => lineCount ?? countCodeLines(text),
    [lineCount, text],
  )
  const langLabel = language?.trim() || 'text'
  const lineSummary =
    resolvedLineCount === 1
      ? tr('sessions.codeLineSingle', { 0: resolvedLineCount })
      : tr('sessions.codeLines', { 0: resolvedLineCount })
  const subtitle = `${langLabel} · ${lineSummary}`

  const lines = useMemo(
    () => (showLineNumbers ? splitHighlightedHtmlLines(html) : []),
    [html, showLineNumbers],
  )

  const handleCopy = () => {
    if (!text.length) return
    clearCopyTimer()
    const ok = writeClipboardText(text)
    setCopyState(ok ? 'copied' : 'failed')
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null
      setCopyState('idle')
    }, 1500)
  }

  const copyLabel =
    copyState === 'copied'
      ? tr('sessions.copied')
      : copyState === 'failed'
        ? tr('sessions.copyFailed')
        : tr('sessions.copyCode')

  return (
    <MediaViewerModal
      title={title ?? tr('sessions.codePreview')}
      subtitle={subtitle}
      onClose={onClose}
      headerActions={
        <>
          <button
            type="button"
            aria-pressed={wrap}
            className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 hover:bg-paper-200"
            onClick={() => setWrap((prev) => !prev)}
          >
            {wrap ? tr('sessions.tableNoWrap') : tr('sessions.tableWrap')}
          </button>
          <button
            type="button"
            aria-pressed={showLineNumbers}
            className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 hover:bg-paper-200"
            onClick={() => setShowLineNumbers((prev) => !prev)}
          >
            {tr('sessions.codeLineNumbers')}
          </button>
          <button
            type="button"
            disabled={!text.length}
            data-copy-state={copyState === 'idle' ? undefined : copyState}
            className="rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1 hover:bg-paper-200 disabled:cursor-not-allowed disabled:opacity-40"
            onClick={handleCopy}
          >
            {copyLabel}
          </button>
        </>
      }
    >
      <div
        className="zn-code-viewer min-h-0 flex-1 overflow-auto p-4"
        data-wrap={wrap ? 'true' : 'false'}
        data-line-numbers={showLineNumbers ? 'true' : 'false'}
      >
        {showLineNumbers ? (
          <pre className="zn-code-viewer-pre zn-code-viewer-numbered">
            <code className={codeClassName}>
              {lines.map((lineHtml, idx) => (
                <span
                  key={idx}
                  className="zn-code-viewer-line"
                  data-line={idx + 1}
                  dangerouslySetInnerHTML={{ __html: lineHtml }}
                />
              ))}
            </code>
          </pre>
        ) : (
          <pre className="zn-code-viewer-pre">
            <code className={codeClassName} dangerouslySetInnerHTML={{ __html: html }} />
          </pre>
        )}
      </div>
    </MediaViewerModal>
  )
}
