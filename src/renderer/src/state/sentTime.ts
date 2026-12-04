import { formatDate, locale } from '../../../shared/i18n'

/**
 * When a message was sent, as its row says it (issue 1205): the time today;
 * the day's word and the time yesterday, and the day before where the
 * language has a word for it ("Anteontem 09:10"); before that the day and
 * month in the locale's order ("03/12, 14:32" in Brazil), with the year once
 * it isn't this one. The phone says the same (MessageTimestampFormatter).
 */
export function sentTime(at: number | undefined, now = Date.now()): string {
  if (!at) return ''
  const time = formatDate(at, { hour: 'numeric', minute: '2-digit' })
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000)
  // A time ahead of today (a host clock a little ahead past midnight) reads as today.
  if (days <= 0) return time
  const word = days === 1 || days === 2 ? dayWord(-days) : null
  if (word) return `${word} ${time}`
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear()
  return formatDate(at, { day: '2-digit', month: '2-digit', ...(sameYear ? {} : { year: '2-digit' }), hour: 'numeric', minute: '2-digit' })
}

function startOfDay(ms: number): number {
  const day = new Date(ms)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

const words = new Map<string, Intl.RelativeTimeFormat>()

/** "Yesterday", "Ontem", "Anteontem": the language's word for the day, or null when it has none ("2 days ago"). */
function dayWord(days: number): string | null {
  const tag = locale()
  const key = tag ?? ''
  let format = words.get(key)
  if (!format) {
    format = new Intl.RelativeTimeFormat(tag, { numeric: 'auto' })
    words.set(key, format)
  }
  const word = format.format(days, 'day')
  if (/\d/.test(word)) return null
  return word.charAt(0).toLocaleUpperCase(tag) + word.slice(1)
}
