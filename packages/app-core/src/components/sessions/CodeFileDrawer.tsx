import { getLocale, t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import hljs from 'highlight.js'
import { request } from '../supervisor/feed'
import { openExternalFileLink } from '../../lib/external-file-link'
import { isForbiddenProjectPath } from '@shared/workbench'
import { copyMaxaLink } from '../../lib/navigate-maxa-link'
import { useProjectAdminServiceReady } from '../../lib/project-files'
import { openChatFileInTab, resolveChatFileTabTarget } from './file-links'
import type { SessionChannel } from './channel'

export interface CodeFilePreviewTarget {
  kind: 'code' | 'external'
  path: string
  href?: string
  startLine?: number
  endLine?: number
  label: string
}

interface WorkspaceFilePayload {
  path: string
  name: string
  language: string
  content: string
  line_count: number
  size_bytes: number
  truncated: boolean
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Split highlight.js HTML across newlines while keeping open <span> tags balanced per line. */
function highlightLines(content: string, language: string): string[] {
  let html: string
  try {
    if (language && language !== 'plaintext' && hljs.getLanguage(language)) {
      html = hljs.highlight(content, { language, ignoreIllegals: true }).value
    } else {
      html = escapeHtml(content)
    }
  } catch {
    html = escapeHtml(content)
  }

  const rawLines = html.split('\n')
  const openTags: string[] = []
  const out: string[] = []

  for (const rawLine of rawLines) {
    const prefix = openTags.join('')
    const tagRe = /<\/?span\b[^>]*>/gi
    let m: RegExpExecArray | null
    while ((m = tagRe.exec(rawLine)) !== null) {
      if (m[0].startsWith('</')) openTags.pop()
      else openTags.push(m[0])
    }
    const suffix = '</span>'.repeat(openTags.length)
    out.push(prefix + rawLine + suffix)
  }
  return out
}

export function CodeFileDrawer({
  channel,
  target,
  projectId,
  checkout,
  onClose,
}: {
  channel: SessionChannel
  target: CodeFilePreviewTarget
  projectId?: string | null
  checkout?: string | null
  onClose: () => void
}) {
  useLiveLocale()
  const projectAdminReady = useProjectAdminServiceReady()

  const [payload, setPayload] = useState<WorkspaceFilePayload | null>(null)
  const [error, setError] = useState('')
  const [binaryFallback, setBinaryFallback] = useState(false)
  const [loading, setLoading] = useState(target.kind === 'code')
  const [copied, setCopied] = useState<'path' | 'code' | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    if (target.kind !== 'code') {
      setPayload(null)
      setError('')
      setBinaryFallback(false)
      setLoading(false)
      return
    }
    let cancelled = false
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setBinaryFallback(false)
    setPayload(null)
    void request<WorkspaceFilePayload>(
      `${channel.url}/file?path=${encodeURIComponent(target.path)}`,
      { signal: controller.signal },
    )
      .then((data) => {
        if (!cancelled) setPayload(data)
      })
      .catch((err) => {
        if (cancelled || controller.signal.aborted) return
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.includes('415') || msg.includes('binary_file_not_previewable')) {
          setBinaryFallback(true)
          setError(tr('sessions.thisBinaryFileHasNoTextPreview'))
        } else {
          setError(msg)
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [channel.url, target.kind, target.path])

  const lines = useMemo(
    () => (payload ? highlightLines(payload.content, payload.language) : []),
    [payload],
  )

  useEffect(() => {
    if (!payload || !target.startLine || !bodyRef.current) return
    const row = bodyRef.current.querySelector<HTMLElement>(
      `[data-line="${target.startLine}"]`,
    )
    if (row) {
      requestAnimationFrame(() => row.scrollIntoView({ block: 'center' }))
    }
  }, [payload, target.startLine])

  const copyText = (kind: 'path' | 'code', text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(kind)
      setTimeout(() => setCopied((cur) => (cur === kind ? null : cur)), 1500)
    })
  }

  const lineBadge =
    target.startLine != null
      ? target.endLine && target.endLine > target.startLine
        ? `L${target.startLine}–L${target.endLine}`
        : `L${target.startLine}`
      : null
  const mediaDownloadUrl = `${channel.url}/media?path=${encodeURIComponent(target.path)}`
  const desktopCanOpen = typeof window.zen?.openExternalFile === 'function'
  const sessionMeta = channel.state.getState().session
  const tabPath = useMemo(
    () =>
      resolveChatFileTabTarget(target.path, {
        projectId: projectId ?? sessionMeta?.project_id,
        checkout: checkout ?? sessionMeta?.checkout,
        projectAdminReady,
        startLine: target.startLine,
        isExternal: target.kind === 'external',
        binaryFallback: binaryFallback || !!error,
      }),
    [
      binaryFallback,
      checkout,
      error,
      projectAdminReady,
      projectId,
      sessionMeta?.checkout,
      sessionMeta?.project_id,
      target.kind,
      target.path,
      target.startLine,
    ],
  )
  const openInTabLabel = getLocale() === 'en-US' ? 'Open in Tab' : '在 Tab 中打开'

  return (
    <div
      className="zn-code-drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <aside
        className="zn-code-drawer zn-chat-markdown"
        role="dialog"
        aria-modal="true"
        aria-label={tr('sessions.filePreview0', {0: target.label})}
      >
        <header className="zn-code-drawer-header">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <strong className="truncate text-sm text-ink-900">{target.label}</strong>
              {lineBadge && <span className="zn-chat-chip">{lineBadge}</span>}
              {payload?.language && payload.language !== 'plaintext' && (
                <span className="zn-chat-chip">{payload.language}</span>
              )}
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-ink-500" title={target.path}>
              {target.path}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {tabPath && (
              <button
                type="button"
                className="zn-chat-header-btn"
                onClick={() => {
                  void openChatFileInTab(channel.key, tabPath).catch(channel.report)
                  onClose()
                }}
              >
                {openInTabLabel}
              </button>
            )}
            <button
              type="button"
              className="zn-chat-header-btn"
              onClick={() => copyText('path', target.path + (lineBadge ? `#${lineBadge.replace('–', '-')}` : ''))}
            >
              {copied === 'path' ? tr('sessions.copied') : tr('sessions.copyPath')}
            </button>
            {target.kind === 'code' && !isForbiddenProjectPath(target.path) && (
              <button
                type="button"
                data-copy-code-link=""
                className="zn-chat-header-btn"
                onClick={() =>
                  copyMaxaLink(
                    {
                      kind: 'file',
                      path: target.path,
                      ...(target.startLine ? { startLine: target.startLine, endLine: target.endLine ?? target.startLine } : {}),
                    },
                    '文件',
                  )
                }
              >
                {getLocale() === 'en-US' ? 'Copy link' : '复制链接'}
              </button>
            )}
            {payload && (
              <button
                type="button"
                className="zn-chat-header-btn"
                onClick={() => copyText('code', payload.content)}
              >
                {copied === 'code' ? tr('sessions.copied') : tr('sessions.copyCode')}
              </button>
            )}
            <button
              type="button"
              className="zn-chat-header-btn zn-chat-header-icon-btn"
              onClick={onClose}
              aria-label={tr('sessions.closeFilePreview')}
              title={tr('sessions.closeEsc')}
            >
              ×
            </button>
          </div>
        </header>

        <div ref={bodyRef} className="zn-code-drawer-body">
          {target.kind === 'external' && (
            <div className="space-y-3 p-4 text-sm text-ink-700">
              <p>{tr('sessions.thisFileIsOutsideTheProjectWorkspace')}</p>
              <pre className="zn-chat-raw-source">{target.path}{lineBadge ? ` (${lineBadge})` : ''}</pre>
              {desktopCanOpen && target.href && (
                <button
                  type="button"
                  className="zn-chat-activate"
                  onClick={() => void openExternalFileLink(target.href!)}
                >
                  {tr('sessions.openInDefaultApp')}
                </button>
              )}
            </div>
          )}

          {target.kind === 'code' && loading && (
            <p className="p-6 text-center text-xs text-ink-500">{tr('sessions.loadingFile')}</p>
          )}

          {target.kind === 'code' && !loading && error && (
            <div className="space-y-3 p-4 text-sm text-ink-700">
              <p className="text-red-500">{error}</p>
              {binaryFallback && (
                <a className="zn-chat-activate inline-flex" download={target.label} href={mediaDownloadUrl}>
                  {tr('sessions.downloadFile')}
                </a>
              )}
            </div>
          )}

          {payload && (
            <>
              {payload.truncated && (
                <div className="border-b border-paper-300/70 bg-paper-200/70 px-4 py-1.5 text-xs text-ink-600">
                  {tr('sessions.largeFile')}{Math.round(payload.size_bytes / 1024)} {tr('sessions.kibShowingTheFirst512KiB')}
                </div>
              )}
              <div className="zn-code-lines hljs" role="region" aria-label={tr('sessions.code')}>
                {lines.map((lineHtml, idx) => {
                  const lineNo = idx + 1
                  const inRange =
                    target.startLine != null &&
                    lineNo >= target.startLine &&
                    lineNo <= (target.endLine ?? target.startLine)
                  return (
                    <div
                      key={lineNo}
                      data-line={lineNo}
                      className={inRange ? 'zn-code-line zn-code-line-highlight' : 'zn-code-line'}
                    >
                      <span className="zn-code-ln" aria-hidden="true">
                        {lineNo}
                      </span>
                      <span
                        className="zn-code-src"
                        dangerouslySetInnerHTML={{ __html: lineHtml || ' ' }}
                      />
                    </div>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  )
}
