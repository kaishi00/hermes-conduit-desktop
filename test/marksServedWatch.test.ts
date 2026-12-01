import { beforeEach, describe, expect, it, vi } from 'vitest'

const http = vi.fn()
vi.mock('../src/renderer/src/gateway', () => ({
  gateway: { http: (...args: unknown[]) => http(...args) },
  GatewayError: class extends Error {}
}))

import { MARKS_ASKS, MARKS_CAPABILITY, pluginMayHaveChanged, setTurnSurfaceHost, watchMarksServed } from '../src/renderer/src/state/turnSurface'
import { reopened } from '../src/renderer/src/state/useTurnSurfaceHost'
import { askPluginStatus } from '../src/renderer/src/state/plugin'

const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

/** Waits held for the test to run: each is the ms asked for and the call that ends it. */
function waits() {
  const held: { ms: number; then: () => void; cancelled: boolean }[] = []
  const wait = (ms: number, then: () => void) => {
    const entry = { ms, then, cancelled: false }
    held.push(entry)
    return () => {
      entry.cancelled = true
    }
  }
  return { held, wait }
}

let hostNumber = 0
beforeEach(() => {
  http.mockReset()
  // A host of its own each time, so no test reads the answer another kept.
  setTurnSurfaceHost(`https://host-${++hostNumber}.example`)
})

describe('whether the plugin takes marks, watched', () => {
  it('asks again when the dashboard comes back, so a plugin updated meanwhile gives its browser Mark', async () => {
    http.mockResolvedValueOnce({ version: '0.211.5', capabilities: ['turn-surface-browser'] })
    const answers: boolean[] = []
    const stop = watchMarksServed(served => answers.push(served))
    await settle()
    expect(answers).toEqual([false])

    // The answer is kept: nothing reads it again on its own.
    http.mockResolvedValue({ version: '0.213.2', capabilities: ['turn-surface-browser', MARKS_CAPABILITY] })
    const second: boolean[] = []
    const stopSecond = watchMarksServed(served => second.push(served))
    await settle()
    expect(second).toEqual([false])
    expect(http).toHaveBeenCalledTimes(1)

    pluginMayHaveChanged()
    await settle()
    expect(answers).toEqual([false, true])
    expect(second).toEqual([false, true])
    // One read serves both watchers.
    expect(http).toHaveBeenCalledTimes(2)

    stop()
    stopSecond()
    pluginMayHaveChanged()
    await settle()
    expect(answers).toEqual([false, true])
  })

  it('asks again when another read finds a new plugin version loaded, and not for the same one (#899)', async () => {
    http.mockResolvedValueOnce({ version: '0.211.5', loaded_version: '0.211.5', capabilities: ['turn-surface-browser'] })
    const answers: boolean[] = []
    const stop = watchMarksServed(served => answers.push(served))
    await settle()
    expect(answers).toEqual([false])

    // Settings reads the same version: the kept answer stands.
    await askPluginStatus(async () => ({ version: '0.211.5', loaded_version: '0.211.5', capabilities: [] }))
    await settle()
    expect(http).toHaveBeenCalledTimes(1)

    // Updated on disk but not yet loaded: nothing the plugin serves has changed.
    await askPluginStatus(async () => ({ version: '0.213.2', loaded_version: '0.211.5', restart_needed: true, capabilities: [] }))
    await settle()
    expect(http).toHaveBeenCalledTimes(1)

    http.mockResolvedValue({ version: '0.213.2', loaded_version: '0.213.2', capabilities: ['turn-surface-browser', MARKS_CAPABILITY] })
    await askPluginStatus(async () => ({ version: '0.213.2', loaded_version: '0.213.2', capabilities: [] }))
    await settle()
    expect(answers).toEqual([false, true])
    expect(http).toHaveBeenCalledTimes(2)
    stop()
  })

  it('asks again with back-off while the plugin gives no answer, then tells what it said', async () => {
    http.mockRejectedValueOnce(new Error('gateway_not_ready')).mockRejectedValueOnce(new Error('gateway_not_ready'))
    http.mockResolvedValue({ version: '0.213.2', capabilities: [MARKS_CAPABILITY] })
    const { held, wait } = waits()
    const answers: boolean[] = []
    const stop = watchMarksServed(served => answers.push(served), wait)
    await settle()
    expect(answers).toEqual([])
    expect(held.map(entry => entry.ms)).toEqual([5_000])
    held[0].then()
    await settle()
    expect(held.map(entry => entry.ms)).toEqual([5_000, 10_000])
    held[1].then()
    await settle()
    expect(answers).toEqual([true])
    expect(held).toHaveLength(2)
    stop()
  })

  it('stops asking a dashboard that never answers, and a stopped watch takes no late answer', async () => {
    http.mockRejectedValue(new Error('no plugin'))
    const { held, wait } = waits()
    const stop = watchMarksServed(() => {
      throw new Error('no answer was given')
    }, wait)
    for (let ask = 0; ask < MARKS_ASKS + 3; ask++) {
      await settle()
      held[ask]?.then()
    }
    expect(http).toHaveBeenCalledTimes(MARKS_ASKS)
    expect(held).toHaveLength(MARKS_ASKS - 1)
    stop()

    // A watch stopped while its wait runs cancels it, and one stopped while its ask is out tells nothing.
    const again = waits()
    const stopAgain = watchMarksServed(() => {
      throw new Error('stopped')
    }, again.wait)
    await settle()
    stopAgain()
    expect(again.held[0].cancelled).toBe(true)
    http.mockResolvedValue({ capabilities: [MARKS_CAPABILITY] })
    const late = watchMarksServed(() => {
      throw new Error('stopped')
    })
    late()
    await settle()
  })

  it('a come-back during a wait starts over, and the wait it replaced asks nothing', async () => {
    http.mockRejectedValueOnce(new Error('starting'))
    http.mockResolvedValue({ capabilities: [MARKS_CAPABILITY] })
    const { held, wait } = waits()
    const answers: boolean[] = []
    const stop = watchMarksServed(served => answers.push(served), wait)
    await settle()
    expect(held).toHaveLength(1)
    pluginMayHaveChanged()
    await settle()
    expect(held[0].cancelled).toBe(true)
    expect(answers).toEqual([true])
    stop()
  })
})

