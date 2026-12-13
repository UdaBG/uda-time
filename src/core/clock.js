// Time, formatted the way an instrument would show it.

export const HOME_TZ = 'Asia/Colombo'
export const HOME_OFFSET_MIN = 330 // UTC+5:30, no daylight saving

const pad = (n, l = 2) => String(n).padStart(l, '0')

const fmtCache = new Map()
function partsFmt(tz) {
  if (!fmtCache.has(tz)) {
    fmtCache.set(
      tz,
      new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    )
  }
  return fmtCache.get(tz)
}

// { y, mo, d, h, mi, s } of `date` as seen in time zone `tz` (undefined = the visitor's own)
export function parts(date = new Date(), tz) {
  if (!tz) {
    return { y: date.getFullYear(), mo: date.getMonth() + 1, d: date.getDate(), h: date.getHours(), mi: date.getMinutes(), s: date.getSeconds() }
  }
  const out = {}
  for (const p of partsFmt(tz).formatToParts(date)) out[p.type] = p.value
  return { y: +out.year, mo: +out.month, d: +out.day, h: +out.hour, mi: +out.minute, s: +out.second }
}

export const hms = (p) => `${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}`
export const ymd = (p, sep = '·') => `${p.y}${sep}${pad(p.mo)}${sep}${pad(p.d)}`
export const stamp = (date = new Date(), tz) => {
  const p = parts(date, tz)
  return `${ymd(p)} ${hms(p)}`
}

// minutes the visitor's clock is ahead (+) or behind (−) Colombo
export function offsetFromHome(date = new Date()) {
  return -date.getTimezoneOffset() - HOME_OFFSET_MIN
}

export function describeOffset(min) {
  if (min === 0) return { text: 'Same time zone. Convenient.', short: '±0' }
  const a = Math.abs(min)
  const h = Math.floor(a / 60)
  const m = a % 60
  const span = [h ? `${h}h` : '', m ? `${pad(m)}m` : ''].filter(Boolean).join(' ')
  return {
    text: min > 0 ? `You are ${span} ahead of me.` : `You are ${span} behind me.`,
    short: `${min > 0 ? '+' : '−'}${span}`,
  }
}

export function utcLabel(min) {
  const sign = min >= 0 ? '+' : '−'
  const a = Math.abs(min)
  const h = Math.floor(a / 60)
  const m = a % 60
  return `UTC${sign}${h}${m ? ':' + pad(m) : ''}`
}

// mm:ss or h:mm:ss for a duration in seconds
export function duration(sec, withTenths = false) {
  const s = Math.max(0, sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  const tail = withTenths ? pad(Math.floor(r)) + '.' + Math.floor((r % 1) * 10) : pad(Math.floor(r))
  return h ? `${h}:${pad(m)}:${tail}` : `${pad(m)}:${tail}`
}

// Fractional year, e.g. 2025.37, to "2025·05"
export function yearMonth(fy) {
  const y = Math.floor(fy)
  const m = Math.min(12, Math.floor((fy - y) * 12) + 1)
  return `${y}·${pad(m)}`
}

export function fractionalYear(date = new Date()) {
  const y = date.getFullYear()
  const a = new Date(y, 0, 1).getTime()
  const b = new Date(y + 1, 0, 1).getTime()
  return y + (date.getTime() - a) / (b - a)
}

export { pad }
