import { useCallback, useEffect, useRef, useState } from 'react'
import { writeClipboardText } from '../lib/clipboard-text'
import {
  isProjectTerminalSupported,
  terminalTabKey,
  useProjectTerminal,
  type TerminalTabTarget,
} from '../lib/project-terminal-state'
import {
  attachTerminalSession,
  detachTerminalSession,
  disconnectTerminalSession,
  ensureLiveTerminalSession,
  getLiveTerminalSession,
  HELPER_KEYS,
} from '../lib/terminal-session-pool'
import {
  getDocumentFullscreen,
  getFullscreenElement,
  isKeyboardLockSupported,
  reconcileFullscreenKeyboardLock,
  setTerminalKeyboardLockActive,
} from '../lib/web-fullscreen'
import { InstanceDialog, InstanceList, useInstanceInventory } from './NeovimInstances'
import { Button } from './ui/Button'

/**
 * Popover content shown from the ActivityBar terminal icon.
 * Clicking an instance opens a dedicated `zen://terminal/<id>` editor tab
 * and dismisses the popover automatically via `useProjectTerminal.connect`.
 */
export function TerminalPopoverContent({ onClose }: { onClose: () => void }): JSX.Element {
  const supported = isProjectTerminalSupported()
  const inventory = useInstanceInventory(supported)
  const { refresh } = inventory

  return (
    <div className="flex max-h-[calc(100dvh-5rem)] flex-col overflow-hidden bg-paper-100 text-ink-900">
      <header className="flex shrink-0 items-center gap-2 border-b border-paper-300 bg-paper-50 px-4 py-2.5 text-xs">
        <h2 className="mr-auto text-sm font-semibold">Neovim 实例管理</h2>
        <Button onClick={refresh}>刷新列表</Button>
        <Button onClick={onClose}>关闭</Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <InstanceList {...inventory} />
      </div>
    </div>
  )
}

/**
 * Regular page tab view for `zen://terminal/<instanceId>`.
 * xterm DOM and WebSocket live inside `terminal-session-pool`, so switching
 * tabs detaches to a hidden keep-alive container without disconnecting.
 */
