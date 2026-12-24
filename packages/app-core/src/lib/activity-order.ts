export type Ranked = { canonicalId: string; order: number }
export function readPins(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === 'string'))]
    : ['builtin:knowledge', 'builtin:sessions']
}
function order(a: Ranked, b: Ranked) {
  return a.order - b.order || (a.canonicalId < b.canonicalId ? -1 : a.canonicalId > b.canonicalId ? 1 : 0)
}
export function rankActivities<T extends Ranked>(all: T[], pins: string[], mru: Record<string, number>) {
  const byId = new Map(all.map((item) => [item.canonicalId, item]))
  const pinned = pins.flatMap((id) => byId.get(id) ?? [])
  const unpinned = all.filter((item) => !pins.includes(item.canonicalId)).sort(order)
  const recent = [...all].sort((a, b) => (mru[b.canonicalId] || 0) - (mru[a.canonicalId] || 0) || order(a, b))
  return { pinned, unpinned, recent }
}
/** An unavailable pin belongs to another workspace. Keep it across drags. */
export function movePin(pins: string[], id: string, before: string | null | undefined) {
  const next = pins.filter((pin) => pin !== id)
  if (before === undefined) return next
  const at = before ? next.indexOf(before) : -1
  next.splice(at === -1 ? next.length : at, 0, id)
  return next
}
