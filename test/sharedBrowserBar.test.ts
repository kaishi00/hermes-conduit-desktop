import { describe, expect, it } from 'vitest'
import { barLine } from '../src/renderer/src/components/SharedBrowser'

describe("the browser bar's line (#899)", () => {
  it('is Mark’s alone while the user marks, even as the bot works or is paused', () => {
    expect(barLine({ working: true, paused: false }, { marking: true })).toBe('marking')
    expect(barLine({ working: false, paused: true }, { marking: true })).toBe('marking')
  })

  it('is the bot’s while it works or is paused, and none otherwise', () => {
    expect(barLine({ working: true, paused: false }, { marking: false })).toBe('working')
    expect(barLine({ working: false, paused: true }, null)).toBe('working')
    expect(barLine({ working: false, paused: false }, { marking: false })).toBeNull()
    expect(barLine(null, null)).toBeNull()
  })
})
