import { afterEach, describe, expect, it } from 'vitest'
import { setLanguage } from '../src/shared/i18n'
import {
  applyPromptCache,
  promptCacheChipLabel,
  promptCacheLive,
  promptCacheNextChangeMs,
  promptCacheReading,
  promptCacheTimeLeft
} from '../src/renderer/src/state/promptCache'

afterEach(() => setLanguage('en'))

describe('prompt cache', () => {
  it('reads the deadline from a session.usage frame, its usage view or a snapshot', () => {
    expect(promptCacheReading({ usage: { calls: 3, cache_warm_until: 1_700_000_300 }, prompt_cache_warm_until: 1_700_000_300 })).toEqual({ kind: 'until', at: 1_700_000_300 })
    expect(promptCacheReading({ usage: { calls: 3, cache_warm_until: 1_700_000_300 } })).toEqual({ kind: 'until', at: 1_700_000_300 })
    // A model switch, compaction or /new: cold at once, with nothing else in the frame.
    expect(promptCacheReading({ prompt_cache_warm_until: 0 })).toEqual({ kind: 'until', at: 0 })
  })

  it('takes a complete usage view without one as unknown, and a partial frame as no news', () => {
    expect(promptCacheReading({ usage: { calls: 3, context_max: 200_000 } })).toEqual({ kind: 'unknown' })
    expect(promptCacheReading({ usage: { context_max: 200_000 } })).toEqual({ kind: 'unchanged' })
    expect(promptCacheReading({ text: 'hi' })).toEqual({ kind: 'unchanged' })
    expect(promptCacheReading({ usage: undefined })).toEqual({ kind: 'unchanged' })
    expect(promptCacheReading(null)).toEqual({ kind: 'unchanged' })
    expect(applyPromptCache(100, { kind: 'unchanged' })).toBe(100)
    expect(applyPromptCache(100, { kind: 'unknown' })).toBeUndefined()
    expect(applyPromptCache(100, { kind: 'until', at: 0 })).toBe(0)
  })

  it('is live before the deadline, cold at and after it, unknown without one', () => {
    expect(promptCacheLive(1000, 999_999)).toBe(true)
    expect(promptCacheLive(1000, 1_000_000)).toBe(false)
    expect(promptCacheLive(0, 1)).toBe(false)
    expect(promptCacheLive(undefined, 1)).toBeUndefined()
  })

  it('counts whole minutes left, under a minute last, as Hermes does', () => {
    const now = 1_000_000
    expect(promptCacheTimeLeft(1000 + 30, now)).toBe('<1m')
    expect(promptCacheTimeLeft(1000 + 4 * 60 + 59, now)).toBe('4m')
    expect(promptCacheTimeLeft(1000 + 3600, now)).toBe('1h')
    expect(promptCacheTimeLeft(1000 + 3600 + 5 * 60, now)).toBe('1h 5m')
    // The next change: as the fifth minute runs out, then at the deadline.
    expect(promptCacheNextChangeMs(1000 + 4 * 60 + 59, now)).toBe((1000 + 59) * 1000)
    expect(promptCacheNextChangeMs(1000 + 30, now)).toBe((1000 + 30) * 1000)
  })

  it('says it in the person’s language', () => {
    expect(promptCacheChipLabel(true, '4m')).toBe('Cache live · 4m')
    expect(promptCacheChipLabel(false, '')).toBe('Cache cold')
    setLanguage('de')
    expect(promptCacheChipLabel(false, '')).toBe('Cache kalt')
    expect(promptCacheTimeLeft(1000 + 4 * 60 + 59, 1_000_000)).toMatch(/^4\s?Min/)
  })
})
