import { describe, expect, it } from 'vitest'
import { DOWN_BEFORE_MOVING_MS, hostToOpenInstead, type DownHostState } from '../src/main/downHostMove'

const base = (extra: Partial<DownHostState> = {}): DownHostState => ({
  shown: 'https://a.example',
  phase: 'reconnecting',
  openedThisVisit: false,
  downSince: 1_000,
  now: 1_000,
  combined: ['https://a.example', 'https://b.example', 'https://c.example'],
  windowed: [],
  keptOpen: url => url === 'https://c.example',
  ...extra
})

describe('a combined dashboard on screen that is down (hermes-conduit issue 3898)', () => {
  it('opens one of the group that is open in its place at once when it never opened this visit (a launch, a switch)', () => {
    expect(hostToOpenInstead(base())).toEqual({ open: 'https://c.example' })
  })

  it('waits out a short drop of one that was open, then moves', () => {
    expect(hostToOpenInstead(base({ openedThisVisit: true, now: 6_000 }))).toEqual({ waitMs: DOWN_BEFORE_MOVING_MS - 5_000 })
    expect(hostToOpenInstead(base({ openedThisVisit: true, now: 1_000 + DOWN_BEFORE_MOVING_MS }))).toEqual({ open: 'https://c.example' })
  })

  it('moves nothing when it is open or signed out, outside the group, alone in it, or when none of the others is open', () => {
    expect(hostToOpenInstead(base({ phase: 'open' }))).toBeNull()
    expect(hostToOpenInstead(base({ phase: 'failed' }))).toBeNull()
    expect(hostToOpenInstead(base({ shown: 'https://z.example' }))).toBeNull()
    expect(hostToOpenInstead(base({ combined: ['https://a.example'] }))).toBeNull()
    expect(hostToOpenInstead(base({ keptOpen: () => false }))).toBeNull()
  })

  it('never takes a Hermes that has a window of its own', () => {
    expect(hostToOpenInstead(base({ windowed: ['https://c.example'] }))).toBeNull()
  })
})
