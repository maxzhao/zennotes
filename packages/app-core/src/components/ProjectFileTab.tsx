import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { UriBacklinkReference, UriBacklinksResult } from '@zennotes/bridge-contract/maxa'
import type { ProjectFileTarget } from '@zennotes/bridge-contract/supervisor'
import { formatMaxaLink } from '@shared/maxa-links'
import { projectTab } from '@shared/workbench'
import {
  loadProjectFile,
  projectFileKey,
  projectRawUrl,
  projectRelativeRawUrl,
  resolveRelativeProjectPath,
  saveProjectFile,
  useProjectAdminServiceReady,
  useProjectFileStore,
} from '../lib/project-files'
import { copyMaxaLink } from '../lib/navigate-maxa-link'
import { fetchBacklinksByUri } from '../lib/server-links'
import { useProjectTerminal } from '../lib/project-terminal-state'
import { useToastStore } from '../lib/toast'
import { findLeaf } from '../lib/pane-layout'
import { findExistingTabLeaf } from '../lib/workspace-tabs'
import { useStore } from '../store'
import { useTabUiState } from '../lib/tab-ui-state'
import { useWorktree } from './sessions/workbench'
import { CodeEditorCore } from './CodeEditorCore'
import { LazyPreview } from './LazyPreview'
import { LazyCanvasView } from './CanvasEmbed'
import { LazyExcalidrawView } from './LazyExcalidrawView'
import { AssetPreview } from './asset-previews/AssetPreview'
import { GenericAssetCard } from './asset-previews/GenericAssetCard'

const TabularAssetView = lazy(() => import('./asset-previews/TabularAssetView'))
const MermaidFileEditor = lazy(() => import('./mermaid-editor/MermaidFileEditor'))

type MdViewMode = 'edit' | 'split' | 'preview'

const MD_RE = /\.(md|mdx|markdown)$/i
const MERMAID_RE = /\.(mmd|mermaid)$/i
const CANVAS_RE = /\.canvas$/i
const EXCALIDRAW_RE = /\.excalidraw$/i
const SVG_RE = /\.svgz?$/i
const CSV_TSV_RE = /\.(csv|tsv)$/i
const XLSX_RE = /\.xlsx$/i
const MEDIA_RE = /\.(png|jpe?g|gif|webp|avif|bmp|ico|pdf|mp3|wav|ogg|m4a|flac|aac|opus|mp4|webm|mov|mkv)$/i
const HTML_RE = /\.html?$/i

function readOnlyLabel(reason: string | null): string {
  switch (reason) {
    case 'file_too_large':
      return '只读 · 超大文件'
    case 'extension_disabled':
      return '只读 · 扩展未启用'
    case 'sensitive_file_protected':
      return '受保护敏感文件'
    case 'binary':
      return '二进制'
    default:
      return '只读'
  }
}

