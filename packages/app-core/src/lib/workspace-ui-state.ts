import { create } from 'zustand'
import { serverPreferencesEnabled, type Values } from './server-preferences'

/** One writer for all slices of a workspace. Never replace another slice while
 * restoring it, or overwrite an unread snapshot after a failed GET. */
export function createUiState(read: () => Promise<Values>, write: (value: Values) => Promise<void>) {
  const store = create<Values>(() => ({}))
  let loaded: Promise<Values> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let tail = Promise.resolve()
  function load() {
    return (loaded ??= read()
      .then((remote) => {
        store.setState({ ...remote, ...store.getState() })
        return store.getState()
      })
      .catch((error) => {
        loaded = undefined
        throw error
      }))
  }
  function flush() {
    if (!timer) return tail
    clearTimeout(timer)
    timer = undefined
    tail = tail
      .then(async () => {
        await load()
        await write(store.getState())
      })
      .catch((error) => {
        console.warn('[zen] UI state sync failed', error)
      })
    return tail
  }
  function update(patch: Values) {
    store.setState(patch)
    clearTimeout(timer)
    timer = setTimeout(flush, 1500)
  }
  return { store, load, update, flush }
}
export const workspaceUi = createUiState(
  async () => JSON.parse((await window.zen.readWorkspaceState()) || '{}') ?? {},
  (value) => window.zen.writeWorkspaceState(JSON.stringify(value)),
)
export function updateUi(patch: Values) {
  if (serverPreferencesEnabled()) workspaceUi.update(patch)
}
