// Adapted from shadcn-labs/mdxcn@884eba5 and Maxa Chat components (MIT; see ../LICENSE.mdxcn).
import type { Line } from '../types'
import * as G from './grid'
import type { Props } from './grid'

export const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthLengths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const daySeconds = 86400

export function monthDays(y: number, m: number): number {
  G.assert(Number.isInteger(y) && Number.isInteger(m) && m >= 1 && m <= 12 && Math.abs(y) <= 9999, 'invalid calendar month')
  if (m === 2 && y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) return 29
  return monthLengths[m - 1]
}

// Gregorian civil days since 1970-01-01; date grids are timezone and DST independent.
export function days(y: number, m: number, d: number): number {
  G.assert(Number.isInteger(d) && d >= 1 && d <= monthDays(y, m), 'invalid calendar date')
  if (m <= 2) y--
  const era = Math.floor(y / 400), yo = y - era * 400
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1
  return era * 146097 + yo * 365 + Math.floor(yo / 4) - Math.floor(yo / 100) + doy - 719468
}

export function date(value: unknown): number {
  const match = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  G.assert(match, 'invalid activity date')
  return days(Number(match[1]), Number(match[2]), Number(match[3]))
}

export function mod(n: number, divisor: number): number {
  return n - Math.floor(n / divisor) * divisor
}

export function weekday(day: number): number {
  return mod(day + 4, 7)
}

function instant(value: unknown): number | undefined {
  if (typeof value === 'number') return G.number(value) / 1000 // React numeric timestamps are milliseconds.
  if (typeof value !== 'string') return undefined
  try {
    const match = /^(\d{4})-(\d{2})-(\d{2})([\s\S]*)$/.exec(G.trim(value))
    if (!match) return undefined
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
    const epochDay = days(year, month, day)
    if (match[4] === '') return epochDay * daySeconds
    const time = /^[Tt ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?([\s\S]*)$/.exec(match[4])
    if (!time) return undefined
    const hour = Number(time[1]), minute = Number(time[2]), seconds = Number(time[3] ?? 0), frac = Number(time[4] ?? 0)
    if (hour > 24 || minute > 59 || seconds > 59 || (hour === 24 && minute + seconds + frac !== 0)) return undefined
    const tail = time[5]
    if (tail === '') {
      // setFullYear avoids the Date constructor's special treatment of years 00–99.
      const local = new Date(2000, 0, 1, 12)
      local.setFullYear(year, month - 1, day)
      local.setHours(hour, minute, seconds, 0)
      return local.valueOf() / 1000 + frac
    }
    const t = epochDay * daySeconds + hour * 3600 + minute * 60 + seconds + frac
    if (tail === 'Z' || tail === 'z') return t
    const zone = /^([+-])(\d{2}):?(\d{2})$/.exec(tail)
    if (zone && Number(zone[2]) <= 23 && Number(zone[3]) <= 59) {
      return t - (zone[1] === '-' ? -1 : 1) * (Number(zone[2]) * 3600 + Number(zone[3]) * 60)
    }
    return undefined
  } catch {
    return undefined
  }
}

const twoDigits = (n: number) => String(n).padStart(2, '0')
const timeText = (h: number, m: number, s: number) => `${twoDigits(h)}:${twoDigits(m)}:${twoDigits(s)}`

function hms(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds)), days = Math.floor(total / daySeconds)
  return (days > 0 ? G.numberText(days) + 'd ' : '') + timeText(Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60)
}

function ago(seconds: number): string {
  seconds = Math.max(0, Math.floor(seconds))
  if (seconds < 60) return seconds + 's ago'
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm ago'
  if (seconds < 172800) return Math.floor(seconds / 3600) + 'h ago'
  return G.numberText(Math.floor(seconds / daySeconds)) + 'd ago'
}

export function timer(p: Props, width: number, now: number): Line[] {
  let value: string
  if (p.kind === 'clock') {
    const local = new Date(Math.trunc(now) * 1000)
    G.assert(Number.isFinite(local.valueOf()), 'invalid clock time')
    value = timeText(local.getHours(), local.getMinutes(), local.getSeconds())
  } else {
    const started = instant(p.at), elapsed = started === undefined ? 0 : now - started
    value = p.kind === 'ago' ? ago(elapsed) : hms(elapsed)
  }
  const rows = [G.line(value, G.accent)]
  G.caption(rows, p.caption, width)
  return rows
}

export function countdown(p: Props, width: number, now: number): Line[] {
  const finish = instant(p.to), remaining = finish === undefined ? undefined : finish - now
  const done = remaining !== undefined && remaining <= 0
  const value = done ? G.text(G.truthy(p.done) ? p.done : 'done') : hms(remaining ?? 0)
  const rows = [G.line(value, done ? G.muted : G.accent)]
  G.caption(rows, p.caption, width)
  return rows
}