export function ProjectTerminalTab({
  target,
  isActive = true,
}: {
  paneId?: string
  tabPath?: string
  target: TerminalTabTarget
  isActive?: boolean
}): JSX.Element | null {
  const supported = isProjectTerminalSupported()
  const key = terminalTabKey(target.id)
  const session = useProjectTerminal((s) => s.sessions[key])
  const ensureSession = useProjectTerminal((s) => s.ensureSession)
  const retrySession = useProjectTerminal((s) => s.retrySession)
  const setPopoverOpen = useProjectTerminal((s) => s.setOpen)

  const inventory = useInstanceInventory(supported)
  const { refresh } = inventory
  const current = inventory.instances.data?.instances?.find((i) => i.instance_id === target.id)

  const rootRef = useRef<HTMLElement>(null)
  const mountRef = useRef<HTMLDivElement>(null)

  const [ctrl, setCtrl] = useState(false)
  const [softKeyboard, setSoftKeyboard] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [focused, setFocused] = useState(false)
  const [keyboardLocked, setKeyboardLocked] = useState(false)
  const [docFullscreen, setDocFullscreen] = useState(() => getDocumentFullscreen())
  const [confirmStop, setConfirmStop] = useState(false)

  const attempt = session?.attempt ?? 0
  const connected = Boolean(session?.connected)
  const disconnected = Boolean(session?.disconnected)
  const notice = session?.notice ?? ''
  const name = current?.name || session?.name || (target.id ? target.id : 'Neovim')
  const cwd = current?.cwd || session?.cwd
  const pid = current?.pid ?? session?.pid
  const keyboardLockSupported = isKeyboardLockSupported()

  useEffect(() => {
    ensureSession(key, target.id, current?.name)
  }, [key, target.id, current?.name, ensureSession])

  useEffect(() => {
    if (!supported) return
    ensureLiveTerminalSession(key, target.id, attempt, refresh)
  }, [supported, key, target.id, attempt, refresh])

  useEffect(() => {
    const mountEl = mountRef.current
    if (!supported || !mountEl) return
    attachTerminalSession(key, mountEl)
    return () => {
      detachTerminalSession(key, mountEl)
    }
  }, [supported, key, attempt])

  useEffect(() => {
    const rootEl = rootRef.current
    if (!rootEl) return
    const onFocusIn = () => setFocused(true)
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget
      if (next instanceof Node && rootEl.contains(next)) return
      setFocused(false)
    }
    setFocused(rootEl.contains(document.activeElement))
    rootEl.addEventListener('focusin', onFocusIn)
    rootEl.addEventListener('focusout', onFocusOut)
    return () => {
      rootEl.removeEventListener('focusin', onFocusIn)
      rootEl.removeEventListener('focusout', onFocusOut)
    }
  }, [])

  // Acquire full-keyboard Esc lock ONLY when this terminal tab is active and focused.
  useEffect(() => {
    const shouldLock = supported && isActive && focused && connected
    let active = true
    setDocFullscreen(getDocumentFullscreen())
    void setTerminalKeyboardLockActive(shouldLock).then((mode) => {
      if (active) setKeyboardLocked(shouldLock && mode === 'all')
    })
    return () => {
      active = false
      setKeyboardLocked(false)
      void setTerminalKeyboardLockActive(false)
    }
  }, [supported, isActive, focused, connected])

  useEffect(() => {
    const onFsChange = () => {
      const rootEl = rootRef.current
      const fsEl = getFullscreenElement()
      setDocFullscreen(Boolean(fsEl))
      if (rootEl && fsEl === rootEl) setFullscreen(true)
      else if (!fsEl) setFullscreen(false)
      void reconcileFullscreenKeyboardLock().then((mode) => {
        setKeyboardLocked(isActive && focused && connected && mode === 'all')
      })
    }
    document.addEventListener('fullscreenchange', onFsChange)
    document.addEventListener('webkitfullscreenchange', onFsChange as EventListener)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      document.removeEventListener('webkitfullscreenchange', onFsChange as EventListener)
    }
  }, [isActive, focused, connected])

  // Resize terminal when active state or fullscreen changes without creating a new socket.
  useEffect(() => {
    if (isActive) {
      const live = getLiveTerminalSession(key)
      live?.measure()
      if (fullscreen) live?.focus()
    }
  }, [isActive, fullscreen, key])

  // Mobile soft-keyboard layout adapts container height in place.
  useEffect(() => {
    const rootEl = rootRef.current
    const visual = window.visualViewport
    const coarse = window.matchMedia('(pointer: coarse)')
    if (!rootEl || !visual) return
    const layout = () => {
      const soft = coarse.matches && visual.scale === 1 && window.innerHeight - visual.height > 120
      setSoftKeyboard(soft)
      rootEl.style.maxHeight = soft ? `${visual.height}px` : ''
      getLiveTerminalSession(key)?.measure()
    }
    layout()
    visual.addEventListener('resize', layout)
    visual.addEventListener('scroll', layout)
    coarse.addEventListener('change', layout)
    return () => {
      rootEl.style.maxHeight = ''
      visual.removeEventListener('resize', layout)
      visual.removeEventListener('scroll', layout)
      coarse.removeEventListener('change', layout)
    }
  }, [key])

  const syncLock = useCallback(async () => {
    setDocFullscreen(getDocumentFullscreen())
    const mode = await reconcileFullscreenKeyboardLock()
    setKeyboardLocked(isActive && focused && connected && mode === 'all')
  }, [isActive, focused, connected])

  const toggleFullscreen = useCallback(async () => {
    const rootEl = rootRef.current
    if (!rootEl) return
    const activeFsEl = getFullscreenElement()
    if (activeFsEl === rootEl) {
      await document.exitFullscreen().catch(() => {})
      setFullscreen(false)
      await syncLock()
      return
    }
    if (fullscreen) {
      setFullscreen(false)
      await syncLock()
      return
    }
    if (activeFsEl && activeFsEl !== rootEl) {
      setFullscreen(true)
      await syncLock()
      return
    }
    if (typeof rootEl.requestFullscreen === 'function') {
      try {
        await rootEl.requestFullscreen()
        setFullscreen(true)
        await syncLock()
        getLiveTerminalSession(key)?.focus()
        return
      } catch {
        /* Fallback to in-app full viewport */
      }
    }
    setFullscreen(true)
    getLiveTerminalSession(key)?.focus()
  }, [fullscreen, syncLock, key])

  if (!supported) return null

  return (
    <section
      ref={rootRef}
      tabIndex={-1}
      data-terminal-tab={key}
      aria-label={`Neovim 终端：${name}`}
      className={
        fullscreen
          ? 'fixed inset-0 z-[150] flex h-[100dvh] w-screen flex-col bg-paper-100 text-ink-900 outline-none'
          : 'flex h-full min-h-0 min-w-0 flex-1 flex-col bg-paper-100 text-ink-900 outline-none'
      }
    >
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-paper-300 bg-paper-50 px-3 py-1.5 text-xs">
        <Button onClick={() => { setPopoverOpen(true); refresh() }}>
          实例列表
        </Button>
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full ${connected ? 'bg-emerald-500' : disconnected ? 'bg-zinc-400' : 'bg-amber-400'}`}
          title={connected ? '已连接' : disconnected ? '已断开' : '连接中'}
        />
        <span className="min-w-0 max-w-[24ch] truncate text-sm font-semibold" title={name}>
          {name}
        </span>
        {pid != null && <span className="font-mono text-ink-600">PID {pid}</span>}
        {keyboardLocked ? (
          <span title="短按 Esc 与 Ctrl+W/T/N/D 等按键直达 Neovim，长按 Esc 退出浏览器全屏">
            全键捕获
          </span>
        ) : docFullscreen && !keyboardLockSupported ? (
          <span>全屏请用 Ctrl+[ 或 F11</span>
        ) : null}
        {cwd && (
          <code className="hidden min-w-0 flex-1 truncate text-ink-600 md:block" title={cwd}>
            {cwd}
          </code>
        )}
        <div className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">
          {target.id && (
            <Button
              title={`复制实例 ID：${target.id}`}
              onClick={() => void writeClipboardText(target.id!)}
            >
              复制 ID
            </Button>
          )}
          {!keyboardLocked && connected && (
            <Button
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => getLiveTerminalSession(key)?.sendRaw('\x17')}
              title="向 Neovim 发送 Ctrl+W"
            >
              Ctrl+W
            </Button>
          )}
          {disconnected && (
            <Button onClick={() => retrySession(key)}>重新连接</Button>
          )}
          <Button
            onClick={() => {
              disconnectTerminalSession(key)
              refresh()
            }}
          >
            断开
          </Button>
          <Button onClick={() => setConfirmStop(true)}>停止</Button>
          <Button aria-pressed={fullscreen} onClick={() => void toggleFullscreen()}>
            {fullscreen ? '退出全屏' : '全屏'}
          </Button>
        </div>
      </header>

      {confirmStop && (
        <InstanceDialog
          action={{ kind: 'stop', id: target.id, name }}
          close={() => setConfirmStop(false)}
          refresh={refresh}
        />
      )}

      {notice && (
        <p role="status" className="shrink-0 bg-paper-200/80 px-3 py-1.5 text-xs text-ink-700">
          {notice}
        </p>
      )}

      <div
        ref={mountRef}
        className="min-h-0 min-w-0 flex-1 overflow-hidden bg-black p-1"
        aria-label="Neovim 终端画布"
        onKeyDown={(event) => event.stopPropagation()}
        onKeyUp={(event) => event.stopPropagation()}
        onKeyPress={(event) => event.stopPropagation()}
      />

      {!notice && softKeyboard && (
        <div
          className="flex shrink-0 flex-wrap gap-1 border-t border-paper-300 bg-paper-100 p-1.5"
          aria-label="终端辅助按键"
        >
          {HELPER_KEYS.map((helperKey) => (
            <button
              key={helperKey}
              type="button"
              className={`min-h-10 flex-1 rounded border px-2 text-xs font-medium ${
                helperKey === 'Ctrl' && ctrl
                  ? 'border-accent bg-accent text-white'
                  : 'border-paper-300 bg-paper-50 text-ink-800'
              }`}
              aria-pressed={helperKey === 'Ctrl' ? ctrl : undefined}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => getLiveTerminalSession(key)?.sendKey(helperKey, setCtrl)}
            >
              {helperKey}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

export default ProjectTerminalTab
