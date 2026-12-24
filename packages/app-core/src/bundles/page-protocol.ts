import {
  BundleError,
  type BundleInfo,
  type MarkMutation,
  type MarkPosition
} from '@zennotes/bridge-contract/bundles'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const fail = (code: string): never => {
  throw new BundleError(code, code)
}
const object = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype
const integer = (x: unknown): x is number =>
  typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
export const validId = (id: unknown): id is string => typeof id === 'string' && uuid.test(id)
export function pageMark(info: BundleInfo, msg: Record<string, unknown>): MarkMutation {
  const { item, mark, reqId } = msg
  if (
    !object(mark) ||
    !validId(reqId) ||
    (mark.id ?? mark.markId) !== reqId ||
    ('id' in mark && 'markId' in mark)
  )
    return fail('bad_request')
  const live = info.items.find((i) => i.id === item)
  const asset = info.bundle.items.find((i) => i.id === item)
  if (!live || !asset) return fail('item_not_found')
  const base = { manifest: info.manifest, item: asset.id, markId: reqId }
  const { id: _id, markId: _markId, note, ...pos } = mark
  if (msg.t === 'mark.delete')
    return Object.keys(pos).length || note !== undefined
      ? fail('bad_request')
      : { ...base, op: 'delete' }
  if (msg.t !== 'mark.add' && msg.t !== 'mark.update') return fail('bad_request')
  if (typeof note !== 'string' || !note.trim()) return fail('bad_mark')
  if ([...note].length > 200) return fail('too_long')
  const fields: Record<typeof live.kind, string[]> = {
    audio: ['start_ms', 'end_ms', 'compareWith'],
    video: ['start_ms', 'end_ms'],
    image: ['x', 'y', 'w', 'h'],
    sprite: ['x', 'y', 'w', 'h', 'frame'],
    model: ['x', 'y', 'z'],
    file: []
  }
  if (Object.keys(pos).some((k) => !fields[live.kind].includes(k))) return fail('bad_mark')
  const { start_ms: start, end_ms: end, compareWith, x, y, z, w, h, frame } = pos
  if (live.kind === 'audio' || live.kind === 'video') {
    if (
      !integer(start) ||
      ('end_ms' in pos && (!integer(end) || end < start)) ||
      (asset.duration_ms !== undefined && Math.max(start, Number(end ?? start)) > asset.duration_ms)
    )
      return fail('bad_mark')
    if (
      'compareWith' in pos &&
      (compareWith === item || !info.items.some((i) => i.id === compareWith))
    )
      return fail('bad_mark')
  } else if (live.kind === 'image' || live.kind === 'sprite') {
    if (
      ['x', 'y', 'w', 'h'].some((k) => k in pos) &&
      !(
        finite(x) &&
        finite(y) &&
        finite(w) &&
        finite(h) &&
        x >= 0 &&
        y >= 0 &&
        w > 0 &&
        h > 0 &&
        x + w <= 1 &&
        y + h <= 1
      )
    )
      return fail('bad_mark')
    if ('frame' in pos && !integer(frame)) return fail('bad_mark')
  } else if (
    live.kind === 'model' &&
    Object.keys(pos).length &&
    !(finite(x) && finite(y) && finite(z))
  )
    return fail('bad_mark')
  const marks = info.review.drafts[asset.id]?.marks ?? []
  if (msg.t === 'mark.add' && marks.length >= 8 && !marks.some((m) => m.id === reqId))
    return fail('too_many_marks')
  return {
    ...base,
    ...(pos as MarkPosition),
    op: msg.t === 'mark.add' ? 'add' : 'update',
    by: 'page',
    note
  }
}
export function markBudget(now = Date.now) {
  let times: number[] = []
  return () => {
    const t = now()
    times = times.filter((n) => n > t - 10000)
    if (times.length >= 10) return false
    times.push(t)
    return true
  }
}
export function readPrefs(storage: Storage, path: string): Record<string, unknown> {
  const data: unknown = JSON.parse(storage.getItem(path) || '{}')
  if (!object(data)) return fail('unavailable')
  return Object.assign(Object.create(null), data)
}
export function pagePrefs(storage: Storage, path: string, msg: Record<string, unknown>) {
  const { t, key, value } = msg
  if (!validId(msg.reqId)) return fail('bad_request')
  if (typeof key !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(key)) return fail('bad_key')
  const prefs = readPrefs(storage, path)
  if (t === 'prefs.get') return prefs[key]
  if (t === 'prefs.delete') delete prefs[key]
  else if (t === 'prefs.set') {
    if (!Object.prototype.hasOwnProperty.call(prefs, key) && Object.keys(prefs).length >= 32)
      return fail('quota_exceeded')
    let encoded: string
    try {
      encoded = JSON.stringify(value, (_k, v) => {
        if (
          !(
            v === null ||
            ['string', 'boolean'].includes(typeof v) ||
            finite(v) ||
            Array.isArray(v) ||
            object(v)
          )
        )
          fail('bad_request')
        return v
      })
    } catch {
      return fail('bad_request')
    }
    if (new TextEncoder().encode(encoded).length > 4096) return fail('too_large')
    prefs[key] = JSON.parse(encoded)
  } else return fail('bad_request')
  storage.setItem(path, JSON.stringify(prefs))
  return prefs[key]
}
export function assetUrl(root: string, asset: string, sha: string) {
  return root + asset.split('/').map(encodeURIComponent).join('/') + '?v=' + sha.slice(0, 16)
}
