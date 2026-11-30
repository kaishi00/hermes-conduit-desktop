import { describe, expect, it } from 'vitest'
import { LONG_MS, Traffic } from '../src/main/sharedBrowserTraffic'

describe('what a page is fetching', () => {
  it('counts what can change the page, for the page that asked', () => {
    const traffic = new Traffic()
    traffic.began(1, 7, 'xhr', 1000)
    traffic.began(2, 7, 'script', 1000)
    traffic.began(3, 8, 'mainFrame', 1000)
    // A picture, a font, a video, a beacon and a socket add nothing the bot reads.
    for (const [id, kind] of [[4, 'image'], [5, 'font'], [6, 'media'], [7, 'ping'], [8, 'webSocket'], [9, 'cspReport']] as const) traffic.began(id, 7, kind, 1000)
    // A request no page made (a worker's) is no page's.
    traffic.began(10, undefined, 'xhr', 1000)
    expect(traffic.busy(7, 1100)).toBe(2)
    expect(traffic.busy(8, 1100)).toBe(1)
    expect(traffic.busy(9, 1100)).toBe(0)
    traffic.ended(1, 7)
    traffic.ended(4, 7)
    expect(traffic.busy(7, 1100)).toBe(1)
    traffic.ended(2, 7)
    expect(traffic.busy(7, 1100)).toBe(0)
  })

  it('keeps two pages’ requests apart when their ids are the same', () => {
    // Each bot's session numbers its own requests: one page's picture ending isn't another's fetch ending.
    const traffic = new Traffic()
    traffic.began(1, 7, 'xhr', 1000)
    traffic.began(1, 8, 'xhr', 1000)
    traffic.ended(1, 8)
    expect(traffic.busy(7, 1100)).toBe(1)
    expect(traffic.busy(8, 1100)).toBe(0)
    // An ending no page is named for ends nothing.
    traffic.ended(1, undefined)
    expect(traffic.busy(7, 1100)).toBe(1)
    traffic.ended(1, 7)
    expect(traffic.busy(7, 1100)).toBe(0)
  })

  it('takes a request out a long time for one that stays open', () => {
    const traffic = new Traffic()
    traffic.began(1, 7, 'xhr', 1000)
    expect(traffic.busy(7, 1000 + LONG_MS - 1)).toBe(1)
    expect(traffic.busy(7, 1000 + LONG_MS)).toBe(0)
  })

  it('forgets a closed page, and doesn’t grow for ever on one that ends nothing', () => {
    const traffic = new Traffic()
    traffic.began(1, 7, 'xhr', 1000)
    traffic.began(2, 8, 'xhr', 1000)
    traffic.forget(7)
    expect(traffic.busy(7, 1001)).toBe(0)
    expect(traffic.busy(8, 1001)).toBe(1)
    for (let id = 10; id < 2000; id++) traffic.began(id, 9, 'xhr', 2000)
    // Full of requests still young: no more are taken until some are old.
    expect(traffic.busy(9, 2001)).toBeLessThanOrEqual(500)
    traffic.began(5000, 9, 'xhr', 2000 + LONG_MS)
    expect(traffic.busy(9, 2000 + LONG_MS)).toBe(1)
  })
})
