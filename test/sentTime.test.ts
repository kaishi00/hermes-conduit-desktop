import { describe, expect, it } from 'vitest'
import { setLanguage } from '../src/shared/i18n'
import { sentTime } from '../src/renderer/src/state/sentTime'

// When a message was sent, as its row says it (issue 1205).
describe('sentTime', () => {
  const now = new Date(2026, 11, 4, 19, 30).getTime()
  const at = (days: number, hour = 14, minute = 32, year = 2026) => new Date(year, 11, 4 - days, hour, minute).getTime()
  const time = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(ms)

  it('shows only the time today', () => {
    expect(sentTime(at(0), now)).toBe(time(at(0)))
  })

  it('shows only the time for a time just past midnight on a clock ahead', () => {
    expect(sentTime(at(-1, 0, 10), now)).toBe(time(at(-1, 0, 10)))
  })

  it('names yesterday rather than numbering it', () => {
    const shown = sentTime(at(1), now)
    expect(shown.endsWith(` ${time(at(1))}`)).toBe(true)
    expect(shown.slice(0, -time(at(1)).length)).not.toMatch(/\d/)
  })

  it('names a day a minute before midnight as yesterday too', () => {
    expect(sentTime(at(1, 23, 59), new Date(2026, 11, 4, 0, 1).getTime())).not.toBe(time(at(1, 23, 59)))
  })

  it("numbers the day before when the language has no word for it, and older days, by day and month", () => {
    // In English the computer's own locale says it, which may have a word for the day before (es "anteayer").
    const dayBeforeHasWord = !/\d/.test(new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(-2, 'day'))
    for (const days of dayBeforeHasWord ? [10] : [2, 10]) {
      const shown = sentTime(at(days), now)
      const dayMonth = new Intl.DateTimeFormat(undefined, { day: '2-digit', month: '2-digit' }).format(at(days))
      expect(shown).toContain(dayMonth)
      expect(shown).toContain(time(at(days)))
    }
  })

  it('adds the year once it is not this one', () => {
    const lastYear = at(0, 14, 32, 2025)
    expect(sentTime(lastYear, now)).toContain(new Intl.DateTimeFormat(undefined, { year: '2-digit' }).format(lastYear))
  })

  it('says ontem, anteontem and day/month in Portuguese', () => {
    setLanguage('pt-BR')
    try {
      expect(sentTime(at(1), now)).toBe('Ontem 14:32')
      expect(sentTime(at(2), now)).toBe('Anteontem 14:32')
      expect(sentTime(at(10), now)).toBe('24/11, 14:32')
    } finally {
      setLanguage('en')
    }
  })

  it('shows nothing without a time', () => {
    expect(sentTime(undefined, now)).toBe('')
  })
})