export default function ProjectFileTab({ target }: { target: ProjectFileTarget }): JSX.Element {
  const key = projectFileKey(target.project_id, target.checkout, target.path)
  const buffer = useProjectFileStore((s) => s.files[key])
  const updateContent = useProjectFileStore((s) => s.updateContent)
  const setBuffer = useProjectFileStore((s) => s.setBuffer)
  const extReady = useProjectAdminServiceReady()
  const { tree } = useWorktree()

  const [mdMode, setMdMode] = useTabUiState<MdViewMode>('projectFile.mdMode', 'split')
  const [svgMode, setSvgMode] = useTabUiState<'preview' | 'source'>('projectFile.svgMode', 'preview')
  const [tableMode, setTableMode] = useTabUiState<'table' | 'source'>('projectFile.tableMode', 'table')
  const [lineWrap, setLineWrap] = useTabUiState<boolean>('projectFile.lineWrap', () => useStore.getState().wordWrap)
  const [backlinks, setBacklinks] = useState<UriBacklinksResult | null>(null)
  const [backlinksOpen, setBacklinksOpen] = useTabUiState<boolean>('projectFile.backlinksOpen', false)
  const backlinksRef = useRef<HTMLDivElement | null>(null)

  const fileBacklinkUri = useMemo(
    () => formatMaxaLink({ workspace: { kind: 'current' }, payload: { kind: 'file', path: target.path } }),
    [target.path],
  )

  const fileName = target.path.split('/').pop() || target.path
  const dirPath = target.path.includes('/') ? target.path.slice(0, target.path.lastIndexOf('/')) : ''
  const isMarkdown = MD_RE.test(target.path)
  const isMermaid = MERMAID_RE.test(target.path)
  const isCanvas = CANVAS_RE.test(target.path)
  const isExcalidraw = EXCALIDRAW_RE.test(target.path)
  const isSvg = SVG_RE.test(target.path)
  const isCsvTsv = CSV_TSV_RE.test(target.path)
  const isXlsx = XLSX_RE.test(target.path)
  const isMedia = MEDIA_RE.test(target.path)
  const isHtml = HTML_RE.test(target.path)

  const rawUrl = useMemo(() => (extReady ? projectRawUrl(target, false) : null), [extReady, target.project_id, target.checkout, target.path])
  const downloadUrl = useMemo(() => (extReady ? projectRawUrl(target, true) : null), [extReady, target.project_id, target.checkout, target.path])

  // Initial load & reload when extension service availability changes.
  useEffect(() => {
    const controller = new AbortController()
    void loadProjectFile(target, { signal: controller.signal })
    return () => controller.abort()
  }, [key, extReady])

  // Recheck active tab on window focus for external modifications.
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState !== 'visible') return
      void loadProjectFile(target, { recheckOnly: true })
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [key, extReady])

  const prevBacklinkUriRef = useRef(fileBacklinkUri)
  const prevErrorCodeRef = useRef(buffer?.errorCode)
  // Query cross-plane Vault backlinks for `maxa://file/<relPath>`.
  useEffect(() => {
    const uriChanged = prevBacklinkUriRef.current !== fileBacklinkUri
    const isProtected = buffer?.errorCode === 'sensitive_file_protected'
    const becameProtected = isProtected && prevErrorCodeRef.current !== 'sensitive_file_protected'
    prevBacklinkUriRef.current = fileBacklinkUri
    prevErrorCodeRef.current = buffer?.errorCode
    setBacklinks(null)
    if (uriChanged || becameProtected) {
      setBacklinksOpen(false)
    }
    if (!window.zen?.getBacklinksByUri || isProtected) {
      if (isProtected) setBacklinksOpen(false)
      return
    }
    let cancelled = false
    void fetchBacklinksByUri(fileBacklinkUri)
      .then((res) => {
        if (cancelled) return
        if (res.count > 0) {
          setBacklinks(res)
        } else {
          setBacklinks(null)
          setBacklinksOpen(false)
        }
      })
      .catch(() => {
        if (cancelled) return
        setBacklinks(null)
        setBacklinksOpen(false)
      })
    return () => {
      cancelled = true
    }
  }, [fileBacklinkUri, buffer?.errorCode])

  useEffect(() => {
    if (!backlinksOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (backlinksRef.current && !backlinksRef.current.contains(e.target as Node)) {
        setBacklinksOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBacklinksOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [backlinksOpen])

  const openBacklinkReference = useCallback(async (ref: UriBacklinkReference) => {
    const state = useStore.getState()
    if (ref.line > 0 && window.zen?.readNote) {
      try {
        const note = await window.zen.readNote(ref.source)
        const lines = note.body.split('\n')
        const targetLineIdx = Math.min(Math.max(0, ref.line - 1), Math.max(0, lines.length - 1))
        const offset = lines.slice(0, targetLineIdx).reduce((sum, l) => sum + l.length + 1, 0)
        await state.openNoteAtOffset(ref.source, offset, { scrollMode: 'center', highlightLine: true })
        return
      } catch {
        // Fall back to plain note open if reading line offset fails.
      }
    }
    await state.selectNote(ref.source)
  }, [])

  const handleChange = useCallback(
    (next: string) => {
      updateContent(target, next)
      const tabPath = projectTab({ project_id: target.project_id, checkout: target.checkout, path: target.path })
      const st = useStore.getState()
      const leaf = findLeaf(st.paneLayout, st.activePaneId)
      if (leaf?.previewTab === tabPath) st.promoteTabInPane(st.activePaneId, tabPath)
    },
    [target.project_id, target.checkout, target.path, updateContent],
  )

  const handleSave = useCallback(() => {
    void saveProjectFile(target)
  }, [target.project_id, target.checkout, target.path])

  const handleCopyPath = useCallback(() => {
    void navigator.clipboard.writeText(target.path).then(
      () => useToastStore.getState().addToast('已复制路径', 'info'),
      () => {},
    )
  }, [target.path])

  const handleCopyDeepLink = useCallback(() => {
    copyMaxaLink(
      {
        kind: 'file',
        path: target.path,
        ...(target.line ? { startLine: target.line, endLine: target.endLine ?? target.line } : {}),
      },
      '文件',
    )
  }, [target.path, target.line, target.endLine])

  const handleOpenInCurrentTree = useCallback(() => {
    if (!tree?.path) return
    const nextTab = projectTab({
      project_id: target.project_id,
      checkout: tree.path,
      path: target.path,
      line: target.line,
      endLine: target.endLine,
    })
    const state = useStore.getState()
    const existing = findExistingTabLeaf(state.paneLayout, nextTab, state.activePaneId)
    void state.openNoteInPane(existing?.id ?? state.activePaneId, nextTab)
  }, [tree?.path, target.project_id, target.path, target.line, target.endLine])

  const handleOpenRelative = useCallback(
    (relHref: string, line?: number) => {
      const resolved = resolveRelativeProjectPath(target.path, relHref)
      if (!resolved) return
      const nextTab = projectTab({ project_id: target.project_id, checkout: target.checkout, path: resolved, line })
      const state = useStore.getState()
      const existing = findExistingTabLeaf(state.paneLayout, nextTab, state.activePaneId)
      void state.openNoteInPane(existing?.id ?? state.activePaneId, nextTab)
    },
    [target.project_id, target.checkout, target.path],
  )

  const resolveMdAsset = useCallback(
    (relHref: string) => projectRelativeRawUrl(target, relHref),
    [target.project_id, target.checkout, target.path],
  )

  const crossWorktree = !!tree?.path && tree.path !== target.checkout
  const checkoutLabel = target.checkout.split('/').pop() || target.checkout
  const editable = !!buffer && buffer.kind === 'text' && !buffer.readonly && !buffer.error

  const btnClass = 'rounded px-2 py-1 text-xs transition hover:bg-paper-200 disabled:opacity-40'
  const activeBtnClass = 'bg-accent/15 text-accent font-medium'

  if (!buffer || (buffer.loading && !buffer.error)) {
    return (
      <section aria-label={fileName} className="flex h-full min-h-0 flex-col">
        <p className="p-4 text-sm text-ink-500" role="status">读取中…</p>
      </section>
    )
  }

  if (buffer.errorCode === 'sensitive_file_protected') {
    return (
      <section aria-label={fileName} className="flex h-full min-h-0 flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="max-w-md space-y-2 rounded-lg border border-paper-300 bg-paper-50 p-5">
          <h3 className="text-sm font-semibold text-ink-900">受保护的敏感文件</h3>
          <p className="font-mono text-xs text-ink-500">{target.path}</p>
          <p className="text-xs text-ink-600">
            为防止凭证泄漏，Web 端禁止读取或修改此敏感文件。如需查看或编辑，请使用终端或本地 Neovim。
          </p>
          <button
            type="button"
            className="mt-2 rounded bg-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
            onClick={() => useProjectTerminal.getState().setOpen(true)}
          >
            在终端中打开
          </button>
        </div>
      </section>
    )
  }

  if (buffer.error) {
    return (
      <section aria-label={fileName} className="flex h-full min-h-0 flex-col items-center justify-center gap-3 p-6">
        <p className="text-sm text-red-500" role="alert">{buffer.error}</p>
        <p className="font-mono text-xs text-ink-500">{target.path}</p>
        <button
          type="button"
          className="rounded border border-paper-300 px-3 py-1 text-xs hover:bg-paper-200"
          onClick={() => void loadProjectFile(target, { forceReload: true })}
        >
          重试
        </button>
      </section>
    )
  }

  const renderBody = () => {
    if (buffer.kind === 'binary') {
      if (rawUrl && (isMedia || isSvg || isXlsx)) {
        return <AssetPreview key={rawUrl} path={target.path} url={rawUrl} />
      }
      return (
        <GenericAssetCard
          path={target.path}
          url={downloadUrl || rawUrl || ''}
          reason={buffer.readonlyReason === 'binary' ? '二进制文件不支持文本预览' : undefined}
        />
      )
    }

    if (isSvg && svgMode === 'preview' && rawUrl) {
      return (
        <AssetPreview
          key={rawUrl}
          path={target.path}
          url={rawUrl}
          features={{ allowSvgSourceToggle: false }}
        />
      )
    }

    if ((isCsvTsv || isXlsx) && tableMode === 'table' && rawUrl) {
      return (
        <Suspense fallback={<p className="p-4 text-xs text-ink-500" role="status">正在读取表格…</p>}>
          <TabularAssetView path={target.path} url={rawUrl} />
        </Suspense>
      )
    }

    if (isMedia && rawUrl) {
      return <AssetPreview key={rawUrl} path={target.path} url={rawUrl} />
    }

    if (isMermaid) {
      return (
        <Suspense fallback={<p className="p-4 text-xs text-ink-500" role="status">加载 Mermaid 编辑器…</p>}>
          <MermaidFileEditor
            note={{
              path: target.path,
              title: fileName,
              folder: 'inbox',
              tags: [],
              links: [],
              createdAt: 0,
              updatedAt: 0,
              size: buffer.size,
              body: buffer.content,
            } as any}
            external={{
              dirty: buffer.dirty,
              readonly: buffer.readonly,
              onChange: handleChange,
              onSave: handleSave,
            }}
          />
        </Suspense>
      )
    }

    if (isCanvas) {
      return (
        <LazyCanvasView
          path={target.path}
          external={{
            body: buffer.content,
            readonly: buffer.readonly,
            onChange: handleChange,
            onSave: handleSave,
            resolveAssetUrl: (rel) => projectRelativeRawUrl(target, rel) ?? '',
          }}
        />
      )
    }

    if (isExcalidraw) {
      return (
        <LazyExcalidrawView
          path={target.path}
          external={{
            body: buffer.content,
            readonly: buffer.readonly,
            onChange: handleChange,
          }}
        />
      )
    }

    if (isMarkdown) {
      return (
        <div className={`min-h-0 min-w-0 flex-1 overflow-hidden ${mdMode === 'split' ? 'flex flex-row' : 'flex flex-col'}`}>
          {mdMode !== 'preview' && (
            <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${mdMode === 'split' ? 'border-r border-paper-300/70' : ''}`}>
              <CodeEditorCore
                path={target.path}
                value={buffer.content}
                readOnly={buffer.readonly}
                lineWrap={lineWrap}
                highlightLine={target.line}
                highlightEndLine={target.endLine}
                onChange={handleChange}
                onSave={handleSave}
                ariaLabel={fileName}
              />
            </div>
          )}
          {mdMode !== 'edit' && (
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-4">
              <LazyPreview
                markdown={buffer.content}
                notePath={target.path}
                readOnly
                projectMode={{
                  checkout: target.checkout,
                  resolveRawUrl: resolveMdAsset,
                  onOpenFile: handleOpenRelative,
                }}
              />
            </div>
          )}
        </div>
      )
    }

    // All code, config, plain text, HTML (strictly source-only), SVG/CSV source edit.
    return (
      <CodeEditorCore
        path={target.path}
        value={buffer.content}
        readOnly={buffer.readonly}
        lineWrap={lineWrap}
        highlightLine={target.line}
        highlightEndLine={target.endLine}
        onChange={handleChange}
        onSave={handleSave}
        ariaLabel={fileName}
      />
    )
  }

  return (
    <section
      aria-label={buffer.readonly ? '只读项目文件' : '项目文件'}
      className="flex h-full min-h-0 min-w-0 flex-col"
      onKeyDownCapture={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && editable) {
          e.preventDefault()
          e.stopPropagation()
          handleSave()
        }
      }}
    >
      <header
        className="flex shrink-0 flex-wrap items-center gap-2 border-b border-paper-300 px-3 py-1.5 text-xs"
        title={target.checkout}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {dirPath && <span className="truncate text-ink-500">{dirPath}/</span>}
          <span className="truncate font-medium text-ink-900">{fileName}</span>
          {buffer.dirty && (
            <span className="h-2 w-2 shrink-0 rounded-full bg-accent" aria-label="未保存更改" title="未保存更改" />
          )}
          {buffer.language && buffer.language !== 'plaintext' && buffer.kind === 'text' && (
            <span className="shrink-0 rounded bg-paper-200 px-1.5 py-0.5 text-[10px] text-ink-600">{buffer.language}</span>
          )}
          {isHtml && (
            <span className="shrink-0 rounded bg-paper-200 px-1.5 py-0.5 text-[10px] text-ink-600">仅源码</span>
          )}
          {buffer.readonly && (
            <span className="shrink-0 rounded bg-paper-200 px-1.5 py-0.5 text-[10px] text-ink-600">
              {readOnlyLabel(buffer.readonlyReason)}
            </span>
          )}
          {crossWorktree && (
            <span className="flex shrink-0 items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] text-ink-700">
              <span>{checkoutLabel}</span>
              <button type="button" className="text-accent underline" onClick={handleOpenInCurrentTree}>
                在当前工作树打开
              </button>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isMarkdown && (
            <div role="group" aria-label="Markdown 视图" className="flex rounded border border-paper-300 p-0.5">
              {([['edit', '编辑'], ['split', '分屏'], ['preview', '预览']] as const).map(([m, label]) => (
                <button key={m} type="button" aria-pressed={mdMode === m} className={`${btnClass} ${mdMode === m ? activeBtnClass : ''}`} onClick={() => setMdMode(m)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {isSvg && rawUrl && (
            <div role="group" aria-label="SVG 视图" className="flex rounded border border-paper-300 p-0.5">
              <button type="button" aria-pressed={svgMode === 'preview'} className={`${btnClass} ${svgMode === 'preview' ? activeBtnClass : ''}`} onClick={() => setSvgMode('preview')}>
                预览
              </button>
              <button type="button" aria-pressed={svgMode === 'source'} disabled={!editable && buffer.kind === 'binary'} className={`${btnClass} ${svgMode === 'source' ? activeBtnClass : ''}`} onClick={() => setSvgMode('source')}>
                源码
              </button>
            </div>
          )}
          {isCsvTsv && rawUrl && (
            <div role="group" aria-label="表格视图" className="flex rounded border border-paper-300 p-0.5">
              <button type="button" aria-pressed={tableMode === 'table'} className={`${btnClass} ${tableMode === 'table' ? activeBtnClass : ''}`} onClick={() => setTableMode('table')}>
                表格
              </button>
              <button type="button" aria-pressed={tableMode === 'source'} disabled={!editable} className={`${btnClass} ${tableMode === 'source' ? activeBtnClass : ''}`} onClick={() => setTableMode('source')}>
                源码
              </button>
            </div>
          )}
          {buffer.kind === 'text' && !isCanvas && !isExcalidraw && !isMermaid && (
            <button type="button" className={`${btnClass} ${lineWrap ? activeBtnClass : ''}`} onClick={() => setLineWrap((w) => !w)}>
              换行
            </button>
          )}
          <button type="button" className={btnClass} onClick={handleCopyPath}>
            复制路径
          </button>
          {backlinks && backlinks.count > 0 && (
            <div ref={backlinksRef} className="relative">
              <button
                type="button"
                data-file-backlinks-trigger=""
                aria-haspopup="menu"
                aria-expanded={backlinksOpen}
                className={`${btnClass} ${backlinksOpen ? activeBtnClass : ''}`}
                onClick={() => setBacklinksOpen((open) => !open)}
              >
                关联笔记 ({backlinks.count})
              </button>
              {backlinksOpen && (
                <div
                  role="menu"
                  aria-label="关联笔记"
                  data-file-backlinks-menu=""
                  className="absolute right-0 top-full z-40 mt-1 max-h-72 w-80 overflow-y-auto rounded-lg border border-paper-300 bg-paper-50 p-1 shadow-panel"
                >
                  {backlinks.references.map((ref, idx) => (
                    <button
                      key={`${ref.source}:${ref.line}:${idx}`}
                      type="button"
                      role="menuitem"
                      data-file-backlink-item={ref.source}
                      className="flex w-full flex-col gap-0.5 rounded px-2.5 py-1.5 text-left transition hover:bg-paper-200"
                      onClick={() => {
                        setBacklinksOpen(false)
                        void openBacklinkReference(ref)
                      }}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-medium text-ink-900">
                          {ref.title || ref.source.split('/').pop() || ref.source}
                        </span>
                        {ref.line > 0 && (
                          <span className="shrink-0 font-mono text-[10px] text-ink-500">:{ref.line}</span>
                        )}
                      </div>
                      <span className="truncate font-mono text-[10px] text-ink-500">{ref.source}</span>
                      {ref.context && (
                        <span className="line-clamp-2 text-[11px] leading-snug text-ink-600">
                          {ref.context}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <button type="button" data-copy-file-link="" className={btnClass} onClick={handleCopyDeepLink}>
            复制链接
          </button>
          {downloadUrl && (
            <a className={btnClass} href={downloadUrl} download={fileName}>
              下载
            </a>
          )}
          {editable && (
            <button
              type="button"
              disabled={!buffer.dirty || buffer.saving}
              onClick={handleSave}
              className="rounded bg-accent px-2.5 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
            >
              {buffer.saving ? '保存中…' : buffer.dirty ? '保存' : '已保存'}
            </button>
          )}
        </div>
      </header>

      {buffer.truncated && (
        <div role="status" className="flex shrink-0 items-center justify-between border-b border-warning/40 bg-warning/10 px-3 py-1.5 text-xs">
          <span>
            {buffer.readonlyReason === 'file_too_large'
              ? '文件超过 2 MiB，仅只读显示前 512 KiB。'
              : '文件内容已截断。'}
          </span>
          {downloadUrl && (
            <a className="text-accent underline" href={downloadUrl} download={fileName}>
              下载完整文件
            </a>
          )}
        </div>
      )}

      {buffer.diskDeleted && (
        <div role="alert" className="flex shrink-0 items-center justify-between gap-2 border-b border-red-400/50 bg-red-500/10 px-3 py-1.5 text-xs">
          <span>此文件已从磁盘删除，当前标签保留了未保存内容。</span>
          <div className="flex items-center gap-2">
            {editable && (
              <button type="button" className="text-accent underline" onClick={() => void saveProjectFile(target, { force: true })}>
                重新写入磁盘
              </button>
            )}
          </div>
        </div>
      )}

      {buffer.conflict && (
        <div role="alert" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-warning/50 bg-warning/15 px-3 py-1.5 text-xs">
          <span>保存冲突：磁盘文件已被外部修改（VERSION_CONFLICT）。</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded border border-paper-300 bg-paper-50 px-2 py-0.5 hover:bg-paper-200"
              onClick={() => void loadProjectFile(target, { forceReload: true })}
            >
              加载磁盘版本
            </button>
            <button
              type="button"
              className="rounded bg-red-600 px-2 py-0.5 text-white hover:opacity-90"
              onClick={() => void saveProjectFile(target, { force: true })}
            >
              强制覆盖保存
            </button>
          </div>
        </div>
      )}

      {buffer.externalChanged && !buffer.conflict && (
        <div role="status" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-warning/40 bg-warning/10 px-3 py-1.5 text-xs">
          <span>磁盘版本已更新，当前未保存修改已保留。</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded border border-paper-300 bg-paper-50 px-2 py-0.5 hover:bg-paper-200"
              onClick={() => void loadProjectFile(target, { forceReload: true })}
            >
              重新加载（放弃修改）
            </button>
            <button
              type="button"
              className="rounded px-2 py-0.5 text-ink-600 hover:bg-paper-200"
              onClick={() => setBuffer(key, { externalChanged: false })}
            >
              忽略
            </button>
          </div>
        </div>
      )}

      {renderBody()}
    </section>
  )
}
