import { create } from 'zustand'
import type { SessionPage, WebSession } from '@zennotes/bridge-contract/web-chat'

interface SessionList {
  page?: SessionPage
  // Defined only after the first cursor read. The rest is the loaded tail.
  headSize?: number
  pending?: AbortController
  stale?: boolean
  error?: string
}

// Within a workspace the canonical, cursor-free URL includes every list filter.
// Bound the number of cached searches, not the number of pages a user can open.
const maxLists = 32
export const useSessionLists = create<{
  workspace?: string
  lists: ReadonlyMap<string, SessionList>
}>(() => ({ lists: new Map() }))

export function clearSessionLists(workspace?: string) {
  for (const list of useSessionLists.getState().lists.values()) list.pending?.abort()
  useSessionLists.setState({ workspace, lists: new Map() })
}

export function setSessionList(url: string, list: SessionList) {
  const lists = new Map(useSessionLists.getState().lists)
  lists.delete(url)
  lists.set(url, list)
  if (lists.size > maxLists) {
    for (const [key, entry] of lists) {
      if (key !== url && !entry.pending) {
        lists.delete(key)
        break
      }
    }
  }
  useSessionLists.setState({ lists })
}

// A page-one refresh cannot see a removal deep in a loaded list. Drop the row
// from every affected cache immediately, then let mounted queries revalidate.
export function sessionMembershipChanged(key?: string, archived?: boolean) {
  const lists = new Map(useSessionLists.getState().lists)
  if (!lists.size) return
  for (const [url, list] of lists) {
    const page = list.page
    const index = key && page
      ? page.items.findIndex((s) => s.session_key === key && s.archived !== archived)
      : -1
    if (page && index >= 0) {
      const items = page.items.filter((_, i) => i !== index)
      const { headSize } = list
      lists.set(url, {
        ...list,
        page: { ...page, items, total_count: Math.max(0, page.total_count - 1) },
        headSize: headSize !== undefined && index < headSize ? headSize - 1 : headSize,
        stale: true,
      })
    } else lists.set(url, { ...list, stale: true })
  }
  useSessionLists.setState({ lists })
}

function unique(items: WebSession[]) {
  return [...new Map(items.map((s) => [s.session_key, s])).values()]
}

export function mergeSessionPage(list: SessionList, data: SessionPage, cursor?: string): SessionList {
  const previous = list.page
  const has_more = !!(data.has_more && data.next_cursor && data.next_cursor !== cursor)
  if (cursor && previous) {
    return {
      headSize: list.headSize ?? previous.items.length,
      page: { ...data, has_more, items: unique([...previous.items, ...data.items]) },
    }
  }
  const head = unique(data.items)
  if (!previous || !has_more || list.headSize === undefined)
    return { page: { ...data, has_more, items: head } }

  // Keep the deepest cursor (including exhaustion). Both new sessions and
  // promotions from the tail can push old head rows past the new page boundary.
  const keys = new Set(head.map((s) => s.session_key))
  const outsideHead = (s: WebSession) => !keys.has(s.session_key)
  const tail = previous.items.slice(list.headSize).filter(outsideHead)
  const promoted = previous.items.length - list.headSize - tail.length
  const displaced = Math.max(0, data.total_count - previous.total_count + promoted)
  const boundary = Math.max(0, list.headSize - displaced)
  const items = head.concat(previous.items.slice(boundary, list.headSize).filter(outsideHead), tail)
  return { headSize: head.length, page: { ...previous, total_count: data.total_count, items } }
}
