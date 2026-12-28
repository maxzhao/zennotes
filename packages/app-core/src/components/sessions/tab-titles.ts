import type { SessionSummary } from '@shared/web-chat'
import { chatKey } from '@shared/web-chat'
import { allLeaves, type PaneLayout } from '../../lib/pane-layout'
import { webWorkspace } from '../../lib/web-workspace'

const storageKey = () => `zen:session-tabs:${webWorkspace.key ?? webWorkspace.workspaceBase}`

export function openSessionKeys(layout: PaneLayout, sides: Record<string, unknown>) {
  const keys = new Set<string>()
  for (const leaf of allLeaves(layout)) {
    for (const tab of leaf.tabs) {
      const key = chatKey(tab)
      if (key) keys.add(key)
    }
  }
  for (const key of Object.keys(sides)) keys.add(key)
  return [...keys]
}

// Project only display fields. Never persist runtime, permissions, asks or messages.
export function tabMetadata(payload: unknown) {
  const titles: Record<string, string> = Object.create(null)
  const summaries: Record<string, SessionSummary> = Object.create(null)
  function add(key: unknown, value: unknown) {
    if (typeof key !== 'string' || !key || key === '__proto__') return
    const row = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
    const title = typeof value === 'string' ? value : row.display_title || row.title
    const role = row.roleId || row.role || row.role_id || row.default_role
    if (typeof title === 'string' && title.trim()) titles[key] = title.trim()
    const kind = row.sessionKind ?? row.session_kind ?? row.session_mode
    const type = row.meetingType ?? row.meeting_type
    const icon = row.meetingIcon ?? row.meeting_icon
    const generation = row.handoffGeneration ?? row.handoff_generation
    const saveId = row.leafSaveId ?? row.leaf_save_id ?? row.saveId
    const meta: SessionSummary = {}
    if (typeof role === 'string' && role) meta.role = role
    if (kind === 'meeting' || kind === 'single_role' || kind === 'chat')
      meta.session_mode = kind === 'meeting' ? 'meeting' : 'chat'
    if (typeof type === 'string') meta.meeting_type = type
    if (typeof icon === 'string') meta.meeting_icon = icon
    if (typeof generation === 'number' && Number.isSafeInteger(generation) && generation >= 1)
      meta.handoff_generation = generation
    if (typeof saveId === 'string' && saveId.trim() && !saveId.trim().startsWith('pending:'))
      meta.leaf_save_id = saveId.trim()
    const projectId = row.project_id ?? row.projectId
    const checkout = row.checkout
    const checkoutBranch = row.checkout_branch ?? row.checkoutBranch
    const checkoutAvailable = row.checkout_available ?? row.checkoutAvailable
    const checkoutLabel = row.checkout_label ?? row.checkoutLabel
    const isPrimaryCheckout = row.is_primary_checkout ?? row.isPrimaryCheckout
    if (typeof projectId === 'string' && projectId) meta.project_id = projectId
    if (typeof checkout === 'string' && checkout) meta.checkout = checkout
    if (typeof checkoutBranch === 'string' || checkoutBranch === null)
      meta.checkout_branch = checkoutBranch
    if (typeof checkoutAvailable === 'boolean') meta.checkout_available = checkoutAvailable
    if (typeof checkoutLabel === 'string' || checkoutLabel === null)
      meta.checkout_label = checkoutLabel
    if (typeof isPrimaryCheckout === 'boolean') meta.is_primary_checkout = isPrimaryCheckout
    if (Object.keys(meta).length) summaries[key] = { ...summaries[key], ...meta }
  }
  if (payload && typeof payload === 'object') {
    const response = payload as Record<string, unknown>
    const items = response.items ?? response.titles ?? payload
    if (Array.isArray(items)) {
      for (const row of items) add(row?.session_key, row)
    } else if (items && typeof items === 'object') {
      for (const [key, row] of Object.entries(items)) add(key, row)
    }
    if (response.meta && typeof response.meta === 'object') {
      for (const [key, row] of Object.entries(response.meta)) add(key, row)
    }
  }
  return { titles, summaries }
}

export function readTabMetadata() {
  try {
    return tabMetadata(JSON.parse(localStorage.getItem(storageKey()) ?? 'null'))
  } catch {
    return tabMetadata(null)
  }
}

export function saveTabMetadata(
  keys: string[],
  titles: Record<string, string>,
  summaries: Record<string, SessionSummary>,
) {
  try {
    const items = keys.map((session_key) => ({
      session_key,
      title: titles[session_key],
      roleId: summaries[session_key]?.role,
      sessionKind: summaries[session_key]?.session_mode,
      meetingType: summaries[session_key]?.meeting_type,
      meetingIcon: summaries[session_key]?.meeting_icon,
      handoffGeneration: summaries[session_key]?.handoff_generation,
      leafSaveId: summaries[session_key]?.leaf_save_id,
      project_id: summaries[session_key]?.project_id,
      checkout: summaries[session_key]?.checkout,
      checkout_branch: summaries[session_key]?.checkout_branch,
      checkout_available: summaries[session_key]?.checkout_available,
      checkout_label: summaries[session_key]?.checkout_label,
      is_primary_checkout: summaries[session_key]?.is_primary_checkout,
    }))
    if (!items.length) localStorage.removeItem(storageKey())
    else localStorage.setItem(storageKey(), JSON.stringify({ items }))
  } catch {
    // Storage may be disabled or full. The in-memory session stores still work.
  }
}
