import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import '@xterm/xterm/css/xterm.css'
import { writeClipboardText } from './clipboard-text'
import { projectTerminalApiBase, useProjectTerminal } from './project-terminal-state'
import { post } from '../components/supervisor/feed'

const FUNCTION_KEY_RE = /^F(?:[1-9]|1[0-2])$/
const ARROWS = { '←': 'D', '↓': 'B', '↑': 'A', '→': 'C' } as const
export const HELPER_KEYS = ['Esc', 'Tab', 'Ctrl', '←', '↓', '↑', '→'] as const
export type HelperKey = (typeof HELPER_KEYS)[number]

interface TicketResponse {
  ticket: string
  instance?: { cwd?: string; pid?: number | null; name?: string }
  project_root?: string
  pid?: number | null
}

export interface LiveTerminalEntry {
  key: string
  id: string | null
  attempt: number
  hostEl: HTMLDivElement
  term: Terminal
  fit: FitAddon
  abort: AbortController
  socket?: WebSocket
  observer?: ResizeObserver
  mountEl: HTMLDivElement | null
  stickyCtrl: boolean
  sendRaw: (data: string) => void
  sendKey: (key: HelperKey, onCtrlChange: (pressed: boolean) => void) => void
  measure: () => void
  focus: () => void
}

const entries = new Map<string, LiveTerminalEntry>()
let parkEl: HTMLDivElement | null = null
let logoutBound = false

function getParkContainer(): HTMLDivElement {
  if (parkEl && document.body.contains(parkEl)) return parkEl
  parkEl = document.createElement('div')
  parkEl.setAttribute('data-terminal-keepalive-park', '')
  parkEl.setAttribute('aria-hidden', 'true')
  parkEl.style.cssText =
    'position:fixed;left:-10000px;top:0;width:800px;height:500px;overflow:hidden;visibility:hidden;pointer-events:none;z-index:-1;'
  document.body.appendChild(parkEl)
  return parkEl
}

function bindLogoutCleanup() {
  if (logoutBound || typeof window === 'undefined') return
  logoutBound = true
  window.addEventListener('zn:workspace-logout', () => {
    disposeAllTerminalSessions()
    useProjectTerminal.setState({ open: false, sessions: {}, target: null, connected: false })
  })
}

export function getLiveTerminalSession(key: string): LiveTerminalEntry | undefined {
  return entries.get(key)
}

