import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import '@xterm/xterm/css/xterm.css'
import { writeClipboardText } from '../lib/clipboard-text'
import {
  isProjectTerminalSupported,
  projectTerminalApiBase,
  useProjectTerminal,
} from '../lib/project-terminal-state'
import {
  getDocumentFullscreen,
  getFullscreenElement,
  isKeyboardLockSupported,
  reconcileFullscreenKeyboardLock,
  setTerminalKeyboardLockActive,
} from '../lib/web-fullscreen'
import { post } from './supervisor/feed'
import {
  InstanceDialog,
  InstanceList,
  instanceURL,
  useInstanceInventory,
  type NvimInstance,
} from './NeovimInstances'
import { Button } from './ui/Button'

const ARROWS = { '←': 'D', '↓': 'B', '↑': 'A', '→': 'C' } as const
const HELPER_KEYS = ['Esc', 'Tab', 'Ctrl', '←', '↓', '↑', '→'] as const
type HelperKey = (typeof HELPER_KEYS)[number]

const FUNCTION_KEY_RE = /^F(?:[1-9]|1[0-2])$/

interface ProjectTerminalTicketResponse {
  ticket: string
  instance?: NvimInstance
  project_root?: string
  pid?: number | null
}

export default function ProjectTerminal(): JSX.Element | null {
  const { open, setOpen, target, connected, disconnect, showList } = useProjectTerminal()
  const supported = isProjectTerminalSupported()
  const inventory = useInstanceInventory(open && supported)
  const { refresh } = inventory
  const current = inventory.instances.data?.instances?.find((i) => i.instance_id === target?.id)
  const visible = open && !!target && !showList

  const dialogRef = useRef<HTMLDialogElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const closingRef = useRef(false)
  const sendKeyRef = useRef<(key: HelperKey) => void>()
  const sendRawRef = useRef<(data: string) => void>()
  const refitRef = useRef<() => void>()

  const [ctrl, setCtrl] = useState(false)
  const [notice, setNotice] = useState('')
  const [info, setInfo] = useState<{ cwd?: string; pid?: number | null; name?: string }>()
  const [attempt, retry] = useState(0)
  const [disconnected, setDisconnected] = useState(false)
  const [softKeyboard, setSoftKeyboard] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [keyboardLocked, setKeyboardLocked] = useState(false)
  const [docFullscreen, setDocFullscreen] = useState(() => getDocumentFullscreen())
  const [confirmStop, setConfirmStop] = useState(false)
  const name = current?.name || info?.name || target?.name || 'Neovim'
  const cwd = current?.cwd || info?.cwd
  const pid = current?.pid ?? info?.pid
  const keyboardLockSupported = isKeyboardLockSupported()

  const syncLock = useCallback(async () => {
    setDocFullscreen(getDocumentFullscreen())
    const mode = await reconcileFullscreenKeyboardLock()
    setKeyboardLocked(mode === 'all')
  }, [])

  // Coordinate with Maxa's Web Fullscreen: if the host page is already in browser fullscreen,
  // upgrade to full-keyboard lock immediately (even in drawer mode) and expand in-app so
  // toggling or closing the terminal never kicks Maxa out of browser fullscreen.
  const toggleFullscreen = useCallback(async () => {
    const panel = dialogRef.current
    if (!panel) return
    const activeFsEl = getFullscreenElement()

    if (activeFsEl === panel) {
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

    // Host page (e.g., Maxa Web Fullscreen) already owns browser fullscreen: fill viewport in-app.
    if (activeFsEl && activeFsEl !== panel) {
      setFullscreen(true)
      await syncLock()
      return
    }

    if (typeof panel.requestFullscreen === 'function') {
      try {
        await panel.requestFullscreen()
        setFullscreen(true)
        await syncLock()
        return
      } catch {
        /* Fallback to in-app full viewport */
      }
    }
    setFullscreen(true)
  }, [fullscreen, syncLock])

  useEffect(() => {
    const logout = () => useProjectTerminal.setState(useProjectTerminal.getInitialState(), true)
    window.addEventListener('zn:workspace-logout', logout)
    return () => window.removeEventListener('zn:workspace-logout', logout)
  }, [])

  // Closing the drawer and tearing down the terminal are separate actions.
  useLayoutEffect(() => {
    const panel = dialogRef.current
    if (!open || !panel) return
    closingRef.current = false
    // Disable CloseWatcher Escape dismissal on the terminal modal (double-Esc
    // otherwise fires a non-cancelable `cancel` event in Chromium).
    panel.setAttribute('closedby', 'none')
    if (!panel.open) panel.showModal()
    return () => {
      closingRef.current = true
      if (getFullscreenElement() === panel) void document.exitFullscreen().catch(() => {})
      if (panel.open) panel.close()
      setFullscreen(false)
      setConfirmStop(false)
    }
  }, [open])

  useEffect(() => {
    if (!visible) return
    let active = true
    const panel = dialogRef.current
    setDocFullscreen(getDocumentFullscreen())
    void setTerminalKeyboardLockActive(true).then((mode) => {
      if (active) setKeyboardLocked(mode === 'all')
    })

    const keepEscapeForTerminal = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      const target = event.target
      // Leave Escape alone for nested confirmation dialogs (e.g., stop confirm).
      if (target instanceof Element && target.closest('dialog') !== panel) return
      // Cancel browser CloseWatcher / dialog dismissal without stopping propagation
      // so xterm.js still receives Escape and forwards \x1b to Neovim.
      event.preventDefault()
    }
    panel?.addEventListener('keydown', keepEscapeForTerminal, true)
    panel?.addEventListener('keyup', keepEscapeForTerminal, true)

    const onFsChange = () => {
      const panel = dialogRef.current
      const fsEl = getFullscreenElement()
      setDocFullscreen(Boolean(fsEl))
      if (panel && fsEl === panel) {
        setFullscreen(true)
      } else if (!fsEl) {
        setFullscreen(false)
      }
      void reconcileFullscreenKeyboardLock().then((mode) => {
        if (active) setKeyboardLocked(mode === 'all')
      })
    }
    document.addEventListener('fullscreenchange', onFsChange)
    document.addEventListener('webkitfullscreenchange', onFsChange as EventListener)
    return () => {
      active = false
      panel?.removeEventListener('keydown', keepEscapeForTerminal, true)
      panel?.removeEventListener('keyup', keepEscapeForTerminal, true)
      document.removeEventListener('fullscreenchange', onFsChange)
      document.removeEventListener('webkitfullscreenchange', onFsChange as EventListener)
      setKeyboardLocked(false)
      // Downgrade back to ['Escape'] if Maxa remains in Web Fullscreen, or unlock if not.
      void setTerminalKeyboardLockActive(false)
    }
  }, [visible])

  // Resize xterm in place when switching views or fullscreen without consuming a new ticket.
  useLayoutEffect(() => {
    if (visible) refitRef.current?.()
  }, [fullscreen, visible])

  useEffect(() => {
    const panel = dialogRef.current
    const viewport = hostRef.current
    if (!target || !supported || !panel || !viewport) return
    const ticketURL = target.id
      ? `${instanceURL(target.id)}/ticket`
      : `${projectTerminalApiBase()}/project-terminal/ticket`

    const base = projectTerminalApiBase()
    const abort = new AbortController()
    const { signal } = abort
    setDisconnected(false)
    setConfirmStop(false)
    setCtrl(false)
    setInfo(undefined)
    setNotice('正在连接 Neovim 终端…')

    const visual = window.visualViewport
    const coarse = window.matchMedia('(pointer: coarse)')
    let physical = false
    const layout = () => {
      const soft = coarse.matches && visual && visual.scale === 1 && window.innerHeight - visual.height > 120
      if (!soft) physical = false
      setSoftKeyboard(!!soft && !physical)
      panel.style.height = soft ? `${visual.height}px` : ''
      panel.style.top = soft ? `${visual.offsetTop}px` : ''
    }
    layout()
    visual?.addEventListener('resize', layout)
    visual?.addEventListener('scroll', layout)
    coarse.addEventListener('change', layout)

    let socket: WebSocket | undefined
    let observer: ResizeObserver | undefined
    let sticky = false

    const term = new Terminal({
      allowProposedApi: true,
      scrollback: 0,
      convertEol: false,
      macOptionClickForcesSelection: true,
      fontFamily: 'ui-monospace, Menlo, Consolas, "Symbols Nerd Font Mono", monospace',
      fontSize: 14,
    })
    term.parser.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, () => true)
    term.parser.registerCsiHandler({ intermediates: '$', final: 'p' }, () => true)
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new Unicode11Addon())
    term.unicode.activeVersion = '11'
    term.parser.registerOscHandler(52, () => true)

    const send = (frame: object) => {
      if (!signal.aborted && socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(frame))
      }
    }
    const input = (data: string) => {
      if (sticky) {
        sticky = false
        setCtrl(false)
        if (data.length === 1) {
          const code = data.toUpperCase().charCodeAt(0)
          if (code >= 64 && code <= 95) data = String.fromCharCode(code - 64)
          else if (data === '?') data = '\x7f'
          else if (data === ' ') data = '\x00'
        }
      }
      send({ type: 'input', data })
    }

    term.attachCustomKeyEventHandler((event) => {
      // Never interfere with active IME composition (Chinese/Japanese input).
      if (event.isComposing || event.keyCode === 229) return true

      if (event.type === 'keydown' && (event.ctrlKey || event.metaKey || event.altKey)) {
        physical = true
        sticky = false
        setCtrl(false)
        setSoftKeyboard(false)
      }

      // Allow browser DevTools explicitly via Ctrl+Shift+I / Ctrl+Shift+J.
      if (
        event.ctrlKey &&
        event.shiftKey &&
        !event.altKey &&
        !event.metaKey &&
        (event.code === 'KeyI' || event.code === 'KeyJ')
      ) {
        return false
      }

      // Ctrl+Shift+C copies selection (or sends Ctrl+C if no selection).
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyC' && !event.altKey && !event.metaKey) {
        if (event.type === 'keydown') {
          if (term.hasSelection()) void writeClipboardText(term.getSelection())
          else term.input('\x03')
        }
        event.preventDefault()
        return false
      }

      // Ctrl+Shift+V pastes clipboard text directly into Neovim.
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyV' && !event.altKey && !event.metaKey) {
        if (event.type === 'keydown') {
          void (async () => {
            try {
              const text =
                (await navigator.clipboard?.readText?.()) ?? (await window.zen?.clipboardReadText?.()) ?? ''
              if (text) input(text)
            } catch {
              /* clipboard unavailable */
            }
          })()
        }
        event.preventDefault()
        return false
      }

      // Prevent browser default actions for Escape (both keydown and keyup so Chromium's
      // CloseWatcher cannot treat double-Esc as a modal dismissal), plus Ctrl/Alt chords,
      // Tab, and F1-F12, while returning `true` so xterm.js forwards the key to Neovim!
      if (
        event.key === 'Escape' ||
        (event.type === 'keydown' &&
          (event.ctrlKey ||
            event.altKey ||
            event.key === 'Tab' ||
            FUNCTION_KEY_RE.test(event.key)))
      ) {
        event.preventDefault()
      }

      return true
    })

    sendRawRef.current = (data) => {
      input(data)
      term.focus()
    }

    sendKeyRef.current = (key) => {
      if (key === 'Ctrl') {
        sticky = !sticky
        setCtrl(sticky)
      } else {
        const cursor = sticky ? '\x1b[1;5' : term.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b['
        input(key === 'Esc' ? '\x1b' : key === 'Tab' ? '\t' : cursor + ARROWS[key])
      }
      term.focus()
    }

    let lastCols = 0
    let lastRows = 0
    const resize = (size: { cols: number; rows: number }) => {
      if (socket?.readyState !== WebSocket.OPEN) return
      const cols = Math.min(1000, Math.max(2, size.cols))
      const rows = Math.min(500, Math.max(1, size.rows))
      if (cols === lastCols && rows === lastRows) return
      lastCols = cols
      lastRows = rows
      send({ type: 'resize', cols, rows })
    }
    const measure = () => {
      if (!signal.aborted && viewport.clientWidth && viewport.clientHeight) fit.fit()
    }
    term.onData(input)
    term.onBinary(input)
    term.onResize(resize)

    async function connect(viewport: HTMLDivElement) {
      await Promise.resolve()
      if (signal.aborted) return
      await document.fonts?.load('14px "Symbols Nerd Font Mono"').catch(() => undefined)
      if (signal.aborted) return
      term.open(viewport)
      refitRef.current = () => {
        measure()
        term.focus()
      }
      measure()
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(measure)
        observer.observe(viewport)
      }
      const ticketRes = await post<ProjectTerminalTicketResponse>(
        ticketURL,
        { origin: location.origin },
        signal,
      )
      if (!ticketRes.ticket) throw new Error('未收到终端票据')
      if (signal.aborted) return
      setInfo(ticketRes.instance ?? { cwd: ticketRes.project_root, pid: ticketRes.pid })

      const url = new URL(`${base}/terminal`, location.origin)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      url.searchParams.set('ticket', ticketRes.ticket)
      socket = new WebSocket(url.href)
      socket.binaryType = 'arraybuffer'
      socket.onopen = () => {
        if (signal.aborted) return
        useProjectTerminal.setState({ connected: true })
        refresh()
        setNotice('')
        measure()
        resize(term)
        term.focus()
      }
      socket.onmessage = (event) => {
        if (signal.aborted) return
        if (event.data instanceof ArrayBuffer) term.write(new Uint8Array(event.data))
        else if (typeof event.data === 'string') term.write(event.data)
      }
      socket.onclose = (event) => {
        if (signal.aborted) return
        observer?.disconnect()
        term.options.disableStdin = true
        const state = useProjectTerminal.getState()
        if (!state.open || state.showList) state.disconnect()
        else useProjectTerminal.setState({ connected: false })
        setDisconnected(true)
        if (event.code === 4002) setNotice('Neovim 实例已退出')
        else if (event.code === 4001) setNotice('该终端已在其他窗口接管 (4001)')
        else setNotice('终端连接已断开')
        refresh()
      }
      socket.onerror = () => {
        if (!signal.aborted) setNotice('终端连接失败')
      }
    }

    void connect(viewport).catch((error) => {
      if (!signal.aborted) {
        setDisconnected(true)
        setNotice(error instanceof Error ? error.message : '终端连接失败')
      }
    })

    return () => {
      abort.abort()
      panel.style.height = ''
      panel.style.top = ''
      visual?.removeEventListener('resize', layout)
      visual?.removeEventListener('scroll', layout)
      coarse.removeEventListener('change', layout)
      sendKeyRef.current = undefined
      sendRawRef.current = undefined
      refitRef.current = undefined
      observer?.disconnect()
      socket?.close()
      term.dispose()
    }
  }, [target, supported, attempt, refresh])

  if ((!open && !target) || !supported) return null

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-label="Neovim 实例管理"
      onCancel={(event) => {
        event.preventDefault()
        if (!visible && event.target === event.currentTarget) setOpen(false)
      }}
      onClose={(event) => {
        const panel = event.currentTarget
        // Guard against forced non-cancelable native <dialog> closes (e.g. double-Esc CloseWatcher).
        if (
          event.target === panel &&
          !closingRef.current &&
          visible &&
          useProjectTerminal.getState().open &&
          !panel.open
        ) {
          panel.showModal()
          refitRef.current?.()
        }
      }}
      className={`fixed m-0 overflow-hidden overscroll-contain bg-paper-100 p-0 text-ink-900 shadow-2xl backdrop:bg-black/50 ${
        fullscreen
          ? 'inset-0 h-[100dvh] max-h-none w-screen max-w-none rounded-none border-0'
          : 'inset-y-3 right-3 left-auto h-[calc(100dvh-1.5rem)] max-h-none w-[min(96vw,max(1080px,84vw))] max-w-none rounded-xl border border-paper-300'
      }`}
    >
      <div className="flex h-full flex-col">
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-paper-300 bg-paper-50 px-3 py-2 text-xs">
          {visible ? (
            <>
              <Button
                onClick={() => {
                  if (connected && target.id) useProjectTerminal.setState({ showList: true })
                  else disconnect()
                  refresh()
                }}
              >
                实例列表
              </Button>
              <span className="min-w-0 max-w-[24ch] truncate text-sm font-semibold" title={name}>
                {name}
              </span>
              {pid && <span className="font-mono text-ink-600">PID {pid}</span>}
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
              {!keyboardLocked && connected && (
                <Button
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => sendRawRef.current?.('\x17')}
                  title="向 Neovim 发送 Ctrl+W"
                >
                  Ctrl+W
                </Button>
              )}
              {disconnected && <Button onClick={() => retry((n) => n + 1)}>重新连接</Button>}
              <Button
                onClick={() => {
                  disconnect()
                  refresh()
                }}
              >
                断开
              </Button>
              <Button onClick={() => setConfirmStop(true)}>停止</Button>
            </>
          ) : (
            <>
              <h1 className="mr-auto text-base font-semibold">Neovim 实例管理</h1>
              {connected && target?.id && (
                <Button onClick={() => useProjectTerminal.setState({ showList: false })}>
                  返回终端 <span className="max-w-[20ch] truncate">{name}</span>
                </Button>
              )}
              <Button onClick={refresh}>刷新列表</Button>
            </>
          )}
          <Button aria-pressed={fullscreen} onClick={() => void toggleFullscreen()}>
            {fullscreen ? '退出全屏' : '全屏'}
          </Button>
          <Button onClick={() => setOpen(false)}>{visible ? '隐藏（保活）' : '收起面板'}</Button>
        </header>
        {open && !visible && <InstanceList {...inventory} />}
        {visible && confirmStop && (
          <InstanceDialog
            action={{ kind: 'stop', id: target.id, name }}
            close={() => setConfirmStop(false)}
            refresh={refresh}
          />
        )}

        {visible && notice && (
          <p role="status" className="shrink-0 bg-paper-200/80 px-3 py-1.5 text-xs text-ink-700">
            {notice}
          </p>
        )}

        {target && (
          <div
            ref={hostRef}
            hidden={!visible}
            className="min-h-0 min-w-0 flex-1 overflow-hidden bg-black p-1"
            aria-label="Neovim 终端画布"
            onKeyDown={(event) => event.stopPropagation()}
            onKeyUp={(event) => event.stopPropagation()}
            onKeyPress={(event) => event.stopPropagation()}
          />
        )}

        {visible && !notice && softKeyboard && (
          <div
            className="flex shrink-0 flex-wrap gap-1 border-t border-paper-300 bg-paper-100 p-1.5"
            aria-label="终端辅助按键"
          >
            {HELPER_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                className={`min-h-10 flex-1 rounded border px-2 text-xs font-medium ${
                  key === 'Ctrl' && ctrl
                    ? 'border-accent bg-accent text-white'
                    : 'border-paper-300 bg-paper-50 text-ink-800'
                }`}
                aria-pressed={key === 'Ctrl' ? ctrl : undefined}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => sendKeyRef.current?.(key)}
              >
                {key}
              </button>
            ))}
          </div>
        )}
      </div>
    </dialog>
  )
}