describe('a dashboard that opens', () => {
  it('reads its plugin each time it opens, and once while it stays open', () => {
    const again = vi.fn()
    let seen: 'never' | 'open' | 'away' = 'never'
    for (const phase of [undefined, 'connecting']) seen = reopened(seen, phase, again)
    expect(again).not.toHaveBeenCalled()
    // The first open reads too: a dashboard slow to come up has outlasted the asks made while waiting.
    seen = reopened(seen, 'open', again)
    expect(seen).toBe('open')
    expect(again).toHaveBeenCalledTimes(1)
    seen = reopened(seen, 'open', again)
    expect(again).toHaveBeenCalledTimes(1)
    seen = reopened(seen, 'reconnecting', again)
    expect(seen).toBe('away')
    seen = reopened(seen, 'reconnecting', again)
    seen = reopened(seen, 'open', again)
    expect(again).toHaveBeenCalledTimes(2)
    expect(seen).toBe('open')
  })

  it('a watch that gave up asking a dashboard slow to start asks again when it opens', async () => {
    http.mockRejectedValue(new Error('gateway_not_ready'))
    const { held, wait } = waits()
    const answers: boolean[] = []
    const stop = watchMarksServed(served => answers.push(served), wait)
    for (let ask = 0; ask < MARKS_ASKS; ask++) {
      await settle()
      held[ask]?.then()
    }
    expect(answers).toEqual([])
    http.mockResolvedValue({ capabilities: [MARKS_CAPABILITY] })
    reopened('never', 'open', pluginMayHaveChanged)
    await settle()
    expect(answers).toEqual([true])
    stop()
  })
})