export function ensureLiveTerminalSession(
  key: string,
  id: string | null,
  attempt: number,
  onMeta?: () => void,
): LiveTerminalEntry {
  bindLogoutCleanup()
  const existing = entries.get(key)
  if (existing && existing.attempt === attempt) {
    return existing
  }
  if (existing) {
    disposeTerminalSession(key, { removeMeta: false })
  }

  const hostEl = document.createElement('div')
  hostEl.className = 'h-full w-full min-h-0 min-w-0'
  getParkContainer().appendChild(hostEl)

  const abort = new AbortController()
  const { signal } = abort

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

  const entry: LiveTerminalEntry = {
    key,
    id,
    attempt,
    hostEl,
    term,
    fit,
    abort,
    mountEl: null,
    stickyCtrl: false,
    sendRaw: () => {},
    sendKey: () => {},
    measure: () => {},
    focus: () => term.focus(),
  }
  entries.set(key, entry)

  const send = (frame: object) => {
    if (!signal.aborted && entry.socket?.readyState === WebSocket.OPEN) {
      entry.socket.send(JSON.stringify(frame))
    }
  }
  const input = (data: string) => {
    if (entry.stickyCtrl) {
      entry.stickyCtrl = false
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
    if (event.isComposing || event.keyCode === 229) return true
    if (event.type === 'keydown' && (event.ctrlKey || event.metaKey || event.altKey)) {
      entry.stickyCtrl = false
    }
    if (
      event.ctrlKey &&
      event.shiftKey &&
      !event.altKey &&
      !event.metaKey &&
      (event.code === 'KeyI' || event.code === 'KeyJ')
    ) {
      return false
    }
    if (event.ctrlKey && event.shiftKey && event.code === 'KeyC' && !event.altKey && !event.metaKey) {
      if (event.type === 'keydown') {
        if (term.hasSelection()) void writeClipboardText(term.getSelection())
        else term.input('\x03')
      }
      event.preventDefault()
      return false
    }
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
    if (
      event.key === 'Escape' ||
      (event.type === 'keydown' &&
        (event.ctrlKey || event.altKey || event.key === 'Tab' || FUNCTION_KEY_RE.test(event.key)))
    ) {
      event.preventDefault()
    }
    return true
  })

  entry.sendRaw = (data) => {
    input(data)
    term.focus()
  }
  entry.sendKey = (helperKey, onCtrlChange) => {
    if (helperKey === 'Ctrl') {
      entry.stickyCtrl = !entry.stickyCtrl
      onCtrlChange(entry.stickyCtrl)
    } else {
      const cursor = entry.stickyCtrl
        ? '\x1b[1;5'
        : term.modes.applicationCursorKeysMode
          ? '\x1bO'
          : '\x1b['
      const wasSticky = entry.stickyCtrl
      input(helperKey === 'Esc' ? '\x1b' : helperKey === 'Tab' ? '\t' : cursor + ARROWS[helperKey])
      if (wasSticky) onCtrlChange(false)
    }
    term.focus()
  }

  let lastCols = 0
  let lastRows = 0
  const resize = (size: { cols: number; rows: number }) => {
    if (entry.socket?.readyState !== WebSocket.OPEN) return
    const cols = Math.min(1000, Math.max(2, size.cols))
    const rows = Math.min(500, Math.max(1, size.rows))
    if (cols === lastCols && rows === lastRows) return
    lastCols = cols
    lastRows = rows
    send({ type: 'resize', cols, rows })
  }
  const measure = () => {
    if (signal.aborted || !entry.mountEl) return
    if (entry.mountEl.clientWidth > 0 && entry.mountEl.clientHeight > 0) {
      try {
        fit.fit()
      } catch {
        /* xterm not opened yet */
      }
    }
  }
  entry.measure = measure

  term.onData(input)
  term.onBinary(input)
  term.onResize(resize)

  const base = projectTerminalApiBase()
  const ticketURL = id
    ? `${base}/nvim-instances/${encodeURIComponent(id)}/ticket`
    : `${base}/project-terminal/ticket`

  useProjectTerminal.getState().patchSession(key, {
    connected: false,
    disconnected: false,
    notice: '正在连接 Neovim 终端…',
  })

  void (async () => {
    try {
      await Promise.resolve()
      if (signal.aborted) return
      await document.fonts?.load('14px "Symbols Nerd Font Mono"').catch(() => undefined)
      if (signal.aborted) return
      term.open(hostEl)
      if (typeof ResizeObserver !== 'undefined') {
        entry.observer = new ResizeObserver(measure)
        if (entry.mountEl) entry.observer.observe(entry.mountEl)
      }
      measure()

      const ticketRes = await post<TicketResponse>(ticketURL, { origin: location.origin }, signal)
      if (!ticketRes.ticket) throw new Error('未收到终端票据')
      if (signal.aborted) return
      useProjectTerminal.getState().patchSession(key, {
        name: ticketRes.instance?.name || useProjectTerminal.getState().sessions[key]?.name || 'Neovim',
        cwd: ticketRes.instance?.cwd ?? ticketRes.project_root,
        pid: ticketRes.instance?.pid ?? ticketRes.pid,
      })
      onMeta?.()

      const url = new URL(`${base}/terminal`, location.origin)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      url.searchParams.set('ticket', ticketRes.ticket)
      const socket = new WebSocket(url.href)
      socket.binaryType = 'arraybuffer'
      entry.socket = socket

      socket.onopen = () => {
        if (signal.aborted) return
        useProjectTerminal.getState().patchSession(key, {
          connected: true,
          disconnected: false,
          notice: '',
        })
        onMeta?.()
        measure()
        resize(term)
        if (entry.mountEl) term.focus()
      }
      socket.onmessage = (event) => {
        if (signal.aborted) return
        if (event.data instanceof ArrayBuffer) term.write(new Uint8Array(event.data))
        else if (typeof event.data === 'string') term.write(event.data)
      }
      socket.onclose = (event) => {
        if (signal.aborted) return
        entry.observer?.disconnect()
        term.options.disableStdin = true
        const notice =
          event.code === 4002
            ? 'Neovim 实例已退出'
            : event.code === 4001
              ? '该终端已在其他窗口接管 (4001)'
              : '终端连接已断开'
        useProjectTerminal.getState().patchSession(key, {
          connected: false,
          disconnected: true,
          notice,
        })
        onMeta?.()
      }
      socket.onerror = () => {
        if (!signal.aborted) {
          useProjectTerminal.getState().patchSession(key, { notice: '终端连接失败' })
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        useProjectTerminal.getState().patchSession(key, {
          connected: false,
          disconnected: true,
          notice: error instanceof Error ? error.message : '终端连接失败',
        })
      }
    }
  })()

  return entry
}

export function attachTerminalSession(key: string, mountEl: HTMLDivElement): void {
  const entry = entries.get(key)
  if (!entry) return
  if (entry.mountEl && entry.mountEl !== mountEl) {
    entry.observer?.unobserve(entry.mountEl)
  }
  entry.mountEl = mountEl
  if (entry.hostEl.parentElement !== mountEl) {
    mountEl.appendChild(entry.hostEl)
  }
  entry.observer?.observe(mountEl)
  requestAnimationFrame(() => {
    entry.measure()
  })
}

export function detachTerminalSession(key: string, mountEl: HTMLDivElement): void {
  const entry = entries.get(key)
  if (!entry) return
  if (entry.mountEl !== mountEl) return
  entry.observer?.unobserve(mountEl)
  entry.mountEl = null
  getParkContainer().appendChild(entry.hostEl)
}

export function disposeTerminalSession(key: string, opts: { removeMeta?: boolean } = {}): void {
  const entry = entries.get(key)
  if (entry) {
    entries.delete(key)
    entry.abort.abort()
    entry.observer?.disconnect()
    try {
      entry.socket?.close()
    } catch {
      /* ignore */
    }
    try {
      entry.term.dispose()
    } catch {
      /* ignore */
    }
    entry.hostEl.remove()
  }
  if (opts.removeMeta !== false) {
    useProjectTerminal.getState().removeSession(key)
  }
}

export function disconnectTerminalSession(key: string): void {
  disposeTerminalSession(key, { removeMeta: false })
  useProjectTerminal.getState().disconnect(key)
}

export function disposeAllTerminalSessions(): void {
  for (const key of [...entries.keys()]) {
    disposeTerminalSession(key, { removeMeta: false })
  }
  useProjectTerminal.setState({ sessions: {}, target: null, connected: false })
}
